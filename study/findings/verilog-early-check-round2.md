# Early check, round two: 5 new changes, with easier tests

Date: 2026-12-31. Plan step V0b of `docs/plans/verilog.md`. Rules, committed before any new project was looked at:
`study/verilog-early-check/round2/protocol.md`. Every bug and test: `study/verilog-early-check/round2/results.json`.

**Status:** V0b.1 to V0b.3 are repeated. Nobody has judged the tests yet (V0b.4), so there is no decision on V1.

## Why it was repeated

Two of the five tests drawn in [round one](verilog-early-check.md) were correct but hard to follow: random-looking inputs, and a check far from the planted bug.
The owner decided to improve the tests before asking anyone. No reviewer saw round one's tests. Its results stand as they were, and its five tests are set aside.
The pass mark and the proof rules did not change.

## Result

The engine ran once on 5 new commits from 5 new projects. It planted 159 bugs. The projects' own testbenches missed 66, and the engine wrote a proven
test for 34 of them (52%). **5 of the 34 are false alarms**, see below.

| Change                                                         | Planted | Caught | Hung   | Missed | Proven | False alarms | Harmless | Undecided | Test lines, median and longest |
| -------------------------------------------------------------- | ------- | ------ | ------ | ------ | ------ | ------------ | -------- | --------- | ------------------------------ |
| kroy-the-rabbit/openfpga-carttools, a Game Boy cartridge bus   | 9       | 2      | 0      | 7      | 5      | 0            | 1        | 1         | 37, 38                         |
| OnyxRTL/CipherCore, a ChaCha20 cipher                          | 30      | 11     | 10     | 9      | 2      | 0            | 7        | 0         | 34, 34                         |
| open486/open486_fpga, the disc menu and 2D blitter of a 486 PC | 40      | 22     | 9      | 9      | 2      | 0            | 5        | 2         | 49.5, 57                       |
| Haden-Min/CNN_YOLO_AI_accelerator, an activation pipeline      | 40      | 22     | 0      | 18     | 10     | 0            | 8        | 0         | 40, 40                         |
| regymm/pci_eerie, a multi-lane PCI Express receiver            | 40      | 17     | 0      | 23     | 15     | 5            | 3        | 5         | 35, 61                         |
| **Total**                                                      | **159** | **74** | **19** | **66** | **34** | **5**        | **24**   | **8**     | **37, 61**                     |

- 58 of the 66 missed bugs are settled: proven or harmless. Of the 42 not proven harmless, 81% have a proven test.
- Every planted bug compiled, and the engine did not crash. One test is over 60 lines (61).
- A separate script ran all 34 tests again: 34 of 34 pass 3 times on the original and fail on their bug.
- The tests are longer than in round one (median 37 lines against 25) because the text is spread out to be read: a header, grouped declarations, wrapped port lists.

These are gaps in tests, not bugs in the projects.

## False alarms

The projects' larger tests were run by hand on the missed bugs before the reviewers' tests were drawn.

- **PCI Express: 5 of 15.** Its testbench has a bad checksum mode, `run_ml_phy.sh` with `-testplusarg badcrc`, that the README lists. The trial ran the testbench without options.
  That mode catches 5 of the bugs (lines 132, 167, 251, 258 and 259). Six other set-ups (1, 2 and 4 lanes, other delays, clock correction) catch none.
  The project's full link tests need Vivado and could not be run, so more of the other 10 may be caught there.
- **486 PC: none of 2.** The project boots its whole PC, BIOS and all, in simulation, opens the disc menu, changes the disc and restarts. That takes 15 minutes for each bug. Both bugs with a test,
  and the undecided one in the same file, pass it unnoticed.
- **Cartridge tool: none of 5.** Two larger testbenches and one check script were run. Two more testbenches fail on the project's own untouched code at this commit.
- Cipher and accelerator: nothing larger exists for the changed files.

**What it means for the product:** round one had the same cause. A testbench often has more than one way to be run, and only the project knows them all.
So V3 must take the project's own test commands, several if need be, and a bug is missed only when all of them miss it.

Without the false alarms: 61 missed and 29 proven (48%), or 78% of the 37 that are not proven harmless.

## What the tests are about

14 of the 34 bugs are in reset assignments, all 10 in the accelerator among them. Such a test checks that a register starts at a known value. It is a real gap, but a reviewer may
find it small. The product should group or rank these. That is for V4, and nothing was changed here after the results.

## What stayed undecided

- 4 where the prover ran out of time: 2 in the PCI Express core, where simulation was slow too, and 2 in the 486 PC.
- 2 in lines of the PCI Express core where Yosys reports a wiring problem and stops.
- 2, one there and one in the cartridge tool, that differ only from some power-up states, where the original's own output is unknown.

## The choice

The walk went on where round one stopped and looked at 265 more projects, the last 82 of them with 20 to 49 stars. 74 had no commit that fits, 60 use other kinds of tests, 56 have no testbench,
37 are over 100 MB, 21 belong to owners used before, 12 call themselves a tutorial, benchmark or example, and 5 were taken.

## Limits

- 5 changes are few, and they come from smaller projects than round one's.
- The engine run was cut off once after 8 bugs by the machine and went on from there. No finished bug was run again.
- Modules were tested alone, with inputs that their surrounding design might never send.
- Proven means the test notices the change. It does not mean anyone wants the test. That is the question for the reviewers.

## Next

Three people who write Verilog see the 5 tests in `study/verilog-early-check/round2/review.json` and say if they would merge each one, and why not.
V1 starts only if all three say yes to all five.
