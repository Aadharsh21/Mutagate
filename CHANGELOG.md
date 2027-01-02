# Changelog

All notable user-visible changes. Format follows [Keep a Changelog](https://keepachangelog.com/);
versions follow semantic versioning.

## [Unreleased]

### Added

- `allowFailingTests` in `mutagate.config.json`, 0 by default: how many tests may already fail without
  a planted bug. They are left out, never count as catching a bug, and are named at the top of the
  report and the comment (`failingTests` in the JSON report). With more failing tests, or when none
  passes, Mutagate stops as before, and the message now says how to turn this on.

## [0.1.6] - 2027-01-02

### Fixed

- When the test script runs one test file at a time (`jest --runInBand`, `vitest run
--no-file-parallelism`, one worker), Mutagate does too, and runs one planted bug at a time. Tests that
  share a database or a port used to fail on unchanged code, or to clash with each other and make a
  missed bug look caught. Set `concurrency` to run more planted bugs at once anyway.
- When one script starts the runner twice with different setups (`vitest run && vitest run --config
b.js`), the report now names the command Mutagate did not run. It used to say nothing.
- From the top of a monorepo, when the tests cannot run there, the message now names the packages
  that hold the changed code and have their own test setup, and how to run Mutagate in one.
- Tests that import a package's file with `?raw`, `?url` or `?worker` in a browser-like environment no
  longer stop the run with Vite 7 and older. Vite refused the file ("Denied ID") because the real
  place of `node_modules` is outside Mutagate's work copy.
- When tests fail or do not load on unchanged code, the message now quotes the first error. It used to
  list only the files.
- When the `test` script starts neither Vitest nor Jest (it may run `node --test`) and the tests fail
  without a setup, Mutagate now tries the script that does start one, if there is only one way.
- A package with a Vitest or Jest config file and no test script, as Nx workspaces have, now runs
  without setting `runner`.
- `pnpm "/^test:(unit|types)$/"` in the test script is followed to the scripts it matches.

## [0.1.5] - 2027-01-01

### Added

- `testScript` in `mutagate.config.json`: the package.json script that runs the tests, `test` by
  default. Use it when a project has several test setups, such as `"testScript": "test:unit"`. When
  the tests cannot run, the message now names the scripts that start Vitest or Jest.
- When the test script calls several scripts that run tests, the report names the ones Mutagate did
  not run, because planted bugs only those would catch are counted as missed. The JSON report has them
  in `otherTestScripts`.

### Fixed

- Mutagate now follows a `test` script that calls other scripts (`npm run test:unit`, `pnpm test:node
&& pnpm test:edge`, `run-s test:*`) and starts the runner with their config. It used to start it
  with none, so the first run failed.
- It also keeps the flags in the script that choose the tests: `--root`, `--dir`, `--project`,
  `--environment` and `--mode` for Vitest, `--rootDir`, `--projects`, `--selectProjects`,
  `--testEnvironment` and `--preset` for Jest. It used to keep only `--config`.
- ES-module Jest started as `node --experimental-vm-modules node_modules/jest/bin/jest.js` or with
  `NODE_OPTIONS="$NODE_OPTIONS --experimental-vm-modules"` now runs.
- With Vitest 2, 3 and 4.0, a run no longer stops with "The test runner wrote no report" because some
  test, related or not, imports a file Vite cannot parse. `vitest related` fails on that even when the
  tests pass; Mutagate then picks the tests from the imports.
- In a project with both Vitest and Jest, Mutagate uses the one the test script starts.
- The error quoted when the runner stops is found when the runner prints it in color.

## [0.1.4] - 2026-12-31

### Fixed

- A changed test file is no longer reported as one that "never runs" when another script in
  package.json runs it, with a second Vitest or Jest config or with another runner such as
  `node --test`. The report names that script, and says that planted bugs the file would catch
  are counted as missed, because Mutagate runs only the setup in the `test` script. The JSON
  report has the script in `uncollectedTests[].runBy`. When a script starts a runner that finds
  its own files, such as Playwright or Cypress, the report says that script may run the test
  (`uncollectedTests[].mayBeRunBy`).
- Mutagate now runs in one package of a monorepo whose tests need something outside that
  package: a runner or dependency installed only at the root (npm, Yarn and hoisted pnpm
  workspaces), a shared `tsconfig.json`, or a relative import of a sibling folder. It used to copy
  the package alone, so such runs stopped with "No supported test runner found" or "No tests were
  found". The files around the package are now copied too and the folders linked. In a monorepo
  package, the result cache is dropped when any file outside the package changes.
- When every related test file fails to load, the message says so and names the files, instead of
  "No tests were found".
- When the test runner stops without a report, the message names the error it printed. It used to
  show the last lines of the output, which for Vitest can be the end of a dumped source file.
- `timeBudgetSeconds` now also stops planted bugs that are still running when their share of the
  budget ends. It was only checked before each one started, so with a slow test suite a planted
  bug that never ends could keep a run going long past the budget: a 25-minute budget became a
  45-minute job that was cancelled without a report. A planted bug that is cut off counts as not
  run, like those the budget never reached.
- Mutagate now finds the related tests when the Vitest config sets `root` to a subfolder. It used to
  find none, say that no test file imports the changed file, and count every planted bug as missed.

## [0.1.3] - 2026-12-24

### Changed

- `gate.failUnder` no longer passes a run because the planted bugs that would have failed it never
  ran. Bugs stopped by the time budget or `maxMutants` now count as missed for the gate, so an
  incomplete run passes only if it meets the bar anyway. **If you use `gate.failUnder`, large pull
  requests that passed before can start failing.** To fix that, raise `maxMutants` (default 60) or
  `timeBudgetSeconds` (default 600) so more planted bugs run, or lower `failUnder`; the failure
  message says which limit was hit. Without `failUnder` nothing changes.

### Fixed

- When planted bugs never ran, because the time budget ran out or there were more than
  `maxMutants`, the headline of the comment, the job summary and the terminal says so:
  "checked 18 of 113 planted bugs ...: 17 caught, 95 never ran" instead of "17 of 18 planted
  bugs caught". Such a run no longer says "nothing mutable changed" when nothing ran, or that
  the tests caught everything, and the comment gives the right reason: bugs over `maxMutants`
  and bugs a person ignored used to be blamed on the time budget. In the JSON report,
  `budget.skipped` no longer counts ignored bugs, and the digest has an optional `notRun`
  field; run and comment should use the same Mutagate version, as `@v0` does.
- Removing a statement no longer changes the code around it. In `if (ok) foo();`, and the same
  with `else`, loops and labels, removing `foo();` made the next line the body of the `if`: a
  different bug from the one the report named. Before an `else` or at the end of a block it gave
  code that does not parse, so the bug was never planted. In code without semicolons, removing
  a statement could join the lines around it into one call.

## [0.1.2] - 2026-12-24

### Added

- More built-in mutation rules, used on every run, also without an API key: drop or swap
  method calls (`.replace`, `.trim`, `.filter`, `startsWith`/`endsWith`, `some`/`every`,
  `Math.min`/`Math.max`), regex anchors, quantifiers and classes, strings that are compared or
  matched, array literals, compound assignments, `++`/`--`, and `!x`. On 9 real pull requests
  they planted 28% more bugs for 16% more time; on unjs/ufo's `withoutBase` security fix they
  plant the bug the fix closed, where the old rules planted nothing on that line.
  The step of a `for` loop (`i++`, `i -= 1`) is left alone: turning it around only makes the
  loop run until the time limit.
- A result cache across pushes. A mutant's result is reused while its file, the code it and
  its killing tests import, the tests and the setup are byte-identical; survivors are run again
  whenever any code changes. `--no-cache` (or `cache: false` in the config or the Action) turns
  it off. The Action keeps `.mutagate/cache` between pushes to the same pull request.

- `mutagate comment --lines` puts each proven gap (up to 5) as a review comment on its line,
  with what the test pins and the test in a fold. Later pushes edit the same comments, and a
  gap that is no longer reported says so. The comment action has a `lines` input, off by
  default.

- When Mutagate cannot run (the tests already fail, the setup is wrong, or an internal error),
  the pull request still gets a comment saying why, with the failing tests listed, instead of a
  failed comment workflow. The digest carries this as an optional `stopped` field; run and
  comment should use the same Mutagate version, as `@v0` does.

### Changed

- Mutants that run at the same time share the machine's cores (`--maxWorkers` for Vitest and
  Jest), and their timeout grows to match. Before, on a suite that already used every core,
  four parallel runs could all time out: on one pull request 13 of 13 did, and the time budget
  ran out before most mutants ran.

- Every action Mutagate's Action and workflows use is pinned to a commit hash and kept current
  by Dependabot. The Action passes the base branch between steps as a step output instead of
  through `GITHUB_ENV`, and no workflow keeps git credentials it does not need.

### Fixed

- Planted bugs keep the parentheses around what is left. Dropping the call in
  `(a || b).trim() + "!"` gave `a || b + "!"`, and dropping the `await` in `await (a || b) + 1`
  gave `a || b + 1`: a different bug from the one the report named. `return !(a || b)` no longer
  gets the same planted bug twice.
- Generated tests go beside the existing tests when those import the code through an index
  (barrel) file. They used to go beside the source, where many test runners never look, and
  were then rejected as not collected.
- The comment workflow written by `mutagate init` skips Mutagate runs that were cancelled or
  skipped. A run cancelled by a newer push uploads no report, so posting failed with a red X.
- Releases move the `v0` tag only once npm serves the new version. After 0.1.1, Actions pinned
  to `@v0` failed for about two minutes while npm was still processing the publish.

## [0.1.1] - 2026-12-07

### Fixed

- The npm package declares its `mutagate` command as `dist/main.js`. npm 11 rejected the
  `./dist/main.js` of 0.1.0 at publish time with only a warning. CI now fails on any such
  correction.

### Changed

- Releases publish to npm through trusted publishing only, with no stored token.

## [0.1.0] - 2026-12-07

First public release: the CLI on npm as `mutagate-cli` and the GitHub Actions
`Aadharsh21/Mutagate@v0` and `Aadharsh21/Mutagate/comment@v0`.

### Added (Phase 5)

- Pull request comment: one sticky comment per pull request, updated on every push. It lists at
  most five findings, proven gaps first, each with its test in a fold and the behavior it pins,
  and says how many gaps from the previous push are no longer reported. Under GitHub's size limit.
- Job summary with every finding, added to the GitHub Actions job summary automatically.
- Gate: `gate.failUnder` (percent) and `gate.failOnProvenGaps`, off by default. A failed gate
  exits 1 and says why.
- `mutagate comment`: posts or updates the comment from `digest.json`. It is safe for fork pull
  requests: the comment is re-rendered from a schema-checked digest, and nothing is posted when
  the pull request moved on from the tested commit.
- `mutagate init`: writes `mutagate.config.json` and the two workflows from your lockfile, Node
  version file, build script and test runner. Never overwrites.
- GitHub Actions `Aadharsh21/Mutagate` (run) and `Aadharsh21/Mutagate/comment` (post).
- `mutagate-cli` builds as a single-file npm package (`packages/cli/scripts/release.mjs`).

### Changed

- The default AI model is now `claude-haiku-5-5` (ADR 0006): on the eval it gave more valid
  mutants and accepted kill tests than Sonnet 5.5 at about a tenth of the cost.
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
  were all caught are sent to the model (default `claude-haiku-5-5`, set in `ai.model`). Replies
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
- Phase 4 hardening:
  - Child processes (setup, tests, kill tests, witnesses) get an environment with secret-looking
    variables removed; `passEnv` keeps chosen ones. See `docs/security.md`.
  - `ai.maxCostUsd` (default $0.50) is a hard cap on estimated AI spend per run, with
    `ai.prices` per model.
  - Witness check for AI mutants (prompt `mutants-v2`): each AI mutant must name one call whose
    result differs; Mutagate runs it on both versions and drops mutants that change nothing.
  - Mutants run in parallel, one work directory each (`concurrency`, default one per core, at
    most 4). A Timeout from a parallel run is re-run alone before it counts.
  - Windows and macOS support; Jest 30 (CommonJS and ts-jest) runs end to end.
  - `mutagate explain <mutantId>` and `mutagate ignore <mutantId> --reason "..."`.
  - Mutagate runs on its own pull requests (`.github/workflows/mutagate.yml`).
  - Faster on real repositories: the baseline runs only the tests related to the changed files;
    a file no test imports starts the runner once; mutants on changed lines no test reaches are
    NoCoverage without a run; type checking uses one small program per changed file (5 to 8
    times faster, same verdicts).
  - Runs inside a monorepo package folder; uses the test script's `NAME=value` settings and
    `--config` (ES-module Jest); finds a runner installed once at the workspace top.
  - The summary gives an untested file one line, lists at most 20 other gaps, and shows the time
    per stage (`budget.stagesMs` in the report).
  - Witness, kill-test proof and confirm runs undo any file the run wrote in the work directory.
  - Fewer parallel copies when free disk is short.
  - AI mutant prompts `mutants-v3` to `mutants-v5` (v5 is the default): list the rule mutants
    already planted, limit witnesses to the exports, say a throw is a result, and have the
    rationale work out the witness's results first; 4096 reply tokens. v4 with Haiku in two
    eval runs: 97% and 89% valid on the tuning set, 0% malformed, no rule repeats, no bad
    witnesses (`eval/results/2026-12-04-*`).
  - The time budget covers the whole run: rule mutants start until 70% of it is used, AI mutants
    until 90%, and kill tests stop starting at 100% (reported as "time budget reached").
  - Line coverage comes from probes in the second baseline run, with no extra test run; if only
    the probed run fails, the baseline runs once more without probes and skips coverage.

### Fixed

- Jest runs no longer pass `--bail`, which made Jest 30 skip its JSON report so killed mutants
  read as RuntimeError.
- Test names are now repository paths on macOS (symlinked temp folder) and Windows (short paths).
- A kill test whose proposed file name had a folder, spaces or another suffix was rejected; the
  name is now cleaned instead. Two kill tests asking for the same name get separate files.
- One witness ending in a `//` comment no longer breaks the other witnesses in its file.
- Witnesses and kill tests for code in a monorepo package now go in the package's own `test/`
  folder, where the runner collects them.
- A baseline load failure names the test files that failed to load. A missing runner message
  names the test script and points at `--cwd` when the script hands tests to other packages.
- "No test files found" with no report (older Vitest) is a run with zero tests, not a crash.
