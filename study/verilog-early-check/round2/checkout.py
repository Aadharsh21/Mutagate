#!/usr/bin/env python3
"""Writes the five changes out of their clones into work/<project>/src. Runs git inside the sandbox."""
import json, os, subprocess
HERE = os.path.dirname(os.path.abspath(__file__))
for c in json.load(open(f"{HERE}/changes.json")):
    d = c["repo"].replace("/", "_"); w = f"{HERE}/work/{d}"; clone = f"{HERE}/clones/{d}.git"
    if not os.path.exists(clone): subprocess.run(["git", "clone", "-q", "--bare", f"https://github.com/{c['repo']}.git", clone], check=True)
    os.makedirs(f"{w}/src", exist_ok=True)
    git = f"git -c safe.directory='*' --git-dir {clone}"
    subprocess.run([f"{HERE}/sandbox.sh", w, "bash", "-c", f"export GIT_INDEX_FILE=$PWD/idx; {git} read-tree {c['commit']} && {git} --work-tree src checkout-index -a -f && {git} show {c['commit']} -w --format= -- '*.v' '*.sv' > change.diff"], check=True)
    print(d, "ready")
