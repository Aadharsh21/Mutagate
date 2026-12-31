#!/usr/bin/env python3
"""Walks on from where round one stopped (protocol.md section 1) and writes projects.json, walk.json and changes.json.

Only this script has network access. It downloads; everything that reads the code runs in sandbox.sh.
"""
import concurrent.futures as cf, json, os, re, shutil, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__)); SPIKE = os.path.join(HERE, "../../verilog-spike")
WANT, BATCH = 5, 20
def api(lang, stars, page):
    q = f"language:{lang} stars:{stars} pushed:>=2025-01-01 archived:false fork:false"
    o = subprocess.run(["gh", "api", "-X", "GET", "search/repositories", "-f", "q=" + q, "-f", "sort=stars", "-f", "per_page=100", "-f", f"page={page}"], capture_output=True, text=True, check=True).stdout
    return json.loads(o)["items"]

first = json.load(open(f"{HERE}/../projects.json")); walked = len(json.load(open(f"{HERE}/../walk.json")))
lst = os.path.join(HERE, "projects.json")
if not os.path.exists(lst):
    def search(stars):
        seen = {}
        for lang in ("Verilog", "SystemVerilog"):
            for page in range(1, 11):
                items = api(lang, stars, page)
                for r in items: seen[r["full_name"]] = dict(repo=r["full_name"], stars=r["stargazers_count"], kb=r["size"], license=(r["license"] or {}).get("spdx_id"), about=r["description"])
                if len(items) < 100: break
        return sorted(seen.values(), key=lambda r: (-r["stars"], r["repo"].lower()))
    about = {r["repo"]: r["about"] for r in search(">=50")}
    rest = [{**r, "about": about.get(r["repo"])} for r in first[walked:]]
    known = {r["repo"] for r in first}
    json.dump(rest + [r for r in search("20..49") if r["repo"] not in known], open(lst, "w"), indent=1)
projects = json.load(open(lst))
used = {d["dir"].split("_")[0].lower() for d in json.load(open(f"{SPIKE}/designs.json"))}
for s in "abcd": used |= {d["repo"].split("_")[0].lower() for d in json.load(open(f"{SPIKE}/round2/heldout-{s}.json"))}
used |= {c["repo"].split("/")[0].lower() for c in json.load(open(f"{HERE}/../changes.json"))}
TEACHING = re.compile(r"(?<![a-z])(benchmark|dataset|tutorial|homework|coursework|course|assignment|exercise|example)s?(?![a-z])", re.I)

def one(p):
    owner, name = p["repo"].split("/")
    if owner.lower() in used: return {"no": "owner was in an earlier round"}
    if m := TEACHING.search(name + " " + (p["about"] or "")): return {"no": f"calls itself a {m[1].lower()}"}
    if p["kb"] > 100_000: return {"no": "over 100 MB"}
    d = p["repo"].replace("/", "_"); clone = f"{HERE}/clones/{d}.git"; w = f"{HERE}/work/pick/{d}"
    if not os.path.exists(clone):
        c = subprocess.run(["git", "clone", "-q", "--bare", "--single-branch", f"https://github.com/{p['repo']}.git", clone], capture_output=True, text=True, timeout=600)
        if c.returncode: return {"no": "download failed: " + c.stderr[-200:]}
    os.makedirs(w, exist_ok=True)
    c = subprocess.run([f"{HERE}/sandbox.sh", w, "python3", "-I", f"{HERE}/pick-change.py", clone, HERE], capture_output=True, text=True)
    shutil.rmtree(w, ignore_errors=True)
    try: return json.loads(c.stdout)
    except ValueError: return {"no": "crash: " + c.stderr[-400:]}

log = os.path.join(HERE, "walk.json")
done = {r["repo"]: r for r in json.load(open(log))} if os.path.exists(log) else {}
for at in range(0, len(projects), BATCH):
    part = projects[at:at + BATCH]
    with cf.ThreadPoolExecutor(4) as ex:
        for p, r in zip(part, ex.map(lambda p: done.get(p["repo"]) or one(p), part)):
            done[p["repo"]] = {"repo": p["repo"], **r}
            print(p["repo"], p["stars"], "OK " + r["commit"][:8] if "commit" in r else json.dumps(r), flush=True)
    found, owners, upto = [], set(), []
    for p in projects[:at + BATCH]:
        r = done[p["repo"]]; o = p["repo"].split("/")[0].lower()
        if "commit" in r:
            if o in owners: r = {"repo": p["repo"], "no": "owner already has a change"}
            else: owners.add(o); found.append({**r, "stars": p["stars"], "license": p["license"]})
        upto.append(r)
        if len(found) == WANT: break
    json.dump(upto, open(log, "w"), indent=1); json.dump(found, open(os.path.join(HERE, "changes.json"), "w"), indent=1)
    print(f"== {at + BATCH} projects, {len(found)} changes", flush=True)
    if len(found) == WANT: sys.exit()
