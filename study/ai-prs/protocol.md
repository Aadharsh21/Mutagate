# Protocol: what do the tests on merged AI-written pull requests miss?

Written 2026-12-30, before any repository or pull request was chosen or run. Before writing it,
the builder looked only at how many pull requests GitHub search returns for each agent marker and
how many repositories pass the star filter, and checked the search syntax on vitejs/vite. Changes
after this commit go in the change log at the bottom, with the reason. A rule never changes
because of a result.

Sections 1 to 8 were written for the pilot (5 pull requests). Section 9 covers the full run and was
written after the owner had seen the pilot.

## 1. The question, and what an answer does not say

On the lines a merged, AI-written pull request changed, how many small planted bugs do the tests
that import that code fail to notice?

A missed planted bug means "these tests would not notice this change". It does **not** mean the
pull request is broken, that a real bug exists, or that people would have written better tests:
the pilot has no comparison group. Results never use those words.

## 2. Where pull requests come from

AIDev, the dataset Phase 0 used, ends on 2026-03-31, so it holds none of the last six months.
The source is GitHub search instead.

1. **Repositories:** GitHub repository search for `stars:>=10000`, `pushed:>=2026-12-01`, not
   archived, not a fork, primary language TypeScript or JavaScript (the languages Mutagate
   supports). Sort by name, then shuffle with Python's `random.Random(20261230)`.
2. **Pull requests:** walk that list in order. In each repository, search for pull requests merged
   from 2026-06-30 to 2026-12-29 that either were opened by a coding agent's GitHub app (Copilot,
   Devin, Cursor, Jules, Claude) or name an agent in the description ("Generated with Claude Code",
   "Co-authored-by: Claude" and the equivalents for Cursor and Codex). Sort by number, shuffle with
   `random.Random("20261230:" + repository)`, and take the first that passes section 3.
   At most 10 pull requests are checked per repository.
3. **One pull request per repository**, so no project or its habits dominate. If the chosen one
   cannot be measured, that is recorded and the walk moves to the next repository.

## 3. Eligibility, in this order

The first rule that fails is the logged reason.

1. `housekeeping`: the title does not mark it as a backport, cherry-pick, revert, release, version
   bump or sync.
2. `head-or-base-missing`: `refs/pull/<n>/head` can be fetched and a base found as in Phase 0
   (`find_base` in `study/scripts/phase0_run.py`).
3. `not-mostly-agent`: **more than half** of its non-merge commits carry an agent's identity, as
   author, committer or `Co-authored-by` trailer, matched on the agents' own email addresses or
   GitHub app names. A Copilot trailer counts only when Copilot opened the pull request, because
   GitHub also adds it when a person accepts a review suggestion.
4. `no-test-change`: it adds or changes at least one JS or TS test file.
5. `no-product-code`, `too-small`, `too-large`: it changes 10 to 400 lines of product source. Tests,
   generated and vendored files, type declarations, config files, and folders for scripts, tools,
   docs, examples, benchmarks and CI do not count. (Phase 0: two of 16 pull requests were only
   tooling and gave 242 meaningless survivors. The 400-line cap is Phase 0's.)
6. `unsupported-runner`: the changed package uses Vitest or Jest. If changed source spans several
   packages, the one with the most changed source lines is measured and the others are named.

Then, while measuring:

7. `install-failed`, `baseline-failing`, `tests-not-run`, `timeout`, `tool-error`: dependencies install from the
   lockfile and the related tests pass twice on the untouched pull request. If the tests fail
   without a build, the repository's root `build` script is run once and the baseline tried again.
   (Phase 0: six repositories needed a build.) If the runner collects none of the test files the pull
   request changed, nothing it says counts as those tests passing: `tests-not-run`.
8. `little-logic`: Mutagate plants at least 5 bugs. This is decided from the number planted, never
   from how many were caught.

A pull request that fails because of a Mutagate bug is run again after the fix. It is never
dropped. A failure caused by our sandbox is marked `environment`.

## 4. Measurement

- **Version under test:** the pull request's head commit, against its merge base.
- **Tool:** `mutagate-cli` 0.1.3 from npm, or a named commit if a bug had to be fixed. Every pull
  request in the reported table is measured with the same version.
- **Settings:** every planted bug runs (`--max-mutants 1000`, time budget 40 minutes), no result
  cache, everything else at its default. Any that still never ran are reported.
- **AI off.** Rule-based planted bugs only: they are the same on every run and nobody can say a
  model chose them. So there are no generated tests in the pilot, and every gap is "suspected" in
  Mutagate's terms. Turning AI on needs an API key where the study runs; that is the owner's call.
- **Isolation:** repository code runs as an unprivileged user with an allowlisted environment.
  Installs reach only the package registries and nodejs.org. Tests run with no network at all.
- **Limit:** 60 minutes per pull request, install to report.

## 5. Checking the misses

Mutagate runs only the tests that import the changed code. A reader will ask whether other tests
would have caught the bug, and whether the planted bug matters. So the pull request's own changed
unit tests in **other** packages run against every missed bug (`caught-in-another-package`). Then,
for each pull request, up to 10 missed bugs are drawn with `random.Random("20261230:check:" + repository)` and each one is
checked two ways:

1. **The package's whole test suite** runs against the planted bug, if it takes under 10 minutes and
   passes on the untouched code. A bug it catches is reported as `caught-by-full-suite`.
2. **A test is written to catch it.** If it passes 3 of 3 times on the original and fails on the
   planted bug, the miss is `demonstrated`: the behavior changed and an ordinary test can see it.
   Otherwise it gets one label with a reason: `equivalent` (no input can tell the two apart),
   `low-value` (log text, tuning constants, unreachable branches) or `hard` (needs a rendered UI,
   database, network or similar). These tests are written by the builder (Claude), not by Mutagate,
   and the results say so.

Phase 0's labels were opinions, and its two raters agreed on "real gap or not" for only 5 of 8.
`demonstrated` replaces the opinion with a test run wherever one is possible.

## 6. What is reported

Per pull request: planted, caught, missed by a test that ran, never reached by any test, never
ran, timeouts (counted as caught, shown separately), the section 5 checks, minutes and cost. The
pilot is too small for a rate, so no percentage across pull requests is quoted from it. Its
purpose is the pass rate at each step, the time per pull request, and the bugs in Mutagate.

Every pull request looked at is logged with its outcome.

**Stop** when 5 pull requests are measured, or 60 repositories with at least one AI-marked pull
request have been walked, or 12 hours of compute have been used. Report the number reached.

## 7. Naming projects

This repository is public. Results that name a project stay out of it, including branches, issues
and workflow logs, until the owner decides how projects are told and named.

Decided on 2026-12-31: the owner chose to publish the results with the projects named. No project
was contacted.

## 8. Known limits

- Popular projects only, and only agents that leave a mark. Unmarked AI code is invisible here.
- More than half of the commits being an agent's does not mean no person edited the code.
- Pull requests that ship with no test change are excluded, so this says nothing about them.
- Only projects whose tests install and pass in a locked-down Linux container.
- One pull request per repository describes projects, not the average AI pull request.

## 9. The full run (written 2026-12-30, after the pilot and before any search for it)

The owner chose 20 AI-written and 20 human-written pull requests from the same projects. The pilot's
AI results were known when this was written; no human-written pull request had been looked at.
Sections 1 to 8 hold unless this section says otherwise.

### 9.1 The question

In the same project, do the tests miss a larger share of planted bugs in AI-written pull requests
than in those with no sign of AI? Any answer is reported, including "no difference" and "the
AI-written ones did better".

### 9.2 AI-written side

The walk of section 2 continues in the same shuffled order. The pilot's 14 eligible pull requests keep
their places and are all measured again. One addition for projects not searched yet: a pull request
also counts as marked when it has a label that says an AI wrote it (`ai-generated`, `ai generated`,
`generated-by-ai`, `ai-authored`, `agent-generated`, any case). Such a label replaces rule 3. Labels
that only name a product, such as `claude`, do not count: they often mark the topic.

### 9.3 Human-written side

Only for a project whose AI-written pull request was measured.

1. **Candidates:** pull requests merged up to 30 days before or after the AI-written one, closest
   first (ties: lower number first). At most 30 are checked.
2. **Rules:** all of section 3, except that rule 3 becomes `ai-sign`. It is skipped if any commit
   carries an agent's identity; if a bot opened it; if its title, description or labels name a coding
   agent or say AI was used; or if the person who opened it also opened an AI-marked pull request in
   the same project in the six months.
3. The first that passes and can be measured is used. At most 3 are measured per project.

"Human-written" is short for "with no sign of AI". Some will be AI-written without saying so. That
makes the two groups look more alike than they are, so a "no difference" result is weak evidence.

### 9.4 Which tests run

Mutagate runs one test setup. If none of the pull request's own tests ran, and Mutagate's report names
a Vitest or Jest script in the same package that runs them, that script is put in the place of `test`
and the pull request is measured again. If several do, the one that runs most of them, then the first
by name. The same rule applies to both sides.

### 9.5 Stopping

Stop at 20 projects with both sides measured, or when 250 projects with a marked pull request have been
walked, or after 24 hours of compute. Projects with one side only are listed and not compared.

### 9.6 The number that decides

For each pull request, the **share missed** is missed / (caught + missed): no test ran the line, or
the tests that ran it still passed. Timeouts count as caught. Bugs caught by the pull request's own
tests in other packages count as caught. No hand judgement enters this number.

The result is the mean over projects of (AI share missed - human share missed), with a 95% interval
from 10,000 bootstrap draws of projects (`random.Random(20261230)`), and a two-sided sign-flip test.
A difference is claimed only if the interval excludes 0. It is also given without the 14 pilot
projects. Everything else (pooled shares, by agent, by size) is description, not a finding.

**What 20 pairs can show.** The six pilot shares ran from 0% to 77%. With a spread like that the
interval will be roughly 15 points either way, so only a large difference can be seen.

### 9.7 Checking the misses

1. **By reading, blind:** every miss is judged from the code and the planted bug as `noticeable`,
   `harmless`, `low-value` or `unclear`. Misses from both sides are mixed, with the project, number
   and side left out. The code itself can still give these away, and the judge is Claude.
2. **By running:** 3 misses per pull request, drawn with `random.Random("20261230:prove:" + repository +
":" + number)`, get a hand-written test as in section 5, whatever their label. This gives the share
   of misses that hold up, per side. The rest are false positives and the rate is published.
3. **The best 10:** each test passes on the original and fails on the planted bug 3 times each.

The section 5 whole-suite check runs on the drawn misses where the suite allows it.

## Change log

- 2026-12-30: first version.
- 2026-12-30, after checking the first 4 repositories and before measuring any pull request (script
  fixes, no rule change): (1) the housekeeping filter matched words anywhere in a title, so "let the
  release job read x" was skipped as a release; it now matches only where the title marks the pull
  request itself. (2) A commit with no trailers crashed the agent check, which hid pull requests
  written by people behind `script-error`. Both have tests. The 4 repositories were checked again
  from the start.
- 2026-12-30, after the first 2 installs failed and before any pull request was measured (sandbox
  fix, no rule change): both projects lock a dependency to a GitHub commit, which npm clients
  download from codeload.github.com. The install filter now allows that host and npm.jsr.io. Both
  pull requests are measured again.
- 2026-12-30, after 4 pull requests were tried. **This one was made after seeing a result, so it is
  spelled out.** One pull request came back as "0 of 14 caught". That number was wrong: the project
  has a second Vitest config and a `node --test` suite, Mutagate used only the default config, and so
  the pull request's own tests never ran. Rule 7 asks for passing tests, and tests that did not run
  have not passed, so the outcome is now named `tests-not-run` and that number is thrown out. The
  change removes a result that would have made the finding look stronger. The false "never runs"
  message is a Mutagate bug, fixed in its own pull request.
- 2026-12-30, same moment (script fixes, no rule change): (1) in a monorepo the script ran Mutagate at
  the root when only the root depends on the runner, though the package's own test script calls it;
  it now uses the package that runs the runner. (2) `pnpm` and `yarn` were missing from the path that
  install scripts see. All repositories were checked again from the start.
- 2026-12-30, after the first 4 eligible pull requests were tried on 0.1.3 and none gave a valid
  result (tool fixes, no rule change): one stopped on "never runs" (above), two because Mutagate
  copied a monorepo package without what is around it, and one because the project's tests need a
  config file its setup step creates. The two Mutagate bugs are fixed in pull requests #39 and #40.
  Every pull request in the table is measured from the start with 0.1.3 plus those two fixes.
- 2026-12-30, during the measured run (script fix, no rule change): the check for `tests-not-run`
  read Mutagate's terminal text, which #39 had just reworded, so the "0 of 14" pull request above
  slipped back in as measured. The check now reads the JSON report, and the row is corrected.
- 2026-12-30, during the measured run (sandbox fix, no rule change): one project's lockfile names a
  registry mirror the install filter refuses, and npm retried without end. npm now fetches those
  packages from registry.npmjs.org and still checks them against the lockfile's integrity hashes.
- 2026-12-30, during the measured run (sandbox fix, no rule change): three installs in a row failed on
  one native module (Electron, canvas) that downloads from a host the filter refuses. When an install
  fails, it is now repeated without install scripts, as in Phase 0; the tests then decide whether the
  missing module matters. The three pull requests are measured again, in their original place.
- 2026-12-30, while checking the misses. **Made after seeing a result.** A hand-written test had
  "demonstrated" a miss that the pull request's own test, in another package of the same monorepo,
  does catch. Mutagate runs one package at a time and cannot see that. Section 5 now runs the pull
  request's changed tests in other packages first. This can only lower the number of misses.
- 2026-12-30, during the measured run (sandbox fix, no rule change): one project's build failed
  offline because pnpm tried to download the version the project pins. That was my setup, so the
  pull request was run again in its original place. A later pull request had been measured by then,
  so the pilot has 6 results and not 5. Both are reported.
- 2026-12-30, same pull request. **Made after seeing a result.** All 13 planted bugs were caught, but
  `tests-not-run` rejected it because its old Vitest version cannot list test files. The pull
  request's own test file is named in the report as the one that caught them, so it did run. The
  check now accepts that as proof. The change adds a result that makes the finding look weaker.
- 2026-12-30, checking the misses: in the pilot every miss is judged by hand, not only the 10 drawn
  per pull request, because the draw held too few to estimate a share of harmless ones. Both
  numbers are reported.
- 2026-12-30, while writing the script for section 9 and before any search for it (clarification): in
  9.3, pull requests ruled out by what the search itself returns (title, description, labels, who
  opened them) do not use up the 30 checks. The search first looks 3 days around, then 10, then 30,
  until it has 30 left.
- 2026-12-30, during the full run (script fix, no rule change): one install failed because the script
  read the wanted Node version only at the repository root and in the package, and this project
  keeps it in a folder between them. It now looks in every folder up to the root, and that pull
  request is run again in its original place.
- 2026-12-30, during the full run (my mistake, no rule change): I emptied the package caches to free
  disk space while a project that links to them was being measured, which broke its install. That
  pull request is run again in its original place.
- 2026-12-30, during the full run (tool fix and script fix, no rule change). **Made after seeing a
  result.** One human-written pull request counted all 32 planted bugs as missed. Mutagate had run
  no test at all: the project's Vitest config moves its root to a subfolder, and Mutagate named the
  changed files relative to the package. That is a Mutagate bug, fixed in pull request #46. The pull
  request is measured again with the fix, and so is everything after it. Every earlier measured
  pull request ran at least 3 related tests, so the bug touched no other result. The script now
  treats a run that found no related test as `tests-not-run`.
- 2026-12-30, during the full run (script fix, no rule change): installs of Bun projects failed with
  "lockfile had changes" because the script used the newest Bun for every project. It now uses the
  version in `packageManager`, and `npm ci` when a project has an npm lockfile beside a Bun one and
  pins no Bun version. The pull requests that failed this way are measured again, in their place.
- 2026-12-30, during the full run (script fixes, no rule change): two of my checks of the misses had
  run at once in the same checkout, and one left its planted bug behind. Checks now take a lock per
  checkout. The three affected projects were checked again, two of them also measured again from
  scratch, with the same counts. The whole-suite check now also passes on the `NODE_OPTIONS` that
  a project's test script sets; without it one suite ran 0 tests, which is now reported as "does
  not run here" and not as a miss.
- 2026-12-31, after the full run (no rule change): 19 pairs were measured. The list of 250 projects
  ended before the 20th. One whole-suite failure on a drawn miss came from an unrelated test. That
  test passed 3 of 3 times with the planted bug and 3 of 3 without it, so the bug counts as missed.
