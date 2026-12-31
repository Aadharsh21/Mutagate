# AI-written pull request study

What did the tests of merged pull requests miss? One pull request written with an AI agent and one
with no sign of AI, from each of 19 open source projects, run on 2026-12-30 and 31.

The planted bugs here are ours. They were never in these projects. A missed one means the tests
would not notice that change. It does not mean the project's code is broken.

| File                       | What it holds                                                                  |
| -------------------------- | ------------------------------------------------------------------------------ |
| `protocol.md`              | The rules, committed before the full run, and a log of every change after that |
| `report.json`              | The numbers and examples on the report page                                    |
| `data/pull-requests.jsonl` | Every pull request looked at, and why it was measured or skipped               |
| `data/planted-bugs.jsonl`  | All 1,253 planted bugs: where, what changed, and whether the tests caught it   |

In `planted-bugs.jsonl`:

- `status`: `Killed` and `Timeout` count as caught. `Survived` and `NoCoverage` count as missed.
  `CaughtByOwnTestElsewhere` is caught by a test the pull request changed in another package.
- `label` and `why`: what Claude judged the miss to be, reading it without the project or side.
- `checked`: only on the misses drawn at random. `real` means a new test passed 3 of 3 times on the
  original code and failed on the planted bug. `false alarm` means no sensible test could catch it.
- `whole_suite`: whether the project's whole test suite caught it.

Ten of the new tests are on the report page. The others extend the projects' own test files, so
they are not copied here.

The scripts are in `study/scripts/` (`ai_prs_run.py`, `ai_prs_check.py`, `ai_prs_report.py`). They
need the sandbox set up as `protocol.md` describes. Mutagate was 0.1.3 plus the fixes in #39, #40,
#41, #43 and #46, with rule-based bugs only.
