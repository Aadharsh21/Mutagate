#!/usr/bin/env python3
"""Phase 4 task 6: run the Mutagate CLI on one real agent pull request.

Reuses the Phase 0 setup (phase0_run.py): blobless clone, the pull request head, the base
(merge, squash or rebase), and a lockfile install with install scripts off. Then, for each
package folder that holds changed source, it runs `mutagate run --base <base> --no-ai` in that
folder with no network (`unshare -rn`), and records wall time, exit code, the terminal summary
and the JSON report.

Usage:
  python3 -I study/scripts/real_repo_run.py --repo-url https://github.com/o/r --pr 12 \
      [--cli packages/cli/dist/main.js] [--out study/data/phase4-runs] \
      [--results study/data/phase4-real-repos.csv] [--timeout-min 20]
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import phase0_run as p0  # noqa: E402  (the path insert above is what makes this import work)

FIELDS = ["repo", "pr", "package", "outcome", "exit", "seconds", "caught", "planted", "proven",
          "suspected", "ignored", "detail"]


def runner_package(repo: Path, rel: str) -> Path | None:
    """The folder a user would run Mutagate in: the nearest package.json above the changed
    file that depends on Vitest or Jest, else Phase 0's nearest package with a test script."""
    d = (repo / rel).parent
    while True:
        pj = d / "package.json"
        if pj.exists():
            try:
                data = json.loads(pj.read_text())
            except ValueError:
                data = {}
            deps = {**data.get("dependencies", {}), **data.get("devDependencies", {})}
            if "vitest" in deps or "jest" in deps:
                return d
        if d == repo:
            return p0.nearest_package(repo, rel)
        d = d.parent


def run_one(args: argparse.Namespace) -> list[dict[str, object]]:
    owner_repo = re.sub(r"^https://github\.com/", "", args.repo_url.rstrip("/")).removesuffix(".git")
    slug = owner_repo.replace("/", "__") + f"__{args.pr}"
    out_dir = args.out / slug
    out_dir.mkdir(parents=True, exist_ok=True)
    repo = (args.work / slug).resolve()
    if repo.exists():
        shutil.rmtree(repo)
    repo.parent.mkdir(parents=True, exist_ok=True)
    base_row: dict[str, object] = {"repo": owner_repo, "pr": args.pr}
    r = p0.run(["git", "clone", "--filter=blob:none", "--no-tags", "-q",
                f"https://github.com/{owner_repo}.git", str(repo)], repo.parent, 900, net=True)
    if r.returncode != 0:
        return [{**base_row, "outcome": "clone-failed", "detail": r.stdout[-300:]}]
    r = p0.run(["git", "fetch", "-q", "origin", f"refs/pull/{args.pr}/head:refs/mutagate/pr"],
               repo, 600, net=True)
    if r.returncode != 0:
        return [{**base_row, "outcome": "pr-ref-missing", "detail": r.stdout[-300:]}]
    head = p0.git(["rev-parse", "refs/mutagate/pr"], repo).strip()
    base, _method = p0.find_base(repo, head)
    p0.git(["checkout", "-q", "--detach", head], repo)
    diff = p0.git(["diff", "--unified=0", "--no-color", "--find-renames", base, head], repo)
    ranges = {f: rs for f, rs in p0.parse_added_ranges(diff).items()
              if Path(f).suffix in p0.SOURCE_EXT and not p0.is_test_or_skipped(f)
              and (repo / f).exists()}
    pkgs = sorted({pkg for f in ranges if (pkg := runner_package(repo, f)) is not None})
    if not pkgs:
        return [{**base_row, "outcome": "no-test-suite"}]

    rows: list[dict[str, object]] = []
    installed: dict[Path, str] = {}
    cli = args.cli.resolve()
    for pkg in pkgs:
        rel = os.path.relpath(pkg, repo)
        row: dict[str, object] = {**base_row, "package": rel}
        rows.append(row)
        root = p0.install_root(repo, pkg)
        try:
            install, _prefix = p0.package_manager(root)
        except p0.Outcome as o:
            row.update(outcome=o.outcome, detail=o.detail[-300:])
            continue
        if root not in installed:
            ir = p0.run(install, root, 1200, net=True,
                        log_to=out_dir / f"install-{rel.replace('/', '_')}.log")
            installed[root] = "ok" if ir.returncode == 0 else ir.stdout[-300:]
        if installed[root] != "ok":
            row.update(outcome="install-failed", detail=installed[root])
            continue
        report_dir = out_dir / rel.replace("/", "_")
        t0 = time.monotonic()
        try:
            mr = p0.run(["node", str(cli), "run", "--base", base, "--no-ai", "--out", str(report_dir)],
                        pkg, args.timeout_min * 60, net=False,
                        log_to=out_dir / f"mutagate-{rel.replace('/', '_')}.log")
        except subprocess.TimeoutExpired:
            row.update(outcome="timeout", seconds=round(time.monotonic() - t0, 1))
            continue
        row.update(exit=mr.returncode, seconds=round(time.monotonic() - t0, 1))
        report_file = report_dir / "mutagate-report.json"
        if not report_file.exists():
            row.update(outcome="no-report", detail=mr.stdout[-400:])
            continue
        rep = json.loads(report_file.read_text())
        statuses = [x["status"] for x in rep.get("results", [])]
        scored = [s for s in statuses if s in ("Killed", "Survived", "Timeout", "NoCoverage")]
        row.update(outcome="ran", caught=sum(s in ("Killed", "Timeout") for s in scored),
                   planted=len(scored), ignored=statuses.count("Ignored"),
                   proven=sum(g.get("kind") == "proven" for g in rep.get("gaps", [])),
                   suspected=sum(g.get("kind") == "suspected" for g in rep.get("gaps", [])),
                   detail=mr.stdout.strip().splitlines()[-1][-300:] if mr.stdout.strip() else "")
    if not args.keep_work:
        shutil.rmtree(repo, ignore_errors=True)
    return rows


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo-url", required=True)
    ap.add_argument("--pr", type=int, required=True)
    ap.add_argument("--cli", type=Path, default=Path("packages/cli/dist/main.js"))
    ap.add_argument("--work", type=Path, default=Path(tempfile.gettempdir()) / "mutagate-phase4-work")
    ap.add_argument("--out", type=Path, default=Path("study/data/phase4-runs"))
    ap.add_argument("--results", type=Path, default=Path("study/data/phase4-real-repos.csv"))
    ap.add_argument("--timeout-min", type=float, default=20)
    ap.add_argument("--keep-work", action="store_true")
    args = ap.parse_args()
    try:
        rows = run_one(args)
    except Exception as e:  # noqa: BLE001 - recorded as data, never swallowed silently
        rows = [{"repo": args.repo_url, "pr": args.pr, "outcome": "script-error",
                 "detail": f"{type(e).__name__}: {e}"[-300:]}]
    new = not args.results.exists()
    args.results.parent.mkdir(parents=True, exist_ok=True)
    with args.results.open("a", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS, extrasaction="ignore")
        if new:
            w.writeheader()
        for row in rows:
            w.writerow(row)
            print(json.dumps(row))
    return 0


if __name__ == "__main__":
    sys.exit(main())
