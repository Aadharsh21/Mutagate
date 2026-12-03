#!/usr/bin/env python3
"""Walk the shuffled Phase 0 candidates in order and apply the stop rule (protocol section 6).

Stops at 20 analyzed pull requests, 120 attempts, or 24 hours, whichever comes first. At most
two analyzed pull requests per repository; later candidates from a full repository are logged as
`repo-cap` without being run. Resumable: candidates already in the attempts file are skipped.
When done, writes study/data/phase0-survivors.csv with one unlabelled row per Survived or
NoCoverage mutant, ready for hand labelling (protocol section 5).

Usage:
  python3 -I study/scripts/phase0_batch.py [--candidates study/data/phase0-candidates.csv]
"""

from __future__ import annotations

import argparse
import csv
import json
import tempfile
import shutil
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
TARGET_ANALYZED, MAX_ATTEMPTS, MAX_HOURS, PER_REPO = 20, 120, 24, 2
PM_CACHES = [Path.home() / p for p in (".local/share/pnpm/store", ".cache/pnpm", ".cache/yarn", ".yarn/berry/cache", ".bun/install/cache")]
MIN_FREE_GB = 3  # pause rather than fill the disk: one checkout plus install can need several GB


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--candidates", type=Path, default=Path("study/data/phase0-candidates.csv"))
    ap.add_argument("--attempts", type=Path, default=Path("study/data/phase0-attempts.csv"))
    ap.add_argument("--runs", type=Path, default=Path("study/data/runs"))
    ap.add_argument("--survivors", type=Path, default=Path("study/data/phase0-survivors.csv"))
    ap.add_argument("--max-minutes", type=float, default=MAX_HOURS * 60,
                    help="stop this invocation after N minutes (resume later); the 24 h total still applies")
    args = ap.parse_args()

    done: dict[tuple[str, str], str] = {}
    used_before = 0.0  # compute seconds spent in earlier invocations
    if args.attempts.exists():
        with args.attempts.open() as f:
            for row in csv.DictReader(f):
                done[(row["repo"].removeprefix("https://github.com/"), row["pr"])] = row["outcome"]
                used_before += float(row["wall_seconds"] or 0)
    analyzed_per_repo: dict[str, int] = {}
    for (repo, _), outcome in done.items():
        if outcome == "analyzed":
            analyzed_per_repo[repo] = analyzed_per_repo.get(repo, 0) + 1

    start = time.monotonic()
    with args.candidates.open() as f:
        candidates = list(csv.DictReader(f))
    for c in candidates:
        repo = c["repo_url"].removeprefix("https://api.github.com/repos/").removeprefix("https://github.com/")
        analyzed = sum(analyzed_per_repo.values())
        if analyzed >= TARGET_ANALYZED:
            print(f"stop: {analyzed} analyzed")
            break
        attempted = sum(1 for o in done.values() if o != "repo-cap")
        if attempted >= MAX_ATTEMPTS:
            print(f"stop: {attempted} attempts")
            break
        elapsed_min = (time.monotonic() - start) / 60
        if used_before / 3600 + elapsed_min / 60 > MAX_HOURS:
            print(f"stop: {MAX_HOURS} h compute budget used")
            break
        if elapsed_min > args.max_minutes - 5:
            print("pause: this invocation's time is up; re-run to resume")
            break
        if (repo, c["number"]) in done:
            continue
        free_gb = shutil.disk_usage(tempfile.gettempdir()).free / 1e9
        if free_gb < MIN_FREE_GB + 5:
            # Package-manager caches grow with every repository; they are only caches.
            for cache in PM_CACHES:
                shutil.rmtree(cache, ignore_errors=True)
            free_gb = shutil.disk_usage(tempfile.gettempdir()).free / 1e9
            print(f"cleared package-manager caches, {free_gb:.1f} GB free", flush=True)
        if free_gb < MIN_FREE_GB:
            print(f"pause: only {free_gb:.1f} GB free in the temp folder; free space and re-run to resume")
            break
        if analyzed_per_repo.get(repo, 0) >= PER_REPO:
            with args.attempts.open("a", newline="") as af:
                csv.writer(af).writerow([repo, c["number"], c["agent"], "repo-cap", "", "{}", "", 0, ""])
            done[(repo, c["number"])] = "repo-cap"
            continue
        r = subprocess.run([sys.executable, "-I", str(HERE / "phase0_run.py"), "--repo-url",
                            f"https://github.com/{repo}", "--pr", c["number"], "--agent", c["agent"],
                            "--attempts", str(args.attempts), "--out", str(args.runs),
                            "--budget-min", str(min(60.0, args.max_minutes - elapsed_min - 2))],
                           capture_output=True, text=True)
        slug = repo.replace("/", "__") + f"__{c['number']}"
        (args.runs / slug).mkdir(parents=True, exist_ok=True)
        try:
            (args.runs / slug / "runner.log").write_text(r.stderr)
        except OSError as e:
            print(f"could not write runner.log for {slug}: {e}", flush=True)
        line = (r.stdout.strip().splitlines() or ["{}"])[-1]
        print(f"[{len(done) + 1}] {repo}#{c['number']}: {line}", flush=True)
        outcome = json.loads(line).get("outcome", "runner-crashed") if line.startswith("{") else "runner-crashed"
        done[(repo, c["number"])] = outcome
        if outcome == "analyzed":
            analyzed_per_repo[repo] = analyzed_per_repo.get(repo, 0) + 1

    with args.survivors.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["repo", "pr", "file", "line", "column", "mutator", "original", "replacement", "status",
                    "original_line", "label", "killable", "note"])
        for summary_path in sorted(args.runs.glob("*/summary.json")):
            s = json.loads(summary_path.read_text())
            if s.get("outcome") != "analyzed":
                continue
            for m in json.loads((summary_path.parent / "mutants.json").read_text()):
                if m["status"] in ("Survived", "NoCoverage"):
                    w.writerow([s["repo"], s["pr"], m["file"], m["line"], m.get("column", ""), m["mutator"],
                                m.get("original", ""), m["replacement"], m["status"], m["original_line"], "", "", ""])
    print(f"wrote {args.survivors}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
