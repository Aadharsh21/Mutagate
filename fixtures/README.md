# Fixtures

Each fixture is a tiny repository with known answers. `base/` is the base commit; `head/`
holds only the files the pull request changes (copied over `base/` to make the head commit).
`packages/core/test/helpers/fixture-repo.ts` builds the git repository and links the
workspace's `node_modules` in, so fixtures need no install of their own.

| Fixture | Known answer |
| --- | --- |
| `js-simple` | The builder's-guide example: 3 rule mutants on lines 2 to 4, `>` to `>=` survives, the other two are killed, line 3 is arid. |
| `jest-cjs` | The same example as `js-simple` in CommonJS, run by Jest 30 instead of Vitest. |
| `jest-ts` | The same example in TypeScript, run by Jest 30 through ts-jest. |
| `jest-esm` | The same example as native ES modules: the test script sets `NODE_OPTIONS=--experimental-vm-modules` and a config file, as many ESM Jest projects do. |
| `untested-file` | The change adds `src/discount.js`, which no test imports: the summary gives it one line, not one per planted bug, and the runner starts once for it. |
| `flaky-tests` | `src/fee.test.js > sometimes fails` alternates between runs (a marker file in `TMPDIR`); the baseline lists it as flaky and it never counts as a killer. |
| `no-tests` | No test files at all: the run exits with code 3 and says "No tests were found." with a fix. |
| `arid-lines` | Both changed lines are logging calls: no mutants, "Changed lines skipped: 2 arid." |
| `lint-in-test-script` | The `test` script runs a fake linter (`lint.js`, rejects `>=`) before Vitest. Mutagate calls the runner directly, so the `>` to `>=` mutant is judged by tests alone and survives; it is never reported as Killed. |
| `rename-only` | The change renames `listGardens`/`gardens`/`garden` to `listPhantoms`/`phantoms`/`phantom` and nothing else: no mutants, "Changed lines skipped: 2 renamed-or-reformatted." |
| `twenty-lines` | A 20-line change with tests, used for the Phase 1 timing check (under 2 minutes). 32 rule mutants, 28 killed, 4 boundary survivors on lines 6 and 14. |
| `ai-mutants` | TypeScript. Every rule mutant that runs is killed, and two that return `null` do not type-check (CompileError), so the function goes to the AI round. With the fake reply in `packages/core/test/ai-pipeline.test.ts`: 2 AI mutants run (one survives: `Math.round` on the result), 1 does not type-check, and duplicate, outside-changed-lines, comment-only, logging-line, bad-lines and wrong-shape edits are each counted once. |
| `uncollected-test` | `vitest.config.js` collects only `src/**/*.test.ts`; the change adds `src/half-negative.test.js`, which is listed as never run with Vitest's own include and exclude patterns. |
| `other-test-setups` | `test` runs only `src/**`; `test:dom` runs `tests/dom` with a second Vitest config and `test:node` runs `tests/node` with `node --test`. `test:node:spec` names the same files as `test:node`, and the first script wins. Both of those changed tests are named with the script that runs them; the changed `src/half.test.js` is run, so it is not listed; `tests/orphan.test.js`, which nothing runs, is the only one listed as never run. |
| `named-test-scripts` | `test` calls `lint`, `test:low` and `test:high`, and the last two run Vitest with their own `--config` and `--root`; the config a bare `vitest run` would read throws. By default only `test:low` runs, the `>=` bug at the limit survives, and the report names `test:high` as not run. With `"testScript": "test:high"` that bug is caught. |
| `browser-tests` | `test` runs Vitest on `src/**`; the changed `e2e/half.spec.js` belongs to Playwright, started by `test:e2e`. It is reported as a test that script may run, not as one that never runs. |
| `monorepo-package` | Run in `packages/cart`, which has no dependencies of its own and imports `../../../shared/limits.js`; Vitest is installed only at the root. Every planted bug is caught except `>=`, which no test at the limit covers. |
| `asserts-a-copy` | The test calls `header()` but asserts on a hand-built string, so all 6 rule mutants survive; probes show changed lines 2 to 4 run, and the file is listed as run but never checked. |
| `ui-only` | The surviving mutants sit inside the React component `Badge` (JSX), so each gap is suspected with `needs-ui-render` and no kill-test call is made. The pure helper `isBusy` in the same file is fully tested. |
