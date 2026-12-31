# Early check: the Verilog trial on real changes

Step V0b of `docs/plans/verilog.md`. The rules are in `protocol.md`, written before any project was looked at. The results are in
`../findings/verilog-early-check.md`.

Needs Icarus Verilog, Yosys 0.72 or later (`OSS_CAD` points at an OSS CAD Suite folder), Node.js 22.12 or later, Python 3.12 or later, bubblewrap and the GitHub CLI.

```sh
npm install --ignore-scripts --no-package-lock && mkdir -p clones work
python3 walk.py                                             # chooses the changes; projects.json and walk.json hold the recorded walk
python3 checkout.py                                         # downloads the chosen ones and writes them to work/
./sandbox.sh work node $PWD/run.mjs                         # the engine, about 11 minutes on 4 cores
python3 collect.py                                          # results.json, review.json and the table
./sandbox.sh work python3 -I $PWD/verify.py $PWD            # runs every test again, without the engine
./sandbox.sh work python3 -I $PWD/recheck.py $PWD           # the missed bugs against testbenches the choice left out
```

`usb-system-test.py` runs one project's full system test on its missed bugs. The projects' own code is not included. It runs in
`sandbox.sh`: no network, no keys, one writable folder. Engine files are copies from `../verilog-spike`; `protocol.md` lists what differs.

`round2/` is the second run, on new changes and with tests that are easier to read. Its five tests go to the reviewers, not the ones drawn here.
