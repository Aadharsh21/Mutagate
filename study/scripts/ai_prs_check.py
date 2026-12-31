#!/usr/bin/env python3
"""Check the planted bugs a run missed (study/ai-prs/protocol.md section 5).

  own    run the pull request's own changed tests that sit in other packages on every miss
  drawn  print the misses per pull request that get a hand-written test (section 9.7)
  suite  run the package's whole test suite on each of those
  prove  run hand-written tests: each must pass 3 of 3 times on the original code and fail, with a
         failed assertion and not a load error, on the planted bug it is for (--bug-runs times)

`prove` reads --proofs, a JSON list of {"repo", "pr", "mutant", "file", "code"}: `file` is where the test
goes inside the package. It must not exist yet, and it is removed afterwards.

Usage: python3 -I study/scripts/ai_prs_check.py --out /srv/pilot own|drawn|suite|prove
         [--proofs f.json] [--bug-runs 3] [--only repo]
"""

from __future__ import annotations

import argparse
import fcntl
import json
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ai_prs_run as run  # noqa: E402
import sandbox  # noqa: E402

SAMPLE = 3
SUITE_LIMIT_S = 600


def draw(results: list[dict], repo: str, pr: int) -> list[dict]:
    """Up to 3 missed planted bugs, the same ones every time."""
    missed = sorted((r for r in results if r["status"] in ("Survived", "NoCoverage")),
                    key=lambda r: r["mutant"]["id"])
    return run.shuffled(missed, f"{run.SEED}:prove:{repo}:{pr}")[:SAMPLE]


def apply(source: str, m: dict) -> str:
    """The file with the planted bug. Offsets are UTF-16 units, as JavaScript counts them."""
    raw = source.encode("utf-16-le")
    a, b = m["start"] * 2, m["end"] * 2
    if raw[a:b].decode("utf-16-le") != m["original"]:
        raise ValueError(f"{m['file']}: text at the planted bug is not what the report says")
    return (raw[:a] + m["replacement"].encode("utf-16-le") + raw[b:]).decode("utf-16-le")


def outcome(report: dict) -> tuple[set[str], set[str], int]:
    """(failed tests, test files that failed to load, number of tests) from a JSON report."""
    failed, broken, total = set(), set(), 0
    for f in report.get("testResults", []):
        tests = f.get("assertionResults", [])
        total += len(tests)
        bad = [f"{f['name']} > {t.get('fullName')}" for t in tests if t["status"] == "failed"]
        failed.update(bad)
        if f.get("status") == "failed" and not bad:
            broken.add(f["name"])
    return failed, broken, total


def node_options(package: Path) -> dict[str, str]:
    """NODE_OPTIONS as the package's own test script sets it: Jest cannot load ES modules without it."""
    try:
        script = json.loads((package / "package.json").read_text()).get("scripts", {}).get("test", "")
    except (OSError, json.JSONDecodeError):
        return {}
    m = re.search(r"\bNODE_OPTIONS=(?:'([^']*)'|\"([^\"]*)\"|(\S+))", str(script))
    return {"NODE_OPTIONS": next(g for g in m.groups() if g is not None)} if m else {}


class Package:
    def __init__(self, row: dict) -> None:
        self.row = row
        self.dir = run.checkout(row) / row["package"]
        self.node = f"/opt/{row['node']}/bin"
        self.runner = row["runner"]

    def elsewhere(self) -> list[Package]:
        """The other packages whose Vitest or Jest tests the pull request changed."""
        repo = run.checkout(self.row)
        found: dict[Path, list[str]] = {}
        for t in self.row["tests"]:
            d = run.test_package(repo, t)
            if d is not None and d != self.dir and run.p0.TEST_NAME.search(t):
                found.setdefault(d, []).append(str((repo / t).relative_to(d)))
        out = []
        for d, files in found.items():
            p = Package(self.row)
            p.dir, p.files = d, files
            data = json.loads((d / "package.json").read_text())
            text = json.dumps([data.get("scripts", {}).get("test"), data.get("devDependencies", {})])
            p.runner = "vitest" if "vitest" in text else "jest"
            out.append(p)
        return out

    def test(self, only: str | None, timeout: float) -> tuple[set[str], set[str], int, float] | None:
        """One run of the suite (or one file). None when it hit the time limit."""
        out = run.HOME / "tmp" / f"check-{os.getpid()}.json"  # one per process
        out.unlink(missing_ok=True)
        if self.runner == "vitest":
            args = ["run", *([only] if only else []), "--reporter=json", f"--outputFile={out}"]
        else:
            args = ["--ci", "--json", f"--outputFile={out}", *(["--runTestsByPath", only] if only else [])]
        code, text, secs = sandbox.run(["npx", "--no-install", self.runner, *args], self.dir,
                                       timeout, home=run.HOME, node_bin=self.node,
                                       env=node_options(self.dir))
        if code is None:
            return None
        if not out.exists():
            raise RuntimeError(f"{self.row['repo']}: no test report\n{text[-1500:]}")
        return (*outcome(json.loads(out.read_text())), secs)

    def with_bug(self, m: dict, fn):  # noqa: ANN001, ANN201
        f = run.real_file(self.dir / m["file"], self.dir)
        original = f.read_bytes()
        try:
            f.write_bytes(apply(original.decode(), m).encode())
            return fn()
        finally:
            f.write_bytes(original)


def own(p: Package, results: list[dict], out: Path) -> None:
    missed = [r["mutant"] for r in results if r["status"] in ("Survived", "NoCoverage")]
    for other in p.elsewhere():
        for f in other.files:
            clean = other.test(f, 300)
            usable = bool(clean and clean[2] > 0 and not clean[0] and not clean[1])
            print(p.row["repo"], f, "passes" if usable else f"cannot run here: {clean}"[:300], flush=True)
            entry = {"repo": p.row["repo"], "pr": p.row["pr"], "test": f, "usable": usable}
            if not usable:
                run.append(out / "own.jsonl", entry)
                continue
            for m in missed:
                got = p.with_bug(m, lambda: other.test(f, 300))  # noqa: B023 - called at once
                caught = got is None or bool(got[0] | got[1])
                run.append(out / "own.jsonl", {**entry, "mutant": m["id"], "caught": caught})
                print(" ", m["id"], "caught" if caught else "missed", flush=True)


def suite(p: Package, results: list[dict], out: Path) -> None:
    drawn = draw(results, p.row["repo"], p.row["pr"])
    base = [p.test(None, SUITE_LIMIT_S) for _ in range(2)]
    note = None
    if None in base:
        note = "suite over 10 minutes"
    elif base[0][2] == 0:
        note = "suite does not run here"
    known = set().union(*(b[0] | b[1] for b in base if b))
    first = base[0]
    print(p.row["repo"], "suite:", note or f"{first[2]} tests, {len(known)} already failing, {first[3]:.0f} s", flush=True)
    for r in drawn:
        m = r["mutant"]
        entry = {"repo": p.row["repo"], "pr": p.row["pr"], "mutant": m["id"], "file": m["file"],
                 "line": m["location"]["start"]["line"], "status": r["status"],
                 "change": f"{m['original']} -> {m['replacement']}"}
        if note:
            entry["suite"] = note
        else:
            got = p.with_bug(m, lambda: p.test(None, 2 * SUITE_LIMIT_S))
            new = sorted((got[0] | got[1]) - known) if got else ["(suite never finished)"]
            entry |= {"suite": "caught-by-full-suite" if new else "missed", "caught_by": new[:3],
                      "suite_tests": first[2], "already_failing": len(known)}
        run.append(out / "suite.jsonl", entry)
        print(" ", m["id"], entry["suite"], entry.get("caught_by", ""), flush=True)


def prove(p: Package, results: list[dict], proofs: list[dict], out: Path,
          bug_runs: int) -> None:
    by_id = {r["mutant"]["id"]: r["mutant"] for r in results}
    for proof in proofs:
        target = p.dir / proof["file"]
        if target.exists():
            raise ValueError(f"{proof['file']} already exists")
        run.real_file(target, p.dir).write_text(proof["code"])
        target.chmod(0o644)
        try:
            good = [p.test(proof["file"], 180) for _ in range(3)]
            passes = all(g and not g[0] and not g[1] and g[2] > 0 for g in good)
            bad = p.with_bug(by_id[proof["mutant"]],
                             lambda: [p.test(proof["file"], 180) for _ in range(bug_runs)])  # noqa: B023
            fails = all(b and b[0] and not b[1] for b in bad)
        finally:
            target.unlink()
        entry = {"repo": p.row["repo"], "pr": p.row["pr"], "mutant": proof["mutant"],
                 "bug_runs": bug_runs, "passes_on_original": passes,
                 "fails_on_bug": fails, "demonstrated": passes and fails, "code": proof["code"]}
        run.append(out / "proofs.jsonl", entry)
        print(p.row["repo"], proof["mutant"], "demonstrated" if passes and fails else
              f"no: original {[(sorted(g[0]), sorted(g[1]), g[2]) if g else None for g in good]}, "
              f"bug {[b[:3] if b else None for b in bad]}", flush=True)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("step", choices=["own", "drawn", "suite", "prove"])
    ap.add_argument("--proofs", type=Path)
    ap.add_argument("--bug-runs", type=int, default=1)
    ap.add_argument("--only")
    a = ap.parse_args()
    proofs = json.loads(a.proofs.read_text()) if a.proofs else []
    for row in run.read_jsonl(a.out / "measured.jsonl"):
        if row["outcome"] != "measured" or (a.only and row["repo"] != a.only):
            continue
        slug = f"{row['repo'].replace('/', '__')}__{row['pr']}"
        rep = json.loads((a.out / "runs" / slug / "report" / "mutagate-report.json").read_text())
        if a.step == "drawn":
            for m in draw(rep["results"], row["repo"], row["pr"]):
                print(json.dumps({"repo": row["repo"], "pr": row["pr"], **m["mutant"]}))
            continue
        # Every step edits the checkout, so two at once would test each other's planted bugs.
        lock = (a.out / "runs" / slug / "lock").open("w")
        fcntl.flock(lock, fcntl.LOCK_EX)
        p = Package({**row, "runner": rep["runner"]})
        if a.step == "own":
            own(p, rep["results"], a.out)
        elif a.step == "suite":
            suite(p, rep["results"], a.out)
        else:
            prove(p, rep["results"], [x for x in proofs if (x["repo"], x["pr"]) == (row["repo"], row["pr"])],
                  a.out, a.bug_runs)
        lock.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
