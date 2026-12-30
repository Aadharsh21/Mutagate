# Round 2 protocol: a better search engine, measured on projects it was not tuned on

Written on 30 December 2026, before any bug was planted in the held-out projects.

## Question

How many bugs that a project's own testbench misses can the engine settle, and how many of those
become a proven test?

## Sets

| Set | What it is | Used for |
|---|---|---|
| Tuning | The 240 recorded bugs in `results/bugs.json`, 130 of them missed | Improving the engine |
| Held-out A | 12 projects | Old and new engine, once. After that it may be used for tuning |
| Held-out B | 16 other projects | Old and new engine, once, after the last change to the engine |

`pick.py` chose the held-out projects from 231 public repositories: 175 listed from memory of older, known
Verilog projects, and 56 small recent ones found with six web searches. It never plants a bug, so the
choice cannot depend on the engine. The rules: one testbench per repository; it runs in Icarus as
downloaded in under 10 seconds, twice with the same output; its text has a pass or fail word and a
comparison; Yosys can read the design; exactly one clock and no latches; at most 3,000 lines. The
repositories that passed (55) were ordered by the SHA-1 of their name and dealt to A and B in turn, stopping at 12 and 16 to keep
the run affordable.
Authors from the first trial are left out.

Each project gets 40 bugs, chosen by the hash rule in `scripts/lib.mjs`, from every file of the design.
Clock edge swaps are not planted, because the plan does not plant them. On the tuning set they are
kept, and both scores are shown.

## What counts

- **Proven:** the test passes 3 of 3 times on the original and fails with its own FAIL line on the bug.
- **Harmless:** a proof covers every input sequence of any length that starts with the reset sequence,
  and a simulation of 120,000 cycles finds no difference. A search that ends without an answer is
  never harmless.
- **Undecided:** everything else.

Main score: proven / missed. Second: proven / (missed - harmless). Third: (proven + harmless) / missed.
Testbenches that only print are counted apart, as in the first trial.

## Rules

- `results/bugs.json` and `tests/` from the first trial are not edited.
- The proof rules above are not loosened to raise a score.
- Projects or bugs are not dropped after their results are seen. If one has to go because a tool cannot
  read it, the write-up says so.

## Changes made after held-out set B, before set C

Set B was run with the engine of commit `dd11d0d`. Reading its results showed one mistake and one weakness:

- Bidirectional (`inout`) ports were left out of every comparison. One project has one
  (`adibis_Interrupt_Controller`), and the 9 harmless answers there were not valid under the rules above.
  They count as undecided in the set B score. The engine now drives and compares these ports in simulation,
  and never gives a harmless answer for a module that has one.
- Designs with a large memory were too slow to prove. The prover now first tries a circuit without the memories, in
  which both sides must use every memory in the same way.

Two smaller changes: a harmless answer now needs the full 120,000 cycle simulation to finish (before, a timeout was not checked),
and long sequences are first cut to their end.

So set B can no longer say how the final engine does. **Held-out C** is the next 12 projects in the same
order, out of the 27 that passed the same rules and were not used in A or B. It is run once, with the old engine
and with the final one. The engine is not changed after that run. If something is then found to be wrong, it is
reported and the affected answers count as undecided.

## Changes made after held-out set C, before set D

Set C was run with the engine of commit `db780b9`. 22 of its 25 undecided bugs were in modules with a bidirectional
port, which the solver refused. The final engine splits such a port into the value from outside and the value on
the pin. The outside value is free on every cycle and is driven weakly in simulation, like a pull-up resistor, so the module wins on
every bit that it drives. Modules with any other kind of driver are still refused.

**Held-out D** is every project left, 15 of them. It is run once, with the old engine and the final one. Nothing
is left to measure on after that, so work on the engine stops there, whatever the result.
