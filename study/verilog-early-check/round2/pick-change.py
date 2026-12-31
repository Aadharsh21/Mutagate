#!/usr/bin/env python3
"""Looks in one project for the newest commit that meets protocol.md section 1. Runs inside sandbox.sh, in a work folder.

  python3 -I pick-change.py <bare clone> <folder with this file>

Prints one JSON object: the change, or why there is none. The testbench rules are those of verilog-spike/round2/pick.py.
"""
import collections, hashlib, json, os, re, shutil, subprocess, sys, tempfile, time

GIT, HERE = sys.argv[1], sys.argv[2]
YOSYS = os.environ.get("YOSYS", "yosys")
HDL = (".v", ".sv")
WORDS = re.compile(r"(?:^|[^a-z])(?:fail(?:s|ed|ure)?|errors?|fatal|mismatch|incorrect|success|pass(?:ed|es)?)(?:[^a-z]|$)", re.I)
BAD = re.compile(r"(?:^|[^a-z])(?:fail(?:s|ed|ure)?|errors?|fatal|mismatch|incorrect)(?:[^a-z]|$)", re.I)
ZERO = re.compile(r"\b(?:0|no|zero)\s+(?:\w+\s+)?(?:fail\w*|errors?|mismatch\w*)|(?:fail\w*|errors?|mismatch\w*)[^0-9\n]{0,20}\b0+\b(?!\.)", re.I)
strip = lambda s: re.sub(r"//[^\n]*|/\*.*?\*/", " ", s, flags=re.S)
MOD = re.compile(r"^\s*(?:module|macromodule)\s+(?:automatic\s+)?(\w+)\s*(#\s*\(.*?\))?\s*(\((.*?)\))?\s*;", re.M | re.S)
KEY = set("module begin end if else for while case always initial assign task function wire reg input output integer posedge negedge or and not nand nor xor xnor buf generate".split())
OTHER_TESTS = r"import cocotb|from cocotb|from myhdl|import myhdl|uvm_pkg|uvm_macros|svunit_|verilated\.h"

def run(cmd, cwd, t):
    try:
        p = subprocess.run(cmd, cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=t)
        return p.returncode, p.stdout.decode("latin1")
    except subprocess.TimeoutExpired:
        return None, ""

def git(*a, **kw):
    p = subprocess.run(["git", "-c", "safe.directory=*", "-c", "core.quotePath=false", "--git-dir", GIT, *a], stdout=subprocess.PIPE, stderr=subprocess.PIPE, **kw)
    return p.returncode, p.stdout.decode("latin1")

def scan(root):
    mods, files = {}, {}
    for d, ds, fs in os.walk(root):
        ds.sort()
        for f in sorted(fs):
            p = os.path.join(d, f)
            if f.endswith(HDL) and not os.path.islink(p) and os.path.getsize(p) <= 300_000:
                files[p] = strip(open(p, encoding="latin1").read())
                for m in MOD.finditer(files[p]): mods.setdefault(m.group(1), []).append(p)
    return mods, files

INST = re.compile(r"\b([A-Za-z_]\w*)\s*(?:#\s*\(|[A-Za-z_]\w*\s*(?:\[[^\]]*\]\s*)?\()")
def uses(s, mods): return {w for w in INST.findall(s) if w in mods and w not in KEY}
def near(p, c): return min(c, key=lambda q: (q != p, len(os.path.relpath(q, os.path.dirname(p)).split(os.sep)), q))
def closure(start, mods, files):
    seen, todo = [], [start]
    while todo:
        p = todo.pop()
        if p in seen: continue
        seen.append(p)
        own = {m.group(1) for m in MOD.finditer(files[p])}
        for u in sorted(uses(files[p], mods) - own): todo.append(near(p, mods[u]))
    return seen

def changed_lines(sha):
    """{file: [[first, last], ...]} on the new side, whitespace-only edits left out."""
    out, f = {}, None
    for l in git("diff", "-w", "--ignore-blank-lines", "--unified=0", "--no-ext-diff", "--no-textconv", "--no-renames", "--diff-filter=AM", sha + "^", sha, "--", "*.v", "*.sv")[1].splitlines():
        if l.startswith("+++ "): f = l[6:].rstrip("\t").strip('"')
        elif m := re.match(r"@@ -\S+ \+(\d+)(?:,(\d+))? @@", l):
            a, n = int(m[1]), int(m[2] or 1)
            if n: out.setdefault(f, []).append([a, a + n - 1])
    return out

def testbench(root, tb, mods, files, incs, changed, why):
    """The rules of round2/pick.py for one testbench, plus: it is healthy and it uses a changed file. Judged by the largest module it drives that holds a changed file."""
    def no(r): why[r] += 1
    s = files[tb]; tops = [m.group(1) for m in MOD.finditer(s) if not (m.group(4) or "").strip()]
    best = None; design = False
    for u in sorted(uses(s, mods)):
        f = near(tb, mods[u])
        if f == tb: continue
        rt = closure(f, mods, files); n = sum(files[x].count("\n") for x in rt); design = True
        if not any(os.path.relpath(x, root) in changed for x in rt): continue
        if best is None or n > best[2]: best = (u, rt, n)
    if not best: return no("does not use a changed file" if design else "no design file")
    u, rt, n = best
    if n > 3000: return no("over 3,000 lines")
    text = s + " ".join(open(h, encoding="latin1").read() for x in re.findall(r'`include\s+"([^"]+)"', s) for h in [os.path.join(i, x) for i in incs] if os.path.isfile(h))
    if not (WORDS.search(" ".join(re.findall(r'"[^"\n]*"', text))) and re.search(r"!==?|===?", text)): return no("checks nothing")
    cl = closure(tb, mods, files)
    if len(cl) > 40: return no("too many files")
    inc = [i for i in incs if any(i == os.path.dirname(c) for c in cl)] + [i for i in incs if not any(i == os.path.dirname(c) for c in cl)][:20]
    w = tempfile.mkdtemp(prefix="pick-"); os.mkdir(w + "/work")
    try:
        args = ["iverilog", "-g2012", *["-I" + i for i in inc], "-s", tops[0], "-o", "t.vvp", *cl[1:], tb]
        std = "2012"; c, o = run(args, w, 30)
        if c != 0: std = "2005"; args[1] = "-g2005"; c, o = run(args, w, 30)
        if c != 0: return no("does not compile")
        t = time.time(); r1 = run(["vvp", "-n", "t.vvp", "-none"], w, 10); t = time.time() - t
        if r1[0] is None: return no("over 10 seconds")
        if r1[0] != 0 or not r1[1].strip() or re.search(r"Unable to open|cannot open|not found", r1[1]): return no("does not run clean")
        if run(["vvp", "-n", "t.vvp", "-none"], w, 30) != r1: return no("not repeatable")
        if any(BAD.search(l) and not ZERO.search(l) for l in r1[1].splitlines()): return no("complains on untouched code")
        c, o = run([YOSYS, "-p", f"read_verilog {'-sv' if std == '2012' else ''} {' '.join('-I'+i for i in inc)} {' '.join(rt)}; hierarchy -check -top {u}; proc; flatten; memory_map; opt; write_json n.json"], w, 40)
        if c != 0 or not os.path.exists(w + "/n.json"): return no("Yosys cannot read it")
        m = json.load(open(w + "/n.json"))["modules"]; m = m.get(u) or next(iter(m.values()))
        clk = set(); latch = False
        for x in m["cells"].values():
            if "dff" in x["type"]: clk.add(x["connections"]["CLK"][0])
            if "latch" in x["type"]: latch = True
        inp = {b for p in m["ports"].values() if p["direction"] == "input" for b in p["bits"]}
        if len(clk) != 1 or not clk <= inp or latch: return no("not one clock")
        rel = lambda l: [os.path.relpath(x, root) for x in l]
        return dict(std=std, top=u, tbtop=tops[0], rtl=rel(rt), tb=rel([tb] + [y for y in cl[1:] if y not in rt]), inc=rel(inc), lines=n, seconds=round(t, 2))
    finally:
        shutil.rmtree(w, ignore_errors=True)

def look(sha, why):
    changed = changed_lines(sha)
    if not changed: why["only whitespace or deletions"] += 1; return None
    root = tempfile.mkdtemp(prefix="src-")
    try:
        env = {**os.environ, "GIT_INDEX_FILE": root + ".idx"}
        for a in (["read-tree", sha], ["--work-tree", root, "checkout-index", "-a", "-q"]): git(*a, env=env)
        mods, files = scan(root)
        incs = sorted({d for d, _, fs in os.walk(root) if any(f.endswith((".v", ".vh", ".svh", ".h", ".inc")) for f in fs)})
        tbs = []
        for p, s in files.items():
            ms = list(MOD.finditer(s))
            if ms and not (ms[0].group(4) or "").strip() and re.search(r"\$(finish|stop|fatal)", s) and uses(s, mods): tbs.append(p)
        tbs.sort(key=lambda p: hashlib.sha1(os.path.relpath(p, root).encode()).hexdigest())
        good = [t for t in (testbench(root, tb, mods, files, incs, changed, why) for tb in tbs[:40]) if t]
        if not good: return None
        design = {f for t in good for f in t["rtl"]}
        lines = {f: r for f, r in changed.items() if f in design}
        json.dump({"root": root, "lines": lines}, open(root + ".json", "w"))
        c, o = run(["node", HERE + "/count.mjs", root + ".json"], os.getcwd(), 120)
        n = int(o) if c == 0 else 0
        if n < 5: why["fewer than 5 bugs on changed lines"] += 1; return None
        return dict(commit=sha, date=git("show", "-s", "--format=%cs", sha)[1].strip(), subject=git("show", "-s", "--format=%s", sha)[1].strip(), lines=lines, plantable=n, testbenches=good)
    finally:
        shutil.rmtree(root, ignore_errors=True)

tempfile.tempdir = os.getcwd()
why = collections.Counter()
end = time.time() + 1500
if git("grep", "-lE", OTHER_TESTS, "HEAD")[1]: print(json.dumps({"no": "other kinds of tests"})); sys.exit()
if not git("grep", "-lE", r"\$(finish|stop|fatal)", "HEAD", "--", "*.v", "*.sv")[1]: print(json.dumps({"no": "no testbench"})); sys.exit()
shas = git("log", "--no-merges", "--diff-filter=M", "--format=%H", "-n", "30", "HEAD", "--", "*.v", "*.sv")[1].split()
found = None
for sha in shas:
    if time.time() > end: why["gave up after 25 minutes"] += 1; break
    if found := look(sha, why): break
print(json.dumps(found and {**found, "tried": shas.index(found["commit"]) + 1} or {"no": "no commit fits", "commits": len(shas), "why": dict(why)}))
