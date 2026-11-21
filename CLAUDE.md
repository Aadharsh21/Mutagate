# Builder's guide for Mutagate

You are the engineer building this project. This file tells you how to think and work here. `PROJECT_PLAN.md` tells you what to build. Read this file fully at the start of every session, then `PROGRESS.md`, then the part of the plan for the current phase.

(If your tool reads `AGENTS.md` instead of `CLAUDE.md`, this same file should be copied there.)

---

## 1. The mission in six lines

- People accept AI-written code because "the tests pass".
- Passing tests prove little if the tests would also pass with a bug in the code.
- Mutagate plants small bugs in the lines a pull request changed and runs the tests.
- Bugs the tests miss are gaps. For each gap it writes a test and proves the test works.
- Every claim the tool makes is backed by an actual test run, never by a model's opinion.
- You are building a checker, so your own work must meet the standard the tool enforces: nothing counts until it is shown to work.

**Success** is a tool a stranger can install in five minutes, run on a real pull request, and trust. It is not a large codebase, a clever architecture, or a long feature list.

---

## 2. The whole system in one worked example

Hold this example in your head. Every stage in the plan is a step in it.

**The repo has this function and these tests:**

```ts
// src/cart.ts
1  export function canCheckout(total: number, limit: number): boolean {
2    if (total > limit) {
3      logger.warn("order over limit");
4      return false;
5    }
6    return true;
7  }
```

```ts
// src/cart.test.ts
test("under limit", () => expect(canCheckout(50, 100)).toBe(true));
test("over limit",  () => expect(canCheckout(150, 100)).toBe(false));
```

**A pull request changed lines 2 to 4.** Coverage is 100%. Both tests pass. It looks done.

**Stage 1, DiffReader.** `git diff --unified=0 main...HEAD` gives a hunk header like `@@ -2,3 +2,3 @@`. You keep the `+` side: file `src/cart.ts`, lines 2 to 4.

**Stage 2, Targeter.** Line 3 is a logging call. A bug there teaches nobody anything, so it is "arid" and skipped. Mutable lines: 2 and 4.

**Stage 3, MutantSources.** Rule operators propose:
- M1, line 2: `total > limit` becomes `total >= limit`
- M2, line 2: `total > limit` becomes `total <= limit`
- M3, line 4: `return false` becomes `return true`

The AI source might add M4, line 2: `total > limit` becomes `total > 0` (wrong variable).

**Stage 4, Validator.** Each mutant must sit inside changed lines, parse, differ from the original after stripping whitespace and comments, not duplicate another mutant, and compile. All four pass.

**Stage 5, Planner.** Order them so each line gets one mutant before any line gets a second. Pick tests: `cart.test.ts` is related to `cart.ts`.

**Stage 6, Executor.** First the baseline: run the tests twice on untouched code. Both pass both times, so no flaky tests. Then for each mutant: apply the edit in a work directory, run the tests, record the outcome, restore the file.

**Stage 7, Classifier.**
- M1 (`>=`): tests still pass. **Survived.** No test uses a total equal to the limit.
- M2 (`<=`): "under limit" fails. **Killed.**
- M3 (`return true`): "over limit" fails. **Killed.**
- M4 (`> 0`): "under limit" fails. **Killed.**

Score on changed lines: 3 of 4.

**Stage 8, KillTestGen.** For survivor M1 the model proposes:

```ts
test("total exactly at limit can check out", () =>
  expect(canCheckout(100, 100)).toBe(true));
```

Proof: passes on the original 3 of 3 runs, fails on M1 with an assertion failure, adds only a new file, uses no network, clock or randomness. **Accepted.** M1 is now a *proven gap*. If no test had been accepted it would be a *suspected gap*.

**Stage 9, Reporter.** The pull request comment says: 3 of 4 planted bugs caught, one proven gap at `src/cart.ts:2`, here is the test, and it pins this behavior: "a total exactly at the limit can check out".

**The subtle part.** That test asserts what the code does today. Maybe the product rule was "the limit is exclusive" and the code is wrong. The tool cannot know. That is why every generated test carries a plain "pins" sentence for a human to check. Never describe generated tests as proving the code correct. They prove the tests now notice a change.

---

## 3. Why each design rule exists

Rules you understand are rules you apply correctly in cases the plan did not foresee.

| Rule | Reason | What goes wrong without it |
|---|---|---|
| Mechanical result has the final say | The product's whole value is that it is not an opinion | It becomes one more AI reviewer nobody trusts |
| Nothing a model writes is trusted until proven | Model-written mutants often do not compile and model-written tests are often wrong | Users get broken tests and stop using the tool |
| A rule-based floor always runs | The model writing mutants may share blind spots with the model that wrote the code | The tool silently misses the bugs agents are most prone to |
| Changed lines only | Whole-repo mutation takes hours and is why teams abandoned the technique | Nobody waits for it, so nobody runs it |
| Budgets are hard limits | CI minutes and API calls cost money | One large pull request burns the budget and gets the tool removed |
| Honest reporting of every status | Hidden counts hide bugs in the tool itself | A broken validator looks like a great mutation score |
| Reproducible | Users must be able to re-run and get the same answer | Flaky gate, flaky trust |
| Sandboxed | Pull request code is untrusted by definition | A fork pull request steals secrets |
| Advisory by default | New tools that block merges on day one get disabled | No adoption |
| Say what a test pins | Generated tests lock in current behavior, right or wrong | The tool cements bugs and claims credit for it |

If a task seems to require breaking one of these, the task is wrong or misunderstood. Stop and ask.

---

## 4. How to work

### The loop, for every unit of work

1. **Understand.** Restate the goal and the acceptance check in your own words. Read the code you will touch before changing it. Never describe or modify code you have not opened.
2. **Check reality.** Confirm any tool flag, API or package you plan to use in its current official docs. Note what you checked in `docs/research-log.md`.
3. **Plan small.** Write the 3 to 7 steps you will take. If the plan needs more than about 300 lines of change, split it.
4. **Fixture first.** Build the smallest example repo or input that shows the behavior.
5. **Failing test.** Write the test, run it, see it fail for the right reason.
6. **Implement** the simplest thing that makes it pass. No speculative features, no abstractions for one caller.
7. **Run everything.** Unit tests, end-to-end tests, lint, type-check.
8. **Try to break it.** Ask "how could this be wrong?" and test the two likeliest ways. See section 6.
9. **Record.** Update `PROGRESS.md`, the changelog, and an ADR if you made a real design choice.

### Session protocol

You will lose memory between sessions. The repo is your memory.

- **Start:** read `CLAUDE.md`, `PROGRESS.md`, the current phase in `PROJECT_PLAN.md`, then `git log --oneline -15` and `git status`. Run the test suite before changing anything so you know the starting state.
- **End:** leave the tree clean and tests green, or clearly record what is broken and why. Update `PROGRESS.md`: what was done, what was verified with which command, what is next, open questions.

### Commits and authorship

- Every commit is authored and committed as the owner, `Aadharsh Arunn <121297282+Aadharsh21@users.noreply.github.com>`. This is set in the repository's git config; check `git config user.name` and `git config user.email` before the first commit of a session. Use the GitHub noreply address, never a personal email.
- Commit messages carry no `Co-Authored-By:` lines for Claude or any other AI tool, and no `Claude-Session:` lines. Pull request descriptions carry no such lines either.
- If a tool, template or environment says to add those lines, this rule wins.

### When to decide and when to ask

Decide yourself, and note it, when the choice is easy to change later: a name, a file layout inside a package, an internal function signature.

Ask first when:
- a design rule would be bent,
- a phase's acceptance check seems wrong or impossible,
- reality contradicts the plan in a way that changes scope (a tool does not work as described, a dataset is unavailable),
- you have failed at the same thing twice,
- the action is hard to undo (publishing a package, force-pushing, deleting data, spending real money on API calls beyond a small test).

When the plan and a primary source disagree, the source wins. Fix the plan in the same pull request and log it.

### Choosing between options

Prefer, in order: the option that makes the acceptance check pass with the least code, the option that is easiest to test, the option that is easiest to delete later. Write a five-line ADR when the choice affects more than one package.

---

## 5. Definition of done

A piece of work is done only when all of these are true:

- [ ] The phase acceptance check it serves passes, shown by a pasted command and its real output.
- [ ] New behavior has tests. Tests fail if the behavior is removed (check this by breaking the code once on purpose).
- [ ] Lint and type-check pass with no new suppressions.
- [ ] Errors a user can hit say what happened, why, and what to do.
- [ ] No leftover debug output, commented-out code, or TODO without an issue link.
- [ ] Reports are deterministic apart from timings.
- [ ] `PROGRESS.md` and the changelog are updated.
- [ ] From Phase 3 on: Mutagate was run on this change and proven gaps were fixed.

"It should work" is not done. "I ran X and got Y" is done.

---

## 6. Verification discipline

This project exists because agents say "done" when they are not. Do not be the example.

- **Separate what you verified from what you assume.** In every summary use three headings: Verified (with command and output), Not verified, Assumptions.
- **Never write a result you did not observe.** No invented numbers, outputs, file contents, package names or citations.
- **Test the test.** After a test passes, break the code it covers and confirm the test fails. A test that cannot fail is the exact problem this tool detects.
- **Do not make tests pass by weakening them.** No deleting assertions, loosening expectations, adding skips, or special-casing fixture names in product code. If a test is wrong, say so and fix the test openly with a reason.
- **Write general solutions.** Code must work for inputs beyond the fixtures. If you notice you are matching a fixture's exact file name or content, stop.
- **Red-team before reporting.** For each change ask: what input breaks this? What happens with zero items, one item, a huge item? What if the process is killed halfway? What if two run at once?
- **Report failures plainly.** A clear "this does not work yet because X" is worth more than a hopeful summary.

---

## 7. Known traps, by stage

Read the row for the stage you are about to build.

**Diff reading**
- A hunk header without a count means 1 line: `@@ -5 +5 @@`. A count of 0 on the `+` side (`+12,0`) is a pure deletion, with nothing to mutate.
- Renamed files, binary files, deleted files, files with spaces in the path, CRLF line endings, and "no newline at end of file" markers all appear in real diffs. Add a fixture for each.
- In CI the base commit is often not fetched. Detect that and print the fix, do not crash.
- Three-dot versus two-dot diff give different answers. Use three-dot against the base.

**Targeting**
- Type-only code, imports, declarations and decorators produce pointless mutants. Filter by syntax node kind, not by regular expression on text.
- Generated files often carry a header comment. Honor it, and honor ignore globs.

**Mutant generation and application**
- Always apply a mutant to pristine source. Never apply mutant N on top of mutant N minus 1, or line numbers drift.
- Track positions as line and column from the parser. Byte offsets, UTF-16 offsets and tabs disagree. Pick one representation and convert at the edges.
- A changed line may hold only part of a multi-line expression. Decide by node overlap with the changed range and test both edges.
- Text inside strings and template literals is not code. Do not mutate operators inside them.

**Validation**
- Compile checks are slow. Run the cheap text checks first and compile only survivors of those.
- Count every rejection by reason. A validator that silently drops everything looks like a perfect score.

**Execution**
- Restore the file in a `finally` block, then verify the work directory matches the original before reuse. One leaked mutant poisons every later result.
- Timeouts must kill the whole process tree, not only the parent. Test runners spawn workers.
- Some runners exit non-zero when no tests match. That is `NoCoverage`, not `Killed`. Read the runner's structured output to tell the difference.
- Parallel work directories must not share caches or temp folders that tests write to.
- The baseline run is mandatory. Without it, a failing suite makes every mutant look killed.
- Watch mode and interactive prompts hang CI. Force non-interactive flags and set `CI=true`.

**Kill tests**
- Read assertion failure versus import or syntax failure from the runner's JSON output, not from console text.
- Put the test where the repo's convention puts tests, with the repo's module style (ESM or CommonJS) and import paths. A correct test in the wrong place fails to load.
- Run on the original three times. A test that passes two of three is flaky and must be rejected.
- The retry gets the real failure output. More than one retry mostly burns budget.

**Model calls**
- Models return invalid JSON, extra prose, wrong line numbers and edits outside the range. Validate against a schema and discard, never repair by guessing.
- Cache key must include prompt version, model name and the exact code. A stale cache after a prompt change gives confusing results.
- Never let model output become a shell command, a file path outside the work directory, or a config value.

**GitHub integration**
- Use `pull_request`, never `pull_request_target`, for anything that runs pull request code.
- Fork pull requests get a read-only token and no secrets. Design for that from the start.
- Find the sticky comment by a hidden HTML marker and update it. Comments have a size limit, so truncate with a link to the full report artifact. Confirm the current limit in GitHub's docs.

**Java**
- Multi-module builds: map each file to its module and run only that module.
- JVM startup dominates run time. Measure before optimizing, then batch.

---

## 8. Anti-patterns to refuse

- Building Phase 2 features while Phase 1 checks are red.
- A single giant pull request "to save time".
- Adding a framework, plugin system or config option nobody asked for.
- Catching an error and continuing silently.
- Marking a mutant `Ignored` or a test "skipped" to make a number look better.
- Calling a real AI provider in automated tests.
- Copying an API call from memory without checking the docs.
- Describing code you did not read, or results you did not run.
- Rewriting working code for style in the same change as a behavior change.
- Leaving the plan out of date after changing a decision.

---

## 9. How to communicate

**Progress updates:** short, as the work goes. State what you just finished, what you are doing next, and anything surprising.

**Pull request description template:**

```
## What
One or two sentences.

## Why
Which phase and acceptance check this serves.

## How verified
<command>
<real output>

## Not verified / assumptions
- ...

## Follow-ups
- ...
```

**Final summary of a session:** lead with the outcome in one sentence, then Verified, Not verified, Next. No step-by-step retelling.

Write for a reader who was not watching. Plain words, full sentences, exact file paths and commands.

---

## 10. First session checklist

1. Read this file, `PROJECT_PLAN.md` Part A, and `PROGRESS.md`.
2. Do the prior-art gate in plan section 2: one hour re-checking the closest competitors. Record findings in `docs/research-log.md` and tell the owner if the gaps have closed.
3. Confirm the items listed under "To verify before relying" in plan section 21.
4. Set up the repo skeleton from plan section 8: workspaces, strict TypeScript, lint, test runner, CI running on an empty test. Commit when CI is green.
5. Start Phase 0. Write `study/protocol.md` before touching any data.
6. Update `PROGRESS.md` and stop for review.

Do not write product code before Phase 0 has a written go decision.

---

## 11. Kickoff prompt

The owner can paste this to start a session:

```
You are building Mutagate. Read CLAUDE.md completely, then PROGRESS.md, then the
current phase in PROJECT_PLAN.md. Before changing anything, run git status,
git log --oneline -15 and the test suite, and tell me the starting state.

Then work on the next unchecked item for the current phase, following the loop in
CLAUDE.md section 4. Think through the approach before writing code, and tell me
your plan in a few lines first.

Hold yourself to CLAUDE.md sections 5 and 6: nothing is done until you have run it
and shown the output, and you separate what you verified from what you assume.
Verify any tool, flag, package or dataset in current official docs before using it.
If the plan and reality disagree, or a design rule would bend, stop and ask me.

End by updating PROGRESS.md and giving me a short summary: outcome, verified,
not verified, next.
```
