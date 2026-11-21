#!/usr/bin/env python3
"""Phase 0: measure one agent pull request with StrykerJS (study/protocol.md sections 3-4).

For one (repository, pull request) it:
  1. clones the repository (blobless) and fetches refs/pull/<n>/head;
  2. finds the base (handles merge-commit, squash and rebase merges) and the changed lines;
  3. applies eligibility steps 3-6 and records the first failing step;
  4. installs dependencies with the lockfile and install scripts disabled (network on);
  5. runs the test suite twice with no network (baseline);
  6. runs StrykerJS on the changed line ranges with no network;
  7. writes summary.json and mutants.json under --out/<slug>/ and appends one row to
     --attempts.

Pull request code is untrusted. Everything that executes it (tests, Stryker) runs inside
`unshare -rn`, a fresh network namespace with no interfaces, so it cannot reach the network.
Dependency installation needs the network and runs with --ignore-scripts so no repository
code runs while the network is available.

Usage:
  python3 -I study/scripts/phase0_run.py --repo-url https://github.com/o/r --pr 123 \
      [--agent "Claude Code"] [--work study/work] [--out study/data/runs] \
      [--attempts study/data/phase0-attempts.csv] [--budget-min 60]
"""

from __future__ import annotations

import argparse
import errno
import csv
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path

STRYKER_VERSION = "10.1.1"
MAX_CHANGED_LINES = 400
SOURCE_EXT = {".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"}
TEST_DIRS = {"test", "tests", "__tests__", "spec", "e2e", "__mocks__", "fixtures", "__fixtures__"}
TEST_NAME = re.compile(r"\.(test|spec)\.[^/]+$")
SKIP_PARTS = {"dist", "build", "vendor", "node_modules", "coverage", "out", ".next"}
DEFAULT_NPM_TEST = 'echo "Error: no test specified" && exit 1'
NETLESS = Path(__file__).resolve().parent / "netless.py"
HUNK = re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@")


class Outcome(Exception):
    """A recorded, expected end state for a pull request (not a crash)."""

    def __init__(self, outcome: str, detail: str = "") -> None:
        super().__init__(f"{outcome}: {detail}")
        self.outcome = outcome
        self.detail = detail


@dataclass
class Budget:
    seconds: float
    start: float = field(default_factory=time.monotonic)

    def left(self) -> float:
        return self.seconds - (time.monotonic() - self.start)

    def need(self, what: str) -> float:
        left = self.left()
        if left <= 5:
            raise Outcome("timeout", f"budget exhausted before {what}")
        return left


def log(msg: str) -> None:
    print(f"[phase0 {time.strftime('%H:%M:%S')}] {msg}", file=sys.stderr, flush=True)


def run(cmd: list[str], cwd: Path, timeout: float, *, net: bool, env: dict[str, str] | None = None,
        log_to: Path | None = None) -> subprocess.CompletedProcess[str]:
    """Run a command; kill its whole process group on timeout. net=False isolates the network."""
    full = cmd if net else ["unshare", "-rn", sys.executable, "-I", str(NETLESS), *cmd]
    e = {**os.environ, "CI": "true", "FORCE_COLOR": "0", "NO_COLOR": "1",
         "COREPACK_ENABLE_DOWNLOAD_PROMPT": "0",
         # Fetch Yarn 2+ from the npm registry (@yarnpkg/cli-dist) instead of repo.yarnpkg.com.
         "COREPACK_NPM_REGISTRY": "https://registry.npmjs.org", "HUSKY": "0", **(env or {})}
    if not net:
        for k in ("HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy"):
            e.pop(k, None)
    log(f"$ {' '.join(cmd)}  (cwd={cwd}, net={'on' if net else 'off'}, timeout={int(timeout)}s)")
    p = subprocess.Popen(full, cwd=cwd, env=e, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                         text=True, start_new_session=True)
    try:
        out, _ = p.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        os.killpg(p.pid, signal.SIGKILL)
        out, _ = p.communicate()
        if log_to:
            log_to.write_text(out or "")
        raise
    if log_to:
        log_to.write_text(out or "")
    return subprocess.CompletedProcess(full, p.returncode, out or "", "")


def git(args: list[str], cwd: Path, timeout: float = 600) -> str:
    r = run(["git", "-c", "core.quotePath=false", *args], cwd, timeout, net=True)
    if r.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed ({r.returncode}): {r.stdout[-2000:]}")
    return r.stdout


def is_test_or_skipped(path: str) -> bool:
    parts = path.split("/")
    if any(p in TEST_DIRS for p in parts[:-1]) or any(p in SKIP_PARTS for p in parts[:-1]):
        return True
    name = parts[-1]
    return bool(TEST_NAME.search(name)) or name.endswith(".d.ts") or name.endswith(".min.js")


def parse_added_ranges(diff: str) -> dict[str, list[tuple[int, int]]]:
    """Map file -> [(start, end)] of lines on the new side. Pure deletions are dropped."""
    ranges: dict[str, list[tuple[int, int]]] = {}
    current: str | None = None
    for line in diff.splitlines():
        if line.startswith("diff --git "):
            current = None
        elif line.startswith("+++ "):
            target = line[4:].rstrip("\t")
            current = None if target == "/dev/null" else target.removeprefix("b/")
        elif line.startswith("@@") and current is not None:
            m = HUNK.match(line)
            if not m:
                continue
            start, count = int(m.group(1)), int(m.group(2) or "1")
            if count > 0:
                ranges.setdefault(current, []).append((start, start + count - 1))
    return ranges


def find_base(repo: Path, head: str) -> tuple[str, str]:
    """Return (base_sha, method). See protocol section 4."""
    default = git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], repo).strip()
    ancestor = run(["git", "merge-base", "--is-ancestor", head, default], repo, 120, net=True)
    if ancestor.returncode == 0:
        # Merged with a merge commit: find the merge whose second parent is the head.
        merges = git(["rev-list", "--merges", "--ancestry-path", "--reverse", "--parents",
                      f"{head}..{default}"], repo).split("\n")
        for row in merges:
            shas = row.split()
            if len(shas) >= 3 and shas[2] == head:
                base = git(["merge-base", f"{shas[0]}^1", head], repo).strip()
                return base, "merge-commit"
        raise Outcome("base-not-found", "head is on the default branch but no merge commit has it as second parent")
    mb = run(["git", "merge-base", head, default], repo, 600, net=True)
    if mb.returncode == 1 and not mb.stdout.strip():
        # git merge-base exits 1 when the histories share no commit, e.g. the default branch
        # was rewritten after the pull request. Protocol section 4 calls that base-not-found.
        raise Outcome("base-not-found", f"head shares no commit with {default}")
    if mb.returncode != 0:
        raise RuntimeError(f"git merge-base {head} {default} failed ({mb.returncode}): {mb.stdout[-2000:]}")
    return mb.stdout.strip(), "merge-base"


def nearest_package(repo: Path, rel: str) -> Path | None:
    d = (repo / rel).parent
    while True:
        pj = d / "package.json"
        if pj.exists():
            try:
                scripts = json.loads(pj.read_text()).get("scripts", {})
            except json.JSONDecodeError:
                scripts = {}
            test = scripts.get("test")
            if test and test.strip() != DEFAULT_NPM_TEST:
                return d
        if d == repo:
            return None
        d = d.parent


LOCKFILES = ("pnpm-lock.yaml", "yarn.lock", "package-lock.json", "npm-shrinkwrap.json",
             "bun.lock", "bun.lockb")


def install_root(repo: Path, pkg: Path) -> Path:
    """Directory to install dependencies from: the nearest lockfile at or above the package,
    never above the repository; the package itself when there is no lockfile."""
    d = pkg
    while True:
        if any((d / lf).exists() for lf in LOCKFILES):
            return d
        if d == repo:
            return pkg
        d = d.parent


# pnpm major that writes each lockfile version (pnpm.io docs: 7 -> 5.4, 8 -> 6.0, 9 and 10 -> 9.0).
# Used only when package.json does not pin a version through `packageManager`; Corepack's own
# default is the newest pnpm, which refuses old lockfiles and ignores the package.json "pnpm" field.
PNPM_FOR_LOCKFILE = (("5.4", "7.33.7"), ("5.", "6.35.1"), ("6.", "8.15.9"), ("9.", "10.28.0"))


def pnpm_cmd(root: Path) -> list[str]:
    """Corepack invocation for the pnpm version this repository was locked with."""
    try:
        pm = json.loads((root / "package.json").read_text()).get("packageManager", "")
    except (OSError, json.JSONDecodeError):
        pm = ""
    if isinstance(pm, str) and pm.startswith("pnpm@"):
        return ["corepack", "pnpm"]  # Corepack honours the pinned version itself
    try:
        head = (root / "pnpm-lock.yaml").read_text()[:200]
    except OSError:
        head = ""
    m = re.search(r"lockfileVersion:\s*'?([0-9.]+)", head)
    if m:
        for prefix, version in PNPM_FOR_LOCKFILE:
            if m.group(1).startswith(prefix):
                return ["corepack", f"pnpm@{version}"]
    return ["corepack", "pnpm"]


def bun_path() -> str:
    return shutil.which("bun") or str(Path.home() / ".bun/bin/bun")


def package_manager(repo: Path) -> tuple[list[str], list[str]]:
    """(install command, run-script prefix) for the repo's lockfile."""
    if (repo / "pnpm-lock.yaml").exists():
        pnpm = pnpm_cmd(repo)
        return ([*pnpm, "install", "--frozen-lockfile", "--ignore-scripts"], [*pnpm, "run"])
    if (repo / "yarn.lock").exists():
        if (repo / ".yarnrc.yml").exists():
            return (["corepack", "yarn", "install", "--immutable", "--mode=skip-build"],
                    ["corepack", "yarn", "run"])
        return (["corepack", "yarn", "install", "--frozen-lockfile", "--ignore-scripts"],
                ["corepack", "yarn", "run"])
    if (repo / "bun.lockb").exists() or (repo / "bun.lock").exists():
        bun = bun_path()
        return ([bun, "install", "--frozen-lockfile", "--ignore-scripts"], [bun, "run"])
    if (repo / "package-lock.json").exists() or (repo / "npm-shrinkwrap.json").exists():
        return (["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"], ["npm", "run"])
    return (["npm", "install", "--ignore-scripts", "--no-audit", "--no-fund"], ["npm", "run"])


def detect_runner(pkg: Path, repo: Path) -> str:
    deps: dict[str, str] = {}
    for d in {pkg, repo}:
        pj = d / "package.json"
        if pj.exists():
            data = json.loads(pj.read_text())
            for key in ("dependencies", "devDependencies"):
                deps.update(data.get(key, {}))
    test_script = json.loads((pkg / "package.json").read_text())["scripts"]["test"]
    for runner in ("vitest", "jest", "mocha"):
        if runner in deps and runner in test_script:
            return runner
    return "command"


def baseline_outcome(baseline: list[dict[str, object]]) -> str | None:
    """Protocol section 4: None when every baseline run passed, else the reason not to analyze.

    A run that hit its time limit says nothing about pass or fail, and a suite that slow cannot
    be mutated inside the 60-minute budget, so any timeout is the protocol's `timeout` outcome,
    never `baseline-failing`.
    """
    if any(b["exit"] == "timeout" for b in baseline):
        return "timeout"
    passes = [b["exit"] == 0 for b in baseline]
    if not any(passes):
        return "baseline-failing"
    if not all(passes):
        return "baseline-flaky"
    return None


def stryker_config(pkg: Path, repo: Path, ranges: dict[str, list[tuple[int, int]]], runner: str,
                   run_prefix: list[str]) -> dict[str, object]:
    mutate = []
    for rel, rs in sorted(ranges.items()):
        rel_pkg = os.path.relpath(repo / rel, pkg)
        mutate += [f"{rel_pkg}:{a}-{b}" for a, b in rs]
    cfg: dict[str, object] = {
        "$schema": "./node_modules/@stryker-mutator/core/schema/stryker-schema.json",
        "mutate": mutate,
        "testRunner": runner,
        "inPlace": True,
        "concurrency": 2,
        "reporters": ["json", "clear-text"],
        "jsonReporter": {"fileName": "reports/mutagate-phase0/mutation.json"},
        # Outside the checkout: in-place mode keeps a source backup here, and test runners that
        # scan the package (Jest) would otherwise pick up the backup's test files as well.
        "tempDirName": tempfile.mkdtemp(prefix="mutagate-stryker-"),
        "cleanTempDir": "always",
        "disableTypeChecks": True,
        "logLevel": "info",
    }
    if runner == "command":
        cfg["commandRunner"] = {"command": " ".join([*run_prefix, "test"])}
    else:
        # Under pnpm, Stryker's default plugin glob resolves from core's own folder in the
        # store and finds no runner. Point it at the runner installed for this package.
        plugin = (pkg / "node_modules" / "@stryker-mutator" / f"{runner}-runner").resolve()
        cfg["plugins"] = [str(plugin / "dist" / "src" / "index.js")]
    return cfg


def stryker_add_cmd(repo: Path, pkg: Path, pkgs: list[str]) -> list[str]:
    """Command that adds the Stryker packages with the repository's package manager, never
    running install scripts (Yarn 2+: --mode=skip-build, the equivalent of --ignore-scripts)."""
    if (repo / "pnpm-lock.yaml").exists():
        pnpm = pnpm_cmd(repo)
        cmd = [*pnpm, "add", "-D", "--ignore-scripts", *pkgs]
        if pkg == repo and (repo / "pnpm-workspace.yaml").exists():
            cmd.insert(len(pnpm) + 1, "-w")
        return cmd
    if (repo / "yarn.lock").exists():
        if (repo / ".yarnrc.yml").exists():
            return ["corepack", "yarn", "add", "-D", "--mode=skip-build", *pkgs]
        return ["corepack", "yarn", "add", "-D", "--ignore-scripts", *pkgs]
    if (repo / "bun.lockb").exists() or (repo / "bun.lock").exists():
        return [bun_path(), "add", "-d", "--ignore-scripts", *pkgs]
    return ["npm", "install", "--no-save", "--ignore-scripts", "--no-audit", "--no-fund", *pkgs]


def add_stryker(repo: Path, pkg: Path, runner: str) -> None:
    pkgs = [f"@stryker-mutator/core@{STRYKER_VERSION}"]
    if runner != "command":
        pkgs.append(f"@stryker-mutator/{runner}-runner@{STRYKER_VERSION}")
    r = run(stryker_add_cmd(repo, pkg, pkgs), pkg, 900, net=True)
    if r.returncode != 0:
        raise Outcome("stryker-install-failed", r.stdout[-1500:])


def measure(args: argparse.Namespace) -> dict[str, object]:
    budget = Budget(args.budget_min * 60)
    owner_repo = re.sub(r"^https://github\.com/", "", args.repo_url.rstrip("/")).removesuffix(".git")
    slug = owner_repo.replace("/", "__") + f"__{args.pr}"
    out_dir = args.out / slug
    out_dir.mkdir(parents=True, exist_ok=True)
    repo = (args.work / slug).resolve()
    summary: dict[str, object] = {"repo": owner_repo, "pr": args.pr, "agent": args.agent,
                                  "stryker": STRYKER_VERSION}

    if repo.exists():
        shutil.rmtree(repo)
    repo.parent.mkdir(parents=True, exist_ok=True)
    r = run(["git", "clone", "--filter=blob:none", "--no-tags", "-q",
             f"https://github.com/{owner_repo}.git", str(repo)], repo.parent, 900, net=True)
    if r.returncode != 0:
        if "No space left on device" in r.stdout:
            raise Outcome("disk-full", "clone ran out of disk: " + r.stdout[-400:])
        raise Outcome("clone-failed", r.stdout[-500:])
    r = run(["git", "fetch", "-q", "origin", f"refs/pull/{args.pr}/head:refs/mutagate/pr"],
            repo, 600, net=True)
    if r.returncode != 0:
        raise Outcome("pr-ref-missing", r.stdout[-500:])
    head = git(["rev-parse", "refs/mutagate/pr"], repo).strip()
    base, method = find_base(repo, head)
    summary.update(head=head, base=base, base_method=method)
    git(["checkout", "-q", "--detach", head], repo)

    diff = git(["diff", "--unified=0", "--no-color", "--find-renames", base, head], repo)
    (out_dir / "pr.diff").write_text(diff)
    all_ranges = parse_added_ranges(diff)
    ranges = {f: rs for f, rs in all_ranges.items()
              if Path(f).suffix in SOURCE_EXT and not is_test_or_skipped(f) and (repo / f).exists()}
    changed = sum(b - a + 1 for rs in ranges.values() for a, b in rs)
    summary.update(changed_files=sorted(ranges), changed_source_lines=changed)
    if not ranges:
        raise Outcome("no-source-change", f"{len(all_ranges)} files changed, none JS/TS non-test source")
    if changed > MAX_CHANGED_LINES:
        raise Outcome("too-large", f"{changed} changed source lines > {MAX_CHANGED_LINES}")

    by_pkg: dict[Path, dict[str, list[tuple[int, int]]]] = {}
    for f, rs in ranges.items():
        pkg = nearest_package(repo, f)
        if pkg is None:
            continue
        by_pkg.setdefault(pkg, {})[f] = rs
    if not by_pkg:
        raise Outcome("no-test-suite", "no package.json with a real test script above the changed files")
    summary["packages"] = [os.path.relpath(p, repo) for p in by_pkg]

    mutants: list[dict[str, object]] = []
    pkg_results = []
    installed: dict[Path, str] = {}  # install root -> "ok" or failure detail
    for pkg, pranges in by_pkg.items():
        rel = os.path.relpath(pkg, repo)
        root = install_root(repo, pkg)
        entry: dict[str, object] = {"package": rel, "install_root": os.path.relpath(root, repo)}
        pkg_results.append(entry)
        try:
            install, run_prefix = package_manager(root)
        except Outcome as o:
            entry.update(outcome=o.outcome, detail=o.detail)
            continue
        if root not in installed:
            log_name = f"install-{os.path.relpath(root, repo).replace('/', '_')}.log"
            r = run(install, root, budget.need("install"), net=True, log_to=out_dir / log_name)
            installed[root] = "ok" if r.returncode == 0 else r.stdout[-1500:]
        if installed[root] != "ok":
            entry.update(outcome="install-failed", detail=installed[root])
            continue
        baseline = []
        for i in (1, 2):
            t0 = time.monotonic()
            try:
                br = run([*run_prefix, "test"], pkg, min(budget.need("baseline"), 900), net=False,
                         log_to=out_dir / f"baseline-{rel.replace('/', '_')}-{i}.log")
                baseline.append({"exit": br.returncode, "seconds": round(time.monotonic() - t0, 1)})
            except subprocess.TimeoutExpired:
                baseline.append({"exit": "timeout", "seconds": round(time.monotonic() - t0, 1)})
        entry["baseline"] = baseline
        verdict = baseline_outcome(baseline)
        if verdict:
            entry["outcome"] = verdict
            continue

        runner = detect_runner(pkg, root)
        try:
            add_stryker(root, pkg, runner)
        except Outcome:
            if runner == "command":
                raise
            runner = "command"
            add_stryker(root, pkg, runner)
        entry["runner"] = runner
        cfg_path = pkg / "stryker.mutagate-phase0.json"
        report = pkg / "reports/mutagate-phase0/mutation.json"
        for attempt_runner in dict.fromkeys([runner, "command"]):
            cfg = stryker_config(pkg, repo, pranges, attempt_runner, run_prefix)
            cfg_path.write_text(json.dumps(cfg, indent=2))
            (out_dir / f"stryker-config-{rel.replace('/', '_')}.json").write_text(json.dumps(cfg, indent=2))
            report.unlink(missing_ok=True)
            t0 = time.monotonic()
            try:
                sr = run(["node", "node_modules/@stryker-mutator/core/bin/stryker.js", "run", cfg_path.name]
                         if (pkg / "node_modules/@stryker-mutator/core/bin/stryker.js").exists()
                         else ["npx", "--no-install", "stryker", "run", cfg_path.name],
                         pkg, budget.need("stryker"), net=False,
                         log_to=out_dir / f"stryker-{rel.replace('/', '_')}-{attempt_runner}.log")
            except subprocess.TimeoutExpired:
                entry["outcome"] = "timeout"
                break
            entry.update(runner=attempt_runner, stryker_exit=sr.returncode,
                         stryker_seconds=round(time.monotonic() - t0, 1))
            if sr.returncode == 0 and report.exists():
                entry["outcome"] = "analyzed"
                break
            if attempt_runner == "command":
                entry["outcome"] = "stryker-failed"
        if entry.get("outcome") != "analyzed":
            continue
        data = json.loads(report.read_text())
        shutil.copy(report, out_dir / f"mutation-{rel.replace('/', '_')}.json")
        for fname, fdata in data.get("files", {}).items():
            rel_repo = os.path.relpath(pkg / fname, repo)
            lines = {n for a, b in pranges.get(rel_repo, []) for n in range(a, b + 1)}
            src = fdata.get("source", "").splitlines()
            for m in fdata.get("mutants", []):
                loc = m["location"]
                if loc["start"]["line"] not in lines:
                    continue
                start, end = loc["start"], loc["end"]
                orig_line = src[start["line"] - 1] if start["line"] <= len(src) else ""
                # Exact mutated fragment (Stryker columns are 1-based); several mutants often share
                # a line and mutator, so the line alone cannot tell them apart when labelling.
                if start["line"] == end["line"]:
                    original = orig_line[start["column"] - 1:end["column"] - 1]
                else:
                    original = orig_line[start["column"] - 1:] + " ..."
                mutants.append({"file": rel_repo, "line": start["line"], "column": start["column"],
                                "mutator": m["mutatorName"], "original": original,
                                "replacement": m.get("replacement"), "status": m["status"],
                                "original_line": orig_line.strip(), "package": rel})

    summary["package_results"] = pkg_results
    totals: dict[str, int] = {}
    for m in mutants:
        totals[str(m["status"])] = totals.get(str(m["status"]), 0) + 1
    summary["totals"] = totals
    detected = totals.get("Killed", 0) + totals.get("Timeout", 0)
    undetected = totals.get("Survived", 0) + totals.get("NoCoverage", 0)
    summary["score"] = round(detected / (detected + undetected), 4) if detected + undetected else None
    (out_dir / "mutants.json").write_text(json.dumps(mutants, indent=2))
    outcomes = [str(p.get("outcome")) for p in pkg_results]
    if "analyzed" in outcomes:
        summary["outcome"] = "analyzed"
    else:
        summary["outcome"] = outcomes[0] if outcomes else "no-test-suite"
    return summary


def error_outcome(e: BaseException) -> str:
    """Outcome for an unexpected error. A full disk is a property of the study workspace, not of
    the repository or the runner, so it gets its own outcome and is reported with the other
    environment-caused failures."""
    if (isinstance(e, OSError) and e.errno == errno.ENOSPC) or "No space left on device" in str(e):
        return "disk-full"
    return "runner-error"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo-url", required=True)
    ap.add_argument("--pr", type=int, required=True)
    ap.add_argument("--agent", default="")
    ap.add_argument("--work", type=Path, default=Path(tempfile.gettempdir()) / "mutagate-phase0-work",
                    help="checkouts go outside this repo so its own configs cannot leak into them")
    ap.add_argument("--out", type=Path, default=Path("study/data/runs"))
    ap.add_argument("--attempts", type=Path, default=Path("study/data/phase0-attempts.csv"))
    ap.add_argument("--budget-min", type=float, default=60)
    ap.add_argument("--keep-work", action="store_true", help="keep the checkout for hand review")
    args = ap.parse_args()

    owner_repo = re.sub(r"^https://github\.com/", "", args.repo_url.rstrip("/")).removesuffix(".git")
    t0 = time.monotonic()
    try:
        summary = measure(args)
    except Outcome as o:
        summary = {"repo": owner_repo, "pr": args.pr, "agent": args.agent,
                   "outcome": o.outcome, "detail": o.detail[-1500:]}
    except subprocess.TimeoutExpired as e:
        summary = {"repo": owner_repo, "pr": args.pr, "agent": args.agent,
                   "outcome": "timeout", "detail": str(e.cmd)[:300]}
    except Exception as e:  # noqa: BLE001 - recorded as data, never swallowed silently
        summary = {"repo": owner_repo, "pr": args.pr, "agent": args.agent,
                   "outcome": error_outcome(e), "detail": f"{type(e).__name__}: {e}"[-1500:]}
    summary["wall_seconds"] = round(time.monotonic() - t0, 1)

    slug = re.sub(r"^https://github\.com/", "", args.repo_url.rstrip("/")).removesuffix(".git")
    slug = slug.replace("/", "__") + f"__{args.pr}"
    # Free the checkout before writing results: a run that filled the disk must still be recorded.
    if not args.keep_work:
        shutil.rmtree(args.work / slug, ignore_errors=True)
    (args.out / slug).mkdir(parents=True, exist_ok=True)
    (args.out / slug / "summary.json").write_text(json.dumps(summary, indent=2))

    new = not args.attempts.exists()
    args.attempts.parent.mkdir(parents=True, exist_ok=True)
    with args.attempts.open("a", newline="") as f:
        w = csv.writer(f)
        if new:
            w.writerow(["repo", "pr", "agent", "outcome", "changed_source_lines", "totals", "score",
                        "wall_seconds", "detail"])
        w.writerow([summary.get("repo"), args.pr, args.agent, summary["outcome"],
                    summary.get("changed_source_lines", ""), json.dumps(summary.get("totals", {})),
                    summary.get("score", ""), summary["wall_seconds"],
                    str(summary.get("detail", ""))[:300].replace("\n", " ")])
    print(json.dumps({k: summary.get(k) for k in ("repo", "pr", "outcome", "totals", "score", "wall_seconds")}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
