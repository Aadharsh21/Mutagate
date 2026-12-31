"""python3 export.py <set> [results.jsonl]   copies work/round2-<set>/results.jsonl into results/<set>.json, without machine paths or timings"""
import json, sys, os
here = os.path.dirname(os.path.abspath(__file__)); s = sys.argv[1]
keep = "design id file module line operator start end original replacement testbench outcome was how cycles steps lines test proof notes".split()
rows = [json.loads(l) for l in open(sys.argv[2] if len(sys.argv) > 2 else f"{here}/../work/round2-{s}/results.jsonl")]
order = {}
for r in rows: order.setdefault(r["design"], len(order))
rows.sort(key=lambda r: (r["design"], r["file"], r["start"], r["id"]))
out = []
for r in rows:
    r = {k: r[k] for k in keep if r.get(k) not in (None, [])}
    if "proof" in r: r["proof"] = r["proof"]["how"]
    if r["outcome"] != "undecided": r.pop("notes", None)
    out.append(r)
os.makedirs(f"{here}/results", exist_ok=True)
json.dump(out, open(f"{here}/results/{s}.json", "w"), indent=1); print(s, len(out))
