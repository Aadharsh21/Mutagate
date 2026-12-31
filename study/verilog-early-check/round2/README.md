# Early check, round two

The same check as in the folder above, on 5 new changes, after the generated tests were made easier to read. `protocol.md` says why
and what differs; it was committed before any new project was looked at. The results are in `../../findings/verilog-early-check-round2.md`.

The scripts run in the same order as in `../README.md`, from this folder. Then, before `collect.py` draws the tests for the reviewers:

```sh
./sandbox.sh work python3 -I $PWD/larger-tests.py $PWD regymm   # and kroy: the projects' larger tests on every missed bug
./whole-pc.sh base                                              # and each cd_menu bug: boots the whole 486 PC, 15 minutes each
```

`larger-tests.json` has what they noticed. `false-alarms.json` lists the proven bugs among them, which are left out of the draw.
