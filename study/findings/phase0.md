# Phase 0 findings: do tests on agent-written pull requests miss bugs a person would care about?

- **Status:** builder's labels plus the owner's blind check of 8 of them (protocol section 5), done
  2026-11-21. The check disagreed on 6 of 8 labels; see "Owner check" at the end. The labels file
  is unchanged, as the protocol requires.
- **Decision (owner, 2026-11-21):** rethink, resolved by narrowing scope: keep detection, explain
  every gap, prove tests only where a short test can reach the code. 16 analyzed pull requests are
  accepted as the number reached under the stop rule. See `PROJECT_PLAN.md` v3 and ADR 0003.
- **Protocol:** `study/protocol.md`, fixed before any data was seen. Tool fixes made during the run
  are listed in its change log; none changed a rule or a threshold.
- **Data:** `study/data/phase0-attempts.csv` (every attempt and its outcome),
  `study/data/phase0-labels.csv` (every surviving mutant and its label), per-run summaries, mutants
  and Stryker reports under `study/data/runs/`, and every test, install and Stryker log in
  `study/data/phase0-run-logs.tar.xz`.
- **Re-run the numbers:** `python3 study/scripts/phase0_report.py`

## Result in one paragraph

The batch stopped on the protocol's attempt limit: 120 pull requests attempted, 16 analyzed, short
of the 20 planned. The protocol says to report the number reached, not to change the rules. In 10
of the 16 (63%, 95% interval 39% to 82%) the tests missed at least one planted bug that changes
behavior the pull request introduced, so the first condition of the go rule (25%) is met even at
the bottom of the interval. The second condition is not: only 136 of the 357 real gaps (38%) could
be caught by a short ordinary test; the rest need a rendered UI, a database or the full app. By
the rule fixed in advance that is **rethink**, not go: the problem is real, but the promise to
hand over a proven test for most gaps is weak. The owner's blind check of 8 labels agreed on
"real gap or not" for 5 of them and leaned further toward rethink (see the end).

## Numbers

- Pull requests attempted (repo-cap skips excluded): 120
- Analyzed: 16; failures marked environment-caused after a spot check: 22

| Outcome                | Count |
| ---------------------- | ----- |
| baseline-failing       | 25    |
| no-source-change       | 24    |
| too-large              | 18    |
| analyzed               | 16    |
| no-test-suite          | 11    |
| base-not-found         | 7     |
| install-failed         | 7     |
| clone-failed           | 3     |
| disk-full              | 3     |
| stryker-failed         | 2     |
| timeout                | 2     |
| pr-ref-missing         | 1     |
| stryker-install-failed | 1     |

Survivor labels: real-gap 357, equivalent 13, arid 95, noise 534 (of which 84 noise rows are `outside-pr-change`)

| Pull request               | Real gap (yes / hard / no) | Equivalent | Arid | Noise |
| -------------------------- | -------------------------- | ---------- | ---- | ----- |
| Metaculus/metaculus#4257   | 43 (0 / 43 / 0)            | 5          | 0    | 0     |
| Huxpro/vue-lynx#1          | 8 (4 / 4 / 0)              | 4          | 0    | 152   |
| adcontextprotocol/adcp#546 | 23 (21 / 2 / 0)            | 0          | 5    | 17    |
| agent-era/devteam#12       | 19 (0 / 19 / 0)            | 0          | 0    | 42    |
| bfirsh/jsnes#545           | 0 (0 / 0 / 0)              | 0          | 25   | 0     |
| ComposioHQ/composio#2732   | 0 (0 / 0 / 0)              | 0          | 0    | 1     |
| team-mirai/marumie#328     | 42 (0 / 42 / 0)            | 1          | 0    | 8     |
| pensarai/apex#297          | 47 (1 / 46 / 0)            | 0          | 1    | 9     |
| phantompane/phantom#47     | 9 (9 / 0 / 0)              | 0          | 7    | 31    |
| expo/expo#42963            | 0 (0 / 0 / 0)              | 0          | 6    | 202   |
| openclaw/clawhub#872       | 27 (11 / 16 / 0)           | 0          | 0    | 9     |
| michaellatman/mcp-get#131  | 0 (0 / 0 / 0)              | 0          | 5    | 40    |
| dyoshikawa/rulesync#877    | 0 (0 / 0 / 0)              | 0          | 0    | 2     |
| pensarai/apex#388          | 84 (76 / 8 / 0)            | 0          | 16   | 0     |
| mantoni/beads-ui#28        | 55 (14 / 41 / 0)           | 3          | 30   | 13    |
| ajnart/dcm#53              | 0 (0 / 0 / 0)              | 0          | 0    | 8     |

- Analyzed pull requests with at least one real gap: 10 of 16 (63%, 95% Wilson interval 39% to 82%); threshold 25%
- Real gaps killable with a short test: 136 of 357 (38%); threshold 50%
- Mutation score on changed lines, all analyzed pull requests together: 189 of 1188 (16%); NoCoverage 115 (10%)
- Decision rule result: **rethink**

## What the numbers say

- **Agent pull requests do ship with untested behavior.** The mutation score on changed lines was
  16% across all analyzed pull requests: of 1,188 planted bugs, 189 were caught. Most of the
  survivors are noise or logging, but 10 of 16 pull requests had at least one real gap.
- **Where the gaps were:** new logic in UI components (marumie's label splitting, devteam's merged
  badge, apex's dashboard reload), new permission and caching code with no test at all (adcp), and
  boundary values (apex's history limit, marumie's 2N+1 truncation rule).
- **Why so few gaps are killable with a short test.** Most real gaps sit in code that only runs
  inside a rendered UI, an agent loop or a database. The share depends heavily on a few large pull
  requests, because the protocol counts survivors, not pull requests:
  - pensarai/apex#388 alone contributes 76 of the 136 `killable: yes` gaps. Without it the share is
    60 of 273 (22%).
  - Averaged per pull request instead of per survivor, the share is 40%. 7 of the 10 pull requests
    with gaps have at least one `killable: yes` gap; 4 of the 10 have at least half.
  - Either way it stays under 50%, so the outcome is the same.
- **Labelling choices that lowered the count, on purpose:**
  - 84 survivors on parts of a changed line that the pull request did not modify (renames,
    re-indentation) were labelled `noise` with the note `outside-pr-change`, never `real-gap`.
  - Two pull requests were all build or CI tooling (expo/expo#42963, docs scripts;
    michaellatman/mcp-get#131, a pull request check script). The protocol's `noise` definition
    covers "code that only runs in development tooling", so their 242 noise survivors do not count.
    Counted as product code, 12 of 16 pull requests would have a gap; the killable share would
    depend on how those survivors were labelled, which was not done.

## Three worked examples

### 1. A new admin check grants admin when the database fails (adcontextprotocol/adcp#546, killable: yes)

The pull request adds `isWebUserAdmin(workosUserId)` in `server/src/addie/mcp/admin-tools.ts`. It
looks up the admin working group, caches the answer, and on any database error returns `false`:

```ts
  } catch (error) {
    logger.error({ error, workosUserId }, 'Error checking if web user is admin');
    return false;
  }
```

StrykerJS changed that `false` to `true` (line 187). Every test still passed, because no test imports
this file. The mutant means a database outage makes every web user an admin. Label: `real-gap`,
`killable: yes`. A killing test is a few lines with Jest:

```ts
jest.mock("../../db/working-group-db.js", () => ({
  WorkingGroupDatabase: jest.fn().mockImplementation(() => ({
    getWorkingGroupBySlug: jest.fn().mockRejectedValue(new Error("db down")),
  })),
}));
import { isWebUserAdmin } from "../../server/src/addie/mcp/admin-tools.js";

test("a database error never grants admin", async () => {
  await expect(isWebUserAdmin("user_1")).resolves.toBe(false);
});
```

It pins: "when the admin lookup fails, the user is not an admin". The same file holds 20 more
`killable: yes` gaps, most of them in the new admin cache: a revoked admin can stay admin when
invalidation or expiry is broken.

### 2. History trimming drops messages at exactly the limit (pensarai/apex#297, killable: yes)

`getResumeMessages(messages, limit)` in `src/core/session/index.ts` is new in this pull request and
exported. Its first line returns the input untouched when it is short enough:

```ts
if (messages.length <= limit) return messages;
```

StrykerJS changed `<=` to `<` (line 684) and the tests the pull request added still passed. With
exactly `limit` messages the mutant falls through to the trimming logic, which searches forward from
index 0 for a user message and drops whatever comes before it. Label: `real-gap`, `killable: yes`:

```ts
test("exactly limit messages are returned untouched", () => {
  const msgs = [
    { role: "assistant", content: "a" },
    { role: "user", content: "b" },
  ];
  expect(getResumeMessages(msgs, 2)).toEqual(msgs);
});
```

It pins: "a conversation at exactly the limit is resumed in full". This is the builder's-guide
`canCheckout` example found in the wild: the boundary value nobody tested.

### 3. The tests check a hand-written copy of the screen (agent-era/devteam#12, killable: hard)

The pull request makes `MainView` show the merged badge `⟫` when `pr.state === 'MERGED'`, not only
when `pr.is_merged` is set. StrykerJS replaced the new condition with `false`, `true`, `&&` and so
on; 19 mutants on the changed parts survived. Jest's per-test coverage shows the tests do run
`MainView`. They survive because `tests/utils/renderApp.tsx` replaces `lastFrame()` with a frame the
test helper builds itself from the same data, so no assertion ever reads what `MainView` rendered.
Label: `real-gap`, `killable: hard` (a killing test has to render through the real Ink renderer,
which the suite mocks). It pins: "a pull request whose state is MERGED shows the merged badge".

## Cases that did not count, but matter for the product

- **A test that never runs (michaellatman/mcp-get#131).** The pull request adds
  `src/__tests__/pr-check.test.js`, but Jest only collects `*.test.ts`, so the new test is never run
  and all 45 planted bugs in the code it was written for survived. Tooling, so `noise` by the
  protocol, but it is exactly the failure Mutagate exists to catch: tests that look present and
  prove nothing.
- **Tests that read their own copy (agent-era/devteam#12).** Shown above: covered code, zero
  assertions on its output.
- **A version bump (dyoshikawa/rulesync#877)** and **a catalog entry (ajnart/dcm#53)** survive every
  test and should: no useful test pins a version string or a catalog description. The product
  needs to say "nothing worth testing changed" rather than report a 0% score.
- **A logging-only pull request (bfirsh/jsnes#545):** all 25 survivors were `arid`. The targeting
  stage in plan section 6.2 would have skipped every one of them.

## Why so few pull requests could be analyzed

Only 16 of 120 attempts reached a measurement. Most of the rest are the protocol working as
designed (24 changed no JS or TS source, 18 were over the 400-line cap, 11 had no test script, 7
had a base that no longer exists because the default branch was rewritten). The ones that matter:

- **22 failures were caused by this study's environment, not by the repository**, and are marked
  `environment-caused` in the attempts file after the builder read each log:
  - native modules (better-sqlite3) and Bun need install scripts, which the isolation rule turns
    off;
  - tests that need the network at test time (VS Code download, MongoDB binary, plugin downloads),
    Docker, adb, Playwright browsers, headless Firefox, Postgres, or Node 24;
  - hosts the workspace blocks (nodejs.org, codeload.github.com);
  - an 11 GB checkout that did not fit the disk, three times;
  - one test that expects `TMP` to be unset, one that relies on file permissions while the study
    runs as root.
- **6 pull requests needed a build step before their tests could run** (workspace packages imported
  from `dist/`). The protocol installs and tests, nothing else.
- **3 were StrykerJS limitations, not repository properties:** a test that checks generated files
  match their source (Stryker edits the source in place), a test script that runs ESLint first
  (Stryker adds `// @ts-nocheck`), and a Stryker dependency the registry returned 404 for.
- **6 runner bugs were found and fixed during the run**, each with a unit test and a change-log
  entry in the protocol: baseline timeouts recorded as failures, rewritten history recorded as a
  runner error, Bun lockfiles refused, the newest pnpm used on old lockfiles, a full disk crashing
  the batch, and Yarn running install scripts with the network on while adding Stryker. Affected
  rows were reclassified from their logs or re-queued. Every analyzed result comes from a run
  whose install and both baseline runs passed.

The sample is therefore biased toward repositories whose tests install and pass offline, without a
build step, under Node 22 on Linux.

## Lessons for the design

These come straight from the failures above and should shape Phase 1:

1. **Let the user say how to build and test.** Six repositories needed a build first and one
   test script was watch mode. A config entry for setup and test commands, with the CI workflow
   as a hint, beats guessing from `package.json`.
2. **Apply one mutant at a time as a text edit, as the plan already says.** StrykerJS's in-place
   instrumentation broke two repositories (a generated-file check and a lint step). Mutagate's
   design avoids both.
3. **Tell a test failure from a lint or compile failure.** firebase-tools runs ESLint before its
   tests; a mutant that only upsets the linter must not count as killed. Read the runner's
   structured results, as CLAUDE.md section 7 says.
4. **Detect tests that never run.** A test file the runner never collects (mcp-get) is a finding
   in itself and cheap to detect: compare the files the runner reports with the test files the
   pull request added.
5. **Skip renames and re-indents.** 84 survivors sat on unchanged parts of changed lines. Mutating
   only the nodes the diff actually changed would remove them.
6. **Expect most real gaps to need a rendered UI or a database.** Phase 3's kill-test generator
   should aim first at exported pure functions and module-level logic (apex#388, adcp, apex#297),
   and report UI-bound gaps as suspected rather than pretend to prove them.

## Limits

- One rater, and the rater is the builder (an AI agent). Labels can be biased toward whatever the
  builder expects. The owner's blind check below is the only correction.
- Fewer pull requests than planned, and the ones analyzed are not a random sample of agent pull
  requests: they are the ones whose tests install and pass offline in this sandbox.
- The killable share counts survivors, so pull requests with many survivors weigh more.
- The commit under test is the pull request head, not the merge commit (protocol section 4).

## Owner check (protocol section 5)

The owner labelled 8 survivors blind on a review page that showed the code, a plain description of
what the code does and what the bug changes, and the protocol's definitions, with the builder's
label hidden until each answer was locked. The raw result is in `study/data/phase0-owner-check.txt`.

| #   | Survivor                                                         | Owner          | Builder        |
| --- | ---------------------------------------------------------------- | -------------- | -------------- |
| 1   | adcontextprotocol/adcp#546 `admin-tools.ts:187` (worked example) | real-gap, hard | real-gap, yes  |
| 2   | pensarai/apex#297 `index.ts:684` (worked example)                | arid           | real-gap, yes  |
| 3   | agent-era/devteam#12 `MainView.ts:94` (worked example)           | noise          | real-gap, hard |
| 4   | pensarai/apex#388 `terminal-focus.ts:65`                         | arid           | arid           |
| 5   | Huxpro/vue-lynx#1 `dev-smoke.mjs:88`                             | noise          | noise          |
| 6   | Huxpro/vue-lynx#1 `dev-smoke.mjs:109`                            | arid           | noise          |
| 7   | team-mirai/marumie#328 `SankeyChart.tsx:451`                     | arid           | noise          |
| 8   | adcontextprotocol/adcp#546 `admin-tools.ts:170`                  | real-gap, yes  | noise          |

- **Exact match (label and killable):** 2 of 8. **Same label:** 3 of 8.
- **Same answer to the question that drives the decision, real gap or not:** 5 of 8. Items 6 and 7
  differ only between `arid` and `noise`, which count the same.
- **Disagreements on real gap or not run both ways:** the owner did not see a real gap in two of
  the builder's worked examples (2 and 3) and did see one where the builder did not (8).
- **Killability:** in the one worked example both called a real gap (1), the owner judged it
  `hard`, not `yes`.

What this means for the result:

- Eight labels are too few for an agreement statistic, and Phase 0 has a single rater by design
  (Phase 6 requires two raters and Cohen's kappa). The disagreement is still large enough to treat
  the labels as uncertain rather than settled.
- The first condition (at least 25% of pull requests with a real gap) is the less certain of the
  two: two of the three examples behind it were not real gaps to the owner.
- The second condition (at least half of real gaps killable) failed under the builder's labels,
  and the owner's check makes it fail harder, not pass.
- Nothing in the check supports "go". It is consistent with "rethink", and it adds a reason: what
  counts as a gap worth a test is a judgment that two people make differently, so a product that
  reports gaps has to show its reasoning and let the reader decide, not just print a score.
