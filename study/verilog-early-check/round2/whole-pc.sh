#!/usr/bin/env bash
# The open486 project's own disc menu test: the whole PC boots its BIOS in Verilator, opens the menu, changes the disc and restarts.
# About 15 minutes for each bug.   ./whole-pc.sh <bug id, or base for untouched code>
set -euo pipefail
cd "$(dirname "$0")"; d="pcwork/$1"; mkdir -p pcwork; cp -r work/open486_open486_fpga/src "$d"
python3 -I - "$1" "$d" <<'P'
import json, sys
for r in json.load(open("results.json")):
    if r["id"] == sys.argv[1]:
        p = f"{sys.argv[2]}/{r['file']}"; u = open(p, encoding="utf8", newline="").read().encode("utf-16-le")
        cut = lambda a, b: u[2 * a:2 * b].decode("utf-16-le")
        assert cut(r["start"], r["end"]) == r["original"]
        open(p, "w", encoding="utf8", newline="").write(cut(0, r["start"]) + r["replacement"] + cut(r["end"], len(u)))
P
oss="${OSS_CAD:-/opt/oss/oss-cad-suite}"
./sandbox.sh pcwork bash -c "export PATH=$oss/bin:\$PATH; cd $1/sim/sysbios && make -s menutests QUICK=1 DEFINES=UART_KBD JOBS=2 VL_OPT='-Wno-USEBEFOREDECL -O3 -CFLAGS -O2'" | grep -a "PASS\|FAIL\|no result"
