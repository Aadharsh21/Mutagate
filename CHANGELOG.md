# Changelog

All notable user-visible changes. Format follows [Keep a Changelog](https://keepachangelog.com/);
versions follow semantic versioning.

## [Unreleased]

### Changed

- The npm package is named `mutagate-cli` (the name `mutagate` is taken on npm). The command
  it installs is still `mutagate`.

### Added

- Repository skeleton: npm workspaces, strict TypeScript 6.0, ESLint (typescript-eslint strict),
  Prettier, Vitest, GitHub Actions CI on Node 22 and 24.
- `docs/research-log.md` with the prior-art gate and the plan's "verify before relying" checks.
- Phase 0 study protocol (`study/protocol.md`).
- Phase 0 study scripts: sampler, per-PR StrykerJS runner with network isolation, resumable batch
  driver with the protocol's stop rule.
- Licence: FSL-1.1-ALv2 (`LICENSE.md`).
- Study and demo site (`site/`): how Mutagate works, the live Phase 0 board and a survivor explorer.
- Phase 0 study finished (`study/findings/phase0.md`): outcome rethink; plan v3 narrows the kill-test promise (ADR 0003).
- `mutagate run` (Phase 1): reads the pull request's diff, targets changed lines, plants rule
  mutants (10 operators), validates them, runs a two-run baseline that detects flaky tests, runs
  each mutant with Vitest or Jest, and writes a JSON report (also in the mutation-testing-report
  schema) plus a terminal summary with one plain sentence per gap. Exit codes: 0 ok, 1 gate,
  2 usage or config, 3 baseline, 4 internal.
- Changed lines that only rename identifiers or reformat code are skipped and reported as
  `renamed-or-reformatted`.
- AI-written mutants (Phase 2): when `ANTHROPIC_API_KEY` is set, functions whose rule mutants
  were all caught are sent to the model (default `claude-sonnet-5-5`, set in `ai.model`). Replies
  are schema-checked, cached in `.mutagate/cache/ai`, capped (`ai.maxCalls`, `ai.maxMutants`),
  and pass the same checks as rule mutants. Every discarded edit is counted by reason. `--no-ai`
  turns them off; without a key the run says AI was off and why.
- TypeScript mutants that add a type error are reported as CompileError and never run.
- Detector: test files the change added that the runner never collects, with the runner's own
  patterns as the reason.
- Detector: files whose tests run the changed code (measured with probes) but catch none of the
  planted bugs.
- Gap lines show `file:line:column`.
- Kill tests (Phase 3): for each surviving mutant that a short unit test can reach (decided from the
  syntax tree, no model), the model proposes a test; Mutagate rejects it before running for network,
  real clock, randomness, sleeping or mocking the code under test, then proves it: 3 of 3 passes on
  the original, a test failure on the mutant, a new file only. One retry gets the real failure.
  Accepted tests are re-run together to confirm each mutant dies, written to `.mutagate/tests/`
  with `.mutagate/kill-tests.patch`, and never committed. Every gap is "proven" (test and the
  behavior it pins) or "suspected" with a reason such as `needs-ui-render` or `test-rejected`.
- `npm run eval:prompt` and the `prompt-eval` workflow score prompts against fixed fixtures.
