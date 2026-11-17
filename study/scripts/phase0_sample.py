#!/usr/bin/env python3
"""Phase 0 sampling (study/protocol.md sections 2, 3 steps 1-2, and 6).

Reads the AIDev-pop `pull_request` and `repository` tables (Parquet), keeps merged pull
requests in JavaScript or TypeScript repositories, sorts by (repo_url, number), shuffles with
the fixed seed and writes the candidate list. Also writes study/data/MANIFEST.md with file
hashes so the input is pinned.

Column names are checked up front. If the downloaded tables use different names, the script
stops and prints the columns it found instead of guessing.

Usage:
  python3 -I study/scripts/phase0_sample.py \
      --pull-request PATH/pull_request.parquet \
      --repository PATH/repository.parquet \
      --revision <huggingface commit hash> \
      --out study/data/phase0-candidates.csv
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import random
import sys
from pathlib import Path

import pyarrow.dataset as ds

SEED = 20261117
LANGUAGES = {"JavaScript", "TypeScript"}  # Java deferred, see protocol change log.

PR_REQUIRED = ["id", "number", "repo_url", "repo_id", "merged_at", "agent", "html_url"]
REPO_ID_CANDIDATES = ["id", "repo_id"]
REPO_LANG_CANDIDATES = ["language", "primary_language"]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def files_of(path: Path) -> list[Path]:
    return sorted(path.rglob("*.parquet")) if path.is_dir() else [path]


def pick(columns: list[str], candidates: list[str], table: str) -> str:
    for name in candidates:
        if name in columns:
            return name
    sys.exit(
        f"error: table '{table}' has none of the columns {candidates}.\n"
        f"Columns found: {sorted(columns)}\n"
        "Fix: update the candidate lists in phase0_sample.py and note it in the protocol change log."
    )


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pull-request", type=Path, required=True)
    ap.add_argument("--repository", type=Path, required=True)
    ap.add_argument("--revision", required=True, help="Hugging Face dataset commit hash")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--manifest", type=Path, default=Path("study/data/MANIFEST.md"))
    ap.add_argument("--limit", type=int, default=1000,
                    help="write only the first N shuffled candidates (the stop rule needs at most 120)")
    args = ap.parse_args()

    pr_ds = ds.dataset([str(f) for f in files_of(args.pull_request)], format="parquet")
    repo_ds = ds.dataset([str(f) for f in files_of(args.repository)], format="parquet")
    pr_cols = pr_ds.schema.names
    missing = [c for c in PR_REQUIRED if c not in pr_cols]
    if missing:
        sys.exit(f"error: pull_request table lacks {missing}. Columns found: {sorted(pr_cols)}")
    repo_cols = repo_ds.schema.names
    repo_id_col = pick(repo_cols, REPO_ID_CANDIDATES, "repository")
    lang_col = pick(repo_cols, REPO_LANG_CANDIDATES, "repository")

    prs = pr_ds.to_table(columns=PR_REQUIRED).to_pylist()
    repos = repo_ds.to_table(columns=[repo_id_col, lang_col]).to_pylist()
    lang_by_repo = {r[repo_id_col]: r[lang_col] for r in repos}

    counts = {"total": len(prs), "not_merged": 0, "language_out_of_scope": 0, "no_repo_row": 0}
    eligible = []
    for pr in prs:
        if pr["merged_at"] is None:
            counts["not_merged"] += 1
            continue
        if pr["repo_id"] not in lang_by_repo:
            counts["no_repo_row"] += 1
            continue
        lang = lang_by_repo[pr["repo_id"]]
        if lang not in LANGUAGES:
            counts["language_out_of_scope"] += 1
            continue
        eligible.append({**pr, "language": lang})

    eligible.sort(key=lambda r: (r["repo_url"], int(r["number"])))
    random.Random(SEED).shuffle(eligible)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    fields = ["order", "repo_url", "number", "agent", "language", "html_url", "merged_at", "id"]
    with args.out.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        for i, r in enumerate(eligible[: args.limit], 1):
            w.writerow({k: (i if k == "order" else r[k]) for k in fields})

    today = dt.date.today().isoformat()
    args.manifest.parent.mkdir(parents=True, exist_ok=True)
    args.manifest.write_text(
        "# Study data manifest\n\n"
        "Raw files are not committed. `study/scripts/phase0_sample.py` reads them.\n\n"
        f"- Dataset: hao-li/AIDev (AIDev-pop subset), revision `{args.revision}`\n"
        "- Licence: CC-BY-4.0 (dataset card); source repositories keep their own licences\n"
        f"- Sampled on: {today}, seed {SEED}\n"
        + "".join(f"- `{f.name}`: sha256 `{sha256(f)}`\n"
                  for f in [*files_of(args.pull_request), *files_of(args.repository)])
        + f"- Candidates file keeps the first {min(args.limit, len(eligible))} of {len(eligible)} shuffled\n"
        f"- Repository id column `{repo_id_col}`, language column `{lang_col}`\n\n"
        "## Filter counts\n\n"
        + "".join(f"- {k}: {v}\n" for k, v in counts.items())
        + f"- eligible after steps 1-2: {len(eligible)}\n"
    )
    print(f"{len(eligible)} eligible of {counts['total']}; wrote {args.out} and {args.manifest}")
    for k, v in counts.items():
        print(f"  {k}: {v}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
