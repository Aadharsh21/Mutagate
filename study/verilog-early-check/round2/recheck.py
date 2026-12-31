#!/usr/bin/env python3
"""A second look at every missed bug, with the testbenches that pick-change.py wrongly left out.

  ./sandbox.sh work python3 -I $PWD/recheck.py $PWD

pick-change.py judged a testbench by the largest module it drives. One that drives the changed module next to a larger one
was passed over, although protocol.md section 2 asks for every testbench that uses the changed file. Here any testbench whose
files include the changed one is run, if it compiles, ends within 60 seconds and does not complain on untouched code.
"""
import json, os, sys
here = sys.argv[1]
src = open(f"{here}/pick-change.py").read().split("tempfile.tempdir = os.getcwd()")[0]
sys.argv = ["", "", here]; exec(src)
tempfile.tempdir = os.getcwd()
clean = lambda o: [l for l in o.splitlines() if "$finish called" not in l and not l.startswith("VCD")]
rows = json.load(open(f"{here}/results.json")); out = []
for c in json.load(open(f"{here}/changes.json")):
    root = f"{os.getcwd()}/{c['repo'].replace('/', '_')}/src"; mods, files = scan(root)
    known = {t["tb"][0] for t in c["testbenches"]}
    incs = sorted({d for d, _, fs in os.walk(root) if any(f.endswith((".v", ".vh", ".svh", ".h", ".inc")) for f in fs)})
    for tb, s in sorted(files.items()):
        ms = list(MOD.finditer(s)); rel = os.path.relpath(tb, root)
        if rel in known or not ms or (ms[0].group(4) or "").strip() or not re.search(r"\$(finish|stop|fatal)", s): continue
        cl = closure(tb, mods, files); hit = {os.path.relpath(p, root) for p in cl} & set(c["lines"])
        missed = [r for r in rows if r["repo"] == c["repo"] and r["file"] in hit and r["outcome"] in ("proven", "harmless", "undecided")]
        if not missed: continue
        top = [m.group(1) for m in ms if not (m.group(4) or "").strip()][0]
        w = tempfile.mkdtemp(prefix="re-"); os.mkdir(w + "/work")
        inc = [i for i in incs if any(i == os.path.dirname(x) for x in cl)] + incs[:20]
        def go(swap=None, bug=None):
            for std in ("2012", "2005"):
                k, o = run(["iverilog", "-g" + std, *["-I" + i for i in inc], "-s", top, "-o", "t.vvp", *[bug if p == swap else p for p in cl]], w, 60)
                if k == 0: return run(["vvp", "-n", "t.vvp", "-none"], w, 60)
            return "does not compile", o
        k, o = go()
        why = k if isinstance(k, str) else "over 60 seconds" if k is None else "does not run clean" if k or re.search(r"Unable to open|cannot open|not found", o) else "complains on untouched code" if any(BAD.search(l) and not ZERO.search(l) for l in o.splitlines()) else None
        res = dict(repo=c["repo"], testbench=rel, missed=len(missed))
        if why: res["not usable"] = why
        else:
            res["also missed"], res["noticed"] = 0, []
            for r in missed:
                p = f"{root}/{r['file']}"; code = open(p, encoding="utf8", newline="").read(); b = w + "/bug" + os.path.splitext(p)[1]
                assert code[r["start"]:r["end"]] == r["original"]
                open(b, "w", newline="").write(code[:r["start"]] + r["replacement"] + code[r["end"]:])
                k2, o2 = go(p, b)
                if k2 == 0 and clean(o2) == clean(o): res["also missed"] += 1
                else: res["noticed"].append(dict(id=r["id"], line=r["line"], outcome=r["outcome"], exit=k2, says=[l for l in clean(o2) if l not in clean(o)][:2]))
        out.append(res); shutil.rmtree(w, ignore_errors=True)
print(json.dumps(out, indent=1))
