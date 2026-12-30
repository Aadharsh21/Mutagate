# 0010. A small language layer

Date: 2026-12-30. Status: accepted by the owner, 2026-12-30.

**Context.** Thirteen source files import a JavaScript parser or compiler, about a third of `core`
and `cli`, and the executor accepts only Vitest and Jest. Verilog (ADR 0011) needs its own version of
those parts, while the diff reader, work directories, report, comment and gate can stay shared.

**Options.**

1. A separate tool for Verilog. No risk to JavaScript, but two copies of the shared half to maintain.
2. A plugin system. Open to others, but nobody asked for it (CLAUDE.md section 8).
3. Two small interfaces inside `core`: one for reading a language, one for running its tests.

**Decision.** Option 3. `Syntax` covers targeting, rule bugs, tokens and the planner's ranges.
`TestSession` covers the baseline, one run and closing a gap. Files are matched to a language by
extension. A Verilog testbench returns the same `TestOutcome` as a JavaScript test, so `classify()`
and the score do not change. The shape is in `docs/plans/verilog.md`, "Target design".

**Consequences.** Phase V1 moves code without changing behavior, checked against reports saved
before the move. It touches the files that #39, #40 and #42 change, so it waits for them. A third
language would be a reason to look at this again.
