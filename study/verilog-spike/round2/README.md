# Round 2: a stronger engine, measured on projects it had never seen

30 December 2026. The first trial proved a test for 39 of 69 missed bugs (57%) and left 22 undecided.
This round asked how far that can go without loosening a single proof rule. `protocol.md` was written before
each measurement and lists what changed between them.

## Result

The last and cleanest measurement is held-out set D: 15 projects used for nothing else, 524 planted bugs, one run.
Their own testbenches missed 218.

| Set D, same 218 missed bugs | Old engine | New engine |
|---|---|---|
| Proven test | 121 (56%) | **148 (68%)** |
| Proven harmless | 28 | 60 |
| Undecided | 69 | 10 |
| Settled, proven or harmless | 68% | **95%** |
| Proven, of missed and not harmless | 64% | **94%** |
| Tests over 60 lines | 30 | 0 |
| Longest test | 1,735 lines | 57 lines |

100% proven is not possible: a harmless bug changes nothing, so no test can catch it. On set D
that puts the ceiling at 158 of 218 (72%), and only if all 10 undecided bugs turn out to be real.

## Every measurement

| Set | Projects | Missed | Proven | Harmless | Undecided | Proven of missed | Of missed and not harmless | Settled |
|---|---|---|---|---|---|---|---|---|
| Tuning, old engine | 4 testbenches | 69 | 39 | 8 | 22 | 57% | 64% | 68% |
| Tuning, new engine | the same | 69 | 47 | 21 | 1 | 68% | 98% | 99% |
| Tuning without clock edge swaps, new | the same | 61 | 42 | 19 | 0 | 69% | 100% | 100% |
| A, old engine | 12 | 149 | 65 | 42 | 42 | 44% | 61% | 72% |
| A, new engine, first run | 12 | 149 | 68 | 47 | 34 | 46% | 67% | 77% |
| A, after fixes made from it | 12 | 149 | 81 | 67 | 1 | 54% | 99% | 99% |
| B, old engine | 16 | 220 | 115 | 39 | 66 | 52% | 64% | 70% |
| B, new engine, first run | 16 | 219 | 124 | 68 | 27 | 57% | 82% | 88% |
| B, after fixes made from it | 16 | 219 | 132 | 74 | 13 | 60% | 91% | 94% |
| C, old engine | 11 | 165 | 77 | 20 | 68 | 47% | 53% | 59% |
| C, new engine, only run | 12 | 179 | 109 | 45 | 25 | 61% | 81% | 86% |
| **D, old engine** | 15 | 218 | 121 | 28 | 69 | 56% | 64% | 68% |
| **D, new engine, only run** | 15 | 218 | 148 | 60 | 10 | 68% | 94% | 95% |

- Rows that say "after fixes" are not unseen any more. Do not quote them as such.
- The tuning rows leave out the two testbenches that only print. With them: 101 proven, 28 harmless and 1 undecided of 130.
- The tuning rows were run again with the final engine. The A row was not: it comes from an earlier version.
- B, old engine: one more missed bug, because one testbench run was judged differently. The cause was not looked for.
- C, old engine: one project is missing, because the old scripts force the 2012 language version and its testbench
  only compiles as 2005. On the other 11 the new engine proved 103 of 165 (62%).
- "Of missed and not harmless" counts every undecided bug as real, so it can only be too low.

## What made the difference

1. **Compare before and after the clock edge**, not only before. It shows clock edge swaps and late outputs.
2. **More kinds of input:** the project's own testbench inputs, replayed and varied; special values (0, all ones, small
   numbers, numbers from the source); random inputs during reset; reset rates from never to 1%.
3. **A better prover.** ABC with a shortened circuit, where the bug side reuses the original's registers and every
   register is checked on its own. Slow counters and big memories no longer have to be stepped through.
4. **Better shrinking**, which also swaps many short steps for one long wait.

## What went wrong, and what it cost

- **The first new version made at least 4 wrong harmless claims.** It ignored bidirectional ports in set B. All 9
  harmless answers for that project were withdrawn and count as undecided in the B row. With the port compared,
  4 of the 9 got a proven test.
- **The prover alone is not enough.** It was asked about bugs that already had a proven test, so "harmless" is
  always wrong there. It was wrong on 1: a memory index just past the end, which gives an unknown value in simulation
  and an ordinary one in the solver's circuit. The rule that a 120,000 cycle simulation must also stay quiet caught it.
  The numbers are below.
- **The old engine's harmless proofs were weaker than thought.** 4 of its 129 on the held-out sets are real bugs with a
  proven test here.

| Harmless prover asked about real bugs | Asked | Wrong |
|---|---|---|
| Tuning | 98, and 3 with no circuit | 0 |
| A | 81 | 1 |
| B, two cache projects with memories, memory shortcut only | 45 | 0 |
| C, two projects with bidirectional ports | 25 | 0 |
| D | 124, and 24 with no circuit | 0 |

The first three rows were run before bidirectional ports were added to the prover. That change does nothing for modules without one.

## What is still undecided on set D

- 8 bugs in one module of `freecores/mips_16`. It has `$display` calls that the prover's tools refuse. Leaving those
  cells out should fix it. That was found after the last measurement, so it is not in the engine or the score.
  (Tried on 31 December 2026 on 4 of the 8: the tools then read the module, but all 4 stayed undecided, because its registers start unknown.)
- 2 bugs in `freecores/aes_core`, which is slow to simulate and starts with unknown registers.

In set C most of what is left is one camera project whose bidirectional ports are wired in ways the
prover refuses, or whose registers start unknown.

## Limits

- Every module was tested alone, with inputs its surrounding design might never send.
- Bugs were sampled from whole files, not from the lines of a pull request.
- Harmless means harmless with the parameter values the testbench uses, and after the reset sequence.
- The projects are small, at most 3,000 lines with one clock. Many are student projects found by web search.
- Time limits are in seconds, so a slower machine can leave more bugs undecided.
- Nobody has judged whether the tests are useful. That is still the job of the early check (V0b).

## Check it

Needs Icarus Verilog and Node.js. Running the engine also needs Yosys 0.72 or later, `yosys-abc`, and
`npm install --ignore-scripts` one folder up.

```sh
../fetch-designs.sh && ./fetch-heldout.sh
node verify.mjs tuning heldout-a heldout-b heldout-b-after heldout-c heldout-d   # runs every test again
node summary.mjs results/heldout-d.json                                          # the score table
JOBS=4 node run.mjs heldout-d                                                    # the engine itself
node canary.mjs heldout-d                                                        # the check on the harmless prover
```

`results/heldout-b-after.json` holds only the 27 bugs of set B that were run again.
The projects' own code is not included. Their testbenches run on your machine, so use a container.
