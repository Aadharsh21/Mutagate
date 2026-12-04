# 0006. Default model: Claude Haiku 5.5

Date: 2026-12-03. Status: accepted (owner, 2026-12-03).

**Context.** Plan section 17 says the evaluation picks the model. Both models ran the same eval
(mutants-v2 prompt, all 25 functions in `eval/set`, Batch API at half price, same commit):

|                                    | Haiku 5.5 (run 47057284808) | Sonnet 5.5 (run 47057289834)                     |
| ---------------------------------- | --------------------------- | ------------------------------------------------ |
| Valid AI mutants                   | 88%                         | 68%                                              |
| Compile                            | 100%                        | 98%                                              |
| Kill tests accepted                | 46 of 48 (96%)              | 19 of 50 (38%), 31 never sent: the eval's $1 cap |
| Accepted tests confirmed on re-run | 100%                        | 100%                                             |
| Estimated cost                     | $0.026                      | $0.225, stopped at the cap                       |

**Decision.** `ai.model` defaults to `claude-haiku-5-5`. Every result is still proven by a test
run, so a cheaper model can only find fewer gaps, never report a false one.

**Consequences.** Runs cost about a tenth as much, so the default `ai.maxCostUsd` ($0.50) covers
many runs. Sonnet's kill-test rate was not measured fully; a user can still set `ai.model`.
