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
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
TARGET_ANALYZED, MAX_ATTEMPTS, MAX_HOURS, PER_REPO = 20, 120, 24, 2


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--candidates", type=Path, default=Path("study/data/phase0-candidates.csv"))
    ap.add_argument("--attempts", type=Path, default=Path("study/data/phase0-attempts.csv"))
    ap.add_argument("--runs", type=Path, default=Path("study/data/runs"))
    ap.add_argument("--survivors", type=Path, default=Path("study/data/phase0-survivors.csv"))
    args = ap.parse_args()

    done: dict[tuple[str, str], str] = {}
    if args.attempts.exists():
        with args.attempts.open() as f:
            for row in csv.DictReader(f):
                done[(row["repo"].removeprefix("https://github.com/"), row["pr"])] = row["outcome"]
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
        if len(done) >= MAX_ATTEMPTS:
            print(f"stop: {len(done)} attempts")
            break
        if time.monotonic() - start > MAX_HOURS * 3600:
            print("stop: compute budget")
            break
        if (repo, c["number"]) in done:
            continue
        if analyzed_per_repo.get(repo, 0) >= PER_REPO:
            with args.attempts.open("a", newline="") as af:
                csv.writer(af).writerow([repo, c["number"], c["agent"], "repo-cap", "", "{}", "", 0, ""])
            done[(repo, c["number"])] = "repo-cap"
            continue
        r = subprocess.run([sys.executable, "-I", str(HERE / "phase0_run.py"), "--repo-url",
                            f"https://github.com/{repo}", "--pr", c["number"], "--agent", c["agent"],
                            "--attempts", str(args.attempts), "--out", str(args.runs)],
                           capture_output=True, text=True)
        line = (r.stdout.strip().splitlines() or ["{}"])[-1]
        print(f"[{len(done) + 1}] {repo}#{c['number']}: {line}", flush=True)
        outcome = json.loads(line).get("outcome", "runner-crashed") if line.startswith("{") else "runner-crashed"
        done[(repo, c["number"])] = outcome
        if outcome == "analyzed":
            analyzed_per_repo[repo] = analyzed_per_repo.get(repo, 0) + 1

    with args.survivors.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["repo", "pr", "file", "line", "mutator", "replacement", "status", "original_line",
                    "label", "killable", "note"])
        for summary_path in sorted(args.runs.glob("*/summary.json")):
            s = json.loads(summary_path.read_text())
            if s.get("outcome") != "analyzed":
                continue
            for m in json.loads((summary_path.parent / "mutants.json").read_text()):
                if m["status"] in ("Survived", "NoCoverage"):
                    w.writerow([s["repo"], s["pr"], m["file"], m["line"], m["mutator"], m["replacement"],
                                m["status"], m["original_line"], "", "", ""])
    print(f"wrote {args.survivors}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
