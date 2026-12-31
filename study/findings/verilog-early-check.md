# Early check: the Verilog trial on 5 real changes

Date: 2026-12-31. Plan step V0b of `docs/plans/verilog.md`. Rules, written first: `study/verilog-early-check/protocol.md`. Every bug and test:
`study/verilog-early-check/results.json`.

**Status:** V0b.1 to V0b.3 are done. Nobody has judged the tests yet (V0b.4), so there is no decision on V1.

**Later the same day:** the five tests of this round were set aside before any reviewer saw them, and the check was repeated on new changes with easier tests:
[round two](verilog-early-check-round2.md). The results below stay as they were.

## Result

The engine ran on 5 real commits from 5 projects. It planted 166 bugs on the changed lines. The projects' own testbenches missed 75, and the engine wrote
a proven test for 45 of them (60%).

| Change                                             | Planted | Caught | Hung  | Missed | Proven | Harmless | Undecided | Test lines, median and longest |
| -------------------------------------------------- | ------- | ------ | ----- | ------ | ------ | -------- | --------- | ------------------------------ |
| fguzman82/gateGPT, a faster divider                | 20      | 11     | 1     | 8      | 1      | 7        | 0         | 24, 24                         |
| T-K-233/RISC-V-Single-Cycle-CPU, design update     | 40      | 33     | 0     | 7      | 4      | 0        | 3         | 40, 41                         |
| hkust-zhiyao/RTLLM, version 1.1                    | 40      | 3      | 2     | 35     | 21     | 4        | 10        | 21, 23                         |
| nand2mario/usb_hid_host, release v2                | 40      | 24     | 0     | 16     | 13     | 1        | 2         | 35, 45                         |
| MiSTer-devel/Arcade-Cave_MiSTer, a memory prefetch | 26      | 17     | 0     | 9      | 6      | 3        | 0         | 26, 26                         |
| **Total**                                          | **166** | **88** | **3** | **75** | **45** | **15**   | **15**    | **25, 45**                     |

- Of the 60 missed bugs that are not proven harmless, 75% have a proven test. The gate of V6 asks for half. This counts every undecided bug as real.
- Every planted bug compiled, and the engine did not crash. No test is over 60 lines.
- A separate script ran all 45 tests again: 45 of 45 pass 3 times on the original and fail on their bug.
- The run took about 11 minutes on 4 cores. The slowest single bug took 7 minutes.

These are gaps in tests, not bugs in the projects.

## Two false alarms

2 of the 45 are not real gaps. The USB project has a full system test that runs its firmware on a simulated processor. It needs a RISC-V compiler, so the trial
could not run it. With the compiler installed by hand, it catches 2 of the 16 bugs reported as missed there (`rtl/usb_sie_phy.v` lines 300 and 306).
It misses the other 14 in the five device modes that were run (0, 1, 2, 4 and 5). Mode 3 needs a firmware that did not fit with this compiler version.

Without those 2: 73 missed and 43 proven (59%).

**What it means for the product:** a testbench that Mutagate cannot run by itself must be named in the report, and its bugs called "missed by the
testbenches that ran". V3 should also accept a command to build and run a project's tests.

Other larger tests were looked at too:

- gateGPT: three more testbenches read files from the author's home folder. Run with that folder in place, all three miss all 8 bugs.
- Arcade-Cave: one more testbench drives the changed module. It misses all 9 bugs. The script that chose the changes had left it out by mistake
  (see "Changes" in the protocol).
- USB, `tb_minimal`: misses all 16. It tests a small version of the core and may not use the changed file at all.
- RISC-V: `tb_tile` does not compile and was not repaired.

## What stayed undecided

- 11 of 15 differ only when registers start in one particular state, where the original's own output is unknown. A simulator cannot show that.
- 2 are in modules where Yosys reports a wiring problem and stops.
- 2 are in the USB core, where the prover ran out of time.

## The choice

257 of 440 projects were looked at to find 5. 88 use other kinds of tests (cocotb, UVM, C++ and so on), 54 are over 100 MB, 28 have no testbench, 80 had no
commit that fits, and 2 belong to an owner from the trial. So the first version, as planned, fits few well-known projects. That is a limit on who can use it.

## Limits

- 5 changes are few, and one of them, RTLLM, holds 35 of the 75 missed bugs. It is a benchmark with designs written by ChatGPT, not a product.
  Without it: 40 missed, 24 proven (60%), 11 harmless, 5 undecided.
- In 3 of the 5 changes the planted bugs are mostly in whole new files. Only the divider and the RISC-V design edit existing code.
- Modules were tested alone, with inputs that their surrounding design might never send.
- Proven means the test notices the change. It does not mean anyone wants the test. That is the question for the reviewers.

## Next (replaced by round two)

Three people who write Verilog see the 5 tests in `review.json` and say if they would merge each one, and why not. The tests were chosen by the rule in the protocol. V1 starts
only if all three say yes to all five.
