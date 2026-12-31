#!/usr/bin/env python3
"""The projects' larger tests, which the choice of testbenches left out, on every bug reported as missed.

  ./sandbox.sh work python3 -I $PWD/larger-tests.py $PWD <part of a project's name> [regular expression for the test names]

Each test is a command of the project's own, run in a private copy of the checkout. It must pass on untouched code. A bug is
"noticed" when the exit code or the output differs from that run. Prints one JSON object.
"""
import json, os, re, shutil, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
here, name = sys.argv[1:3]; pick = re.compile(sys.argv[3] if len(sys.argv) > 3 else "")
gb = "tb_cart_dump_gb_pair_timing tb_cart_identify_gb tb_cart_restore_gb tb_gb_cart_bus tb_gb_save_write_protect tb_probe_pins".split() # the testbenches whose SOURCES line names the changed file
phy = "rtl/eerie_pl_tx.v rtl/eerie_pl_tx_ml.v rtl/eerie_pl_rx.v rtl/eerie_pl_deskew.v rtl/eerie_pl_rx_ml.v tb/unit/ml_phy_tb.v"
def lanes(w, skew, plus=""): return f"iverilog -g2012 -I rtl -s ml_phy_tb -P ml_phy_tb.W={w} -P \"ml_phy_tb.SKEW=32'h{skew}\" -o /tmp/$$.vvp {phy} && vvp -n /tmp/$$.vvp -none {plus}"
TESTS = {
    "kroy": [*[(t, f"python3 tools/sim/run_all.py -v -k {t}") for t in gb], ("check_gb_precharge_release", "python3 tools/sim/check_gb_precharge_release.py"), ("check_cart_reset_admission", "python3 tools/sim/check_cart_reset_admission.py")],
    "regymm": [("2 lanes", lanes(2, "00010302")), ("4 lanes, no skew", lanes(4, "00000000")), ("4 lanes, other skew", lanes(4, "03000201")), ("1 lane", lanes(1, "00000000")),
        ("2 lanes, elastic", lanes(2, "00010302", "+elastic")), ("4 lanes, elastic", lanes(4, "00010302", "+elastic")), ("4 lanes, bad CRC", lanes(4, "00010302", "+badcrc"))],
}[next(k for k in ("kroy", "regymm") if name in k)]
repo = next(c["repo"] for c in json.load(open(f"{here}/changes.json")) if name in c["repo"])
src = f"{os.getcwd()}/{repo.replace('/', '_')}/src"; place = f"{os.getcwd()}/larger"; os.makedirs(place, exist_ok=True)
rows = [r for r in map(json.loads, open("results.jsonl")) if r["repo"] == repo and r["outcome"] in ("proven", "harmless", "undecided")]
clean = lambda o, d: re.sub(r"/tmp/\S+|[0-9.]+ ?s\b|\d+\.\d+", "", o.replace(d, "")).split("\n")

def go(r, tests):
    d = tempfile.mkdtemp(dir=place)
    try:
        shutil.copytree(src, d + "/c", symlinks=True)
        if r:
            p = f"{d}/c/{r['file']}"; u = open(p, encoding="utf8", newline="").read().encode("utf-16-le")
            assert u[2 * r["start"]:2 * r["end"]].decode("utf-16-le") == r["original"]
            open(p, "wb").write((u[:2 * r["start"]].decode("utf-16-le") + r["replacement"] + u[2 * r["end"]:].decode("utf-16-le")).encode())
        out = {}
        for n, cmd in tests:
            t = time.time()
            try: q = subprocess.run(["bash", "-c", cmd], cwd=d + "/c", stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=900); out[n] = (q.returncode, clean(q.stdout.decode("latin1"), d), round(time.time() - t, 1))
            except subprocess.TimeoutExpired: out[n] = ("timeout", [], 900)
        return out
    finally: shutil.rmtree(d, ignore_errors=True)

tests = [t for t in TESTS if pick.search(t[0])]
base = go(None, tests); report = {"repo": repo, "tests": {}, "noticed": []}
for n, (k, o, t) in base.items(): report["tests"][n] = {"on untouched code": "runs" if k == 0 else f"not usable: {k}, " + " | ".join(o[-6:])[-300:], "seconds": t}
usable = [t for t in tests if base[t[0]][0] == 0]
with ThreadPoolExecutor(int(os.environ["JOBS"])) as ex:
    for r, out in zip(rows, ex.map(lambda r: go(r, usable), rows)):
        for n, (k, o, _) in out.items():
            if (k, o) != base[n][:2]: report["noticed"].append(dict(id=r["id"], file=r["file"], line=r["line"], outcome=r["outcome"], test=n, exit=k, says=[l for l in o if l not in base[n][1]][:3]))
report["bugs tried"] = len(rows)
print(json.dumps(report, indent=1))
