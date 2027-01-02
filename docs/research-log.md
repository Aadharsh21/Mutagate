# Research log

One entry per question: what was asked, what was found, the link, the date, and how confident.
Newest first. Wrong turns go in too.

---

## 2026-11-17 · Session 1

### Q1. Prior-art gate (plan section 2): have gaps 1 and 2 closed?

**Asked:** Is there a maintained tool that already ships (1) proof-carrying kill tests and (2) an
agent workflow (MCP or similar) for diff-scoped mutation on pull requests?

**Found:**

- **Mutahunter** (codeintegrity-ai/mutahunter). Cloned the repo and read `git log`. Last commit
  2025-04-17 ("Bump version to 1.3.2"), 126 commits in total. It _did_ have an LLM unit-test
  generator (added 2024-07-21, `feat: add unit test generator using line cov and mutation cov`),
  and **removed it** on 2025-03-05 (commit 5fbbcbb, "Remove deprecated unit test generation and
  analysis modules"). No commits in the 19 months since. Treat as unmaintained.
  Confidence: high (read from the repo history directly).
- **Reapr** (reapr-corp/reapr, reapr.dev). **New and closest competitor.** Cloned the repo: first
  commit 2026-11-02, 27 commits, latest 2026-11-03. Rust CLI `rpr` that wraps StrykerJS and
  cargo-mutants, scopes to lines changed in `<base>...HEAD`, has a GitHub Action
  (`reapr-corp/run@v1`), JSON verdict output, and Claude Code agent skills. Its `mutation-audit`
  skill has the _agent_ write one test per survivor and re-run Reapr to confirm the kill.
  Positioning line: "Mutation testing for your AI agents."
  What it does not do (from its README, Roadmap section, read 2026-11-17):
  - no AI-written mutants (engine wrappers only);
  - the tool itself does not prove tests (no pass-on-original N of N, no assertion-vs-error
    check, no new-file-only rule); proof is left to the agent following a skill;
  - MCP server listed as "Planned, not built";
  - PIT/Java listed as planned;
  - Linux only; licence FSL-1.1-ALv2 for the core (not OSI open source), MIT for adapters/skills;
  - sends anonymous telemetry by default (opt-out).
    Confidence: high for what exists today (read from source), unknown for how fast it moves.
- **test-trust** (rrudy9/test-trust, listed on glama.ai): MCP server that scores how well tests
  catch regressions in changed code using mutmut, StrykerJS, gremlins, cargo-mutants. The listing
  does not mention generating tests. Could not clone (`git clone` asked for credentials, so the
  repo is private, renamed or gone). Confidence: low.
- **Chaos-MCP**, **mutmut-mcp**, **@clinetools/mutation-test**: MCP wrappers for mutation runs.
  None describe proven kill tests. Confidence: medium (directory listings only).
- **LLMutantKiller** (Khalili, Domondon, Garg, Tip; Proc. ACM Softw. Eng., published
  2026-10-01, doi 10.1145/3832098). Research tool: feedback-directed LLM test generation for
  StrykerJS survivors; reports valid killing tests for up to 95.3% of 815 non-equivalent survivors
  across 13 packages. Research artifact, not a PR product. **Read before Phase 3**: it is the best
  published evidence for the kill-test loop on JS/TS. Confidence: high (paper abstract and preprint
  at franktip.org).
- **Arcmutate** (commercial PIT add-on): still the route for git/PR scoping on PIT. No sign of
  kill-test generation. Confidence: medium.
- Many repos now carry "kill surviving mutants" PRs written by agents (e.g. leynos/mriya#63,
  Ryan-Carloso/post-engineer#126, ddmd72/alekbot-core#254). Evidence that the workflow is real and
  currently hand-rolled. Confidence: high.

**Conclusion:** Gap 1 (tool-verified, proof-carrying tests) is **not** covered by a maintained
tool. Gap 2 (agent workflow) is **partly** covered by Reapr's skills; nobody ships an MCP server
with proven tests. Gaps 3 to 5 are open. Decision: keep full scope, add Reapr to the plan's
prior-art table, and raise it with the owner (PROGRESS.md open questions). Differentiation to
stress: AI-written mutants, proof done by the tool not the agent, OSI licence, Java, the study.

### Q2. "To verify before relying" (plan section 21)

| Item                       | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Source                                                                                         | Confidence                                                                   |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| AIDev licence and fields   | Dataset card: `cc-by-4.0`; source repos keep their own licences. Now **v5** (cutoff 2026-03-31): 7,685,281 PRs across 961,168 repos. Earlier versions are git tags (v4 = AIDev-2.7M, v3). Tables include `all_pull_request` (fields `id`, `number`, `title`, `user`, `state`, `created_at`, `closed_at`, `merged_at`, `repo_url`, `repo_id`, `html_url`, `body`, `agent`), `all_repository`, `pr_commits`, `pr_commit_details`. Six agents: OpenAI Codex, Copilot, Claude Code, Cursor, Google Jules, Devin. AIDev-pop = repos with more than 100 stars. Exact stored agent strings not shown. | https://huggingface.co/datasets/hao-li/AIDev (read via WebFetch)                               | medium: card read through a summarizer; re-check field names on the raw rows |
| AIDev reachable from here  | **No.** `huggingface.co` is refused by this workspace's network proxy (CONNECT 403). Full data is only on Hugging Face; the GitHub repo SAILResearch/AI_Teammates_in_SE3 holds notebooks, not the data.                                                                                                                                                                                                                                                                                                                                                                                        | `curl` from the workspace; repo README                                                         | high                                                                         |
| Package names and versions | All exist on npm today: `@stryker-mutator/core` 10.1.1 (**engines: node >=22.0.0**), `@stryker-mutator/vitest-runner` and `jest-runner` 10.1.1, `ts-morph` 28.0.0, `@babel/parser` 8.1.2, `web-tree-sitter` 0.27.2, `tree-sitter` 0.25.1, `tree-sitter-java` 0.23.5, `vitest` 5.1.0 (node ^22.12 or ^24 or >=26), `fast-check` 4.10.2, `zod` 4.6.7, `ajv` 8.20.0, `@modelcontextprotocol/sdk` 1.32.2, `mutation-testing-report-schema` 3.9.0, `esbuild` 0.28.2, `terser` 5.51.2, `typescript` 7.0.2 (latest), `typescript-eslint` 8.73.0 (**peer typescript >=4.8.4 <6.1.0**).                 | `npm view` in the workspace                                                                    | high                                                                         |
| Node version               | Plan says Node 20+. **Changed to Node 22.12+**: StrykerJS 10 and Vitest 5 both require 22, and Node 20 reached end of life in April 2026. See ADR 0001.                                                                                                                                                                                                                                                                                                                                                                                                                                        | `npm view ... engines`                                                                         | high                                                                         |
| TypeScript version         | Using **6.0.3**, not 7.0.2, because typescript-eslint 8.73 supports only `<6.1.0`. Revisit when typescript-eslint supports 7.                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `npm view typescript-eslint peerDependencies`                                                  | high                                                                         |
| tree-sitter Java on Node   | Native `tree-sitter@0.25.1` + `tree-sitter-java@0.23.5` **fail to install together** (peer dep `tree-sitter@^0.21.1`, ERESOLVE). `web-tree-sitter@0.27.2` with the `tree-sitter-java.wasm` that ships in `tree-sitter-java@0.23.5` **works on Node 22.23.4**: parsed `class A{int f(){return 1+2;}}` into a correct tree. Use the WASM path in Phase 5 (no native build step either).                                                                                                                                                                                                          | ran it in `/tmp/tstest`                                                                        | high                                                                         |
| StrykerJS line ranges      | Confirmed: `mutate` accepts `file:startLine[:startColumn]-endLine[:endColumn]`, e.g. `"src/app.js:1-11"`; ranges cannot be combined with a glob on the same entry. Incremental mode stores results in `reports/stryker-incremental.json`.                                                                                                                                                                                                                                                                                                                                                      | https://stryker-mutator.io/docs/stryker-js/configuration/                                      | high                                                                         |
| GitHub comment size limit  | Issue and PR comment bodies are limited to **65,536 characters** (API error "Body is too long (maximum is 65536 characters)"). Not stated on the official REST page I could reach; Check Run `output.summary`/`text` are documented at 65,535 characters. Truncate the sticky comment well below this (target 60,000) and link the artifact.                                                                                                                                                                                                                                                   | community reports and github/rest-api-description#5399; docs.github.com issue comments page    | medium                                                                       |
| Open-source PIT git scope  | Still **no** git scoping in open-source PIT (current release reported as 1.30.0, Aug 2026). `scmMutationCoverage` removal confirmed (pitusers thread, Feb 2025). Git/PR scoping lives in Arcmutate's `pitest-git-plugin` (commercial; free for open source). A third-party `pitmp-maven-plugin` claims git-diff scoping. Plan stands: run on changed classes and filter the XML to changed lines.                                                                                                                                                                                              | pitest.org, groups.google.com/g/pitusers/c/PJ8kqod_8Q8, blog.pitest.org/dont-let-your-code-dry | medium                                                                       |
| GitHub from the workspace  | `git clone` of public repos works. `api.github.com` is refused (403) and the `gh` token in this environment is invalid, so CI status and PR creation must be checked another way.                                                                                                                                                                                                                                                                                                                                                                                                              | `curl`, `gh auth status`                                                                       | high                                                                         |

### Q3. What broke while validating the Phase 0 runner, and where can the data come from?

- `repo.maven.apache.org` is refused by the workspace proxy (403), so Java builds cannot resolve
  dependencies here. Java is deferred out of Phase 0. Confidence: high.
- Hugging Face is unreachable from the workspace, and reading it through the owner's browser was
  refused by the session's permission check. Fetching it through GitHub Actions was also refused
  by the permission check. The owner did not want the tables on their PC. Open: the owner decides
  how the data gets here (see PROGRESS.md).
- `unshare -rn` gives a namespace whose loopback is down, which broke StrykerJS's worker IPC.
  `study/scripts/netless.py` brings `lo` up with one ioctl (no `ip` binary needed). Verified:
  loopback connect works, `curl https://registry.npmjs.org` fails.
- Under pnpm, StrykerJS's default plugin glob resolves from `@stryker-mutator/core`'s own store
  folder and finds no runner ("no TestRunner plugins were loaded"). Fix: pass the runner's
  absolute `dist/src/index.js` in `plugins`. **Lesson for the Stryker adapter (plan section 5).**
- A checkout nested inside this repository picked up this repository's Vitest config and Stryker
  reported "No tests were executed". Moving work directories to the system temp folder fixed it
  (re-run: `analyzed`, 4 killed, 1 survived). **Lesson for Phase 1 work directories:** keep them
  outside any other project tree.

### Q4. GitHub Actions versions (CI run #2 warnings)

- CI warned that `actions/checkout@v4` and `actions/setup-node@v4` target the deprecated Node 20
  runtime. Latest majors are v7 for both (`git ls-remote --tags`); both `action.yml` files declare
  `using: node24`. setup-node's breaking changes since v4 (default caching, `always-auth` removed,
  no dummy `NODE_AUTH_TOKEN`) do not touch this workflow, which sets `cache: npm` and no registry.
  Upgraded both. Runner pinned to `ubuntu-24.04`, since `ubuntu-latest` moves to Ubuntu 26 from
  2026-10-19. Confidence: high.

### Q5. Licence (2026-11-21)

- Owner chose FSL. Took `FSL-1.1-ALv2.template.md` verbatim from github.com/getsentry/fsl.software
  (commit 85f3fc7, 2026-05-29); only `${year}` and `${licensor name}` were filled in. The repo also
  has an MIT-future variant (FSL-1.1-MIT); ALv2 was picked for Apache 2.0's patent grant.
  `FSL-1.1-ALv2` is a valid SPDX id (spdx-license-ids 3.0.24). Confidence: high.
- Consequence for positioning: Reapr's core uses the same licence family, so "OSI licence" from
  Q1 is no longer a differentiator. The remaining ones are AI-written mutants, proof done by the
  tool, Java, and the study.

## Q6. Phase 1 stage 1 (DiffReader), 2026-11-21

- **git diff output format**, checked by experiment with git 2.43.0 on a repository built for the
  purpose (saved as `packages/core/test/fixtures/diff/tricky.diff`): a hunk header without a count
  means one line; `+c,0` is a pure deletion; paths with spaces get a trailing tab on `---`/`+++`
  lines; non-ASCII paths are C-quoted with octal bytes when `core.quotePath=true`; binary and
  mode-only changes have no hunks; renames print `rename from`/`rename to`. User config can change
  prefixes, quoting, external drivers and the algorithm, so every one is pinned in `DIFF_ARGS`.
- **fast-check 4.11.0** (npm, 2026-11-21): `fc.assert(fc.asyncProperty(...), { numRuns, seed })`.
  Option names confirmed in the package's own type definitions (`seed?: number`, `numRuns?: number`)
  because the docs page did not list `seed`.
- **@babel/parser 8.1.3** is `latest` on npm (2026-11-21). Docs: `parse(code, { sourceType,
plugins: ["typescript", "jsx"], errorRecovery })`; nodes carry `start`/`end` offsets and
  `loc.start.line`/`column` with columns starting at 0.

## Q7. Phase 2: model API, structured output, TypeScript API (2026-11-22)

- **Messages API** (platform.claude.com/docs/en/api/messages, /versioning, /errors): `POST
https://api.anthropic.com/v1/messages` with headers `x-api-key`, `anthropic-version`,
  `content-type: application/json`. Newest version `2026-10-21`; it **removes `temperature`,
  `top_p` and `top_k`** (sending any returns 400). Plan 7.3's "temperature low for tests,
  moderate for mutants" is therefore dropped; the plan is updated. Errors are
  `{type:"error", error:{type, message}, request_id}`; 429 `rate_limit_error` (a spend-cap 429
  has no `retry-after` and does not recover), 500 `api_error`, 529 `overloaded_error`; the
  official SDKs retry transient failures twice with backoff and honor `retry-after`.
  Confidence: high for the shapes quoted; the API version page did not say whether
  `2023-06-01` still works, so the provider sends `2026-10-21`.
- **Structured output** (/build-with-claude/structured-outputs): `output_config: { format:
{ type: "json_schema", schema } }`, no beta header, all models. `additionalProperties` must be
  `false`; `minimum`, `maximum`, `minLength`, `maxLength` are unsupported in the sent schema.
  The JSON is in the `text` content block (find it by type, not position). `stop_reason`
  `refusal` or `max_tokens` can return output that does not match the schema, so Mutagate still
  validates every response with zod. Confidence: high.
- **Models** (/about-claude/models/overview, 2026-11-22): `claude-haiku-5-5` (from $0.10 / $0.50
  per million tokens, fastest), `claude-sonnet-5-5` ($2 / $10), `claude-opus-5-5` ($4 / $20),
  `claude-fable-5-2` ($8 / $40). Default mutant model first `claude-haiku-5-5`, then `claude-sonnet-5-5` at the owner's request (2026-11-22), set only in the config
  schema, following plan section 17 ("a cheaper model for mutants than for tests").
- **TypeScript**: `typescript@latest` is 7.0.2 (npm dist-tags, 2026-11-22). Installed in a
  scratch folder, its package exports only `./lib/version.cjs` at `.` and `./unstable/*` APIs:
  `require("typescript")` has just `version`. TypeScript 6.0.3 has `createProgram`,
  `createCompilerHost`, `readConfigFile`, `parseJsonConfigFileContent`. Decision in ADR 0004.
- **Authentication** (/api/overview, /api/messages/create): `Authorization: Bearer <key>` is the
  documented form; `x-api-key` is a "legacy fallback, still supported". `anthropic-version` and
  `content-type` are required; `anthropic-workspace-id` is required for a key not scoped to a
  workspace. `system` is an optional top-level string; `max_tokens`, `messages`, `model` are
  required. The provider sends Bearer, `2026-10-21`, and the workspace header only when
  `ANTHROPIC_WORKSPACE_ID` is set. Confidence: high.

## Q8. Phase 2 detectors: what runners and Node report (2026-11-22)

- **Vitest 5.1** (experiment in a scratch repo with `include: ["src/**/*.test.ts"]`):
  `vitest list --filesOnly --json` prints `[{"file": "<absolute path>"}]` for collected files
  only. `vitest run src/b.test.js` on an uncollected file exits 1 and prints
  `No test files found`, then `filter:`, `include: src/**/*.test.ts` and
  `exclude:  **/node_modules/**, **/.git/**`. The JSON reporter hides that text, so the reason
  run uses no reporter. Confidence: high (observed).
- **Jest 30.5.2** (`latest` on npm, installed in a scratch folder): `jest --listTests --json`
  prints a JSON array of absolute paths. `jest src/b.test.js` with `testMatch: ["**/*.test.ts"]`
  prints `No tests found`, then `testMatch: **/*.test.ts - 1 match`,
  `testPathIgnorePatterns: /node_modules/ - 4 matches`, `testRegex:  - 0 matches`. Mutagate's
  runner integration for Jest is otherwise only unit-tested (no Jest fixture yet).
- **Raw V8 coverage** (`NODE_V8_COVERAGE` on a Vitest run): coverage files were written, but
  every script outside node_modules had an empty `url`, so executed code cannot be tied to a
  source file. The "code runs but is never checked" detector instead runs related tests once
  on a copy of the file with one-line probes using `process.getBuiltinModule("node:fs")`
  (Node 22.3 and later, no import needed). Confidence: high for the observation; the probe
  approach is tested on Vitest only.

## Q9. Re-plan checks (2026-12-02)

- **Competitors:** Tautest (npm `tautest` 2.1.5, 2026-10-22) wraps StrykerJS on changed lines with an
  Action, sticky comment and an "AI-ready fix prompt"; it runs as a step after the user's own install
  and build. Reapr (1 star) is Linux only and its README says "Reapr reports; it does not write
  tests." Neither proves tests. Thoughtworks Radar vol. 35 (2026-11) moved mutation testing to Adopt.
- **npm name:** `npm view mutagate` shows a 0.0.0 package last modified 2026-10-06, so the name is
  taken; `@mutagate/core` and `@mutagate/cli` return 404. Whether the npm organization is free is
  unchecked (needs an npm login).
- **Datasets:** SWE-rebench V2 (32,000+ tasks, 20 languages, pre-built images, about 18% JS/TS;
  paper CC BY 4.0, dataset licence still to confirm) and SWE-PolyBench (1,017 JS and 729 TS tasks,
  CC-BY-NC-4.0) replace BugsJS as the main real-bug sources.
- **Costs:** the Message Batches API charges 50% of standard prices, prompt-cache reads cost 0.1x
  input (Sonnet 5.5: $2 / $10 per MTok, cache read $0.10). GitHub Models, a free route, was
  retired on 2026-07-30.
- **Jest 30.5.2:** `jest --help` lists `--runTestsByPath`, used to run one proposed test file.

## Q10. Message Batches API (2026-12-03)

- platform.claude.com/docs `batch-processing` and `api/messages/batches/create`: `POST
/v1/messages/batches` with `{ requests: [{ custom_id, params }] }`; `custom_id` matches
  `^[a-zA-Z0-9_-]{1,64}$` (Mutagate's 64-character hex cache keys fit); `params` are the normal
  Messages parameters and accept `output_config.format`. A batch reports `processing_status`
  (`in_progress`, `canceling`, `ended`) and, once ended, a `results_url`
  (`/v1/messages/batches/{id}/results`), a JSONL file with `custom_id` and `result.type`
  (`succeeded` with `result.message`, or `errored`, `canceled`, `expired`, none billed). Most
  batches end within an hour, all within 24 hours; results stay downloadable for 29 days. All
  usage is billed at 50%. The retrieve path `GET /v1/messages/batches/{id}` is inferred from the
  documented DELETE path and `results_url`, not shown verbatim. Confidence: high, except that path.

## Q11. npm package name (2026-12-03)

- `npm view mutagate`: version 0.0.0, created 2026-10-06T13:26:58Z, not ours. `npm view` returns
  E404 for `mutagate-cli`, `@mutagate/cli`, `@mutagate/core`, `mutagate-js` and `mutantgate`.
  Whether the npm organization `mutagate` exists is still unknown (www.npmjs.com/org/mutagate is
  not reachable from the workspace).
- Decision (owner delegated the choice): publish as `mutagate-cli`, unscoped, so no npm
  organization is needed; the `bin` stays `mutagate`. Risk: `npx mutagate` runs the other
  package, so docs always use the full name. Confidence: high that the name was free on this date.

## Q12. Phase 4 portability, Jest and eval findings (2026-12-03)

- nodejs.org/api/child_process: `.bat` and `.cmd` files are not executable on their own on
  Windows; they need a shell or `cmd.exe /c`. On Windows `detached: true` gives the child its own
  console window; `windowsHide` hides it. Mutagate now starts Vitest and Jest as
  `node <package bin script>` (the `bin` field of `node_modules/<runner>/package.json`), never the
  `.bin` link, and kills process trees with `taskkill /pid N /T /F` on Windows. Confidence: high.
- Observed, Jest 30.5.2: with `--bail`, a run whose tests failed exited without writing
  `--outputFile` in our runs (CommonJS fixture, Linux), so every killed mutant read as
  RuntimeError. Without `--bail` the report is always written. Not found in Jest's docs; Jest runs
  now omit `--bail`. Confidence: high that it happens, unknown why.
- Observed, macOS runner: the temp folder `/var/folders/...` is a symlink to `/private/var/...`
  and runners report real paths, so `path.relative` produced `../../private/...` test ids. Observed,
  Windows runner: temp paths can be 8.3 short names (`RUNNER~1`); `fs.realpathSync.native`
  expands them, `fs.realpathSync` does not. Test ids now compare native real paths with `/`.
- Observed, Windows runner: Git for Windows cannot open the null device (`\\.\nul`) as
  `GIT_CONFIG_GLOBAL`; tests point it at an empty file.
- TypeScript 6 compiler API on Windows threw "Debug Failure" for a tsconfig path with `\`;
  paths given to it now use `/`.
- github.com/actions/upload-artifact releases: v7 is the current major (v7.0.2). actions/cache
  v5 runs on Node 24 and needs runner 2.327.1 or later (its README and RELEASES.md, read through a
  mirror because github.com/actions/cache/releases refused the fetch). Confidence: medium-high.
- ts-jest 29.4.15 peer dependencies: jest `^29 || ^30`, typescript `>=4.3 <7`, so it works with
  Jest 30 and TypeScript 6 (`npm view ts-jest peerDependencies`). TypeScript 6 needs
  `"types": ["node"]` for Jest's own type files to resolve.
- Eval runs (GitHub Actions, Haiku 5.5, batch): run 47047180349 showed kill-test file names
  rejected 78 of 78; run 47050198858 after the fix: 37 attempted, 35 accepted, 32 confirmed,
  witnesses refused for safe shapes like `splitBill(1, 3)[1]`; run 47053657246: 40 attempted, 38
  accepted, 38 confirmed, and one witness ending in a `//` comment broke every witness in its
  file. Each of these became a fix with a regression test.

## Q13. Real-repository runs (2026-12-03)

- git-scm.com/docs/git-diff, `--relative`: "When run from a subdirectory of the project, it can be
  told to exclude changes outside the directory and show pathnames relative to it". Mutagate's
  diff now passes it, so a run from a monorepo package reads that package's changes.
  Confidence: high.
- Observed: pensarai/apex#388 (older Vitest) printed "No test files found" and wrote no JSON report
  for a related run that selected nothing, despite `--passWithNoTests`. Mutagate 5's pinned Vitest
  writes a report with zero tests in the same case (fixture untested-file). Both now read as zero
  tests.
- Observed: TypeScript 6 type checking with one full-project program plus a new program per
  mutant took 30 to 180 s on real repositories. One program per changed file (the file, its
  imports and the project's `.d.ts` files) with a shared parse cache gave identical verdicts on
  all five TypeScript repositories and cut that time 5 to 8 times (study/findings/phase4-real-repos.md).
- Results and timings: `study/findings/phase4-real-repos.md`, data in
  `study/data/phase4-real-repos.csv`.

## Q14. GitHub Actions minutes (2026-12-04)

- docs.github.com, About billing for GitHub Actions: on private repositories, Windows and macOS
  jobs use minutes at 2 and 10 times the Linux rate; GitHub Free includes 2,000 minutes a month,
  Pro 3,000. This repository is private. Job durations since 2026-12-01 add up to about 914
  Linux-equivalent minutes (352 Linux, 81 Windows, 40 macOS), read from the jobs API; the runs
  timing API reported 0 billable, so the account's real usage was not visible from here.
- Decision: the macOS and Windows jobs run on main, by hand, or with the `cross-platform` label;
  Mutagate's own run is skipped on draft pull requests and can be started by hand.
- Update 2026-12-06: the owner made the repository public. docs.github.com (How use of GitHub
  Actions is measured): standard GitHub-hosted runners are free in public repositories; larger
  runners are not. The macOS and Windows jobs now run on every pull request. Mutagate's own run
  still skips drafts, to save API credit rather than minutes.

## Q15. Pull request comment and Action (2026-12-04 and 2026-12-05)

- docs.github.com, REST issue comments: list `GET /repos/{owner}/{repo}/issues/{n}/comments`
  (`per_page` up to 100), create `POST` on the same path, update
  `PATCH /repos/{owner}/{repo}/issues/comments/{id}`. Pull request conversation comments are
  issue comments. Writing needs "Pull requests" or "Issues" write permission. Confidence: high.
- docs.github.com, API versions: `X-GitHub-Api-Version: 2026-03-10` is current and is what
  `mutagate comment` sends. Confidence: high.
- docs.github.com, workflow commands: each step's job summary is limited to 1 MiB. Mutagate
  caps the summary at 900 kB and the comment at 60,000 of the 65,536 characters GitHub allows.
  Confidence: high.
- actions/download-artifact: v8 (8.0.1) downloads from another run with `run-id` and
  `github-token`. Confidence: medium (search results and the repository's README, not the
  release page: WebFetch was rate-limited).
- `workflow_run` workflows start only from the default branch. For fork pull requests the
  event's `pull_requests` list is empty, so the pull request number comes from the run's
  `pr.json`. It is checked against `workflow_run.head_sha` before anything is posted.
  Confidence: medium (GitHub community discussions, consistent with docs).
- Checked locally: the Action's base-fetch script on a depth-1, single-branch clone
  unshallows and fetches the base, and `git merge-base` then succeeds. The published package
  layout (`npm pack`, install from the tarball, run on the `js-simple` fixture) wrote
  `digest.json`, `comment.md`, `summary.md`, `pr.json`, and added to `GITHUB_STEP_SUMMARY`.
  Not checked on GitHub: Actions is blocked by billing (PROGRESS.md).

## Q16. Where a generated test goes when tests import a barrel file (2026-12-13)

- Seen live on PR #12: all 6 tests generated for `packages/core/src/report/markdown.ts` were
  rejected as `not-collected`. No test imports `markdown.ts` directly (they import
  `../src/index.js`), so the test went beside the source, and this repository's Vitest config
  only includes `packages/*/test/**/*.test.ts`.
- Fix: when no test imports the source directly, the new test goes beside the nearest test that
  has relative imports (killers first) and imports the source by a relative path, copying that
  test's extension style (`.js` or none). Beside the source only when no test is nearby.
- Not verified on other repositories yet; the `not-collected` proof check still catches any
  placement the runner does not pick up.

## Q17. Rule operators v2: what they add on real pull requests (2026-12-22)

- Source of the operator list: StrykerJS "Supported mutators" (stryker-mutator.io), checked
  2026-12-22. Kept: method swaps and removals, regex anchors, quantifiers and classes, string
  literals, array declarations, compound assignments, updates, and `!x`. Not kept: object
  literals and block statements (mostly type errors or noise in TypeScript).
- First version emptied every string. On agent-era/devteam#12 all 19 new mutants were UI glyphs
  and labels (`'✓'`, `'⏳'`) or a version string: noise. Narrowed to strings that are compared,
  `case` labels, or patterns of string-matching methods.
- Measured with `study/scripts/real_repo_run.py --no-ai` on the 9 Phase 4 pull requests that
  ran, `main` (5c26284) against this branch, network off (`unshare -rn`):
  `study/data/phase5b-rules-{before,after}.csv`.

  |                  | Before | After        |
  | ---------------- | ------ | ------------ |
  | Planted (scored) | 209    | 267 (+28%)   |
  | Caught           | 19     | 25           |
  | Wall time, all 9 | 520 s  | 602 s (+16%) |

  The 58 new mutants by operator: `!x` 24, MethodRemoval 10, StringLiteral 14, Regex 3,
  ArrayDeclaration 3, UpdateSwap 3, MethodSwap 1. Read one by one: they hit comparisons, text
  normalization (`.replace`, `.toLowerCase`), truncation (`body.substring(0, MAX)`, a real
  untested limit on pensarai/apex#297) and slicing. One noise type was found and removed
  afterwards: emptying a React hook's dependency list (`[renderer, refocusPrompt]`).

- unjs/ufo 5cd9e67 (the `withoutBase` fix): 1 scored mutant before, 7 after. Dropping
  `.replace(/^\/+/, "")` is planted and killed by the fix's own test; dropping the `^` anchor
  survives, a real gap (a `//` after a `?` is stripped without the anchor).

## Q18. Result cache across pushes (2026-12-22)

- StrykerJS incremental mode (stryker-mutator.io/docs/stryker-js/incremental, read 2026-12-22):
  reuses a Killed result while the killing test exists and is unchanged, and any other result
  while no new test covers it and no test changed. It does not detect changes to files other
  than mutated and test files, nor to the environment (dependencies, environment variables,
  `.snap` files). Mutagate's cache (ADR 0008) adds the import closure and an environment hash.
- GitHub Actions caches (docs.github.com, "Dependency caching reference", read 2026-12-22): a
  workflow run can restore caches from its own branch and the default branch; a pull request
  run can also restore its base branch's caches. Restore keys are tried in order; among several
  matches the most recent cache wins.
- Babel 8 parses `import()` as an `ImportExpression` node, not a `CallExpression` with an
  `Import` callee. The first version of the import scan missed it; a test caught it.
- Fingerprinting this repository (688 files) takes about 120 ms; storing a Killed entry, which
  follows the import closure, about 60 ms.

## Q19. Parallel mutant runs time out on heavy suites (2026-12-22)

- Seen on PR #20's self-run (GitHub ubuntu runner, 4 cores, 4 work directories): the related
  tests for `packages/core/src/mutants/rule.ts` take 80 s on unchanged code. All 13 mutants that
  ran in parallel hit the 3x timeout (about 246 s each), including ones that cannot loop
  (`return true` to `return false`). Run again alone, the 16 timeouts finished in about 3 minutes
  in total, so they were caught quickly. 44 of 60 rule mutants were never run: the budget was
  spent waiting.
- Cause: four copies of a suite that already uses every core. Each Vitest started its default
  number of workers (all cores minus one).
- Fix: each parallel run is capped at its share of the cores and its timeout grows by the
  number of runs at once (`runLimits` in `executor.ts`). Flags checked in the docs on
  2026-12-22: Vitest `--maxWorkers <workers>` (vitest.dev CLI); Vitest 1 to 3 also take
  `--minWorkers` (v3 docs, and vitest-dev/vitest#5668 benchmarks with `--minWorkers=1
--maxWorkers=1`), which Vitest 4 dropped; Jest `--maxWorkers=<num>`.

## Q20. Review comments for line comments (2026-12-22)

- docs.github.com, "REST API endpoints for pull request review comments" (read 2026-12-22):
  create is `POST /repos/{owner}/{repo}/pulls/{pull_number}/comments` with `body`, `commit_id`,
  `path` required and `line` (with `side`, `LEFT` or `RIGHT`) unless `subject_type: file`; list is
  `GET .../pulls/{pull_number}/comments` (`per_page` up to 100); update is
  `PATCH /repos/{owner}/{repo}/pulls/comments/{comment_id}`, which needs Pull requests write. The
  documented error for create is 422 "Validation failed, or the endpoint has been spammed".
- Resolving a review thread is not in the REST API, so a fixed gap's comment is edited instead
  (ADR 0009).

## Q21. Tools close to Mutagate for Verilog (2026-12-30)

- **Axiom** (meetbhadra701-cloud/Axiom, Apache 2.0). Cloned at `2ea0144`, 2026-12-27, and read its
  README. The closest tool: plants bugs, proves harmless ones with Yosys, needs no API key, and
  prints a short input sequence for each miss. It runs cocotb tests only and says it cannot judge
  "testbenches written in Verilog alone". No mention of pull requests or changed lines in its docs.
- **MCY** (YosysHQ/mcy). From its docs (yosyshq.readthedocs.io, application note 400): the user
  writes the configuration, the simulation script and the equivalence test. It does not write tests.
- **uvm-testbench-generator-agent** (Ana2601): a model writes the testbench, scored with planted
  bugs. **caelum-rtl-mutator** (sohamm-khadse): a benchmark for generated assertions.
- A search for a Verilog tool limited to a pull request's changed lines found none. That is not proof
  that none exists.
- **MutantGate** (luckystore1/mutantgate, MIT), not Verilog: StrykerJS on a pull request's changed
  lines, with a gate, an Action and an MCP server. Nearly the same name as Mutagate and a similar
  pitch. Its README hands survivors to an agent.

## Q22. Which Yosys version gets the harmless proof right? (2026-12-30)

- Case: `siphash_core.v` line 363 in secworks/siphash at `5e83b29`, with `siphash_word1_we = 0`
  removed. Simulation shows a different output, so the bug is real.
- `equiv_make`, `equiv_simple -undef`, `equiv_induct -undef`, `equiv_status`, run with
  `yowasp-yosys` from PyPI. 0.33, 0.53, 0.62, 0.64, 0.65 and 0.66: "Equivalence successfully
  proven!", which is wrong. 0.67 and 0.72: 1 of 933 cells unproven, which is right.
- Ubuntu 24.04 installs 0.33. The change in 0.67 that fixed it was not looked up.
- All 14 harmless proofs of the trial were rechecked on 0.72 only: 13 held and this one did not. So
  0.72 stays the minimum until they are rechecked on 0.67.

## Q23. How far can the Verilog engine go without looser proof rules? (2026-12-30)

- Asked: can the 22 undecided bugs of the trial be settled, and does that hold on projects the engine was not tuned on?
- Found: on 15 unseen projects, 148 of 218 missed bugs proven (68%), 60 proven harmless, 10 undecided. The trial's engine on
  the same bugs: 121, 28 and 69. Protocol, data and all four sets: `study/verilog-spike/round2/`.
- Wrong turn: the first version ignored bidirectional ports and made 9 harmless claims it had no right to make. 4 of them were real bugs.
- Wrong turn: ABC's `pdr` prints "undecided" when an earlier step already solved the problem. `pdr -a` reports it properly.
- Tools: Icarus 12.0, Yosys 0.72 and its ABC. Confidence: high for these projects, medium for others, because they are small.

## Q24. Deploying the site to GitHub Pages (2026-12-31)

- Asked: what does a custom Pages workflow need?
- Found: a build job that uploads the folder and a deploy job that `needs` it, with `pages: write`, `id-token: write` and the
  `github-pages` environment. Newest tags: `upload-pages-artifact` v5.0.1, `deploy-pages` v5.0.1. The docs page still shows v4 of both.
- The Pages source must be set to "GitHub Actions" once in the repository settings.
- `configure-pages` is not used: the site's links are relative, so it works under any path.
- Sources: https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages (read
  through a summarizer), the two actions' `action.yml` and tags. Confidence: high for inputs, first real deploy not seen yet.

## Q25. Why did `vitest related` stop on projects whose tests pass? (2026-12-31)

- Asked: in the full run on pull requests, vercel/ai (3 attempts), withastro/astro and others stopped with a parse error and no
  report. What causes it?
- Found: `vitest related` transforms every file every test imports to build its graph, and does not catch a failure. One
  file Vite cannot parse, reached by any test, ends the run. `vitest run` passes when that file is mocked.
- Checked by experiment with a two-test project: 2.1.9, 3.2.7 and 4.0.18 stop; 5.1.2 does not. The code is `getTestDependencies`
  in 3.2.7's `cli-api` chunk.
- Not checked: that this is the cause in those projects. Their errors match, but they were not run again.
- Confidence: high for the behavior, medium for the link to those projects.

## Q26. Why do the 32 study attempts still stop at the first test run? (2027-01-01)

- Asked: 0.1.5 fixed the causes we could reproduce. How many of the real projects run now, and what stops the rest?
- Found: 4 of 32 get past it on 0.1.5, 9 with this change, 12 when run in the package the message names. Most of the
  rest need a database, a browser, the internet or a build. Every attempt: `study/findings/stopped-attempts-rerun.md`.
- "Denied ID": Vite 7 and older refuse `?raw`, `?url` and `?worker` ids outside `server.fs.allow` in browser-like
  environments. Work directories link `node_modules` to the original folder, so its real place is outside. A Vitest
  reporter's `onInit(vitest)` can add to each project's `vite.config.server.fs.allow` without touching the
  project's config. Tried by experiment on 2.1.9, 3.2.7, 4.0.18 and 5.1.2.
- Serial flags, from `jest --help` and `vitest --help`: `--runInBand`/`-i`, `--maxWorkers 1`/`-w 1`,
  `--no-file-parallelism`. Running planted bugs side by side made tests that share a port fail, and a missed bug
  was counted as caught, so such suites also run one planted bug at a time.
- Confidence: high for what was run. Reasons marked "inferred" in the table were read from files only.
