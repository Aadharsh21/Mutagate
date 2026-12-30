#!/usr/bin/env python3
"""Finds projects in a folder of clones whose own testbench can be used, by the rules in protocol.md.

  python3 pick.py <folder of clones> > picked.json

Nothing here plants a bug, so the choice cannot depend on how well the engine does.
"""
import concurrent.futures as cf, hashlib, json, os, re, shutil, subprocess, sys, tempfile, time

SRC = os.path.abspath(sys.argv[1])
YOSYS = os.environ.get("YOSYS", "yosys")
# Outside code never sees this machine's tokens.
CLEAN = {"PATH": os.environ["PATH"], "HOME": "/nonexistent"}
WORDS = re.compile(r"(?:^|[^a-z])(?:fail(?:s|ed|ure)?|errors?|fatal|mismatch|incorrect|success|pass(?:ed|es)?)(?:[^a-z]|$)", re.I)
strip = lambda s: re.sub(r"//[^\n]*|/\*.*?\*/", " ", s, flags=re.S)
MOD = re.compile(r"^\s*(?:module|macromodule)\s+(?:automatic\s+)?(\w+)\s*(#\s*\(.*?\))?\s*(\((.*?)\))?\s*;", re.M | re.S)
KEY = set("module begin end if else for while case always initial assign task function wire reg input output integer posedge negedge or and not nand nor xor xnor buf generate".split())

def run(cmd, cwd, t):
    try:
        p = subprocess.run(cmd, cwd=cwd, env=CLEAN, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=t)
        return p.returncode, p.stdout.decode("latin1")
    except subprocess.TimeoutExpired:
        return None, ""

def scan(repo):
    root = os.path.join(SRC, repo); mods = {}; files = {}
    for d, ds, fs in os.walk(root):
        ds[:] = sorted(x for x in ds if x != ".git")
        for f in sorted(fs):
            if f.endswith((".v", ".sv")):
                p = os.path.join(d, f)
                if os.path.islink(p) or os.path.getsize(p) > 300_000: continue
                s = strip(open(p, encoding="latin1").read()); files[p] = s
                for m in MOD.finditer(s): mods.setdefault(m.group(1), []).append(p)
    return root, mods, files

def uses(s, mods):
    return {w for w in re.findall(r"\b([A-Za-z_]\w*)\s*(?:#\s*\(|[A-Za-z_]\w*\s*(?:\[[^\]]*\]\s*)?\()", s) if w in mods and w not in KEY}

def near(p, c):  # the candidate file closest to p
    return min(c, key=lambda q: (q != p, len(os.path.relpath(q, os.path.dirname(p)).split(os.sep)), q))

def closure(start, mods, files):
    seen, todo = [], [start]
    while todo:
        p = todo.pop()
        if p in seen: continue
        seen.append(p)
        own = {m.group(1) for m in MOD.finditer(files[p])}
        for u in sorted(uses(files[p], mods) - own): todo.append(near(p, mods[u]))
    return seen

def one(repo):
    root, mods, files = scan(repo); found = []; tried = 0
    incs = sorted({d for d, _, fs in os.walk(root) if ".git" not in d and any(f.endswith((".v", ".vh", ".svh", ".h", ".inc")) for f in fs)})
    tbs = []
    for p, s in files.items():
        ms = list(MOD.finditer(s))
        if ms and not (ms[0].group(4) or "").strip() and re.search(r"\$(finish|stop|fatal)", s) and uses(s, mods): tbs.append(p)
    tbs.sort(key=lambda p: hashlib.sha1(os.path.relpath(p, SRC).encode()).hexdigest())
    why = {}
    def no(r): why[r] = why.get(r, 0) + 1
    for tb in tbs[:40]:
        s = files[tb]; tops = [m.group(1) for m in MOD.finditer(s) if not (m.group(4) or "").strip()]
        text = s + " ".join(open(h, encoding="latin1").read() for n in re.findall(r'`include\s+"([^"]+)"', s) for h in [os.path.join(i, n) for i in incs] if os.path.exists(h))
        if not (WORDS.search(" ".join(re.findall(r'"[^"\n]*"', text))) and re.search(r"!==?|===?", text)): no("checks nothing"); continue
        cl = closure(tb, mods, files)
        if len(cl) > 40: no("too many files"); continue
        inc_near = [i for i in incs if any(i == os.path.dirname(c) for c in cl)] + [i for i in incs if not any(i == os.path.dirname(c) for c in cl)][:20]
        w = tempfile.mkdtemp(prefix="pick-"); os.mkdir(w + "/work")
        try:
            args = ["iverilog", "-g2012", *["-I" + i for i in inc_near], "-s", tops[0], "-o", "t.vvp", *cl[1:], tb]
            std = "2012"; c, o = run(args, w, 30)
            if c != 0: std = "2005"; args[1] = "-g2005"; c, o = run(args, w, 30)
            if c != 0: no("does not compile"); os.environ.get("DEBUG") and print(repo, os.path.basename(tb), o[:300].replace(SRC, ""), file=sys.stderr); continue
            t = time.time(); r1 = run(["vvp", "-n", "t.vvp", "-none"], w, 10); t = time.time() - t
            if r1[0] is None: no("over 10 seconds"); continue
            if r1[0] != 0 or not r1[1].strip() or re.search(r"Unable to open|cannot open|not found", r1[1]): no("does not run clean"); continue
            if run(["vvp", "-n", "t.vvp", "-none"], w, 30) != r1: no("not repeatable"); continue
            best = None
            for u in sorted(uses(s, mods)):
                f = near(tb, mods[u])
                if f == tb: continue
                rt = closure(f, mods, files)
                n = sum(files[x].count("\n") for x in rt)
                if best is None or n > best[2]: best = (u, rt, n)
            if not best: no("no design file"); continue
            u, rt, n = best
            if n > 3000: no("over 3,000 lines"); continue
            c, o = run([YOSYS, "-p", f"read_verilog {"-sv" if std == "2012" else ""} {' '.join('-I'+i for i in inc_near)} {' '.join(rt)}; hierarchy -check -top {u}; proc; flatten; memory_map; opt; write_json n.json"], w, 40)
            if c != 0 or not os.path.exists(w + "/n.json"): no("Yosys cannot read it"); continue
            m = json.load(open(w + "/n.json"))["modules"]; m = m.get(u) or next(iter(m.values()))
            clk = set(); latch = False
            for x in m["cells"].values():
                if "dff" in x["type"]: clk.add((x["connections"]["CLK"][0]))
                if "latch" in x["type"]: latch = True
            inp = {b for p in m["ports"].values() if p["direction"] == "input" for b in p["bits"]}
            if len(clk) != 1 or not clk <= inp or latch: no("not one clock"); continue
            found.append(dict(repo=repo, std=std, top=u, tbtop=tops[0], rtl=[os.path.relpath(x, root) for x in rt], tb=[os.path.relpath(x, root) for x in [tb] + [y for y in cl[1:] if y not in rt]], inc=[os.path.relpath(i, root) for i in inc_near], lines=n, seconds=round(t, 2)))
            break
        finally:
            shutil.rmtree(w, ignore_errors=True)
    return repo, (found[0] if found else None), len(tbs), why

if __name__ == "__main__":
    repos = sorted(os.listdir(SRC), key=lambda r: hashlib.sha1(r.encode()).hexdigest())
    with cf.ProcessPoolExecutor(4) as ex: res = list(ex.map(one, repos))
    out = []
    for repo, f, n, why in res:
        print(f"{repo}: " + ("OK " + f["top"] if f else f"no ({n} testbenches; {why})"), file=sys.stderr)
        if f:
            f["commit"] = subprocess.run(["git", "-C", os.path.join(SRC, repo), "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip(); out.append(f)
    json.dump(out, sys.stdout, indent=1)
