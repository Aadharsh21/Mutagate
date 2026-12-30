#!/usr/bin/env python3
"""Find and measure merged AI-written pull requests (study/ai-prs/protocol.md).

  frame    list the repositories (section 2, step 1)
  search   find AI-marked pull requests per repository, in the shuffled order (step 2)
  check    apply eligibility rules 1 to 6 and pick one pull request per repository
  measure  install, run Mutagate and record the result (rules 7 and 8, section 4)

Every step appends to files under --out and continues where it stopped. --out must be outside this
public repository (protocol section 7). Needs root, `gh` with GitHub search, and the `study` user;
see sandbox.py.

Usage: python3 -I study/scripts/ai_prs_run.py --out /srv/study/out frame|search|check|measure ...
"""

from __future__ import annotations

import argparse
import json
import random
import re
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import phase0_run as p0  # noqa: E402

p0.bun_path = lambda: "bun"  # the sandbox's own; the one on root's path is not readable inside
import sandbox  # noqa: E402

SEED = 20261230
WINDOW = "2026-06-30..2026-12-29"
PER_REPO = 10
MIN_LINES, MAX_LINES = 10, 400
MIN_PLANTED = 5
HOME = Path("/srv/study/home")
WORK = Path("/srv/study/work")

AGENT_APPS = "(author:app/copilot-swe-agent OR author:app/devin-ai-integration OR author:app/cursor" \
             " OR author:app/google-labs-jules OR author:app/claude)"
AGENT_TEXT = '("Generated with Claude Code" OR "Co-authored-by: Claude" OR "Made with Cursor"' \
             ' OR "Co-authored-by: Cursor" OR "chatgpt.com/codex") in:body'

# Only where the title says the pull request itself is housekeeping: "fix(sync): lost edits" and
# "fix the release job" are ordinary work.
HOUSEKEEPING = re.compile(
    r"\b(backport|cherry[- ]?pick)|^\W*(revert|release|bump|sync|version packages)\b"
    r"|^\w+(\([^)]*\))?!?:\s*(revert|release|bump|sync|version packages)\b", re.I)
AGENT_ID = {
    "claude": re.compile(r"noreply@anthropic\.com|\bclaude\[bot\]", re.I),
    "cursor": re.compile(r"cursoragent@cursor\.com|\bcursor\[bot\]", re.I),
    "devin": re.compile(r"devin-ai-integration", re.I),
    "jules": re.compile(r"google-labs-jules", re.I),
    "codex": re.compile(r"(noreply|codex)@openai\.com|chatgpt-codex-connector", re.I),
    "copilot": re.compile(r"copilot-swe-agent|\d+\+copilot@users\.noreply\.github\.com", re.I),
}
NOT_PRODUCT_DIRS = {"scripts", "script", "tools", "tooling", "docs", "doc", "examples", "example",
                    "benchmark", "benchmarks", "bench", ".github", "ci", "website", "playground",
                    "playgrounds", "demo", "demos", "samples", "templates", "testing",
                    "test-utils", "generated", "__generated__", "stories", ".storybook"}
NOT_PRODUCT_NAME = re.compile(r"\.config\.[^/]+$|\.(stories|bench|generated|gen)\.[^/]+$|^\.[^/]+$")


def commit_agent(identities: str, trailers: str, copilot_pr: bool) -> str | None:
    """The agent a commit names as author, committer or co-author, or None (rule 3)."""
    for name, pattern in AGENT_ID.items():
        if pattern.search(identities):
            return name
        if pattern.search(trailers) and (name != "copilot" or copilot_pr):
            return name
    return None


def parse_commits(log: str) -> list[list[str]]:
    """[identities, trailers] per commit. str.strip() would also eat the \\x1f separator."""
    return [c.strip("\n").split("\x1f") for c in log.split("\x1e") if c.strip("\n")]


def is_test_source(path: str) -> bool:
    if Path(path).suffix not in p0.SOURCE_EXT or path.endswith(".d.ts"):
        return False
    parts = path.split("/")
    if any(p in p0.SKIP_PARTS for p in parts[:-1]):
        return False
    return bool(p0.TEST_NAME.search(parts[-1])) or any(p in p0.TEST_DIRS for p in parts[:-1])


def is_product(path: str) -> bool:
    parts = path.split("/")
    return (Path(path).suffix in p0.SOURCE_EXT and not p0.is_test_or_skipped(path)
            and not any(p.lower() in NOT_PRODUCT_DIRS for p in parts[:-1])
            and not NOT_PRODUCT_NAME.search(parts[-1]))


def size(ranges: list[tuple[int, int]]) -> int:
    return sum(b - a + 1 for a, b in ranges)


def shuffled(items: list, seed: object) -> list:
    out = list(items)
    random.Random(seed).shuffle(out)
    return out


def read_jsonl(path: Path) -> list[dict]:
    return [json.loads(x) for x in path.read_text().splitlines()] if path.exists() else []


def append(path: Path, row: dict) -> None:
    with path.open("a") as f:
        f.write(json.dumps(row) + "\n")


def gh_search(kind: str, q: str) -> list[dict]:
    """Every result of one GitHub search (at most 1,000, GitHub's limit)."""
    items: list[dict] = []
    for page in range(1, 11):
        for attempt in range(4):
            time.sleep(2.1)  # 30 searches a minute
            r = subprocess.run(["gh", "api", "-X", "GET", f"search/{kind}", "-f", f"q={q}",
                                "-f", "advanced_search=true", "-F", "per_page=100",
                                "-F", f"page={page}"], capture_output=True, text=True)
            if r.returncode == 0:
                break
            time.sleep(20 * (attempt + 1))
        else:
            raise RuntimeError(f"GitHub search failed for {q!r}: {r.stderr[-300:]}")
        data = json.loads(r.stdout)
        if data.get("incomplete_results"):
            print(f"warning: incomplete results for {q}", file=sys.stderr)
        items += data["items"]
        if len(data["items"]) < 100:
            break
    return items


def frame(out: Path) -> None:
    rows = {}
    for lang in ("TypeScript", "JavaScript"):
        for r in gh_search("repositories", f"stars:>=10000 pushed:>=2026-12-01 archived:false "
                                           f"fork:false language:{lang}"):
            rows[r["full_name"]] = {"repo": r["full_name"], "stars": r["stargazers_count"],
                                    "language": lang}
    ordered = shuffled([rows[k] for k in sorted(rows)], SEED)
    (out / "frame.json").write_text(json.dumps(ordered, indent=1))
    print(f"{len(ordered)} repositories")


def search(out: Path, want: int) -> None:
    done = read_jsonl(out / "search.jsonl")
    marked = sum(1 for r in done if r["prs"])
    for repo in json.loads((out / "frame.json").read_text())[len(done):]:
        if marked >= want:
            break
        found: dict[int, dict] = {}
        for clause in (AGENT_APPS, AGENT_TEXT):
            for i in gh_search("issues", f"repo:{repo['repo']} is:pr is:merged merged:{WINDOW} {clause}"):
                found[i["number"]] = {"pr": i["number"], "title": i["title"],
                                      "opened_by": i["user"]["login"],
                                      "merged_at": i["pull_request"]["merged_at"]}
        append(out / "search.jsonl", {**repo, "prs": [found[n] for n in sorted(found)]})
        marked += bool(found)
        print(repo["repo"], len(found), f"({marked} marked)", flush=True)


def clone(repo: str, dest: Path) -> None:
    if dest.exists():
        shutil.rmtree(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    r = p0.run(["git", "clone", "--filter=tree:0", "--no-checkout", "--no-tags", "--single-branch",
                "-q", f"https://github.com/{repo}.git", str(dest)], dest.parent, 1500, net=True)
    if r.returncode != 0:
        raise p0.Outcome("clone-failed", r.stdout[-300:])


def eligibility(repo_dir: Path, pr: dict) -> dict:
    """Rules 1 to 6. Returns the facts found; raises Outcome with the first failing rule."""
    n = pr["pr"]
    if HOUSEKEEPING.search(pr["title"]):
        raise p0.Outcome("housekeeping", pr["title"])
    r = p0.run(["git", "fetch", "-q", "--no-recurse-submodules", "--filter=tree:0", "origin",
                f"refs/pull/{n}/head:refs/mutagate/pr{n}"], repo_dir, 600, net=True)
    if r.returncode != 0:
        raise p0.Outcome("head-or-base-missing", r.stdout[-300:])
    head = p0.git(["rev-parse", f"refs/mutagate/pr{n}"], repo_dir).strip()
    try:
        base, _ = p0.find_base(repo_dir, head)
    except p0.Outcome as o:
        raise p0.Outcome("head-or-base-missing", o.detail) from o
    log = p0.git(["log", "--no-merges", "--format=%an <%ae> %cn <%ce>%x1f"
                  "%(trailers:key=Co-authored-by,valueonly,separator=%x2C)%x1e",
                  f"{base}..{head}"], repo_dir)
    commits = parse_commits(log)
    copilot_pr = pr["opened_by"].lower().startswith("copilot")
    agents = [commit_agent(c[0], c[1], copilot_pr) for c in commits]
    marked = [a for a in agents if a]
    if len(marked) * 2 <= len(commits):
        raise p0.Outcome("not-mostly-agent", f"{len(marked)} of {len(commits)} commits")
    facts = {"head": head, "base": base, "commits": len(commits), "agent_commits": len(marked),
             "agent": max(sorted(set(marked)), key=marked.count)}
    diff = p0.git(["diff", "--unified=0", "--no-color", "--find-renames", base, head], repo_dir)
    ranges = p0.parse_added_ranges(diff)
    if not any(is_test_source(f) for f in ranges):
        raise p0.Outcome("no-test-change", "")
    product = {f: size(rs) for f, rs in ranges.items() if is_product(f)}
    total = sum(product.values())
    if not product:
        raise p0.Outcome("no-product-code", "")
    if total < MIN_LINES:
        raise p0.Outcome("too-small", f"{total} lines")
    if total > MAX_LINES:
        raise p0.Outcome("too-large", f"{total} lines")
    p0.git(["checkout", "-q", "--detach", head], repo_dir, 1200)
    packages: dict[str, int] = {}
    for f, lines in product.items():
        d = test_package(repo_dir, f)
        if d is not None:
            rel = str(d.relative_to(repo_dir))
            packages[rel] = packages.get(rel, 0) + lines
    if not packages:
        raise p0.Outcome("unsupported-runner", "")
    pkg = max(sorted(packages), key=lambda k: packages[k])
    return {**facts, "tests": sorted(f for f in ranges if is_test_source(f)), "package": pkg, "lines": total, "package_lines": packages[pkg],
            "other_packages": sorted(set(packages) - {pkg})}


def test_package(repo_dir: Path, rel: str) -> Path | None:
    """The folder a developer runs Vitest or Jest in for this file: the nearest package whose test
    script names one, else the nearest that depends on one. In a monorepo the dependency is often
    only at the root, where the root's script just hands over to the packages."""
    depends = None
    d = (repo_dir / rel).parent
    while True:
        if (d / "package.json").exists():
            data = json.loads((d / "package.json").read_text())
            deps = {**data.get("dependencies", {}), **data.get("devDependencies", {})}
            if re.search(r"\b(vitest|jest)\b", str(data.get("scripts", {}).get("test", ""))):
                return d
            if depends is None and ("vitest" in deps or "jest" in deps):
                depends = d
        if d == repo_dir:
            return depends
        d = d.parent


def check_repo(row: dict) -> list[dict]:
    dest = WORK / row["repo"].replace("/", "__")
    log: list[dict] = []
    try:
        clone(row["repo"], dest)
        for pr in shuffled(row["prs"], f"{SEED}:{row['repo']}")[:PER_REPO]:
            entry = {"repo": row["repo"], "stars": row["stars"], **pr}
            log.append(entry)
            try:
                entry |= {"outcome": "eligible", **eligibility(dest, pr)}
                break
            except p0.Outcome as o:
                entry |= {"outcome": o.outcome, "detail": o.detail}
            except Exception as e:  # noqa: BLE001 - recorded as data, never swallowed silently
                entry |= {"outcome": "script-error", "detail": f"{type(e).__name__}: {e}"[-400:]}
    except (p0.Outcome, subprocess.TimeoutExpired) as e:
        log.append({"repo": row["repo"], "outcome": "clone-failed", "detail": str(e)[-300:]})
    if not log or log[-1]["outcome"] != "eligible":
        shutil.rmtree(dest, ignore_errors=True)
    return log


def check(out: Path, jobs: int, limit: int) -> None:
    done = {r["repo"] for r in read_jsonl(out / "checked.jsonl")}
    todo = [r for r in read_jsonl(out / "search.jsonl") if r["prs"] and r["repo"] not in done]
    with ThreadPoolExecutor(jobs) as pool:
        for log in pool.map(check_repo, todo[:limit]):  # results come back in walk order
            for entry in log:
                append(out / "checked.jsonl", entry)
            last = log[-1]
            print(last["repo"], last.get("pr"), last["outcome"], len(log), flush=True)


def node_bin(repo_dir: Path, pkg: Path) -> str:
    """Node 24 when the project pins it or its engines field needs it, else Node 22."""
    for name in (".nvmrc", ".node-version"):
        f = repo_dir / name
        if f.exists() and (m := re.match(r"v?(\d+)", f.read_text().strip())):
            return "/opt/node24/bin" if int(m.group(1)) >= 24 else "/opt/node22/bin"
    for d in (repo_dir, pkg):
        try:
            engines = json.loads((d / "package.json").read_text()).get("engines", {})
        except (OSError, ValueError):
            continue
        m = re.match(r"\D*(\d+)", str(engines.get("node", "")))
        if m and int(m.group(1)) >= 23:
            return "/opt/node24/bin"
    return "/opt/node22/bin"


def own_tests_ran(tests: list[str], package: str, report: dict) -> bool:
    """Whether at least one test file the pull request changed ran: the runner collects it, or it
    caught a planted bug (Vitest before 2.1 cannot list its files, so the first is unknown there)."""
    prefix = "" if package == "." else package + "/"
    missed = {u["file"] for u in report["uncollectedTests"]}
    mine = [t.removeprefix(prefix) for t in tests if t.startswith(prefix) and p0.TEST_NAME.search(t)]
    caught_by = {name.split(" > ")[0] for r in report.get("results", []) for name in r.get("killedBy", [])}
    if caught_by & set(mine):
        return True
    return report["detectors"]["uncollectedTests"] == "on" and any(t not in missed for t in mine)


def measure_one(out: Path, row: dict, cli: Path, tag: str) -> dict:
    slug = f"{row['repo'].replace('/', '__')}__{row['pr']}"
    logs = out / "runs" / (slug + tag)
    logs.mkdir(parents=True, exist_ok=True)
    dest = WORK / row["repo"].replace("/", "__")
    if not dest.exists():
        clone(row["repo"], dest)
        eligibility(dest, row)
    pkg = dest / row["package"]
    root = p0.install_root(dest, pkg)
    install = [a for a in p0.package_manager(root)[0] if a not in ("--ignore-scripts", "--mode=skip-build")]
    run_prefix = p0.package_manager(root)[1]
    (pkg / "mutagate.config.json").write_text(json.dumps({"timeBudgetSeconds": 2400}))
    # From here on repository code runs, as the study user; no git command runs as root again.
    subprocess.run(["chown", "-R", "study:study", str(dest)], check=True)
    nb = node_bin(dest, pkg)
    start = time.monotonic()
    res = {**row, "node": nb.split("/")[2], "tool": str(cli)}

    def left(cap: float) -> float:
        return max(5.0, min(cap, 3600 - (time.monotonic() - start)))

    marker = dest / ".study-installed"
    if not marker.exists():
        code, text, secs = sandbox.run(install, root, left(1500), home=HOME, net="packages",
                                       node_bin=nb, log_to=logs / "install.log")
        if code:  # often one native module whose prebuilt file is on a host the filter refuses
            res["install_scripts"] = "off, they failed"
            code, text, more = sandbox.run(p0.package_manager(root)[0], root, left(1500), home=HOME,
                                           net="packages", node_bin=nb,
                                           log_to=logs / "install-no-scripts.log")
            secs += more
        res["install_s"] = round(secs)
        if code != 0:
            return {**res, "outcome": "install-failed" if code else "timeout", "detail": text[-600:]}
        marker.touch()
    build = json.loads((dest / "package.json").read_text()).get("scripts", {}).get("build") \
        if (dest / "package.json").exists() else None
    for step in ("no-build", "build"):
        if step == "build":
            if not build:
                break
            code, text, secs = sandbox.run([*run_prefix, "build"], dest, left(1200), home=HOME,
                                           node_bin=nb, log_to=logs / "build.log")
            res |= {"build_s": round(secs), "build_exit": code}
        report_dir = HOME / "reports" / (slug + tag)
        shutil.rmtree(report_dir, ignore_errors=True)
        code, text, secs = sandbox.run(
            ["node", str(cli), "run", "--base", row["base"], "--no-ai", "--no-cache",
             "--max-mutants", "1000", "--out", str(report_dir)], pkg, left(3600), home=HOME,
            node_bin=nb, log_to=logs / f"mutagate-{step}.log")
        res |= {"mutagate_s": round(secs), "exit": code, "built": step == "build"}
        if code != 3:  # 3: the baseline failed or found no tests
            break
    report = report_dir / "mutagate-report.json"
    if code is None:
        return {**res, "outcome": "timeout"}
    if not report.exists():
        return {**res, "outcome": "baseline-failing" if code == 3 else "tool-error",
                "detail": text[-900:]}
    shutil.copytree(report_dir, logs / "report", dirs_exist_ok=True)
    rep = json.loads(report.read_text())
    counts: dict[str, int] = {}
    for m in rep["results"]:
        counts[m["status"]] = counts.get(m["status"], 0) + 1
    planted = sum(counts.values()) - counts.get("CompileError", 0)
    if not own_tests_ran(row["tests"], row["package"], rep):
        # Rule 7 needs passing tests. Mutagate looked with the wrong runner or config, so its
        # numbers say nothing about this pull request.
        return {**res, "counts": counts, "outcome": "tests-not-run",
                "detail": f"{rep['detectors']['uncollectedTests']}; {rep['uncollectedTests']}"[:900]}
    res |= {"counts": counts, "planted": planted,
            "outcome": "measured" if planted >= MIN_PLANTED else "little-logic",
            "total_s": round(time.monotonic() - start)}
    return res


def measure(out: Path, want: int, cli: Path, only: str | None, tag: str) -> None:
    name = out / "measured.jsonl"
    done = {r["repo"] for r in read_jsonl(name)}
    have = sum(r["outcome"] == "measured" for r in read_jsonl(name))
    for row in read_jsonl(out / "checked.jsonl"):
        if row["outcome"] != "eligible" or (row["repo"] != only if only else row["repo"] in done):
            continue
        if have >= want and not only:
            break
        row = {k: v for k, v in row.items() if k != "outcome"}
        try:
            res = measure_one(out, row, cli, tag)
        except p0.Outcome as o:
            res = {**row, "outcome": o.outcome, "detail": o.detail}
        append(name, {**res, "run": tag or "first"})
        have += res["outcome"] == "measured"
        print(json.dumps({k: res.get(k) for k in ("repo", "pr", "outcome", "counts", "total_s", "detail")}), flush=True)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("step", choices=["frame", "search", "check", "measure"])
    ap.add_argument("--want", type=int, default=5, help="search: marked repositories; measure: results")
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--limit", type=int, default=1000)
    ap.add_argument("--cli", type=Path, default=Path("/opt/mutagate/node_modules/mutagate-cli/dist/main.js"))
    ap.add_argument("--only", help="measure: this repository again")
    ap.add_argument("--tag", default="", help="measure: suffix for a repeated run")
    a = ap.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)
    if a.out.resolve().is_relative_to(Path(__file__).resolve().parents[2]):
        sys.exit("--out is inside the public repository; protocol section 7 keeps results out of it")
    if a.step == "frame":
        frame(a.out)
    elif a.step == "search":
        search(a.out, a.want)
    elif a.step == "check":
        check(a.out, a.jobs, a.limit)
    else:
        measure(a.out, a.want, a.cli, a.only, a.tag)
    return 0


if __name__ == "__main__":
    sys.exit(main())
