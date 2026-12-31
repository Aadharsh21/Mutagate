#!/usr/bin/env python3
"""Turns work/results.jsonl into results.json and review.json, and prints the counts. Tests are chosen by protocol.md section 4.

false-alarms.json has the ids of proven bugs that one of the project's larger tests catches. They are left out of the draw."""
import collections, hashlib, json, os, statistics
HERE = os.path.dirname(os.path.abspath(__file__))
changes = json.load(open(f"{HERE}/changes.json")); order = [c["repo"] for c in changes]
rows = [json.loads(l) for l in open(f"{HERE}/work/results.jsonl")]
alarms = set(json.load(open(f"{HERE}/false-alarms.json"))) if os.path.exists(f"{HERE}/false-alarms.json") else set()
keep = "repo id file line module operator original replacement start end testbenches testbench outcome how lines steps cycles port distance cost ms notes test".split()
rows = sorted(({k: r[k] for k in keep if k in r} for r in rows), key=lambda r: (order.index(r["repo"]), r["file"], r["start"], r["id"]))
json.dump(rows, open(f"{HERE}/results.json", "w"), indent=1)

C = collections.Counter; kinds = ["caught", "hung", "does-not-compile", "proven", "harmless", "undecided"]
print("| Change | Planted | Caught | Hung | Did not compile | Missed | Proven | Harmless | Undecided | Test lines, median and longest |\n|" + "---|" * 10)
for name in [*order, "Total"]:
    part = [r for r in rows if name in (r["repo"], "Total")]; n = C(r["outcome"] for r in part)
    assert set(n) <= set(kinds), n
    L = [r["lines"] for r in part if r["outcome"] == "proven"]
    print(f"| {name} | {len(part)} | {n['caught']} | {n['hung']} | {n['does-not-compile']} | {n['proven'] + n['harmless'] + n['undecided']} | {n['proven']} | {n['harmless']} | {n['undecided']} | {f'{statistics.median(L):g}, {max(L)}' if L else '-'} |")

rank = lambda r: hashlib.sha1(("review2" + r["id"]).encode()).hexdigest()
piles = {o: sorted((r for r in rows if r["repo"] == o and r["outcome"] == "proven" and r["id"] not in alarms), key=rank) for o in order}
shown = [piles[o].pop(0) for o in order if piles[o]]
while len(shown) < 5 and any(piles.values()):
    for o in order:
        if piles[o] and len(shown) < 5: shown.append(piles[o].pop(0))
json.dump([{k: r[k] for k in ("repo", "id")} for r in shown], open(f"{HERE}/review.json", "w"), indent=1)
for r in shown: print(r["repo"], r["file"], r["line"], r["operator"], r["lines"])
