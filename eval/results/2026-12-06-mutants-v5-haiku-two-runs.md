# mutants-v5 with claude-haiku-5-5: two runs (2026-12-06)

Both evaluation sets (tuning and held-out), kill tests on, Batch API, branch
`eval/v5-allsets-killtests` from main at 89d9d0b. Numbers copied from the job logs of runs
47718615379 and 47718625142. The full result files are in each run's `prompt-eval-results`
artifact, which this session could not download (the artifact storage host is blocked here).

|                                      | Run 1 (47718615379)                  | Run 2 (47718625142)     |
| ------------------------------------ | ------------------------------------ | ----------------------- |
| Valid, of the edits asked for        | 96%                                  | 99%                     |
| Valid, counting edits cut at the cap | 89% (6 cut)                          | 94% (4 cut)             |
| Malformed                            | 0%                                   | 0%                      |
| Compile                              | 100%                                 | 100%                    |
| Rejected by checks                   | duplicate 1, no witness difference 2 | no witness difference 1 |
| Held-out set: rejected by checks     | 0 of 15 ran                          | 0 of 15 ran             |
| Kill tests accepted                  | 49 of 49 (100%)                      | 49 of 50 (98%)          |
| Accepted tests confirmed on re-run   | 100%                                 | 100%                    |
| Estimated cost                       | $0.0287                              | $0.0302                 |

Against plan Phase 4 (95% valid): met in both runs, on the plan 7.3 definition (edits asked
for). With `mutants-v4` the same measure was 97% and 89%.
