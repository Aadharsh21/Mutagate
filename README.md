# Mutagate

[![npm](https://img.shields.io/npm/v/mutagate-cli)](https://www.npmjs.com/package/mutagate-cli)
[![CI](https://github.com/Aadharsh21/Mutagate/actions/workflows/ci.yml/badge.svg)](https://github.com/Aadharsh21/Mutagate/actions/workflows/ci.yml)
[![Licence: FSL-1.1-ALv2](https://img.shields.io/badge/licence-FSL--1.1--ALv2-blue)](LICENSE.md)

> Coverage tells you which lines ran. Mutagate tells you which changed lines your tests would
> actually defend, and hands you a proven test for each one they would not.

```sh
npx mutagate-cli run    # try it on your current branch: no account, no API key needed
```

## Why

In a study of 120 pull requests written by AI coding agents on GitHub, Mutagate planted small
bugs in the lines each one changed. Of the 16 whose test suites could run, **10 had tests that let
at least one behavior-changing bug through**. Most of the other surviving bugs were in logging
or code where a change does not matter, which is why Mutagate reports gaps, not a raw score.
Method, data and every log: [`study/findings/phase0.md`](study/findings/phase0.md).

## Numbers

| What was measured                                        | Result                                        |
| -------------------------------------------------------- | --------------------------------------------- |
| Generated tests that passed the proof, two eval runs     | 49 of 49 and 49 of 50                         |
| Accepted tests that still fail the bug when run again    | 100%                                          |
| Median run on 10 real agent pull requests (rule mutants) | 21 s (slowest 239 s)                          |
| Mutagate on its own pull request #7                      | 69 planted, 56 caught, 6 proven tests, $0.026 |
| Mutagate's own test suite                                | 369 tests                                     |

Sources: [`eval/results/2026-12-06-mutants-v5-haiku-two-runs.md`](eval/results/2026-12-06-mutants-v5-haiku-two-runs.md),
[`study/findings/phase4-real-repos.md`](study/findings/phase4-real-repos.md),
[`PROGRESS.md`](PROGRESS.md).

## What it does

"The tests pass" is how most code gets merged, including code an AI agent wrote. Mutagate checks
whether that means anything. On every pull request it plants small bugs (mutants) in the lines the
pull request changed and runs your tests against each one. When a bug gets through, it writes a
test that catches it and proves the test before showing it to you: the test passes on your code
three runs out of three and fails on the bug with an assertion. Every claim comes from an actual
test run. None of it is a model's opinion.

## What you get on a pull request

One comment, updated on every push:

> ### Mutagate: 3 of 4 planted bugs caught on the lines this change touched
>
> 1 proven gap · 0 suspected gaps · score 75%
>
> 1. **Proven gap** at `src/cart.ts:2`: the comparison `>` becomes `>=`, so the boundary value is
>    treated the other way, and every existing test still passed.
>
>    A new test catches it. It pins this behavior: "a total exactly at the limit can check out".
>    Check that this is what the code should do.
>
>    ```ts
>    test("total exactly at limit can check out", () => {
>      expect(canCheckout(100, 100)).toBe(true);
>    });
>    ```
>
> A generated test asserts what the code does today. It shows the tests now notice this change,
> not that the code is right.

This example is the worked example in [`CLAUDE.md`](CLAUDE.md#2-the-whole-system-in-one-worked-example)
put through the real renderer. The test sits in a fold in the real comment.

- **Proven gap:** a bug the tests miss, plus a new test that catches it and passed the proof.
- **Suspected gap:** a bug the tests miss with no proven test yet, and the reason (no test ran
  that line, it needs a network or a rendered UI, the AI call failed...).
- The comment lists at most five findings, proven ones first. The job summary lists all of them,
  and the run's artifact holds the JSON report, every proven test and a `git apply`-able patch.

## Quick start

```sh
npx mutagate-cli init    # writes mutagate.config.json and two workflows, never overwrites
npx mutagate-cli run     # try it locally against your default branch first
```

`init` reads your lockfile, Node version file, build script and test runner. It writes:

- `.github/workflows/mutagate.yml`: runs on `pull_request` with read-only permissions, uploads
  the report.
- `.github/workflows/mutagate-comment.yml`: runs on `workflow_run` after it, and only posts the
  comment. It never runs pull request code, so it works for fork pull requests too. GitHub starts
  it only once it is on your default branch.

Or add the step to the job that already runs your tests, after install and build:

```yaml
- uses: Aadharsh21/Mutagate@v0
  with:
    anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }} # optional
```

Without an API key Mutagate runs its rule mutants only and reports suspected gaps. With one, it
also plants AI-written bugs that look like real mistakes, and it writes the proven tests, using
`claude-haiku-5-5` by default. The spend is capped per run (`ai.maxCostUsd`, default $0.50) and
reported in the summary.

## Blocking merges (optional)

Mutagate is advisory by default: it never fails the build. To make it a gate:

```json
{ "gate": { "failUnder": 70, "failOnProvenGaps": true } }
```

`failUnder` is a percentage of planted bugs caught on the changed lines. Planted bugs that never ran,
because of `timeBudgetSeconds` (default 600) or `maxMutants` (default 60), count as missed here, so
an incomplete run passes only if it meets the bar anyway. On large pull requests you may need to
raise both. A run that plants nothing never fails it. `failOnProvenGaps` looks only at gaps the run
found. A failed gate exits 1 and the comment says why.

## How it compares

|                                                | Coverage |  Mutation testing (StrykerJS, PIT)   | AI review bots  |          Mutagate          |
| ---------------------------------------------- | :------: | :----------------------------------: | :-------------: | :------------------------: |
| Shows untested behavior, not just unrun lines  |    no    |                 yes                  | by reading code |            yes             |
| Fast enough for every pull request             |   yes    | with line ranges or incremental mode |       yes       |            yes             |
| AI-written bugs that look like real mistakes   |    no    |                  no                  |       no        |            yes             |
| Writes a test for each gap                     |    no    |                  no                  |    sometimes    | when the code is reachable |
| The test is checked by running it, not trusted |    no    |                  no                  |       no        |            yes             |

On the eval set, 46 of 48 generated tests passed the proof and all 46 failed the bug again when
re-run (`eval/results/2026-12-04-mutants-v4-claude-haiku-5-5-all-killtests.md`).

Closest tools: Reapr and Tautest scope StrykerJS to a pull request's changed lines and report
survivors. As of the last check (`docs/research-log.md`), neither writes or proves tests.

## Limits

- JavaScript and TypeScript with Vitest or Jest only.
- On the ten real pull requests of Phase 4, the median run took 21 seconds and the slowest 239.
  Repositories whose related tests take minutes take minutes per planted bug. The time budget
  stops the run, and the headline then says how many planted bugs never ran.
- It runs your tests and model-written test code in a temporary copy of the repository, with
  secrets removed from every process it starts. It is not a sandbox: run it where you would run
  the pull request's tests. Details: [`docs/security.md`](docs/security.md).
- A generated test locks in what the code does today, right or wrong. That is why each one comes
  with a "pins" sentence for a person to check.
- GitHub reactions apply to the whole comment, so feedback is per comment, not per finding.

## Status

**v0.1.1, early.** On npm as [`mutagate-cli`](https://www.npmjs.com/package/mutagate-cli) and usable
as `Aadharsh21/Mutagate@v0`. Not on the GitHub Marketplace yet. The engine works end to end on
Linux, macOS and Windows. Bug reports and "it missed this" examples are the most useful thing you
can send: open an issue. Progress: [`PROGRESS.md`](PROGRESS.md). Design:
[`PROJECT_PLAN.md`](PROJECT_PLAN.md).

## Prior art

Mutation testing is decades old and AI-assisted mutation is active research. Mutagate builds on
StrykerJS, PIT, Google's and Meta's published work, LLMorpheus, LLMutantKiller and others. See
[plan section 2](PROJECT_PLAN.md#2-prior-art-and-where-this-project-differs) and
[`docs/research-log.md`](docs/research-log.md).

## Licence

[Functional Source License 1.1, Apache 2.0 future licence](LICENSE.md) (FSL-1.1-ALv2). You can use,
modify and share the code for any purpose except a competing commercial product. Each release
becomes Apache 2.0 two years after it is published.

## Developing

Requires Node.js 22.12 or later.

```sh
npm ci
npm run check   # format, lint, type-check, tests
```

Read [`CLAUDE.md`](CLAUDE.md) before contributing. It is the working guide for humans and agents.
