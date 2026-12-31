# Early check protocol: would anyone merge these tests?

Written on 31 December 2026, before any project for this check was searched for, listed or downloaded. Only two
numbers were known: how many repositories each search below returns (289 and 151).
It covers steps V0b.1 to V0b.4 of `docs/plans/verilog.md`. Later changes go under "Changes" at the end, with a reason.

## Question

On real changes to real Verilog projects, what does the trial engine find, and would people who write Verilog merge
the tests it produces?

## 1. Choosing the changes

**Projects.** Two GitHub repository searches, `language:Verilog` and `language:SystemVerilog`, each with
`stars:>=50 pushed:>=2025-01-01 archived:false fork:false`, sorted by stars. The two lists are merged, ordered by stars
and then by name, and walked from the top. A project is passed over when:

- its owner had a project in the trial or in round 2, or already has a change in this check;
- GitHub reports more than 100 MB for it;
- it has cocotb, MyHDL, UVM, SVUnit or Verilator C++ tests. The check cannot run those, so a bug they would catch would be
  reported as missed.

**Changes.** In a project, the 30 newest commits on the default branch that edit a `.v` or `.sv` file which already existed are tried,
newest first. A merge commit is skipped, because its parts are tried on their own. The first one that meets all of
these is used:

1. A testbench passes the rules of `round2/pick.py` at that commit: it runs in Icarus as downloaded in under 10 seconds,
   twice with the same output, it has a pass or fail word and a comparison, its design has at most 3,000 lines, exactly one clock and
   no latches, and Yosys can read it.
2. That testbench is healthy: its output on untouched code has no line that complains, other than a count of zero such as `errors: 0`.
3. The commit changed at least one design file that this testbench uses.
4. At least 5 bugs can be planted on the lines it changed. Whitespace-only edits are not changes.

The walk stops at 5 changes, one per project. It never runs a testbench on a planted bug, so the choice cannot depend on the result.
**A change is never replaced after its results are seen**, even if nothing was missed or the engine fails on it.

## 2. Planting and running

- Bugs are planted only where the edited code overlaps a changed line. Operators are those of the plan: no clock edge
  swaps, and nothing inside `$display` and similar calls. At most 40 per change, chosen by the hash rule of the trial.
- A bug counts as missed only if **every** testbench of the project that uses the changed file and meets rules 1 and 2 misses it.
  In the trial one testbench was enough.
- The engine is the one from round 2 with its proof rules unchanged. The copy differs in three ways, all made before
  the walk: changed lines only, `$display` cells are left out of the harmless proof (the known fix from round 2), and the test's
  module name and first comment follow the plan (the design, the line, and one "pins" sentence).
- All downloaded code runs in a sandbox: no network, no environment variables from the machine, and only its own work folder is writable.

## 3. What is recorded

Every planted bug with its outcome: caught, hung, missed, and for missed ones proven, harmless or undecided. The length of each test, the
time taken, and every setup failure. For the walk: every project looked at and why it was passed over.
Every proven test is run again by a separate script that shares no code with the engine.

## 4. What the reviewers see

- **5 tests**, the same for all 3 people. From each change, the proven test whose bug has the lowest SHA-1 of
  `review1` plus its id. If a change has none, the next lowest of the other changes fills the place, going round the changes in order.
  If there are fewer than 5 proven tests in total, all of them are shown.
- With each test: the project, the change, the lines it edited, the planted bug and the test, exactly as the engine wrote it.
- One question for each: **would you merge this, and if not, why?**
- Reviewers are told that the tests are generated. They are not told what the pass mark is.
- Aadharsh asks the reviewers. Nobody from the projects is contacted.

**Pass:** all 3 people answer yes for every test they were shown. This is the strict reading of the owner's rule. A "yes, if" counts as no,
and the condition is written down.

The tests are not swapped, edited or tidied after this file is committed, even when one of them looks bad.
Anything found wrong with a shown test is reported beside the result.

## Changes

- After the run (mistake found and repaired): `pick-change.py` judged a testbench by the largest module it drives, so a testbench that
  drives the changed module next to a larger one was left out, against section 2. `recheck.py` looks at all of them. There was one that
  runs, in the Cave project, and it misses the same 9 bugs, so no result changed.
- After the run (addition): some projects have larger tests that need a compiler, a fixed folder or a build step, so rule 1 leaves them out.
  They were run by hand on the missed bugs where that was possible. What they caught is reported as false alarms. The counts, the choice of
  tests and the tests themselves stay as they were.
