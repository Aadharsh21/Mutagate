#!/usr/bin/env python3
"""Runs every proven test again from results.json. Shares no code with the engine.

  ./sandbox.sh work python3 -I $PWD/verify.py $PWD

For each test: 3 passes on the original, then exit code 1 with a FAIL line on the bug. Then the project's own
testbenches are run on the bug again, to see that none of them prints anything different from a miss.
"""
import collections, json, os, re, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
here, work = sys.argv[1], os.getcwd()
changes_at, results_at = sys.argv[2:4] if len(sys.argv) > 3 else (f"{here}/changes.json", f"{here}/results.json")
changes = {c["repo"]: c for c in json.load(open(changes_at))}
rows = [r for r in json.load(open(results_at)) if r["outcome"] == "proven"]

def sh(cmd, cwd, t=90):
    p = subprocess.run(cmd, cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=t)
    return p.returncode, p.stdout.decode("latin1")

def check(r):
    c = changes[r["repo"]]; root = f"{work}/{r['repo'].replace('/', '_')}/src"
    code = open(f"{root}/{r['file']}", encoding="utf8", newline="").read()
    # the engine counts in UTF-16 units
    u = code.encode("utf-16-le"); cut = lambda a, b: u[2 * a:2 * b].decode("utf-16-le")
    if cut(r["start"], r["end"]) != r["original"]: return r, "source differs"
    with tempfile.TemporaryDirectory() as w:
        os.mkdir(w + "/work")
        open(w + "/bug.v", "w", encoding="utf8", newline="").write(cut(0, r["start"]) + r["replacement"] + cut(r["end"], len(u) // 2))
        open(w + "/test.v", "w").write(r["test"])
        top = re.search(r"^module (\w+);", r["test"], re.M)[1]
        def run(t, tb, name, planted):
            files = [w + "/bug.v" if planted and f == r["file"] else f"{root}/{f}" for f in t["rtl"]]
            k, o = sh(["iverilog", "-g" + t["std"], *[f"-I{root}/{i}" for i in t["inc"]], "-s", name, "-o", "t.vvp", *files, *tb], w)
            return ("compile", o) if k else sh(["vvp", "-n", "t.vvp", "-none"], w)
        t = next(t for t in c["testbenches"] if r["file"] in t["rtl"])
        for _ in range(3):
            k, o = run(t, [w + "/test.v"], top, False)
            if k != 0 or "PASS" not in o.splitlines(): return r, f"original: {k} {o[:200]}"
        k, o = run(t, [w + "/test.v"], top, True)
        if k != 1 or not re.search(r"^FAIL: ", o, re.M): return r, f"bug: {k} {o[:200]}"
        for t in c["testbenches"]:
            if r["file"] not in t["rtl"]: continue
            tb = [f"{root}/{f}" for f in t["tb"]]
            clean = lambda o: [l for l in o.splitlines() if "$finish called" not in l and not l.startswith("VCD")]
            a, b = run(t, tb, t["tbtop"], False), run(t, tb, t["tbtop"], True)
            if b[0] != 0: return r, f"own testbench {t['tbtop']} exits {b[0]}"
            if clean(a[1]) != clean(b[1]): return r, "ok, own output changed"
    return r, "ok"

with ThreadPoolExecutor(4) as ex: out = list(ex.map(check, rows))
bad = [(r, s) for r, s in out if not s.startswith("ok")]
for r, s in bad: print("NOT PROVEN", r["repo"], r["id"], r["file"], r["line"], s)
print(f"{len(out) - len(bad)} of {len(out)} tests re-proved,", dict(collections.Counter(s for _, s in out)))
sys.exit(bool(bad))
