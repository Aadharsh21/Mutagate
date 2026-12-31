# Early check protocol, round two

Written on 31 December 2026, before any project of this round was looked at. It changes only what is listed here.
Everything else is as in `../protocol.md`.

## Why there is a round two

Round one ran as planned (`study/findings/verilog-early-check.md`), and five tests were drawn for the reviewers.
Reading them showed that two were hard to follow: they fed the design random-looking numbers and checked an output far from the planted bug.
Every test was correct, but a careful person could fairly refuse to merge such a test.
On 31 December 2026 the owner decided to improve the tests first and to ask reviewers after that.

- **No reviewer saw the round one tests.** Nobody has given an opinion that this round replaces.
- Round one's results stay in the repository unchanged. Its five tests are set aside and will not be shown.
- Round two uses new changes, so the tests are not judged on the code they were improved on.
- The pass mark and the proof rules are unchanged: all 3 people must say yes to all 5 tests, and "yes, if" counts as no.
- This is the only rerun before asking. The five tests drawn here go to the reviewers, whatever they look like.

## What changed in the engine

Made and tuned on the five changes of round one only:

- Of the tests that pass the proof, the easiest to read wins: few steps, few input changes, plain numbers, and a check on an output close to the edited line.
  Round one took the shortest text.
- A test is tidied after shrinking: plainer numbers, no pointless input changes, and one-cycle pulses in place of held inputs. Each tidying step is kept only if
  the test still tells the bug from the original.
- The text is laid out as a person would write it: a free-running clock, inputs changed at the idle edge, unused inputs grouped at zero, hexadecimal messages, and a
  comment that names the line, the edit it catches and the behavior it records.

The proof is the same: 3 passes out of 3 on the original, then a FAIL line and exit code 1 on the bug.

## 1. Choosing the changes

- The walk goes on through round one's project list from the first project it did not reach (number 258 of 440). If the list ends before 5 changes
  are found, it goes on with the same two searches at `stars:20..49`, in the same order.
- Owners used in round one, the trial or its round 2 are passed over.
- New: a project whose name or description uses the word benchmark, dataset, tutorial, homework, coursework, course, assignment, exercise or example (or a plural)
  is passed over. Round one drew a benchmark of small exercises, where nobody would ever merge a test. Such projects do not answer the question.
- Repaired: a testbench is judged by the largest module it drives **that contains a changed file**. Round one looked at the largest module only and missed a testbench.

The rest of the rules, the limit of one change per project, and "never replaced after its results are seen" are as before.

## 2 and 3. Planting, running and recording

As before. Before the draw, the project's larger tests are run by hand on the missed bugs where that is possible (tests that need a compiler, a fixed folder or a
build step). A bug they catch is a false alarm. It is counted and reported, and its test is left out of the draw, because it was not a gap.

## 4. What the reviewers see

As before, with `review2` in place of `review1` in the draw. The tests are not swapped, edited or tidied after the draw.

## Changes

None to the rules. Notes on the run:

- The engine was cut off by the machine after 8 bugs and started again. It went on with the ninth. No finished bug was run twice.
- The projects' larger tests were run after the engine and before the draw, as section 2 and 3 say. `larger-tests.py` and `whole-pc.sh` were written after the
  5 changes were known, because every project has its own.
