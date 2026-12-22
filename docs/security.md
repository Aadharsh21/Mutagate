# Security and trust model

Mutagate runs code. This page says whose code, where, with what access, and what leaves your
machine. Please report a security problem privately to the owner (GitHub: Aadharsh21), not in a
public issue.

## What Mutagate runs

| Code                                                                  | Who wrote it               | Checked before it runs                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Your test suite and your `setup` command                              | You                        | No. Mutagate runs them as your CI or your terminal would.                                                                                                                                                                                                                   |
| Your source with one planted bug (a mutant)                           | Rule operators, or a model | Must stay inside the changed lines, parse, differ from the original, and type-check (TypeScript).                                                                                                                                                                           |
| A kill test (a proposed new test file)                                | A model                    | Refused before running if it uses the network, the real clock, randomness, sleeping, or mocks the code under test, or if it would overwrite an existing file.                                                                                                               |
| A witness (one expression that shows a model mutant changes behavior) | A model                    | Refused unless it only calls the changed file's exports with literal arguments and reads the result. It can name no global, module or variable, so it cannot reach the environment, files or network, and property names that lead to the Function constructor are refused. |

All of it runs in a temporary copy of your repository (a "work directory"), never in your
checkout. `node_modules` is linked, not copied, so a test that writes into `node_modules` changes
the real one, exactly as running your tests yourself would.

## There is no sandbox on your machine

A local run has the same rights as your user account. The checks above cut the obvious risks in
model-written code; they are not a sandbox. Do not run Mutagate on a pull request you would not
run the tests of. In GitHub Actions, run it as a step in the job that already runs that pull
request's tests (plan section 6.8): it then has exactly the access your tests already have.

For pull requests from forks, use the `pull_request` trigger (never `pull_request_target`). Fork
runs get a read-only token and no secrets, so the AI round is off and only rule mutants run.

## Secrets

Every process Mutagate starts (setup, test runs, kill tests, witnesses) gets a scrubbed
environment. Removed: `ANTHROPIC_*`, `OPENAI_*`, `AWS_*`, `AZURE_*`, `GOOGLE_*`, `GCP_*`,
`ACTIONS_ID_TOKEN_REQUEST_*`, `ACTIONS_RUNTIME_TOKEN`, `GITHUB_TOKEN`, `GH_TOKEN`, `NPM_TOKEN`,
`NODE_AUTH_TOKEN`, and any name ending in `SECRET`, `TOKEN`, `PASSWORD`, `PASSWD`,
`CREDENTIALS`, `_KEY`, `APIKEY` or `PRIVATE_KEY`. If your tests need one of these, list it in
`passEnv` in `mutagate.config.json`. `CI=true` is always set so runners never wait for input.

## What leaves your machine

Nothing, unless `ANTHROPIC_API_KEY` is set and AI is on (`--no-ai` turns it off). With a key,
requests go to the Anthropic API only, and contain:

- for AI mutants: the changed function's source lines, the file path, which lines changed, and
  the names of the file's exports;
- for kill tests: the changed file's source (up to 200 lines around the bug), the planted bug as a
  diff, the first 80 lines of one existing test file, the import line to use, and on a retry the
  real failure output.

Replies are cached in `.mutagate/cache/ai` in your repository so a re-run on the same code makes
no new calls. Each run stops making calls at `ai.maxCostUsd` (default $0.50).

## Files Mutagate writes

- `.mutagate/` in your repository: the caches, the JSON reports, proven kill tests in
  `.mutagate/tests/` and `.mutagate/kill-tests.patch`. Nothing is committed or applied for you.
  `.mutagate/cache/results` holds one small file per mutant: its result, repository paths and
  content hashes, no source text. It is trusted only after every hash is checked again
  (ADR 0008). The Action keeps it in the Actions cache of the same pull request.
- Temporary work directories in the system temp folder, deleted at the end of the run.
