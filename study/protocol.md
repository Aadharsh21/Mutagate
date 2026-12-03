# Phase 0 study protocol: do merged agent pull requests have test gaps?

Written 2026-11-17, **before any data was fetched or inspected**, and committed first, as plan
section 10 (Phase 0) and section 15.3 require. Any later change to this file is listed in the
change log at the bottom with its reason and date, and must not be made after seeing results
unless the reason is a mechanical problem (for example a field name that does not exist).

## 1. Question

In merged pull requests written by coding agents, on the lines the pull request changed, do
existing tests miss behavior changes that a reasonable reviewer would want caught?

This is a feasibility check with about 20 pull requests, not the Phase 6 study. It decides go or
no-go for building the product.

## 2. Sampling frame

- **Dataset:** AIDev ([hao-li/AIDev](https://huggingface.co/datasets/hao-li/AIDev)), release v5
  (cutoff 2026-03-31), the **AIDev-pop** subset (repositories with more than 100 stars), tables
  `pull_request` and `repository`. The exact Hugging Face revision (commit hash), download date,
  licence text and a SHA-256 of every downloaded file are recorded in
  `study/data/MANIFEST.md`. Raw data is never committed; `study/scripts/` fetches it.
- **Why AIDev-pop:** popular repositories are more likely to have a working test suite and a
  reproducible build, and the result is more relevant to teams that would adopt the tool.
  This biases the sample toward better-tested projects; the write-up must say so.

## 3. Eligibility (applied in this order, every exclusion counted by reason)

1. The pull request is merged (`merged_at` is not null).
2. The repository's primary language is JavaScript or TypeScript. (Java is deferred: see the change log.)
3. The repository is still clonable over `git` and the pull request head ref
   `refs/pull/<number>/head` can be fetched.
4. The pull request diff (see section 4) changes at least one **non-test source file** with
   extension `.js .jsx .mjs .cjs .ts .tsx .mts .cts` or `.java`. A file counts as a test file if
   its path contains a directory named `test`, `tests`, `__tests__`, `spec` or `e2e`, or its name
   matches `*.test.*`, `*.spec.*`, `*Test.java`, `*Tests.java` or `*IT.java`. Generated and vendored
   paths (`dist/`, `build/`, `vendor/`, `node_modules/`, `*.min.js`, `*.d.ts`) do not count.
5. The changed non-test source lines total **at most 400 added or modified lines** across the
   pull request. Reason: mutation cost grows with changed lines and Phase 0 has a fixed compute
   budget. This excludes large pull requests; the count of such exclusions is reported.
6. The repository at the pull request head has a test suite: for JS/TS a `test` script in the
   relevant `package.json` that is not npm's default `echo "Error: no test specified"`; for Java a
   `pom.xml` or `build.gradle(.kts)` with at least one file under `src/test/java`.

## 4. What is measured, per pull request

- **Commit under test:** the pull request head (`refs/pull/<n>/head`), not the merge commit.
  Reason: merge commits of merged pull requests are not exposed as refs, and finding them needs
  the GitHub API, which this environment cannot reach. The head is what the agent submitted and
  what reviewers saw. This deviates from plan section 10 (Phase 0, task 3) and is noted there.
- **Base:** if the head is already on the default branch (merged with a merge commit), the base
  is `git merge-base M^1 <head>` where `M` is the merge commit whose second parent is the head;
  otherwise (squash or rebase merges) it is `git merge-base <head> <default-branch tip at fetch
time>`. If neither works the pull request is recorded as `base-not-found`. The diff is
  `git diff --unified=0 --no-color --find-renames <base> <head>`, keeping only the `+` side of
  each hunk (plan section 6.1).
- **Baseline:** install dependencies with the repository's lockfile (`npm ci`, `pnpm install
--frozen-lockfile`, `yarn install --immutable`, `mvn -q -DskipTests install` or
  `./gradlew assemble`), then run the test suite **twice**. If any test fails both times the pull
  request is recorded as `baseline-failing` and not analyzed. If the suite passes once and fails
  once it is recorded as `baseline-flaky` and not analyzed (the suite-level exit code cannot say
  which test is flaky, so it cannot be excluded from killing).
- **Isolation:** dependencies install with install scripts disabled while the network is on. The
  baseline and StrykerJS run inside a fresh network namespace (`unshare -rn`) with only loopback
  up (`study/scripts/netless.py`), so repository code never runs with network access.
- **Mutation:** StrykerJS 10.x for JS/TS with `mutate` set to the changed line ranges of the
  non-test source files (documented `file:start-end` syntax), using the repository's test runner
  (Vitest, Jest or Mocha runner, otherwise the command runner). PIT (latest release) for Java with
  `targetClasses` set to the classes in the changed files; the XML report is then filtered to
  mutants on changed lines. Default operator sets, no custom operators, no AI mutants in Phase 0.
- **Budget:** 60 minutes wall time per pull request for install + baseline + mutation. A pull
  request that exceeds it is recorded as `timeout` with whatever partial results exist.
- **Recorded per pull request:** repository, number, agent, head SHA, base SHA, changed source
  lines, mutant counts by status (Killed, Survived, NoCoverage, Timeout, CompileError,
  RuntimeError), wall time, and the outcome (`analyzed` or the failure reason).

## 5. Labelling survivors

Every mutant with status **Survived** or **NoCoverage** on a changed line gets exactly one label:

| Label        | Definition                                                                                                                                                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `real-gap`   | The mutant changes observable behavior that the pull request introduced or modified, a reviewer would reasonably expect a test to notice, and a test could check it through a public interface without unreasonable setup.     |
| `equivalent` | No input can tell the mutant from the original (or only through undefined or implementation-private behavior).                                                                                                                 |
| `arid`       | The mutated code is logging, metrics, tracing, debug output, the text of an error message, comments-as-strings, or pure styling (CSS class strings, colors). Matches plan section 6.2.                                         |
| `noise`      | Behavior changes, but a test for it would be low-value: timing or tuning constants, defensive branches that are unreachable from public entry points, performance-only caching, or code that only runs in development tooling. |

For each `real-gap` the rater also records `killable`: `yes` if they can sketch a killing test in
a few lines, `hard` if it needs heavy setup (network, UI rendering, database), `no` otherwise.

- **Rater:** the builder (an AI agent, Claude) labels all survivors in this phase, from the
  diff and the surrounding code, before reading the pull request title, description or review
  comments, to avoid being anchored by the stated intent. The agent label is visible in the data
  and cannot be fully hidden.
- **Check:** the owner reviews every `real-gap` label in the three worked examples and at least
  five other randomly chosen labels (seed below). Disagreements are reported, not overwritten.
- Phase 0 has a single rater, so no agreement statistic is computed. Two raters and Cohen's kappa
  are required in Phase 6.

## 6. Sampling and stop rule

1. Build the eligible list from steps 1 and 2 of section 3 using the downloaded tables only.
2. Shuffle it with Python's `random.Random(20261117).shuffle`, after sorting by
   `(repo_url, number)` so the order is reproducible.
3. Walk the shuffled list in order, applying steps 3 to 6 and then the measurement. Every
   attempted pull request is logged with its outcome, including every failure reason
   ("could not build" is data).
4. At most **two pull requests per repository** are analyzed, so one large project cannot
   dominate.
5. **Stop** when 20 pull requests are `analyzed`, or 120 candidates have been attempted, or
   24 hours of total compute have been used, whichever comes first. If the stop is reached with
   fewer than 20 analyzed, report the number reached; do not change the rules to reach 20.
6. Do not stratify by agent or language in Phase 0. Report the agent and language mix as found.

## 7. Outcomes and decision rule (fixed in advance)

- **Primary outcome:** the share of analyzed pull requests with **at least one `real-gap`
  survivor**.
- **Secondary:** survivors per pull request by label; mutation score on changed lines
  (`(Killed + Timeout) / (Killed + Timeout + Survived + NoCoverage)`); share of survivors that
  are `NoCoverage`; share of `real-gap` survivors marked `killable: yes`; build failure rate and
  reasons; runtime per pull request.
- **Go:** at least 25% of analyzed pull requests (5 of 20) have a `real-gap` survivor
  _and_ at least half of all `real-gap` survivors are `killable: yes`. The second condition
  guards the product's core promise, which is to hand over a proven test.
- **No-go:** fewer than 25% have a `real-gap` survivor. Then stop and rethink scope with the
  owner (plan section 10, Phase 0 acceptance).
- **Rethink:** at least 25% have a gap but fewer than half of the gaps are `killable: yes`. The
  problem is real but the test-generation promise is weak; discuss with the owner before Phase 1.
- With 20 pull requests the estimate is rough (a 95% interval on 5 of 20 spans about 9% to 49%).
  Report the interval and do not overstate it.

## 8. Outputs

- `study/data/MANIFEST.md`: dataset revision, download date, licence, file hashes.
- `study/data/phase0-attempts.csv`: one row per attempted pull request with its outcome.
- `study/data/phase0-survivors.csv`: one row per labelled survivor.
- `study/findings/phase0.md`: the table, three worked examples (one survivor each, with the diff,
  the mutant, the label and a sketched killing test), limits, and the written go or no-go.

## 9. Limits known in advance

- AIDev-pop and the 400-line cap bias toward popular projects and small pull requests.
- The commit under test is the pull request head, not the merge commit.
- A single AI rater labels survivors. The owner check in section 5 is the only human review.
- Default Stryker and PIT operators only; findings say nothing about AI-written mutants yet.
- Repositories that fail to build are excluded, which may bias toward healthier projects.

## Change log

- 2026-11-17: first version, written before data access.
- 2026-11-17, still before any AIDev data was fetched or seen (mechanical reasons only):
  - Java removed from Phase 0 scope. Maven Central (`repo.maven.apache.org`) is blocked by this
    workspace's network policy, so no Java build can resolve dependencies here. Java PRs would
    all fail for an environmental reason, which says nothing about the repositories. The Java
    half runs in Phase 5 or Phase 6 on a machine with Maven access. The owner is asked to confirm.
  - Base selection made precise for merge-commit merges (the plain merge-base of a merged head is
    the head itself, which gives an empty diff).
  - Suite-level flaky baselines are recorded as `baseline-flaky` and not analyzed.
  - Isolation method recorded (install scripts off; tests and mutation run without network).
  - Validated the runner on one public, non-sample pull request (unjs/ufo#335, not from AIDev):
    `analyzed`, 5 mutants on 4 changed lines, 4 killed, 1 survived. This is a tool check, not a
    data point.
- 2026-11-17, still before any AIDev data was fetched or seen: the candidates file keeps the
  first 1,000 shuffled rows (the stop rule needs at most 120); the manifest records the full
  count. Checkouts live outside this repository, after a validation run showed a nested checkout
  picking up this repository's own Vitest config and running zero tests.
- 2026-11-17, after sampling, during the first batch run (tool fixes, no rule changes): the run was
  stopped after 2 attempts and both results were discarded, because inspection showed runner bugs,
  not repository properties. (1) Dependencies were installed only at the repository root, so a
  package with its own lockfile (Metaculus/metaculus#4257, `front_end/`) had no `jest` and was
  wrongly recorded `baseline-failing`. Installs now run from the nearest lockfile at or above each
  package. (2) StrykerJS's in-place backup lived inside the package, and Jest ran the backup's
  test files too. The temp folder now lives outside the checkout. The batch restarts from
  candidate 1.
- 2026-11-17, during the batch (environment fix, no rule change): Automattic/wp-calypso#108482
  failed to install because Corepack downloads Yarn 2+ from `repo.yarnpkg.com`, which the study
  workspace blocks. The runner now sets `COREPACK_NPM_REGISTRY` so Corepack takes Yarn from the
  npm package `@yarnpkg/cli-dist` (supported in Corepack 0.36, checked in its source). That row was
  removed and the pull request re-queued; no other attempt used Yarn 2+. Failures caused by the
  study environment rather than the repository (for example stellar/js-stellar-base#941, whose
  suite also launches headless Firefox, absent here) stay in the data with their recorded outcome
  and are reported separately in the findings.
- 2026-11-21, during the batch (tool fix, no rule change): Automattic/wp-calypso#108482 ran its
  whole suite at the repository root and both baseline runs hit the runner's 900-second limit. The
  runner recorded that as `baseline-failing`, which is wrong: a run that times out has not failed,
  and section 4 calls a pull request over budget `timeout`. Classification moved into
  `baseline_outcome()` (unit-tested); any baseline timeout is now `timeout`. The wp-calypso row
  was reclassified from its recorded exits by that function, not re-run.
- 2026-11-21, labelling clarification (no rule change): StrykerJS mutates every expression on a
  changed line, including parts of the line the pull request did not modify. The `real-gap`
  definition already requires behavior the pull request introduced or modified, so such mutants
  are never `real-gap`. They are labelled `noise` with a note starting `outside-pr-change:` so they
  can be counted and reported separately. This can only lower the real-gap share.
- 2026-11-21, during the batch (tool fix, no rule change): accomplish-ai/accomplish#166 and
  Kha-kis/arr-dashboard#136 and #112 were recorded as `runner-error` because `git merge-base`
  exited 1: the pull request head shares no commit with today's default branch, whose history
  was rewritten after the pull request. Section 4 already calls this `base-not-found`. The runner now records
  it that way (fixture-tested), and the three rows were reclassified after reproducing the exit by
  hand, not re-run.
- 2026-11-21, during the batch (tool fix, no rule change): adcontextprotocol/adcp#382's checkout
  alone (about 11 GB, mostly a committed `dist/`) filled the study workspace's disk, which crashed
  the batch before a row was written. A retry then failed in `git clone` for the same reason and
  was reclassified from `clone-failed`. The runner now frees the checkout before writing results
  and records a full disk as `disk-full`, an environment-caused outcome (unit-tested). The batch
  pauses when less than 3 GB is free instead of starting another pull request.
- 2026-11-21, during the batch (tool fixes, no rule change): (1) Bun lockfiles were refused by the
  runner, so four pull requests were recorded `install-failed` for a runner limitation. Bun is
  now installed like the others (`bun install --frozen-lockfile --ignore-scripts`). (2) Without a
  `packageManager` pin, Corepack ran the newest pnpm, which rejects older lockfiles and ignores
  the package.json `pnpm` field; two pull requests failed for that. The runner now picks the pnpm
  version that writes the repository's lockfile version (unit-tested). (3) kortix-ai/suna#2657
  was recorded `runner-error` because the builder stopped the batch while it ran (broken pipe).
  These seven rows were removed and the pull requests re-queued, as was done for wp-calypso.
- 2026-11-21, during the batch (tool fix, no rule change): adding StrykerJS with Yarn ran the
  dependencies' build scripts (Yarn 2+) or install scripts (Yarn 1) with the network on, which
  the isolation rule forbids; expo/expo#42963 failed when one of those scripts tried a download.
  Stryker is now added with `--mode=skip-build` or `--ignore-scripts` for every package manager
  (unit-tested). No analyzed pull request had used Yarn for this step. expo was re-queued.
- 2026-11-21, after the stop rule was reached (tool fix, no rule change): gsd-build/gsd-2#1745 had
  been recorded `runner-error` (broken pipe) because the builder stopped the batch while it ran,
  like kortix-ai/suna#2657. It was re-run on its own with the same runner and replaced by its real
  outcome. The attempt count stays at 120.
