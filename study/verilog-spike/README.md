# Verilog trial for Mutagate

A throwaway trial, December 2026: does planting bugs and proving tests work on plain Verilog
testbenches? The answer and the plan built on it are in `docs/plans/verilog.md`.

| | Bugs |
|---|---|
| Planted, 40 in each of six testbenches from five projects | 240 |
| Noticed by the project's own testbench (73 caught, 37 hung) | 110 |
| Missed | 130 |
| of those: got a proven test | 91 |
| of those: proven harmless | 13 |
| of those: undecided | 26 |

A stronger engine, measured on projects it had never seen, is in `round2/`. Start with `round2/README.md`.

## Check the results

Needs Icarus Verilog (`iverilog` and `vvp`) and Node.js 22.12 or later. No npm packages.

```sh
./fetch-designs.sh              # the five projects, at the commits the trial used
node replay.mjs                 # "91 of 91 tests re-proved, 0 problems", in seconds
node replay.mjs --testbench     # also runs each project's own testbench on all 240 bugs (10 to 20 minutes)
```

## Run the trial's engine again

Also needs Yosys. Use 0.72 or later: 0.33 called a real SipHash bug harmless.

```sh
npm install --ignore-scripts    # the parser; its grammar package is about 230 MB
node scripts/1-structure.mjs    # finds clocks, resets and parameters
node scripts/2-first-pass.mjs 40            # 40 bugs per testbench
node scripts/2-first-pass.mjs 5 nandland    # or a few bugs in one project
```

A new run picks different bugs than the recorded ones, because the original run chose them by a hash
that included folder names. Use `results/bugs.json` to repeat the recorded ones.

`scripts/3-second-pass.mjs` reads `work/results.json` and tries the undecided bugs again with longer
runs and faster clock settings.

## What is here

- `results/bugs.json`: every planted bug with its exact position, testbench outcome, final outcome and
  test. `start` and `end` are character offsets into the file at the recorded commit.
- `tests/`: the 91 proven testbenches. Each passes on the original and fails on its bug.
- `scripts/`: how the engine worked. Read it for behavior, do not copy it: it was written quickly and
  has no tests.

The projects' own code is not included. Check each licence before copying any of it.
