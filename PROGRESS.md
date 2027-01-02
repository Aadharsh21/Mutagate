# Progress

The builder updates this file at the end of every session. It is the project's memory between sessions.

## Current state

- **Phase:** 5b, audit follow-ups (plan v5, `docs/audit-2026-12-22.md`). Phases 0 to 5 are done:
  v0.1.3 (#30, #31, #32) on npm (`mutagate-cli`) since 2026-12-25, the Action at
  `Aadharsh21/Mutagate@v0` (same commit) and listed on the GitHub Marketplace. Next after 5b:
  Phase 6, the real-bug number.
- **Last session:** 2026-12-22, session 8 (continued): merged #20 (rule operators v2), #22
  (dependencies), #23 (result cache), #24 (parallel runs share the cores), #25 (coverage
  floor); #26 (line comments) open.
- **Tests:** `npm run check` green on a fresh clone (format, lint, type-check, 429 Vitest tests,
  30 study script tests); line coverage 95.3%, held at 90% in CI by `npm run test:coverage`.
- **Since then (2026-12-24):** planted bugs keep the parentheses around what is left
  (MethodRemoval, RemoveAwait), and `return !(a || b)` is planted once, not twice.
- **RemoveStatement (2026-12-24):** a removed statement leaves `{}` where it was the whole body of
  an `if`, `else`, loop or label, and `;` where the lines around it would otherwise join.
- **Time budget (2026-12-30):** it now also stops planted bugs that are still running, after
  #40's self-run went from a 25-minute budget to a cancelled 45-minute job. Still not covered:
  the baseline, and a kill test proof that is already under way when the budget ends.
- **Verilog trial, round 2 (2026-12-30):** a stronger trial engine in `study/verilog-spike/round2/` proved 148 of 218
  missed bugs (68%) on 15 unseen projects, against 121 (56%) for the first one. 10 stayed undecided.
  Research only: V0b is still next and V1 is not started.
- **Verilog early check (2026-12-31):** the trial ran on 5 real commits (`study/findings/verilog-early-check.md`): 166 bugs planted,
  75 missed, 45 with a proven test, 2 of those false alarms that a test needing a RISC-V compiler catches.
- **Verilog early check, round two (2026-12-31):** round one's 5 tests were set aside before anyone reviewed them, because two were hard to read.
  The engine now writes simpler tests, and ran once on 5 new commits (`study/findings/verilog-early-check-round2.md`): 159 bugs planted, 66 missed,
  34 with a proven test, 5 of those false alarms that a project's larger tests catch. Waiting for the owner to show the 5 tests drawn from it
  to 3 Verilog people (V0b.4). V1 is not started.
- **0.1.4 (2026-12-31):** #39, #40, #41, #43 and #46, tagged by the owner once its release PR
  merges. The site is live on GitHub Pages since the same day, with the report at
  https://aadharsh21.github.io/Mutagate/ai-prs.html.
- **Test setups (2026-12-31):** Mutagate follows the test script to the script that starts the runner, has a
  `testScript` option, and works around `vitest related` stopping (#54). In 0.1.5, live on npm since 2027-01-01.
- **Stopped attempts rerun (2027-01-01):** of the study's 32 attempts that stopped at the first test run, 4 get past it
  on 0.1.5 and 12 with the fixes of #57 (`study/findings/stopped-attempts-rerun.md`). In 0.1.6, live on npm since 2027-01-02.
- **Budget:** about $5 of API credit in total, about $0.60 spent (evals about $0.50, self-use
  runs a few cents each, capped at $0.10).
- **Default model:** `claude-haiku-5-5` (ADR 0006).
- **Owner actions open:** decide PR #11 (README);
  deprecate the `0.0.0-stage` placeholder on npm; remove the attribution footer that the
  session's GitHub access adds to pull request descriptions (#6 onward).
- **History:** Actions was blocked by billing from 2026-12-04 until the owner made the
  repository public on 2026-12-06. Owner decisions on 2026-12-03: PRs #1 to #5 merged, npm
  package `mutagate-cli`, Haiku as the default model.

### Phase 5b checklist (plan section 10)

- [ ] A. Ship and docs: 0.1.2 released 2026-12-24, 0.1.3 on 2026-12-25; README (#11); [x] fresh-clone `npm run check`.
- [x] B. Workflow hardening: actions pinned to commit hashes, Dependabot, step output instead
      of `GITHUB_ENV`, no persisted credentials, `v0` moved through the API, no cache in the
      release job. `zizmor --offline`: no errors or warnings left.
- [x] C. Rule operators v2 (#20): on the 9 Phase 4 pull requests, planted 209 to 267,
      caught 19 to 25, time 520 s to 602 s (research log Q17). ufo acceptance met. Its own
      self-run found 5 gaps in the new regex scanner: tests added; `for`-loop steps not mutated.
- [x] D. Result cache across pushes (#23, ADR 0008). Parallel runs share the cores (#24): on
      #20's self-run 13 of 13 parallel mutants timed out at 3x the baseline; on #24's, none did
      (research log Q19). Not yet seen: a cache hit in a real Action run across two pushes.
- [ ] E. Line comments for proven gaps (#26, open; on for this repository's own pull requests,
      off by default in the comment action until tried here).
- [x] F. Action smoke test on Linux, Windows and macOS, testing the local `action.yml` on pull
      requests (pending its first run).
- [x] G. Housekeeping: coverage floor in CI (90% of lines overall and in `core/src/detect`; now
      95.3% and 97%), ADR 0007 accepted. Owner: deprecate `0.0.0-stage` on npm.

## Phase checklist

- [x] Prior-art gate re-checked (plan section 2), findings in `docs/research-log.md`
- [x] "To verify before relying" items confirmed (plan section 21), except GitHub annotation limits (Phase 5)
- [x] Repo skeleton and CI green (PR #1)
- [x] Phase 0: hand study, written decision (rethink, accepted by the owner; plan v3, ADR 0003)
- [x] Phase 1: core pipeline, rule mutants, JS/TS (all acceptance checks pass; awaiting review)
- [x] Phase 2: AI-written mutants and detectors (all acceptance checks pass with a fake provider; awaiting review)
- [x] Phase 3: proof-carrying kill tests (all acceptance checks pass with a fake provider)
- [x] Phase 4: hardening for real repositories (all acceptance checks met 2026-12-06)
  - [x] Prompt quality: `mutants-v5` with Haiku, two runs (47718615379, 47718625142, both sets,
        kill tests on): 96% and 99% of the edits asked for valid, held-out 0 rejections in both,
        0% malformed, 100% compile, kill tests 100% and 98% accepted, all confirmed, about $0.03
        each (`eval/results/2026-12-06-mutants-v5-haiku-two-runs.md`). Meets the 95% target.
        Earlier, `mutants-v4` with Haiku, two runs (47325141598, 47326925884): tuning set
        97% and 89% valid, held-out 100% and 93%, 0% malformed, 100% compile, 0 rule repeats,
        0 bad witnesses; every rejection was an equivalent mutant the witness check caught.
        Kill tests 96% accepted, 100% confirmed. Valid counts the edits asked for (plan 7.3
        note). Not met reliably: 95% valid. Trying `mutants-v5`.
  - [x] Speed: parallel work directories, related-only baseline, line coverage from probes before
        mutants, per-file type checking. Not done: per-test selection, result cache across pushes.
  - [x] Portability: Windows and macOS in CI; Jest CommonJS, ESM and ts-jest fixtures end to end.
  - [x] Safety: secrets scrubbed, `docs/security.md`, model-written runs undo their file writes.
  - [x] Self-use: Mutagate ran on PR #6 at least 4 times; every proven gap got a test.
  - [x] Real repositories: 10 agent pull requests, median 21 s, slowest 239 s, no crash
        (`study/findings/phase4-real-repos.md`). Not done: the owner's own repositories.
  - [x] Commands: `mutagate explain` and `mutagate ignore`.
- [ ] Phase 5: GitHub Action, pull request comment, v0.1 release
  - [x] Sticky comment (at most 5 findings, proven first, hidden marker, under 65,536
        characters, "no longer reported" across pushes) and job summary.
  - [x] Gate (`gate.failUnder`, `gate.failOnProvenGaps`), exit 1 with the reason.
  - [x] `mutagate comment` (fork-safe re-render, head SHA check) and `mutagate init`.
  - [x] Composite actions `action.yml` and `comment/action.yml`; this repository's own
        `mutagate-comment.yml`.
  - [x] Single-file npm package (`packages/cli/scripts/release.mjs`), installed from the
        tarball and run end to end locally.
  - [x] README leads with the comment, a comparison table and the limits.
  - [x] CI on GitHub: Linux (Node 22, 24), Windows and macOS green on PR #7 (run 47718250286).
  - [x] Mutagate on its own PR #7 (run 47717831594): 56 of 69 caught, 6 proven gaps, 7 suspected,
        $0.026. Tests added for all 6 proven gaps and 4 real suspected ones; the other 3 are
        equivalent or unreachable (`undefined` vs `null` in a truthiness check, a 30-page cap,
        a module constant).
  - [x] Live sticky comment (PR #8, 2026-12-06): `mutagate-comment.yml` from main posted it as
        github-actions[bot], then edited the same comment on later pushes (still one comment)
        and said "1 gap from the previous push is no longer reported". Its first version showed
        two wording problems (a "stopped early" note with no gaps, the raw code
        "not-collected"); both fixed with tests in #8.
  - [x] Repository public (owner, 2026-12-06).
  - [x] Release prepared (PR #8, stacked on #7): version 0.1.0, `release.yml` (tag push:
        build, check the tag, publish, GitHub release, move `v0`), `docs/releasing.md`.
  - [x] #7 and #8 merged (owner asked, 2026-12-06).
  - [x] 0.1.0 published to npm (owner pushed the tag, 2026-12-06; one-off token), GitHub
        release, `v0` tag. 0.1.1 (npm 11 bin path) published through trusted publishing with a
        signed provenance statement, no token.
  - [x] Published Action checked from outside (`action-smoke.yml`): `npx mutagate-cli@0 init`
        and `uses: Aadharsh21/Mutagate@v0` on a repository built from `js-simple` found the
        `src/cart.js:2` gap and uploaded the report. Runs again after every release.
  - [x] Owner, earlier list: the first npm publish (`NPM_TOKEN`, then trusted publishing),
        push `v0.1.0`, Marketplace listing (seen live 2026-12-30).
- [ ] Phase 6: the real-bug number, launch post
- [ ] Phase 7: agent integration
- [ ] Phase 8: React component proofs
- [ ] Phase 9: agent pull request study
- [ ] Phase 10: Verilog (`docs/plans/verilog.md`)
  - [x] V0: plan, ADRs 0010 and 0011, and the trial in the repository. Gate: the replay passes
        and the owner accepted ADR 0010 (2026-12-30).
  - [ ] V0b: early usefulness check. 5 real changes, then 3 Verilog people say if they would merge
        the tests. V1 does not start until it passes.
  - [ ] V1: the language layer. Also waits for Phase 5b. #39, #40 and #42 are merged.
  - [ ] V2: read Verilog
  - [ ] V3: run testbenches
  - [ ] V4: search and prove
  - [ ] V5: Yosys proofs
  - [ ] V6: real pull requests
  - [ ] V7: release 0.2.0

## Session log

Newest first. One entry per session.

### 2027-01-02 (0.1.6, and tests that already fail)

- **Done:** 0.1.6 is live. Added `allowFailingTests`, off by default, as the owner chose (ADR 0012).
- **Verified:** npm, `v0` and a fresh `npx` run serve 0.1.6, and the Action smoke test passed on three systems.
  The setting: end-to-end tests, and five breaks on purpose that each failed one.
- **Not verified:** the setting on qwen-code and graphql-code-generator, the two study projects it is for.
- **Next:** Phase 6, the real-bug number.

### 2027-01-01 (the 32 stopped attempts, run again)

- **Done:** ran the 32 attempts again on 0.1.5 with the owner's OK, in the study's sandbox. Fixed what was
  Mutagate's fault: files Vite refused, serial suites, test scripts that start another runner or use a pnpm pattern,
  packages with a runner config and no script. Messages now name the package to run in and quote the first error.
- **Verified:** 4 of 32 get past the first test run on 0.1.5, 9 with these fixes, 12 in the package the message
  names. Each fix was broken on purpose and a test failed. Table: `study/findings/stopped-attempts-rerun.md`.
- **Not verified:** the 4 that ran on 0.1.5 were not run again on this version. lerna and vercel/ai#17244 were not
  tried in their own package on 0.1.5.
- **Next:** the owner publishes 0.1.6 before the launch. Then Phase 6, the real-bug number.
- **Open questions:** should a few tests that already fail be left out, and named, instead of stopping the run?
  Yarn Plug'n'Play is still not supported. Bugs are planted in `__fixtures__` files.

### 2026-12-31 (first test run on real projects)

- **Done:** in the full run on pull requests, 32 of 113 attempts stopped at the first test run. Fixed the causes
  that could be reproduced: a test script that calls other scripts, script flags that were dropped, Node
  flags for ES-module Jest, and `vitest related` stopping on a file no related test needs.
  Added `testScript`, and a note when other test scripts were not run.
- **Verified:** the last one on real installs of Vitest 2.1.9, 3.2.7 and 4.0.18 (research log Q25): 0.1.4 stops
  on all three, this version reports 2 of 3 caught.
- **Not verified:** the 32 attempts were not run again, so how many work now is unknown. Some stopped
  for other reasons, such as tests that need a database or a browser.
- **Next:** release it as 0.1.5 before the launch. Then Phase 6, the real-bug number.
- **Open questions:** test scripts that need `--runInBand` still run in parallel. Two setups inside one script
  (`vitest run && vitest run --config b`) use the first, and the report does not say so. Yarn Plug'n'Play still
  has no runner in `node_modules`.

### 2026-12-31 (site on GitHub Pages)

- **Done:** `.github/workflows/site.yml` builds `site/` and deploys it to GitHub Pages on each push
  to `main` that changes it (research log Q24).
- **Verified:** `zizmor --offline` finds nothing in the workflow. The built site served under
  `/Mutagate/` loads both pages, and the links between them work.
- **Deployed:** the first run failed because Pages was off. After the owner set Settings > Pages >
  Source to "GitHub Actions", its second attempt succeeded, and both live pages load.

### 2026-12-31 (report on AI-written pull requests)

- **Done:** the owner chose to name the projects. Added the report page (`site/ai-prs.html`), its
  numbers (`study/ai-prs/report.json`) and the raw data (`study/ai-prs/data/`).
- **Result:** in the average project the tests missed 34% of planted bugs in the AI pull request and
  27% in the human one. The 95% interval of the difference is -8 to 23 points, so no difference is
  shown. 17 of 86 checked misses (20%) were false alarms.
- **Verified:** the caught and missed counts in the raw data match the page for all 38 pull
  requests. Site type-check, lint and build pass. The self-run first caught 0 of 49 bugs planted in
  the page, so it has tests now. What is left is page start-up, a guard, and a rounding step.
- **Not verified:** one judge labelled the misses, and that was only partly blind.
- **Next:** the site is not hosted anywhere public yet, so the page needs a place to live. Then
  0.1.4 and the launch posts.

### 2026-12-31 (full run on AI-written pull requests, measured)

- **Done:** the full run is measured: 19 pairs. The target was 20, and the 250-project limit in the
  protocol came first. Every miss is judged and up to 3 drawn misses per pull request are checked
  with a test. The study scripts install Bun projects with the version they pin, pass on the Node
  options a test script sets, and lock a checkout while a check runs in it.
- **Tool bug found:** #46 (no tests run when a Vitest config moves its root).
- **Verified:** `npm run test:study` passes. Two projects measured again from scratch gave the same
  counts.
- **Not verified:** one project's whole suite takes over 10 minutes a run, so its drawn misses were
  checked against the related tests only.
- **Next:** the owner decides what may name projects, then the report page and raw data go in.
- **Open questions:** projects that use Yarn Plug'n'Play have no `node_modules`, so Mutagate finds
  no runner in them.

### 2026-12-30 (Verilog plan, ADR 0010 accepted)

- **Done:** the owner accepted ADR 0010, which closes V0. The Verilog plan now opens with 39 of 69
  (57%), the result without the two testbenches that only print, and has an early usefulness check
  (V0b) before V1. No product code changed.
- **Verified:** counted from `study/verilog-spike/results/bugs.json`: 69 missed, 8 harmless and 39
  proven in the four testbenches that check their results; 16 of those 39 tests are over 60 lines.
- **Not verified:** the replay was not run again; its result is in the entry below.
- **Next:** V0b.1, the rule for choosing 5 real Verilog changes.

### 2026-12-30 (Verilog plan, V0)

- **Done:** Verilog is the second language (owner's decision, ADR 0011). Added its plan
  (`docs/plans/verilog.md`), ADR 0010 for the language layer (proposed), and the trial behind them
  (`study/verilog-spike/`). Compared the closest tools and found the first Yosys version that gets
  the SipHash bug right (research log Q21, Q22). No product code changed.
- **Verified:** `./fetch-designs.sh && node replay.mjs` in `study/verilog-spike`: "91 of 91 tests
  re-proved, 0 problems". With `--testbench`, all 240 recorded testbench outcomes matched too.
- **Not verified:** the engine on real pull requests, on designs with more than one clock, or on
  anything over about 1,600 lines.
- **Next:** the owner reads ADR 0010. V1 starts after Phase 5b and #39, #40 and #42.

### 2026-12-30 (Vitest configs that move the root)

- **Done:** Mutagate finds the related tests when a Vitest config sets `root` to a subfolder. It
  passed file names relative to the package, which Vitest reads from its own root. It found no test,
  said no test file imports the changed file, and counted all 32 planted bugs as missed on a pull
  request in the full run. No other pull request measured so far has zero related tests.
- **Verified:** the new test in `executor.test.ts` failed before the fix (0 tests found, 2 expected)
  and passes with it.
- **Not verified:** Vitest projects (workspaces) where each project has its own root.
- **Next:** the owner merges it; it belongs in 0.1.4.

### 2026-12-30 (full run on AI-written pull requests, under way)

- **Done:** the owner chose 20 AI-written and 20 human pull requests from the same projects. Its
  rules (protocol section 9) and the comparison script were committed before any result. PRs #39,
  #40, #41 and #43 are merged; the run uses them. Four gaps the self-run proved on #39 have tests
  now (`packages/core/test/detect.test.ts`, `fixtures/other-test-setups`).
- **Verified:** each of the four tests fails with its planted bug in place.
- **Next:** finish the run, check the misses, then the owner decides what may name projects.
- **Open questions:** a `test` script that calls another script with `--config` (`pnpm test:node &&
pnpm test:edge`) makes Mutagate start the runner without that config, and the first run fails.

### 2026-12-30 (pilot on AI-written pull requests)

- **Done:** protocol (`study/ai-prs/protocol.md`), a sandbox for outside code
  (`study/scripts/sandbox.py`), and scripts that find, check and measure AI-written pull requests
  and check every miss. The pilot ran 11 pull requests and measured 6. Results name real projects,
  so they are with the owner and not in this public repository.
- **Tool bugs found:** #39 (a test another script runs), #40 (packages inside a monorepo), #41 (the
  message when the runner writes no report). The pilot used 0.1.3 plus #39 and #40.
- **Verified:** the study tests pass (`npm run test:study`). Every miss counted as real has a
  hand-written test that passed 3 of 3 times on the original code and failed on the planted bug.
- **Next:** the owner decides on the full run. Before it, Mutagate should let a project choose which
  test script or config it uses; 4 of the 5 pull requests that could not be measured needed that or
  a setup step.
- **Open questions:** no human-written pull requests were measured, so nothing here says AI-written
  tests are worse than human ones.

### 2026-12-30 (tests another script runs)

- **Done:** a changed test file that another package.json script runs (second Vitest or Jest config,
  `node --test`) is no longer listed as one that never runs; the report names the script. Found on
  a real pull request in the AI-written pull request pilot (`study/ai-prs/protocol.md`).
- **Verified:** format, lint, type-check and 480 Vitest tests pass. The new end-to-end test failed
  when the script lookup was removed, and the unit test when same-setup scripts were not skipped.
- **Open questions:** the headline still counts bugs only those other tests would catch as missed.
  Choosing the setup, or running several, would need a config option.

### 2026-12-30 (packages in a monorepo)

- **Done:** a work directory for one package of a monorepo gets the package's surroundings (files
  copied, folders linked), the runner is found at or above the package, and the result cache covers
  files outside the package. Found on real pull requests in the AI-written pull request pilot.
- **Verified:** format, lint, type-check and 480 Vitest tests pass. The three new tests failed when
  the surroundings and the cache part were removed.
- **Open questions:** tests that write into a sibling folder now write into the real checkout, as
  they do when run by hand. Model-written code is still undone only inside the package.

### 2026-12-30 (say why the runner stopped)

- **Done:** "The test runner wrote no report on unchanged code" now quotes the error lines of the
  runner's output, not its last five lines. Found in the AI-written pull request pilot, where two
  projects got only the end of a source dump.
- **Verified:** a real Vitest run with a config that throws names the error. The new tests failed
  with the old "last five lines" rule put back.

### 2026-12-30 (release status in the docs)

- **Done:** the README's Status section said Mutagate was not on npm or the Marketplace and that
  its commands did not work. It now names v0.1.3 and links both. This file and the plan agree.
- **Verified:** npm `latest` is 0.1.3; `v0` and `v0.1.3` are the same commit; the Marketplace page
  shows v0.1.3 by Aadharsh21. `npx mutagate-cli init` and `run` from npm, on a repository built
  from `js-simple`: "2 of 3 planted bugs caught", exit 0. The smoke test after the release passed
  on Linux and Windows.
- **Not verified:** the published Action on macOS for 0.1.3. GitHub never gave that job a runner
  (run 51773817616), so the run shows as failed.

### 2026-12-24 (gate on incomplete runs)

- **Done:** `gate.failUnder` counts planted bugs that never ran (time budget or `maxMutants`) as
  missed, so an incomplete run passes only if it meets the bar whatever their results. Before,
  a run that caught 17 of 18 with 95 never run passed a 70% bar, and so did a run where nothing ran.
- **Verified:** format, lint, type-check, the full Vitest suite and 30 study tests pass. The new
  tests failed before the fix, and undoing its parts one at a time made tests fail.
- **Open questions:** a complete run exactly at the bar can fail through rounding when the score
  is 29/50, 29/100, 57/100 or 58/100 (`score * 100` in `underBar`). `gate.failOnProvenGaps`
  still looks only at the gaps a run found.

### 2026-12-24 (honest headline)

- **Done:** the headline of the comment, job summary and terminal counts planted bugs that never
  ran ("checked 18 of 113 planted bugs ...: 17 caught, 95 never ran"). On #20 it said "17 of 18
  planted bugs caught" and left the 95 to a note near the bottom. Notes give the cause per
  count; bugs over `maxMutants` and ignored ones used to be blamed on the time budget.
- **Verified:** format, lint, type-check, all Vitest tests and 30 study tests pass (run in
  parts). Six new tests failed before the fix; undoing five parts of it one at a time made tests
  fail.
- **Self-run on #30 (run 51632720934):** 46 of 53 caught, 3 proven gaps, 4 suspected. All 7 were
  missing tests, mostly for exactly one bug that never ran; tests added for each.
- **Open questions:** a line comment whose gap never ran on the next push is still marked "the
  tests now catch this planted bug, or the line changed".

### 2026-12-05 (session 6, Phase 5)

- **Done:**
  - `packages/core/src/report/markdown.ts`: digest (versioned, zod schema), comment, job
    summary, gate, escaping (`inlineCode`, `fenced`, `plainText`, `richText`).
  - CLI: `run` writes `digest.json`, `comment.md`, `summary.md`, `pr.json`, appends to
    `$GITHUB_STEP_SUMMARY`, exits 1 on a failed gate; new `comment` and `init` commands.
  - `action.yml`, `comment/action.yml`, `.github/workflows/mutagate-comment.yml`, CI step that
    packages the CLI and starts the bundle.
  - Prompt files are found through `packages/core/src/prompts.ts`, the same in the workspace
    and in the bundle.
  - README rewritten; ADR 0007; research log Q15.
- **Verified:**
  - `npm run check`: exit 0, 363 Vitest tests and 30 study tests pass.
  - Mutagate on its own new code (`run --no-ai --base main`, stopped by my 15-minute timeout at 18
    of 60 mutants): 12 survived. Each was a missing test (cap boundary, sort order, default
    gate, 500-finding cap, AI flag, notes, singular and plural). All now have tests.
  - Tests of the tests: removing the Bot check from the comment lookup and removing the `@`
    escaping each made tests fail.
  - `npm pack` of `packages/cli/release`, installed with the Action's own `npm install` command,
    ran on the `js-simple` fixture with a fake API key: AI failed cleanly with the reason, all
    outputs written, summary appended. `mutagate comment` tested against a local fake GitHub API
    (create, update, paging past 100 comments, a person's comment left alone, head SHA
    mismatch, tampered digest, 403 help). Generated workflows pass actionlint 1.7.12.
  - The Action's base-fetch script works on a depth-1 single-branch clone.
- **Not verified:** anything on GitHub itself (Actions blocked); `actions/download-artifact@v8`
  inputs read from search results only; Windows and macOS for the new commands (no CI).
- **Assumptions:** the first release is 0.1.0 and users pin `@v0`; reactions per comment are
  enough for v0.1 (ADR 0007).
- **Next:** owner decisions below, then the live check, then tag and publish.
- **Questions for the owner:**
  1. Others can only use the Action, and it can only be listed on the Marketplace, if the
     repository is public (or the action moves to a public repository). Public would also make
     Actions minutes free. Your call.
  2. Publishing `mutagate-cli` 0.1.0 to npm needs your npm account. Trusted publishing from a
     GitHub workflow avoids storing a token.

### 2026-12-04 (session 5, Phase 4 continued)

- **Done:**
  - Time budget split: rule mutants until 70%, AI until 90%, kill tests stop at 100%.
  - Line coverage from probes in the second baseline run (no extra run); a failing probed run
    falls back to a plain run.
  - Solution-style tsconfig (Vite layout) is type-checked through its references.
  - Zero related tests means no mutant starts the runner.
  - CI minutes: macOS and Windows jobs only on main, by hand or with the `cross-platform`
    label; Mutagate's own run skips drafts and can be dispatched by hand
    (`gh workflow run mutagate.yml --ref <branch>`). About 914 Linux-equivalent minutes were
    used from 2026-12-01 to 2026-12-04 (research log Q14).
  - The eval prints discard and rejection reasons with samples.
- **Verified:**
  - `npm run check`: 311 Vitest and 30 study tests pass.
  - Every new behavior was broken once on purpose and its test failed.
  - The owner's repositories, run read-only on scratch copies in `/tmp` with
    `/tmp/own/run_own.py`; nothing was pushed or changed in them:
    - Keepers 4362fbb: 15 of 29 caught in 14 s, 14 boundary gaps in `score.ts`.
    - Keepers 65e957d: 29 of 60 caught in 31 s.
    - Keepers 3500dbb: the worker pool has no test, 6 s.
    - reflex ab64e86: 50 of 60 caught in 40 s.
    - reflex 7768813: 6 of 9 caught in 12 s.
    - reflex cb43f62: 44 of 60 caught in 121 s.
    - Stealz: unsupported (`tsx --test`), with a clear message.
  - Eval run 47287014936 (Haiku, tuning set): 85% valid. Discards: over-cap 2. Rejections:
    duplicate 2, no-witness-difference 2, bad-witness 3. Two of the three bad witnesses were
    prose ("returns [...] on the original"), one used `Math.floor`.
- **Not verified:** the self-use run dispatched as 47286463915 was still running at the end.
- **Next:**
  - Prompt `mutants-v3`: the witness is code only (no prose), allow pure `Math` helpers in
    witnesses, say "at most N edits", and list the rule mutants already planted so the model
    does not repeat them.
  - Re-run the Haiku eval (about 3 cents).
  - Read run 47286463915.
  - Share the Keepers and reflex gaps with the owner if he wants tests for them.

### 2026-12-03 (session 4, Phase 4)

- **Done:** Phase 4 tasks 1 to 7 as listed in the checklist above. Highlights:
  - kill-test names cleaned instead of refused (0% to 96% accepted with Haiku);
  - witness fixes: shapes models write, a trailing comment, monorepo test folders, file writes undone;
  - Windows, macOS and Jest (CJS, ESM, ts-jest);
  - parallel runs; related-only baseline; probes skip unreached lines; per-file type checking
    (5 to 8 times faster);
  - `explain` and `ignore`; Haiku as default (ADR 0006); self-use workflow; 10 real pull requests.
- **Verified (command and result):**
  - `npm run check`: 305 Vitest and 30 study tests pass.
  - Every new behavior was broken once on purpose and its test failed (tree kill, Jest bail,
    witness comment, parallel order, ignore, no-tests shortcut, coverage skip, grouping,
    monorepo test folder, related baseline, batch refusal, config error).
  - Eval runs 47057284808 (Haiku) and 47057289834 (Sonnet), numbers in ADR 0006.
  - Self-use runs 47076165010, 47201038068, 47205943532 and 47276080832: proven gaps all got tests.
  - Real repositories: `python3 -I study/scripts/real_repo_run.py` per pull request; table in
    `study/findings/phase4-real-repos.md`.
- **Not verified:**
  - the parallel Timeout re-run has no test;
  - Sonnet's kill-test rate (eval cap reached);
  - the owner's repositories;
  - on this repository a run still exceeds the 10-minute budget, so AI mutants did not run on
    the last self-use run.
- **Next:**
  - raise valid AI mutants toward 95% (look at malformed and rejected reasons);
  - keep Mutagate's own run inside its budget (its baseline and rule mutants took 18 minutes;
    the full CLI suite is related to most files);
  - run on the owner's repositories;
  - then mark Phase 4 done and start Phase 5 (GitHub Action).

### 2026-12-02 (session 3, first real prompt evaluation)

- **Done:** the owner added the `ANTHROPIC_API_KEY` secret. The eval was limited to the mutant
  prompt (`ai.maxKillTests = 0`, so no kill-test calls) and run by pushing `eval/mutants-v1-sonnet`.
- **Verified (command and result):** GitHub Actions run 46952238545, "Prompt eval", success.
  `mutants-v1` with `claude-sonnet-5-5` on 6 fixtures: 7 calls, 0 failed, 30 proposed, 0
  malformed, 3 rejected, 27 ran, 12 killed, 15 survived, about $0.044. Full tables and a hand
  review in `eval/results/2026-12-02-mutants-v1-claude-sonnet-5-5.md`: about 11 survivors are real
  gaps, 1 is equivalent, 2 repeat the `>` to `>=` rule mutant in another form.
- **Not verified:** kill tests with a real model; compile rate on JavaScript (not type-checked).
- **Next:** finish Phase 3 (loop break-tests, records, commit 5, PR), then a kill-test eval
  (estimate first, likely well under $1).

### 2026-11-22 (session 2, Phase 3, paused)

- **Done:** default model switched to `claude-sonnet-5-5` (owner's choice); prompt eval
  (`npm run eval:prompt`, free dry run with `MUTAGATE_EVAL_DRY=1`) and its workflow, which runs only
  on pushes to `eval/*` with the repository secret. Phase 3 commits 1 to 4: reachability without a
  model, kill-test prompt `killtest-v1` with repository conventions and static lint, the proof
  runner (3 of 3 on the original, a test failure on the mutant), and the loop in the pipeline with
  one retry, a re-run that confirms each proven mutant dies, tests and a patch written under
  `.mutagate/`, and proven or suspected gaps with reasons in the report and terminal.
- **Verified (command and result):** `npm run check`: 209 Vitest tests and 30 study tests green.
  `packages/core/test/killtest-pipeline.test.ts` (real Vitest runs, fake provider): js-simple gets
  an accepted test, `confirmedKilled: true`, and the patch passes `git apply --check`; tests that fail
  on the original, pass on the mutant, fail to load, or name an existing file are rejected after
  one retry with those reasons; ui-only gaps are `needs-ui-render` with zero kill-test calls; with AI
  off the gap is `not-attempted` and the summary says why. Deliberate breaks of reachability, the
  new-file rule and the passes-on-mutant check each failed their tests. The dry-run eval made 7
  calls across 6 fixtures.
- **Not verified:** any real model call (no key yet); kill tests under Jest; the loop's own
  break-tests beyond the ones listed.
- **Next when resumed:** (1) break the loop once on purpose (confirm step, retry) and check the
  tests catch it; (2) records: plan 6.7 wording (reachability looks at what the declaration uses,
  not the whole module), research log entry for Jest `--runTestsByPath` (seen in `jest --help`,
  Jest 30.5.2), changelog, Report type in plan section 5; (3) commit 5, push, open the Phase 3 PR;
  (4) once the secret exists, run the prompt eval and record the numbers.

### 2026-11-22 (session 2, Phase 2)

- **Done:**
  - Validator step 5: TypeScript mutants that add a diagnostic the unmutated file lacks are
    CompileError, never run. In-process with a pinned TypeScript 6 (ADR 0004).
  - AI mutant source: provider interface, `FakeProvider`, prompt `packages/core/prompts/mutants-v1.md`,
    one unit per changed function, zod-checked replies with every discarded edit counted
    (`not-json`, `wrong-shape`, `bad-lines`, `over-cap`), disk cache, call and mutant caps, a
    fatal provider error turns AI off with the reason.
  - `AnthropicProvider` on `fetch`, written against current docs (research log Q7): Bearer auth,
    API version `2026-10-21`, `output_config.format`, no sampling settings, retries like the SDKs.
  - Pipeline round 2: only functions whose rule mutants were all caught (or had none) go to the
    model; AI mutants are deduped against rule mutants by normalized program. Report gains
    `typecheck` and `ai` health numbers; `--no-ai`; the terminal says when AI is off and why.
  - Detectors: test files the runner never collects (with the runner's own patterns), and files
    whose tests run the changed code (measured with probes) but catch nothing.
  - Gap lines now show `file:line:column`.
- **Verified (command and result):**
  - `npm run check`: format, lint, type-check, 429 Vitest tests, 30 study tests, all green.
  - Phase 2 acceptance (real Vitest runs): `packages/core/test/ai-pipeline.test.ts` with the fake
    reply in that file: exactly the 2 good AI mutants ran (one Killed, one Survived), 1 CompileError,
    and duplicate, outside-changed-lines, comment-only (equivalent-normalized), logging-line,
    bad-lines and wrong-shape each counted once. AI off: rule mutants ran and the summary says
    "AI mutants: off, no ANTHROPIC_API_KEY set". `--no-ai` with a key set: off before any call.
  - Detector acceptance (`packages/cli/test/cli.test.ts`): uncollected-test lists
    `src/half-negative.test.js` with "include: src/**/*.test.ts; exclude: **/node_modules/**,
    **/.git/**"; asserts-a-copy lists `src/header.js` with lines 2, 3, 4 run and 6 survivors;
    neither fires on js-simple.
  - Test the test: broke the type-check baseline, the cache key, the spend-cap rule, cross-source
    dedupe, the "skip functions with a survivor" filter, both detectors and the candidate rule;
    each made its test fail. A detector unit test found a real bug (Jest's empty `testRegex` line
    leaked into the reason); fixed.
- **Not verified:** any real model call (no key; the prompt's real-world valid, compile and
  survive rates are unmeasured); Jest end to end (listing and reason text checked by experiment
  with Jest 30.5.2, runner integration only unit-tested); probes under Jest or jsdom; TS projects
  with solution-style tsconfig (the checker turns off and says so).
- **Assumptions:** `claude-haiku-5-5` as the default mutant model (cheapest, per plan section 17);
  owner may prefer Sonnet. Plan wording for lint-in-test-script accepted as "never Killed" (the
  owner said to do what benefits the project).
- **Next:** with the owner's OK, one small real run on a fixture to measure valid, compile and
  survive rates for prompt `mutants-v1` (cost well under $0.01 with Haiku); then Phase 3 kill tests.
- **Follow-ups:** estimated cost in the report (needs a price table in config); a Jest fixture;
  mutable lines with no mutant at all.

### 2026-11-22 (session 2, Phase 1)

- **Done:**
  - Wrote plan v3 from the owner's decision (find gaps everywhere, explain each one, prove tests
    only where reachable, React proofs as stretch Phase 3b, two new detectors), ADR 0003.
  - Built Phase 1 in `packages/core` and `packages/cli`: DiffReader (pinned git flags, quoted
    paths, renames, both sides of each hunk), Targeter (skips by syntax node kind: imports,
    type-only code, decorators, `declare`, arid calls; generated files; test and config paths),
    10 rule operators, Validator (changed lines, size, parse, normalized and minified equivalence,
    duplicates, every rejection counted), Executor (work directory with verified restore,
    process-group kill on timeout, two-run baseline with flaky detection, runner JSON output),
    planner (one mutant per line before a second), strict config, JSON and mutation-testing
    schema reports, terminal summary, `mutagate run` with exit codes 0 to 4.
  - Rename and reformat detection: lines whose tokens match the old side apart from whitespace,
    comments, trailing commas or a one-to-one rename (old names gone, new names new) are skipped
    as `renamed-or-reformatted`. This targets the 84 Phase 0 survivors on untouched code.
  - Fixtures: `js-simple`, `no-tests`, `arid-lines`, `flaky-tests`, `lint-in-test-script`,
    `rename-only`, `twenty-lines`, listed with known answers in `fixtures/README.md`.
- **Verified (command and result):**
  - `npm run check`: format, lint, type-check, 429 Vitest tests, 30 study tests, all green.
  - Phase 1 acceptance, each a real Vitest run in `packages/cli/test/cli.test.ts`: js-simple
    (`2 >->>= Survived`, two killed, 1 arid line); flaky-tests (`src/fee.test.js > sometimes
fails` listed, never a killer); no-tests (exit 3, "No tests were found." with a fix);
    arid-lines (no mutants, 2 arid); two runs byte-identical apart from timings; schema-valid
    report (ajv); rename-only (no mutants, "2 renamed-or-reformatted"); lint-in-test-script
    (`>=` survives, not Killed); twenty-lines finishes in 15.1 s (`budget.usedMs` 15147) with
    28 of 32 killed.
  - Test the test: each stage's main behavior was broken once on purpose and its test failed.
    For rename detection: comparing Babel token values instead of source text (regex case
    failed), removing the old-name/new-name guard (swap and existing-variable cases failed),
    and ignoring the skip in the targeter (rename-only CLI test failed). The timing assertion
    failed at a 1 s limit.
- **Not verified:** speed on a real, larger repository (only the 20-line fixture was timed);
  Jest end to end (unit-tested report parsing only, no Jest fixture yet); Windows paths; a
  monorepo with several packages.
- **Assumptions:** the plan's lint-in-test-script check now reads "never reported as Killed"
  (Mutagate calls the runner directly, so the linter never runs); the owner should confirm.
- **Next:** owner review of the Phase 1 PR, then Phase 2 (AI mutants with a fake provider in
  tests, compile step in the Validator, cache).
- **Follow-ups:** report changed lines that hold code but got no rule mutant (in `twenty-lines`,
  lines 3, 5, 19 and 20), since Phase 2 aims AI mutants there; a Jest fixture.
- **Open questions for the owner:** (1) confirm the lint-in-test-script wording change; (2)
  earlier ones still open: correct your item 2 label or keep it, install scripts offline, keep
  or drop the "rater is an AI" sentence, deploy the site, merge PRs #1 and #2.

### 2026-11-21 (session 1, Phase 0 batch finished)

- **Done:**
  - Ran the Phase 0 batch to its stop rule (120 attempts). 16 pull requests analyzed, 999 surviving
    mutants labelled (first pass by the builder), every non-trivial failure spot-checked from its
    logs and annotated in `phase0-attempts.csv` (22 environment-caused, 6 need a build step, 3
    StrykerJS limitations).
  - Found and fixed 6 runner bugs, each unit-tested and logged in the protocol's change log:
    baseline timeouts recorded as failures; rewritten history recorded as runner errors; Bun
    lockfiles refused; newest pnpm used on old lockfiles; a full disk crashing the batch; Yarn
    running install scripts with the network on while adding Stryker. Affected rows were
    reclassified from logs or re-queued (wp-calypso, 3 base-not-found, 7 re-queued, gsd-2 re-run).
  - Labelling clarification in the protocol: mutants on parts of a changed line the pull request
    did not modify are `noise` (`outside-pr-change`), never `real-gap`.
  - `study/scripts/phase0_report.py` (tested) computes every number in the findings, including
    the protocol's three-way decision and the reproducible review sample.
  - Draft `study/findings/phase0.md`: result, numbers, three worked examples, cases that did not
    count, why few pull requests were analyzable, lessons for Phase 1, limits, owner check list.
  - Logs committed compressed (`study/data/phase0-run-logs.tar.xz`, 0.45 MB) instead of 40 MB raw.
- **Verified (command and result):**
  - `python3 study/scripts/phase0_report.py`: 120 attempted, 16 analyzed, 10 of 16 with a real gap
    (63%, Wilson 39% to 82%), 136 of 357 real gaps killable (38%), decision `rethink`.
  - Every Survived or NoCoverage mutant of the 16 analyzed runs has exactly one label (checked by
    script; the two earliest runs predate the column field and were matched by count, 48 and 164).
  - `python3 -B -m unittest discover -s study/scripts`: 30 tests OK. Each fix was broken once on
    purpose and its test failed.
- **Not verified:** the owner's blind check of labels; whether the analyzed pull requests' own CI
  would agree with the offline baseline.
- **Assumptions:** CI and docs scripts count as "development tooling" under the `noise` definition
  (affects expo/expo#42963 and michaellatman/mcp-get#131; the findings show the sensitivity).
- **Next:** owner label check and decision on rethink. Possible re-run options if wanted: install
  scripts offline, a build step, Node 24; each is a protocol change for the owner.
- **Open questions for the owner:** (1) accept, reject or amend the rethink reading; (2) should
  installs run install scripts with the network off; (3) keep or drop the sentence that the rater
  is an AI agent (it is in the protocol already).

### 2026-11-21 (session 1, study site)

- **Done:**
  - At the owner's request, built `site/`: a static Vite + React site in the "standard dev tool" direction he picked from four rendered previews. Sections: hero with an example pull request comment, a pinned six-stage scroll story of the builder's-guide example (static on phones and with reduced motion), the Phase 0 board (log-scale funnel, stop-rule meters, go/no-go with a Wilson 95% interval against the 25% line and the killable condition, every attempt), the survivor explorer (label and repository filters, search, j/k keys, `#s-<id>` deep links, filters kept in localStorage), and a "what this does not prove" section. Dark and light follow the system setting.
  - `site/scripts/study-data.ts` (pure, tested) and `build-data.ts` turn `study/data` into `site/src/data/study.json`. ADR 0002 records the choice.
  - Root `typecheck` now includes `tsc -p site`; Vitest includes `site/test`; ESLint knows browser globals for `site/src`; CI generates site data before lint and builds the site after tests.
  - The Phase 0 batch kept running in the background during the build.
- **Verified (command and result):**
  - `npm run check`: format, lint, type-check, 429 Vitest tests, 11 study script tests, all green.
  - Test the test: changing the Wilson z to 1.645 fails "matches the known 95% interval for 5 of 20"; counting any non-noise label as a gap fails "counts PRs with at least one real gap". Both restored.
  - `npm run build -w site`: built; Playwright with Chrome rendered desktop dark, desktop light, 390 px mobile and reduced motion with no console errors. Six scroll positions of the pinned story each show the expected stage. Fixes made after looking: pinned grid lost its container width, layer rows stretched, mobile explorer overflowed, noise segment invisible in dark, `>` strike-through unreadable.
- **Not verified:** real-device touch scrolling; Safari; screen reader pass (only semantic markup and labels were checked).
- **Assumptions:** the site audience is recruiters and developers (the owner did not answer that question).
- **Next:** keep the Phase 0 batch going, spot-check outcomes, label new survivors.
- **Open questions for the owner:** whether to deploy the site anywhere public.

### 2026-11-21 (session 1, authorship and licence)

- **Done:**
  - At the owner's request, rewrote all 16 commits on `main` and `session-1/bootstrap` to author and committer `Aadharsh Arunn <121297282+Aadharsh21@users.noreply.github.com>`, removed all 32 `Co-Authored-By`/`Claude-Session` lines, kept every original date, and force-pushed both branches. Commit IDs changed: references in this file were updated (protocol commit `825a7bc` is now `026bdc5`, candidates `a159fb0` is now `e57ce28`, CI-green `1c9802d` is now `c3261ca`). Older IDs in GitHub's CI run pages still name the pre-rewrite commits.
  - CLAUDE.md section 4 now has a "Commits and authorship" rule.
  - Licence: FSL-1.1-ALv2 (`LICENSE.md`, verbatim from getsentry/fsl.software at 85f3fc7 with year and licensor filled in), set in both package.json files, the README and plan section 12.
  - Owner decisions: Java stays out of Phase 0; full scope kept after the Reapr finding; commits authored as the owner.
- **Verified (command and result):**
  - Before/after `git log --format='%T %ad %cd' --date=raw`: 16 commits, file trees, author dates and commit dates identical. Authors and committers: only `Aadharsh Arunn <121297282+...noreply...>`. `grep -ci 'co-authored-by|claude-session'` over all messages: 0. Messages otherwise identical.
  - `git ls-remote` after the push: `main` `ad213b5`, `session-1/bootstrap` `c33cc59`, matching local.
  - `FSL-1.1-ALv2` is in spdx-license-ids 3.0.24.
- **Repository recreated (owner's choice):** to remove every trace of the pre-rewrite history (old CI runs, the old PR's force-push entries, old commit pages), the owner deleted the GitHub repository and recreated it empty as `Aadharsh21/Mutagate`. Both branches were pushed unchanged (`main` `ad213b5`, `session-1/bootstrap` `f208107`) and a fresh PR #1 was opened. CI runs from before the recreation no longer exist; earlier "CI green" notes in this file refer to them. The current evidence is CI run 44950435470 on `f208107`: Success, 2 jobs, no annotations, 34 s.
- **Not verified:** nothing outstanding from this step.
- **Next:** resume the Phase 0 batch from its attempts file (10 attempts, 2 analyzed, 212 survivors labelled; the uncommitted `study/data/phase0-attempts.csv` and `study/data/runs/` hold the in-progress results).
- **Open questions for the owner:** none.

### 2026-11-17 (session 1, data and first batch)

- **Done:** The owner downloaded `pull_request.parquet` (362 MB) and `repository.parquet` (1.5 MB) from AIDev; staged and checked (min stars 101, PRs up to 2026-03-31, six agents). Sampled: 75,586 eligible of 361,296; first 1,000 committed with the manifest (e57ce28). Started the batch, stopped it after 2 attempts when the first result looked wrong, found and fixed two runner bugs (see protocol change log), discarded both attempts.
- **Verified (command and result):**
  - Sampler re-run produced a byte-identical `phase0-candidates.csv` (`cmp`), sha256 `5cff405d...`.
  - `install_root` tests (5 new) failed before the fix (ImportError) and pass after; `npm run check`: `Ran 11 tests ... OK`.
  - unjs/ufo#335 after the fixes: still `analyzed`, 4 killed, 1 survived.
  - Metaculus/metaculus#4257 after the fixes: baseline passes twice (exit 0), Stryker command runner `analyzed`, 48 mutants, all 48 Survived, 4 min 42 s.
- **Not verified:**
  - Whether Metaculus's 48/48 survivors are real. The command runner cannot report NoCoverage, so mutants no test reaches show as Survived. The baseline ran 4 test suites; none may touch the slider files. Check this before labelling (look for tests importing `multi_slider`/`thumb`).
  - Why Stryker's Jest runner reports "No tests were executed" on Metaculus (likely its Next.js Jest config). It falls back to the command runner, which works but is slower and loses NoCoverage.
- **Next:**
  1. Resume: `python3 -I study/scripts/phase0_batch.py --max-minutes 1400` from the repo root (starts at candidate 1; attempts file is empty).
  2. Consider reporting `Survived` from the command runner as "Survived or NoCoverage" in the findings, since the two cannot be told apart there.
  3. Label survivors, write `study/findings/phase0.md` with the go or no-go.
- **Open questions for the owner:** answered on 2026-11-21 (see the entry above).

### 2026-11-17 (session 1, continued)

- **Done:** CI observed green on PR #1 (opened by the owner). Hardened the study scripts after a review: runner crashes are now recorded as `runner-error` rows instead of vanishing, the runner's log is kept per PR, repo names are consistent in the attempts file, rows skipped by the two-per-repo cap no longer count toward the 120-attempt stop rule, the 24 h budget is cumulative across resumed runs, the sampler reads sharded Parquet and caps the candidates file at 1,000 rows, and checkouts live in the system temp folder.
- **Verified (command and result):**
  - `npm run check`: all green, `Ran 6 tests ... OK`.
  - Happy path after the edits: `phase0_batch.py` on unjs/ufo#335 gave `analyzed`, `{"Survived": 1, "Killed": 4}`, the same as the two earlier runs. The temp checkout was removed afterwards.
  - Failure path: two nonexistent PR numbers gave `pr-ref-missing` rows with the git error, and a second batch run attempted nothing (resume works).
  - Crash path: `--work /proc/nope` gave a `runner-error` row with `FileNotFoundError`.
  - Test-the-test: disabling the merged filter made `test_filters_shuffles_and_limits` fail (eligible 20 instead of 16).
  - CI hygiene from reading the CI logs, not only the pass/fail badge: run #2 warned that `checkout@v4`/`setup-node@v4` target Node 20, so both moved to v7 (`using: node24`) and the runner is pinned to `ubuntu-24.04`. Run #3 showed the sampler test **skipped** in CI ("pyarrow not installed"), so CI now installs pyarrow and fails on any skipped study test. Two bugs in that guard were caught before they could mislead: no `pipefail`, so `unittest | tee` hid failures (shown locally: exit 0 without, 1 with), and the word match "skipped" hit the test name `test_tests_and_generated_are_skipped` (run #5 failed although all tests passed). The guard now matches unittest's `... skipped` and `skipped=N`, and was checked with the step script taken from `ci.yml`: fail 1, skip 1, pass 0, real suite 0.
  - CI run on `1c9802d` (now `c3261ca`, same tree, after the 2026-11-21 history rewrite): Success, no annotations. Step log shows `test_filters_shuffles_and_limits ... ok`, `Ran 6 tests`, `OK`.
- **Not verified:** a nested checkout picking up this repo's Vitest config was observed once ("No tests were executed") and fixed by moving checkouts; the exact mechanism was not isolated.
- **Decisions made:** an Actions workflow that fetches AIDev and runs the study was written and then set aside, uncommitted, because the session's permission check refused it as a way around the workspace network block.
- **Next:** the owner picks how the AIDev-pop tables arrive (see open question 5), then sampling, the batch, labelling and `study/findings/phase0.md`.
- **Open questions for the owner:** 5. How should the AIDev-pop `pull_request` and `repository` tables get here? Options: download them once and connect the folder (they can be deleted after sampling, since only a 1,000-row candidates file is kept), or approve running the fetch and study in this repo's GitHub Actions.

### 2026-11-17 (session 1)

- **Done:**
  - Prior-art gate: Mutahunter is unmaintained (last commit 2025-04-17) and removed its test generator in March 2025. **Reapr** (reapr-corp/reapr, first commit 2026-11-02) is the new closest competitor: diff-scoped StrykerJS and cargo-mutants, a GitHub Action, and agent skills where the agent writes one test per survivor. It has no AI mutants and no tool-side proof, and MCP and Java are only planned. LLMutantKiller (2026 paper) is the key reading for Phase 3. Details in `docs/research-log.md`.
  - Verified the section 21 items and corrected the plan where sources disagreed: Node 22.12+ (ADR 0001), TypeScript 6.0, web-tree-sitter for Java, AIDev v5 numbers, Reapr row.
  - Skeleton: npm workspaces with `@mutagate/core`, strict TS, ESLint (strictTypeChecked), Prettier, Vitest, CI on Node 22 and 24. Only `core` exists. The other packages in plan section 8 get created in the phase that needs them.
  - Phase 0: `study/protocol.md` committed before any data (commit 026bdc5). Then pre-data mechanical amendments, all in its change log. Scripts: `phase0_sample.py`, `phase0_run.py`, `phase0_batch.py`, `netless.py`.
- **Verified (command and result):**
  - `npm run check`: prettier "All matched files use Prettier code style!", eslint clean, `tsc -b && tsc -p packages/core/test` clean, Vitest "Tests 2 passed (2)", unittest "Ran 5 tests ... OK".
  - Test-the-test: setting `TOOL_VERSION` to 0.0.1 made the version test fail. Changing the hunk-count default made `test_counts_defaults_and_deletions` fail.
  - `unshare -rn python3 study/scripts/netless.py ...`: loopback connect works, `curl https://registry.npmjs.org` fails (no network).
  - Runner validation on a non-sample PR: `python3 -I study/scripts/phase0_run.py --repo-url https://github.com/unjs/ufo --pr 335 ...` gave `{"outcome": "analyzed", "totals": {"Survived": 1, "Killed": 4}, "score": 0.8}`. The survivor was the regex `/^\/+/` changed to `/\/+/` on `src/utils.ts:333`. Source files were restored afterwards (`git status` showed only package.json, the lockfile, the reports folder and the config).
  - web-tree-sitter 0.27.2 parses Java on Node 22.23.4. Native tree-sitter 0.25.1 with tree-sitter-java 0.23.5 fails with ERESOLVE.
- **Not verified / assumptions:**
  - CI on GitHub has not run (no PR; `gh` token invalid and `api.github.com` refused here).
  - The AIDev column names come from the dataset card read through a summarizer. `phase0_sample.py` checks them and stops with the real column list if they differ.
  - The Jest and Mocha runner paths and the yarn paths in `phase0_run.py` are untested. Only pnpm + Vitest is exercised so far.
  - The GitHub comment limit of 65,536 characters comes from community reports, not official docs.
- **Decisions made (link ADR if any):**
  - ADR 0001: Node 22.12+ and TypeScript 6.0.
  - Full scope kept after the prior-art gate (gap 1 open, gap 2 partly covered by Reapr).
  - Phase 0 measures the PR head, not the merge commit. Java is deferred out of Phase 0 because Maven Central is blocked here (protocol change log).
  - Untrusted repo code runs only without network: installs with scripts off, tests and Stryker in a loopback-only namespace.
- **Next:**
  1. Get `pull_request` and `repository` parquet for AIDev-pop onto a connected folder, then `python3 -I study/scripts/phase0_sample.py --pull-request ... --repository ... --revision <hf commit> --out study/data/phase0-candidates.csv`.
  2. `python3 -I study/scripts/phase0_batch.py`, then label `study/data/phase0-survivors.csv`, then write `study/findings/phase0.md` with the go or no-go.
  3. Open the PR for `session-1/bootstrap` and confirm CI is green.
- **Open questions for the owner:**
  1. Reapr overlaps heavily. Keep full scope (my recommendation), or narrow to gaps 3 to 5?
  2. OK to defer Java out of Phase 0 (Maven Central unreachable from the build workspace)?
  3. Licence: MIT or Apache-2.0? Needed before the repo goes public.
  4. Commits are authored as "Claude" with a co-author line. Do you want them authored under your name instead?
