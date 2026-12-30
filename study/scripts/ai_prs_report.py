#!/usr/bin/env python3
"""The number that decides (study/ai-prs/protocol.md section 9.6), from the files ai_prs_run.py and
ai_prs_check.py wrote. Prints JSON.

Usage: python3 -I study/scripts/ai_prs_report.py --out /srv/full [--pilot 14]
"""

from __future__ import annotations

import argparse
import json
import random
from itertools import product
from pathlib import Path

DRAWS = 10_000
SEED = 20261230


def share(row: dict, elsewhere: int = 0) -> float:
    """Missed / (caught + missed). `elsewhere` misses were caught by the pull request's own tests in
    other packages, so they count as caught."""
    c = row["counts"]
    missed = c.get("Survived", 0) + c.get("NoCoverage", 0)
    total = missed + c.get("Killed", 0) + c.get("Timeout", 0)
    return (missed - elsewhere) / total


def pairs(measured: list[dict], elsewhere: dict[tuple[str, int], int]) -> list[dict]:
    """One row per project with both sides measured, in the order they were measured."""
    sides: dict[str, dict[str, dict]] = {}
    for r in measured:
        if r["outcome"] == "measured":
            sides.setdefault(r["repo"], {})[r["side"]] = r
    out = []
    for repo, s in sides.items():
        if len(s) == 2:
            a, h = (share(s[k], elsewhere.get((repo, s[k]["pr"]), 0)) for k in ("ai", "human"))
            out.append({"repo": repo, "ai": a, "human": h, "difference": a - h})
    return out


def interval(xs: list[float]) -> tuple[float, float]:
    """95% bootstrap percentile interval of the mean, drawing projects."""
    rng = random.Random(SEED)
    means = sorted(sum(rng.choices(xs, k=len(xs))) / len(xs) for _ in range(DRAWS))
    return means[int(0.025 * DRAWS)], means[int(0.975 * DRAWS) - 1]


def sign_flip(xs: list[float]) -> float:
    """Two-sided p: how often random signs give a mean at least this far from 0. Exact up to 2^16."""
    seen = abs(sum(xs)) - 1e-12
    if len(xs) <= 16:
        flips = [abs(sum(x * s for x, s in zip(xs, signs))) for signs in product((1, -1), repeat=len(xs))]
        return sum(f >= seen for f in flips) / len(flips)
    rng = random.Random(SEED)
    hits = sum(abs(sum(x * rng.choice((1, -1)) for x in xs)) >= seen for _ in range(DRAWS))
    return (hits + 1) / (DRAWS + 1)


def summary(rows: list[dict]) -> dict:
    d = [r["difference"] for r in rows]
    if len(d) < 2:
        return {"projects": len(d)}
    lo, hi = interval(d)
    return {"projects": len(d), "ai_mean": sum(r["ai"] for r in rows) / len(d),
            "human_mean": sum(r["human"] for r in rows) / len(d), "difference": sum(d) / len(d),
            "low": lo, "high": hi, "p": sign_flip(d), "a_difference_is_shown": lo > 0 or hi < 0}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--pilot", type=int, default=14, help="eligible projects that belong to the pilot")
    a = ap.parse_args()

    def rows(name: str) -> list[dict]:
        f = a.out / name
        return [json.loads(x) for x in f.read_text().splitlines()] if f.exists() else []

    caught = {(r["repo"], r["pr"], r["mutant"]) for r in rows("own.jsonl") if r.get("caught")}
    elsewhere: dict[tuple[str, int], int] = {}
    for repo, pr, _ in caught:
        elsewhere[repo, pr] = elsewhere.get((repo, pr), 0) + 1
    table = pairs(rows("measured.jsonl"), elsewhere)
    pilot = {r["repo"] for r in [r for r in rows("checked.jsonl") if r["outcome"] == "eligible"][:a.pilot]}
    print(json.dumps({"all": summary(table), "without_pilot": summary([r for r in table if r["repo"] not in pilot]),
                      "table": table}, indent=1))


if __name__ == "__main__":
    main()
