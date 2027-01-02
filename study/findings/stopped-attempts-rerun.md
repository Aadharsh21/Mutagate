# The 32 attempts that stopped at the first test run, run again

Date: 2027-01-01. In the full run on pull requests (`study/ai-prs/protocol.md`, section 9), 32 of 113 attempts
stopped with "tests fail on unchanged code". 0.1.5 fixed the causes we could reproduce in small
projects. This is what happens on the real ones: same pull requests, same commits, same sandbox (no
network for tests, no database, no browser), AI off. It changes nothing in the published study, whose
pairs were fixed before these fixes.

## Outcome

| Version                                                      | Get past the first test run |
| ------------------------------------------------------------ | --------------------------: |
| 0.1.4, as in the study                                       |                     0 of 32 |
| 0.1.5                                                        |                     4 of 32 |
| This change, same folder                                     |                     9 of 32 |
| This change, in the package its own message tells you to use |                    12 of 32 |

"Get past" means the tests pass twice on unchanged code and Mutagate plants its bugs. It is not the same as
a result worth counting. On 0.1.5 three attempts give one, and strapi's change is not reached by its unit tests.

Most of the other 20 need something the sandbox does not have or the project does not set up by itself: a
database, Chrome, the internet, a file the developer writes, or a build that fails here. A project's
own CI has those, so this is not a success rate for users.

## Every attempt

"Checked" means the reason was seen in the output or by running the project's own command. "Inferred" means it
was read from the files only.

### Runs

| Pull request                  | 0.1.5 | Now                                                                    | Result                                                          |
| ----------------------------- | ----- | ---------------------------------------------------------------------- | --------------------------------------------------------------- |
| vercel/ai#17182               | runs  | not run again                                                          | 7 caught, 6 missed                                              |
| vercel/ai#16620               | runs  | not run again                                                          | 6 caught, 0 missed                                              |
| e2e-inc/e2e#3659              | runs  | not run again                                                          | 12 caught, 1 missed                                             |
| strapi/strapi#29011           | runs  | not run again                                                          | 149 not reached, 11 missed; its changed tests are browser tests |
| cloudflare/cloudflare-os#1267 | stops | runs                                                                   | 7 planted. Vite refused a `?raw` or `?url` file                 |
| nexu-io/openmotion#479        | stops | runs                                                                   | 1,885 tests, 3 missed. `test` starts Node's runner, not Vitest  |
| koala73/worldmonitor#8669     | stops | runs, not finished                                                     | 358 tests pass; the study's time limit ended it after 12 of 14  |
| vuejs/vitepress#5351          | stops | runs                                                                   | `test` is `pnpm '/regex/'`. No bug worth planting here          |
| tldraw/tldraw#11485           | stops | runs                                                                   | 3,190 tests pass. The one bug proposed does not compile         |
| lerna/lerna#4599              | stops | runs in `libs/commands/publish`                                        | 11 caught, 1 missed                                             |
| microsoft/fluentui#36661      | stops | runs in `packages/react-components/babel-preset-storybook-full-source` | 12 caught, 1 timeout, 1 missed, 5 not reached                   |
| vercel/ai#17244               | stops | runs in `packages/azure`                                               | 1 planted, 1 caught                                             |

For lerna and vercel/ai#17244 we did not check whether 0.1.5 already works in that package. What is new is that the
message names it.

### Still stops

| Pull request                            | Why                                                                                   | Basis    |
| --------------------------------------- | ------------------------------------------------------------------------------------- | -------- |
| outline/outline#13026                   | Needs Postgres                                                                        | checked  |
| heygen-com/hyperframes#10352            | Needs Chrome                                                                          | checked  |
| transloadit/uppy#7119                   | Runs its tests in Chromium                                                            | checked  |
| raineorshine/npm-check-updates#1969     | Needs the internet                                                                    | inferred |
| Wei-Shaw/claude-relay-service#1228      | Needs a `config/config.js` the developer writes                                       | checked  |
| maplibre/maplibre-gl-js#9023            | Needs generated source files                                                          | checked  |
| cypress-io/cypress#35441                | Needs sibling packages built                                                          | checked  |
| rowboatlabs/rowboat#1571                | Needs sibling packages built                                                          | checked  |
| gatsbyjs/gatsby#39725                   | Needs `gatsby-worker` built                                                           | checked  |
| hectorqin/reader#745                    | Needs the dependencies of a sibling folder                                            | checked  |
| formatjs/formatjs#8607                  | Needs a Bazel build                                                                   | inferred |
| dream-num/univer#7749                   | Needs a generated file; the download that makes it is blocked in the sandbox          | checked  |
| elie222/rakazo#8388                     | Needs a generated database client; its generator's download is blocked in the sandbox | checked  |
| QwenLM/qwen-code#7280                   | One test also fails without Mutagate                                                  | checked  |
| dotansimha/graphql-code-generator#10954 | One test also fails without Mutagate                                                  | checked  |
| homebridge/homebridge#4083              | The test worker also crashes without Mutagate                                         | checked  |
| withastro/astro#18335                   | Uses Node's own test runner, which Mutagate does not support                          | checked  |
| assistant-ui/assistant-ui#8618          | Uses Node's own test runner, which Mutagate does not support                          | checked  |
| toss/es-toolkit#2150                    | Uses Yarn Plug'n'Play, which Mutagate does not support                                | checked  |
| Automattic/wp-calypso#118491            | Its tests take longer than the study's time limit                                     | checked  |

## What was Mutagate's fault

- Vite 7 and older refused files reached with `?raw`, `?url` or `?worker`, because the real place of
  `node_modules` is outside the work copy (cloudflare-os, worldmonitor, and probably tldraw, whose old message did not say). Fixed.
- A `test` script that starts another runner hid the script that starts Vitest (openmotion). Fixed.
- A `test` script written as `pnpm "/pattern/"` was not followed (vitepress). Fixed.
- Suites that must run one file at a time were run in parallel. Fixed, and shown on a small project; none of the
  runs above depends on it.
- A package with a runner config and no test script needed a setting (fluentui). Fixed.
- At the top of a monorepo the message did not say which package to run in. Fixed.
- The message listed the failing files and not the error, so nobody could tell the reasons above apart. Fixed.

## Left open

- One test that already fails stops the whole run. Leaving such tests out, and saying so, would help at least
  qwen-code and graphql-code-generator. It changes a rule, so it is the owner's decision.
- Yarn Plug'n'Play and Node's own test runner are not supported.
