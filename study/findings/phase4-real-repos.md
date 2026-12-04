# Phase 4: Mutagate on real agent pull requests

Date: 2026-12-03. Plan Phase 4, task 6. Data: `study/data/phase4-real-repos.csv`. Script:
`study/scripts/real_repo_run.py` (Phase 0 setup, then `mutagate run --no-ai` in the package folder
that depends on Vitest or Jest, with no network). Machine: the 2-core cloud workspace, so 2 mutants
ran at a time. AI was off: the API key lives only in GitHub, and these runs measure the engine.

## Pull requests

Twelve pull requests from the Phase 0 sample whose environments worked then, plus one that did not
clone:

| Pull request               | Result      | Seconds | Caught / planted | Notes                                                                                  |
| -------------------------- | ----------- | ------: | ---------------: | -------------------------------------------------------------------------------------- |
| agent-era/devteam#12       | ran         |      30 |           0 / 16 | Tests import `MainView` but never run the changed lines; all 16 skipped as unreachable |
| michaellatman/mcp-get#131  | ran         |       5 |            0 / 9 | The agent's new `pr-check.test.js` is never collected (Jest matches only `*.test.ts`)  |
| dyoshikawa/rulesync#877    | ran         |       2 |            0 / 0 | One changed line, nothing to mutate                                                    |
| mantoni/beads-ui#28        | ran         |     239 |           4 / 47 | Slowest: 47 mutants at about 9 s each                                                  |
| team-mirai/marumie#328     | ran         |      15 |           0 / 40 | No test imports the changed chart file                                                 |
| bfirsh/jsnes#545           | ran         |      11 |            0 / 6 |                                                                                        |
| openclaw/clawhub#872       | ran         |     155 |           5 / 13 | Type checking a large Convex program is most of the time                               |
| pensarai/apex#297          | ran         |      95 |          10 / 27 |                                                                                        |
| pensarai/apex#388          | ran         |      26 |           0 / 51 | Older Vitest writes no report when no test is related; now read as zero tests          |
| phantompane/phantom#47     | unsupported |       8 |                  | Uses `node --test`; the message names the script                                       |
| ajnart/dcm#53              | unsupported |       4 |                  | Uses `bun test`                                                                        |
| Huxpro/vue-lynx#1          | unsupported |       1 |                  | The test script changes into another folder; the message points at `--cwd`             |
| adcontextprotocol/adcp#546 | not run     |         |                  | The checkout alone did not fit in 7.6 GB of free disk                                  |

**Acceptance (plan Phase 4):** on the first ten (devteam to phantom), the median run took 21 s and
the slowest 239 s, under the 5-minute target. No run crashed: every one that did not run printed
what happened, why, and what to do.

## Problems found and fixed

Each one has a fixture or test:

- **ES-module Jest could not run.** `NODE_OPTIONS=--experimental-vm-modules` and `--config` from
  the test script are now passed to the runner (mcp-get; fixture `jest-esm`).
- **No changed files in a monorepo package.** `git diff --relative` now reads paths from the
  package folder.
- **Type checking was slow.** Taking 30 to 180 s per run, it was most of the wall time. Each
  changed file now gets its own small program, and unchanged files are parsed once. Results were
  identical before and after on all five TypeScript repositories:
  - marumie: 86 s to 15 s;
  - apex#388: 200 s to 26 s;
  - devteam: 58 s to 30 s.
- **The baseline ran the whole suite twice.** clawhub spent 130 s on 802 tests. It now runs the
  tests related to the changed files.
- **Mutants ran on lines no test reaches.** One instrumented run per file now finds them, and they
  count as NoCoverage without a run (devteam, marumie).
- **Too much output.** Forty gap lines for one untested file now read as one line, and the list is
  capped at 20.
- **Unclear messages.** A baseline load failure now names the broken test files. Missing-runner
  messages name the test script and point at `--cwd` when it hands tests to other packages.
- **The disk filled.** One repository was copied once per parallel worker. Copies may now use at
  most half the free space.
- **No timing breakdown.** Wall time per stage is now in the report and the summary.

## Not yet done

- clawhub still spends 76 s type-checking 33 mutants: one program per mutant over a large import
  closure. A shared checker would need a different TypeScript API.
- `node --test` and `bun test` are not supported (plan: Vitest and Jest).
- The owner's own repositories were not run yet.
- Runs with AI on were not done here; Mutagate's own pull requests run with AI in GitHub Actions.
