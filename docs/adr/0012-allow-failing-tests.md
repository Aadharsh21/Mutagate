# 0012. A project may allow a few tests that already fail

Date: 2027-01-02. Status: accepted by the owner, 2027-01-02.

**Context.** One test that fails on unchanged code stopped every run. Of the study's 32 stopped
attempts, at least 2 stopped for a single such test (`study/findings/stopped-attempts-rerun.md`).

**Options.**

1. Leave failing tests out by default. Most runs start, but a broken suite can pass unnoticed.
2. Leave them out only when the config says so.
3. Keep stopping.

**Decision.** Option 2, as a number: `allowFailingTests`, 0 by default. A number and not a switch, so a
suite that breaks further stops the run again.

**Consequences.** A left-out test can never count as catching a planted bug, so the score can only go down.
The report names these tests above the findings. Test files that do not load still stop the run, because
nobody can tell how many tests they hold. Runs with left-out tests cannot stop at the first failure,
so they are slower.
