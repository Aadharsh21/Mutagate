# Mutagate for Verilog: build plan

Dec 30, 2026 · Aadharsh Arunn

Mutagate should learn Verilog next: on five open source hardware projects, a throwaway trial wrote proven tests with no AI key. Where the project's own testbench checks its results, that worked for 39 of 69 missed bugs (57%). Counting two testbenches that only print values, it was 91 of 130 (70%). A stronger engine then proved 148 of 218 (68%) on 15 projects it had never seen, where the trial's engine proved 121 (56%). This plan first asks whether anyone would merge such tests, then takes the trial to a release in eight gated phases.

## Start here

**Status:** approved by the owner on 30 December 2026, and V0 is done: the replay passes and the owner accepted ADR 0010 the same day. The early check (V0b) has run twice on 5 real changes, the second time with tests that are easier to read (`study/findings/verilog-early-check.md` and `verilog-early-check-round2.md`), and waits for 3 Verilog people to judge the 5 tests of the second run. Their answer decides whether V1 starts. The trial is done and nothing is built in the product yet. The plan matches commit `c3faa7b` on main, where the suite gives 473 passed and 1 skipped.

If you are an agent building this:

1. Read `CLAUDE.md`, then `PROGRESS.md`, then this plan from top to bottom once.
2. Run `git status`, `git log --oneline -15` and `npm run check`. Report the starting state before changing anything.
3. Take the first unticked task in the Work plan whose earlier phase gate is green. One task is one pull request.
4. Stop at every phase gate. Paste the real output that shows it is met, then wait for the owner.
5. If reality disagrees with this plan, stop and say so. Fix the plan in the same pull request.

**Which file wins:** `CLAUDE.md` on how to work, this plan on what to build for Verilog, `PROJECT_PLAN.md` on everything else.

**Measured or proposed:** every number in Evidence and the Appendix came from a run. Everything in Target design is a proposal until a phase gate proves it.

| Word used here | Meaning                                                       | Name in the code                    |
| -------------- | ------------------------------------------------------------- | ----------------------------------- |
| Planted bug    | One small edit to the design                                  | `Mutant`                            |
| Caught         | The project's testbench reported a failure                    | `Killed`                            |
| Hung           | The testbench never finished                                  | `Timeout`                           |
| Missed         | The testbench finished and did not complain                   | `Survived`                          |
| Harmless       | The edit cannot change what the design does                   | new reject reason, see Engine rules |
| Proven         | A new test passes 3 of 3 on the original and fails on the bug | proven `Gap`                        |
| Undecided      | Missed, with neither a proven test nor a harmless proof       | suspected `Gap`                     |

## Goal and limits

**Goal:** a stranger with a plain Verilog project adds Mutagate to a pull request and gets, with no API key, a short list of missed bugs, each with a testbench that is proven to catch it.

**Who it is for first:** students, FPGA hobbyists and small open source hardware teams who write their own Verilog testbenches and run Icarus Verilog.

**The first Verilog release includes:**

- Files ending in `.v` and `.sv`, as far as Icarus Verilog and Yosys can read them.
- Testbenches written in plain Verilog or SystemVerilog.
- Modules with one clock, with or without a reset.
- Changed lines only, the same comment, the same gate and the same report as JavaScript.

**It leaves out:**

- cocotb, UVM and SVUnit testbenches.
- VHDL, and designs with more than one clock.
- Timing, power, clock crossings and real boards.
- Bugs written by a model. The AI round stays JavaScript only until the rule bugs work.
- A plugin system. There will be two languages, both inside this repository.

**What must not change:** JavaScript and TypeScript behavior, reports, prices and defaults. A JavaScript user should not be able to tell that Verilog arrived.

## Evidence

The trial planted 240 bugs, 40 in each of six testbenches from five projects. The projects' own testbenches missed 130, and 91 of those got a proven test.

| Testbench                      | Caught | Hung   | Missed  | Harmless | Proven | Undecided |
| ------------------------------ | ------ | ------ | ------- | -------- | ------ | --------- |
| nandland/spi-master            | 0      | 4      | 36      | 3        | 33     | 0         |
| freecores/i2c                  | 3      | 7      | 30      | 2        | 22     | 6         |
| ben-marshall/uart, transmitter | 0      | 15     | 25      | 2        | 19     | 4         |
| jamieiles/uart                 | 13     | 11     | 16      | 5        | 6      | 5         |
| ben-marshall/uart, receiver    | 27     | 0      | 13      | 0        | 6      | 7         |
| secworks/siphash, core         | 30     | 0      | 10      | 1        | 5      | 4         |
| **Total**                      | **73** | **37** | **130** | **13**   | **91** | **26**    |

These are gaps in tests, not bugs in the projects. The SPI and UART transmitter testbenches only print values and check nothing, so they account for 61 of the 130 misses.

**Quote the 57% first.** A testbench that checks nothing misses every bug that does not hang it, so those two make the total look better than it is. Split by kind of testbench:

| Testbenches                   | Missed | Harmless | Proven | Proven, of all missed | Proven, of missed and not harmless |
| ----------------------------- | ------ | -------- | ------ | --------------------- | ---------------------------------- |
| Four that check their results | 69     | 8        | 39     | 57%                   | 64%                                |
| Two that only print           | 61     | 5        | 52     | 85%                   | 93%                                |
| All six                       | 130    | 13       | 91     | 70%                   | 78%                                |

The gate of V6 leaves harmless bugs out, so compare it with the 64%, not the 57%.

### Round 2: a stronger engine on unseen projects

After the trial, the engine was improved and then measured on projects it had not been tuned on. The proof rules did not get
looser. Everything is in `study/verilog-spike/round2/`, including the mistakes. The last set, D, is the one to quote:

| Set D: 15 unseen projects, 218 missed bugs | Trial engine | Round 2 engine |
| ------------------------------------------ | ------------ | -------------- |
| Proven                                     | 121 (56%)    | 148 (68%)      |
| Proven harmless                            | 28           | 60             |
| Undecided                                  | 69           | 10             |
| Proven, of missed and not harmless         | 64%          | 94%            |
| Tests over 60 lines                        | 30           | 0              |

- **100% proven is not possible.** Harmless bugs have no test. On set D the ceiling is 158 of 218 (72%).
- **It varies by project.** The set before it, C, gave 61% proven and 81% of missed and not harmless.
- On the trial's own 69 bugs it now gives 47 proven, 21 harmless and 1 undecided. It was tuned on those, so do not quote that.
- These projects are small and many are student work. Bugs came from whole files, not from pull requests, so the gate of V6 stays.

### What the trial taught us

- **Exit codes say nothing.** Icarus exits 0 after a testbench prints FAIL. Exit codes alone would have caught 0 of 240.
- **Random simulation is the engine.** In the first pass it exposed 80 of the 82 proven gaps. The Yosys solver confirmed 46, and only 2 that random missed.
- **The solver's value is short tests.** Its tests have a median of 37 lines. Random ones have a median of 88, and the longest was 13,131.
- **Slow designs need a second pass.** It proved 8 more UART bugs: 4 by simulating ten times longer, 4 by lowering the clock speed parameter so a bit takes fewer cycles.
- **A harmless proof can be wrong.** Yosys 0.33, the version Ubuntu 24.04 ships, called a real SipHash bug harmless. Version 0.67 is the first that does not. Simulation caught the mistake and proved the bug, which makes it the 91st gap.
- **Print-only testbenches are visible.** In 34 of the 130 misses the output changed and nothing checked it. That deserves its own message.
- **Wrong clock edge bugs are poor value.** Of 14 planted, 1 was caught, 5 were proven and 8 stayed undecided.
- **Swapping `<=` for `=` mostly does nothing.** In a small FIFO tried first, 9 of 10 such bugs were proven harmless and 1 was undecided.
- **Setup can be automatic.** Clock, reset and parameters were found without help on all 10 modules, and the parser read every file without errors.
- **Speed is workable.** Forty bugs took between 18 seconds and 7.5 minutes per testbench on 2 cores, solver time limits included.

### What the trial did not show

- Bugs were sampled from whole files, not from the changed lines of a pull request.
- Each module was tested alone, with inputs its surrounding design might never send.
- Every design had one clock. The largest was the I2C controller, about 1,600 lines.
- Nobody has judged whether the tests are useful. That is what the early check (V0b) is for. The tests do hold up: on a fresh download, a separate script proved all 91 again and matched the testbench outcome of all 240 bugs.
- cocotb, UVM and SVUnit projects were left out before the trial began, as was PicoRV32, which needs a RISC-V compiler.

## Decisions

Verilog takes the Phase 10 slot that `PROJECT_PLAN.md` held for Python, built on random simulation first and Yosys second. Each decision needs an ADR in the pull request that acts on it; the next free number is 0010.

| #   | Decision                                                                | Why                                                                                                      | What would change it                                                                  |
| --- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| D1  | Verilog is the second language, not Python                              | Proofs need no AI key, the owner works in Verilog, and Python already has mutation tools such as mutmut  | Phase V6 fails its gate                                                               |
| D2  | One small adapter inside the repo, no plugin system                     | `CLAUDE.md` section 8 refuses frameworks nobody asked for, and there are exactly two callers             | A third language is approved                                                          |
| D3  | Random simulation searches first, the solver second                     | 80 of 82 against 46 of 82, and random is faster when it works                                            | New numbers on real pull requests                                                     |
| D4  | If the solver also finds an answer, keep its test                       | Median 37 lines against 88                                                                               | Shrinking makes random tests as short                                                 |
| D5  | The verdict reads the testbench's output, not its exit code             | Exit codes caught 0 of 240                                                                               | Never                                                                                 |
| D6  | A harmless claim needs Yosys 0.72 or later and a clean simulation check | Yosys 0.33 gave a false proof                                                                            | All 14 proofs are rechecked on 0.67, the first version that gets the known case right |
| D7  | Yosys and Icarus are installed by the user or the Action, not bundled   | They are large and platform specific                                                                     | npm builds prove good enough                                                          |
| D8  | The Verilog parser ships as a separate npm package                      | The grammar is 22 MB alone and 239 MB as published upstream, and JavaScript users should not download it | A smaller grammar appears                                                             |
| D9  | No model writes Verilog bugs or tests in the first release              | Rules plus search already work, and it keeps the claim simple                                            | After release, if rule bugs run dry                                                   |

### Where this stands against other tools

The closest tool is [Axiom](https://github.com/meetbhadra701-cloud/Axiom), an active Apache 2.0 project last updated on 27 December 2026. It plants bugs in Verilog with no API key, proves harmless ones, and prints a short input sequence for each miss. **Do not claim that key-free proofs are unique to Mutagate.**

|                                 | Axiom                              | [MCY](https://yosyshq.readthedocs.io/projects/ap400/en/latest/) | Mutagate, planned                         |
| ------------------------------- | ---------------------------------- | --------------------------------------------------------------- | ----------------------------------------- |
| Testbenches it runs             | cocotb only                        | Any, through a script you write                                 | Plain Verilog and SystemVerilog           |
| Setup                           | Automatic                          | Config, simulation script and equivalence check by hand         | Automatic                                 |
| What you get for a miss         | Input sequence to copy into a test | Coverage tags                                                   | A testbench file, proven on both versions |
| Changed lines on a pull request | Not in its docs                    | Not in its docs                                                 | Yes, with a comment                       |

The honest claim is therefore: **a proven testbench on every pull request, for projects with plain Verilog tests.** Re-check this table before launch, as `CLAUDE.md` section 10 asks. A search on 30 December 2026 found no Verilog tool limited to changed lines, which is not proof that none exists.

## The code today

Thirteen files import a JavaScript parser or compiler. They hold 2,863 of the 8,576 source lines in `core` and `cli`, about a third. All paths below are under `packages/core/src/` unless they say otherwise.

The tables below were counted before three pull requests merged on 30 December 2026: #39, #40 and #42. Between them they edited `executor.ts`, `runners.ts`, `workdir.ts`, `result-cache.ts`, `uncollected.ts` and `pipeline.ts`. Recount the tables before V1 starts.

### Tied to JavaScript syntax

| File                       | Lines | What it does                                  | What Verilog needs                               |
| -------------------------- | ----- | --------------------------------------------- | ------------------------------------------------ |
| `mutants/rule.ts`          | 517   | Rule bugs                                     | Its own operators                                |
| `validate/witness.ts`      | 345   | Runs a model's example call on both versions  | Nothing, search replaces it                      |
| `execute/result-cache.ts`  | 344   | Reuses results across pushes, follows imports | Its own list of what a result depends on         |
| `killtest/generate.ts`     | 309   | Prompt and parsing for a model-written test   | Nothing, tests are built from search results     |
| `killtest/reachability.ts` | 232   | Can a short test reach this code?             | Its own answer from the module's ports           |
| `target/targeter.ts`       | 228   | Which changed lines are worth a bug           | Its own rules                                    |
| `detect/unchecked.ts`      | 198   | Code that runs but is never checked           | Replaced by "output changed, nothing checked it" |
| `validate/typecheck.ts`    | 191   | TypeScript check                              | An Icarus compile                                |
| `validate/validator.ts`    | 182   | Size, parse, duplicate and equal checks       | Shared, with parsing passed in                   |
| `target/rename.ts`         | 109   | Skips lines that were only renamed            | Shared, with tokens passed in                    |
| `killtest/lint.ts`         | 104   | Static rules for generated tests              | A short Verilog version                          |
| `plan/planner.ts`          | 78    | Order of bugs                                 | Shared, with "interesting ranges" passed in      |
| `target/walk.ts`           | 26    | Walks a Babel tree                            | Its own walker                                   |

### Tied to Vitest and Jest

- `execute/runners.ts` (308 lines) finds and starts the runner and reads its JSON report.
- `execute/executor.ts` (411 lines) is general in shape, but `runTests`, `baseline` and `ExecOptions.runner` accept only `vitest` or `jest`.
- `killtest/proof.ts` and `killtest/loop.ts` call `runTests` directly.
- `detect/uncollected.ts` asks the runner which test files it collects.
- `config.ts` allows only `vitest` or `jest` for `runner`.
- `pipeline.ts` reads `package.json` to choose a runner.
- `packages/cli/src/init.ts` writes workflows from the lockfile and test script.
- `ai/units.ts` cuts code into functions for the model.

### Already general

Keep these as they are: `diff/`, `execute/process.ts`, `execute/workdir.ts`, `mutants/types.ts`, `report/`, `ai/spend.ts`, `ai/cache.ts`, `packages/cli/src/github.ts`, the comment workflow, the gate and the ignore list.

Two parts already fit Verilog well. `applyMutant` works on plain text offsets, and the trial used it unchanged. The proof rule in `killtest/proof.ts` (3 of 3 passes, then an assertion failure) is the rule the trial followed.

## Target design

Verilog code lives in `packages/core/src/verilog/`, behind a small language layer that JavaScript also uses. Everything after a result exists (report, comment, gate, ignore list) stays shared.

### Folders

```text
packages/core/src/
  lang/
    types.ts       Syntax and TestSession, below
    js.ts          wraps today's modules, no logic of its own
    index.ts       picks the language from the changed file's extension
  verilog/
    parse.ts       loads the grammar on demand, walks the tree
    target.ts      which changed lines are worth a bug, and why others are skipped
    operators.ts   rule bugs
    modules.ts     which file defines a module, and who uses it
    testbench.ts   finds testbenches and the files each one needs
    icarus.ts      compiles and runs, returns a TestOutcome
    verdict.ts     did the testbench complain?
    structure.ts   ports, clock, reset and parameters
    stimulus.ts    random input sequences (pure, seeded)
    compare.ts     original and bug side by side on one sequence
    shrink.ts      shorter sequence, same difference
    testfile.ts    writes the test
    harmless.ts    Yosys equality proof
    solver.ts      Yosys counterexample search
```

### The language layer

This is a starting shape, not a contract. Change it if the split in phase V1 shows something simpler, and keep it to what two languages really need.

```ts
export type LanguageId = "js" | "verilog";

/** Stages 2 to 5. Pure functions: no processes, no files. */
export interface Syntax<T extends TargetBase> {
  id: LanguageId;
  owns(path: string): boolean;
  target(
    path: string,
    code: string,
    changed: LineSpan[],
    unchangedLogic: ReadonlySet<number>,
  ): T | FileSkip;
  ruleMutants(target: T): Mutant[];
  /** Tokens without comments or spacing; null when the code does not parse. */
  tokens(path: string, code: string): Token[] | null;
  /** Ranges the planner should serve first, such as branches. */
  interesting(target: T): { start: number; end: number }[];
}

/** Stages 6 to 8. Runs the project's tests and tries to close a gap. */
export interface TestSession {
  baseline(work: WorkDir, files: string[]): Promise<Baseline>;
  run(
    work: WorkDir,
    file: string,
    limits: RunLimits,
  ): Promise<{ run: RunResult; outcome: TestOutcome }>;
  closeGap(work: WorkDir, survivor: MutantResult, deadline: number): Promise<GapInfo>;
}
```

**Keep `TestOutcome` and `classify()`.** For Verilog, one testbench is one test: a complaint puts its name in `failed`, silence puts it in `passed`, and the complaint lines go in `messages`. Then `classify()`, the score and the report work without a change.

### What happens to one missed bug

1. Run random search for 3,000 cycles, then 120,000. A difference goes to step 5.
2. If nothing differed, ask Yosys for an equality proof. If it holds, the bug is harmless and leaves the score.
3. If not proved, run the solver for 24 cycles. A counterexample goes to step 5.
4. If still nothing, run the second pass: ten times longer, then faster clock settings. Nothing found means undecided.
5. Shrink the sequence, write the test, and prove it: 3 of 3 passes on the original, then a failure on the bug.
6. If the proof fails, the bug is undecided and the report says why.

The trial ran Yosys first. This order is safer, because no bug can be called harmless before simulation has looked for a difference.

**Round 2 changed steps 1 to 3**, and V4 and V5 should copy that version, `round2/engine.mjs`: also try the project's own testbench
inputs, then ask ABC for a short sequence, then for a harmless proof. A harmless answer also needs the 120,000 cycle simulation
to have finished.

### Changes to shared types

- `RunnerKind` gains `icarus`.
- `MutantResult.detail` carries "the output changed, but the testbench did not complain".
- `RejectReason` gains `equivalent-proved`. Harmless bugs are counted there, next to the reasons that exist today, and never hidden.
- `KillTest` gains `origin`: `ai`, `random` or `solver`.
- `SuspectedReason` gains `search-exhausted` and `more-than-one-clock`.
- The JSON report keeps `schemaVersion: 1` if every change is an added field. Otherwise raise it and say so in the changelog.

### Settings

No setting should be needed for a simple project. These exist for the rest:

```json
{
  "verilog": {
    "testbenches": [
      { "top": "tb", "files": ["test/tb_rx.v", "rtl/uart_rx.v"], "include": ["rtl"] }
    ],
    "failPattern": "MISMATCH",
    "passPattern": "ALL GOOD",
    "clock": "clk",
    "reset": "rst_n",
    "searchCycles": 120000
  }
}
```

### Packaging

- `web-tree-sitter` becomes a dependency of `core`, as plan section 8 already chose.
- The upstream npm package for the grammar unpacks to 239 MB. Publish a small one that holds only its 22 MB WASM file and MIT notice, and load it only when a `.v` or `.sv` file changed. If it is missing, say so and print the install command.
- `packages/cli/scripts/release.mjs` bundles `core` into one file, so the grammar must be listed as external.
- Icarus and Yosys come from the [OSS CAD Suite](https://github.com/YosysHQ/oss-cad-suite-build), which ships both for Linux, macOS and Windows. The Action installs it only when Verilog changed.
- Without Yosys, Mutagate still reports missed bugs but writes no tests, because it reads clocks and resets from Yosys. With a version older than 0.72, only harmless proofs turn off. The report says which.

## Engine rules

These rules worked in the trial, and the numbers in Evidence depend on them. Lines marked **new** were not tried.

### Which bugs to plant

Plant bugs only inside `always` blocks and continuous `assign` statements, on syntax nodes, never on text.

| Operator              | Edit                                  |
| --------------------- | ------------------------------------- |
| `ConditionalBoundary` | `<` to `<=`, `>` to `>=`, `>=` to `>` |
| `NegateConditional`   | `==` to `!=` and back                 |
| `ArithmeticSwap`      | `+` to `-` and back                   |
| `LogicalSwap`         | `&&` to `\|\|` and back               |
| `BitwiseSwap`         | `&` to `\|` and back, `^` to `&`      |
| `DropNot`             | Remove `!` or `~`                     |
| `DropAssign`          | Remove one assignment                 |
| `NumericOffByOne`     | A plain decimal number plus one       |

- `<=` is both "less or equal" and "non-blocking assign". Only the tree tells them apart.
- Leave out clock edge swaps and `<=` to `=`. Both were tried and rarely paid off.
- **New:** skip lines that only hold `$display`, `$monitor`, `$dumpvars` and similar, the way logging is skipped in JavaScript.
- **New:** later candidates are reset values, bit index off by one, and swapping two signals of equal width.

### Did the testbench complain?

Run the testbench twice on untouched code first. If the two outputs differ, stop and say so. Then compare each run with that baseline, in this order:

1. It timed out: hung.
2. The exit code is not 0: caught. Only `$fatal` does this.
3. A line matching the fail words appears more often than in the baseline: caught.
4. A line matching the pass words appears less often than in the baseline: caught.
5. The output is identical: missed.
6. Anything else: missed, with "the output changed, but nothing checked it".

```js
const BAD = /(?:^|[^a-z])(?:fail(?:s|ed|ure)?|errors?|fatal|mismatch|incorrect)(?:[^a-z]|$)/i;
const GOOD = /(?:^|[^a-z])(?:success|pass(?:ed|es)?)(?:[^a-z]|$)/i;
```

Compare counts, never mere presence. A healthy summary often prints `FAILS : 0`. Drop simulator lines (`$finish called`, `VCD info`, `VCD warning`) before comparing, and run `vvp` with `-none` so waveforms are not written.

### Ports, clock, reset and parameters

Read them from the netlist, not from names:

```text
read_verilog -sv <files>; hierarchy -top <module> -chparam <name> <value>;
proc; flatten; opt; opt_dff; opt; write_json <file>
```

- The clock is the input port that drives the `CLK` pin of the flip-flops. More than one means the module is out of scope, so say so.
- An asynchronous reset is the input driving `ARST`, with its polarity from `ARST_POLARITY`.
- A synchronous reset is an input driving `SRST` whose name contains `rst` or `reset`. The name check is needed because ordinary clear signals also land on `SRST`.
- Read real parameter values by adding `initial $display("MGP NAME=%0d", NAME);` to a temporary copy and running the project's testbench once. Override only values that differ from the default.

Harmless means harmless **with the parameter values the testbench uses**. Say that in the report.

### Random search

The original and the bug run side by side on one input sequence, inside one simulation.

| Setting                           | Value in the trial                                                                                  |
| --------------------------------- | --------------------------------------------------------------------------------------------------- |
| Opening                           | 3 cycles in reset with every other input at 0; skipped when there is no reset                       |
| Sequence length                   | 3,000 cycles, then 120,000                                                                          |
| Episode lengths, in turn          | 64, 256, 1,024, 4,096, 16,384 and 65,536 cycles                                                     |
| Reset                             | One reset cycle before half of the episodes, plus a 0.05% chance on any cycle                       |
| How long an input holds its value | Per episode and input: on average 1, 2, 8, 64, 1,024 or 5,000 cycles, never longer than the episode |
| Chance a one-bit input is 1       | Per episode and input: 10%, 50% or 90%                                                              |
| Wide inputs                       | Every bit is 0 or 1 with equal chance                                                               |
| Random numbers                    | Seeded generator (mulberry32), so a run repeats exactly                                             |

- **Round 2:** compare again just after the clock edge. Add special values (0, all ones, small numbers, numbers from the source), random inputs during reset, and episodes with no reset at all.
- **Round 2:** drive a bidirectional port weakly, like a pull-up resistor, and compare it as an output. Leaving it out gave false harmless claims.
- Set inputs, wait, compare outputs, then clock. A difference counts only when the original's output has no unknown bits: `(^good) !== 1'bx && good !== bug`.
- Prefix every name in the harness with `mg_`. The trial once used the name `stop`, which clashed with a real port and silently broke 7 I2C results until it was noticed.
- Give the harness module at least one input bit. Some modules have only a clock.

### Second pass for slow designs

1. Run 1,200,000 cycles with episodes of 65,536, 4,096 and 524,288.
2. If the module has whole-number parameters of 1,000 or more, divide the largest by 500 and search again, then by 50. This makes a 9,600 baud bit last about 10 cycles instead of 5,208.

A test found this way sets that parameter itself. Say so in its comment.

### Shrinking

1. Cut the sequence just after the first difference.
2. Keep the opening reset and remove the front half, then smaller pieces, while a difference remains.
3. Hold each input at 0 for the whole run, one input at a time, and keep the change when a difference remains.
4. **New:** remove single input changes the same way, and merge runs of identical cycles.
5. **New:** if the test is still over 60 lines, ask the solver for a shorter one.

The trial stopped after 40 to 60 simulations or 25 seconds, which left 30 of 91 tests over 60 lines. Round 2 did steps 4 and 5, first tries only the end of a long sequence, and swaps many short steps for one long wait. On set D no test was over 60 lines and the median was 25.

### The generated test

```verilog
// Generated test. Before the last clock edge, busy must be 0.
module kill_tb;
  reg clk = 0;
  reg rst, en;
  wire busy;
  uart_tx dut(.clk(clk), .rst(rst), .en(en), .busy(busy));
  task tick(input integer n);
    repeat (n) begin #5 clk = 1; #5 clk = 0; end
  endtask
  initial begin
    rst = 1; en = 0;
    tick(3);
    rst = 0;
    tick(1);
    #4 if (busy !== 1'b0) begin $display("FAIL: busy = %b, expected 0", busy); $fatal(1); end
    $display("PASS"); $finish;
  end
endmodule
```

- Use `!==`, so an unknown value fails.
- End a failure with `$fatal(1)`, so its exit code is 1 without any setup.
- Name the module after the design and line, and put it beside the project's other testbenches. It is always a new file.
- The "pins" sentence comes from a template, never from a model: "After this input sequence, `busy` is 0."

### Proof

The rule is the one in `killtest/proof.ts`. The test must compile, print PASS and exit 0 three times out of three on the original. On the bug it must print FAIL and exit 1. The names in the example above are made up. A compile error, a crash or a timeout on the bug is not a proof.

### Harmless proof

```text
equiv_make <original> <bug> eq; hierarchy -top eq;
equiv_simple -undef; equiv_induct -undef; equiv_status
```

Run `proc; flatten; memory_map; opt_clean; async2sync` on each version first. Accept the proof only if all of these hold:

- Yosys prints `Equivalence successfully proven!`.
- Its version is 0.72 or later.
- The 120,000 cycle search found no difference.
- The bug is not a clock edge swap. These commands ignore the clock, so they would call it harmless.

**Use the round 2 prover instead** (`round2/formal.mjs`, Yosys 0.72 for reading and ABC for proving). Of the 129 bugs that the
commands above called harmless on unseen projects, at least 4 are real. The new prover was wrong on 1 of 373 bugs known to be real, a memory
index past the end, and the simulation check caught it. So the simulation check is never optional. Refuse what the prover cannot
model, such as unusual bidirectional drivers. Drop `$display` cells before proving. That lets the prover read the module behind 8 of the 10 undecided bugs on set D, but the 4 that were
tried again stayed undecided, because its registers start unknown.

### Solver

```text
miter -equiv -flatten -make_outputs <original> <bug> m; hierarchy -top m;
sat -seq 1 -set-init-zero -set-at 1 in_<reset> <active>
    -tempinduct-baseonly -tempinduct -maxsteps 24 -prove trigger 0 -show <inputs> m
```

A counterexample prints `model found for base case: FAIL`. Never trust it alone: replay its inputs in the side by side simulation. In the trial 3 of 49 counterexamples showed no difference there.

### Time limits

Use `runLimits()` for the project's testbench, as today. Give the harmless proof 20 seconds, the solver 30 and one simulation 40. All of it counts against `timeBudgetSeconds`.

## Work plan

Eight phases, plus an early check (V0b) before the first big one, each ending in a gate the owner signs off. V0 is done. V1 waits until V0b passes and Phase 5b is closed. Pull requests #39, #40 and #42, which edit files that V1 moves, are merged. Nothing here blocks Phase 6.

| Phase | Result                                   | Gate                                                                                                                                            | If the gate fails                                                                                       |
| ----- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| V0    | Plan, ADRs and the trial are in the repo | `node replay.mjs` prints `91 of 91 tests re-proved, 0 problems`, and the owner accepts ADR 0010                                                 | Stop. Nothing else starts                                                                               |
| V0b   | Verilog people have judged real tests    | 5 real changes tried, and all 3 Verilog people would merge the tests they were shown                                                            | V1 does not start. Fix test length first, then ask again                                                |
| V1    | A language layer, JavaScript unchanged   | The full suite passes, and reports on every fixture match the ones saved before the split                                                       | Undo the last step and split it smaller                                                                 |
| V2    | Verilog is read and bugs are planted     | All 226 recorded bugs that are not clock edge swaps are generated again, and every one compiles                                                 | Fix the parser use before going on                                                                      |
| V3    | Testbenches run and get a verdict        | The recorded testbench outcome is matched for all 240 bugs                                                                                      | Fix the verdict rules, never the recorded list                                                          |
| V4    | Random search writes proven tests        | At least 85 of the 91 known gaps are proven without the solver, and at most 10 tests are over 60 lines                                          | Improve shrinking, or show long tests only in the artifact                                              |
| V5    | Harmless proofs and the solver           | All 13 harmless bugs are proved, no proven gap is called harmless, and at least 91 gaps are proven                                              | Ship without harmless proofs and say so                                                                 |
| V6    | It works on real pull requests           | 10 pull requests, no crash, half of the missed bugs that are not harmless get a proven test, and the owner agrees with 8 of 10 sampled findings | 40% to 50% proven: fix, then rerun once on new pull requests. Under 40%, or under 50% again: no release |
| V7    | Release 0.2.0                            | A stranger sets it up on a fresh Verilog repo in five minutes                                                                                   | Fix setup before announcing                                                                             |

The owner set the V0b pass mark and the V6 rule on 30 December 2026, and wants the gates strict: a threshold may go up, never down to let a phase pass. The other thresholds for V4 to V7 are proposals. Change them before a phase starts, never after seeing its results.

### V0: set up

- [x] **V0.1** Save this plan as `docs/plans/verilog.md`. Write ADR 0010 (language layer) as proposed and ADR 0011 (Verilog takes Phase 10) as accepted. Point Phase 10 of `PROJECT_PLAN.md` here and add the phases to `PROGRESS.md`.
- [x] **V0.2** Add the trial bundle as `study/verilog-spike/`. Ignore `designs/`, `work/` and `node_modules/` in git, and leave the folder out of ESLint. Run the replay and paste its output.
- [x] **V0.3** Log the tool comparison in `docs/research-log.md`. Find the first Yosys release that gets the SipHash bug right (`siphash_core.v` line 363).

### V0b: early usefulness check

The main risk is that nobody wants the tests, so it is tested before V1 reworks 13 JavaScript files. No product code is written here.

- [x] **V0b.1** Write the rule for choosing 5 real Verilog changes (pull requests or commits) before looking at any result. Take them from public projects outside the trial, with a plain testbench that checks its results and runs in Icarus.
- [x] **V0b.2** Copy the trial scripts into `study/verilog-early-check/` and make the copy plant bugs only on changed lines. The trial picked bugs from whole files. Leave `study/verilog-spike/` as it ran.
- [x] **V0b.3** Run all 5. Record every outcome in `study/findings/`: missed, proven, harmless and undecided bugs, the length of each test, and every setup failure.
- [ ] **V0b.4** The owner shows the tests to 3 people who write Verilog and asks one question about each: would you merge this, and if not, why? Pick the tests by a rule written before the run, not by which look best. Nothing is posted on anyone's repository.
- [ ] **V0b.5** Write down the answers and the decision. If length is the reason they say no, do the shrinking work (V4.5) on the copied scripts and ask again before V1.

**Round one was set aside before anyone reviewed it (31 December 2026).** Two of its five tests were correct but hard to follow: random-looking inputs, checked far from the bug. The owner chose to improve the tests first and rerun on 5 new changes, so that the tests are not judged on the code they were improved on. Round one's results are kept, the proof rules and the pass mark are unchanged, and the five tests of round two go to the reviewers whatever they look like.

This does not replace V6, which runs the finished tool on 10 pull requests.

### V1: split out the language layer

- [ ] **V1.1** Before touching code, save the report of every fixture with the fake provider, timings removed. Add a test that compares against them.
- [ ] **V1.2** Add `lang/types.ts` and `lang/js.ts`. Move targeting, rename detection and rule bugs behind `Syntax`.
- [ ] **V1.3** Let the validator and planner take tokens and ranges from `Syntax` instead of importing Babel.
- [ ] **V1.4** Put baseline and test runs behind `TestSession`. Move the runner choice out of `pipeline.ts`.
- [ ] **V1.5** Put the kill-test loop, the witness check and the two detectors behind `closeGap` and the JavaScript session.
- [ ] **V1.6** Let each language list what a cached result depends on.

No behavior changes in V1, and no test is edited except for import paths. If a test must change, stop and ask.

### V2: read Verilog

- [ ] **V2.1** `parse.ts` and the small grammar package, with a clear message when it is missing.
- [ ] **V2.2** `target.ts`. Fixtures: comments, declarations, `$display` lines, `generate`, macros, `` `ifdef `` and a file that does not parse.
- [ ] **V2.3** `operators.ts`, one fixture per operator, including `<=` as an assignment next to `<=` as a comparison.
- [ ] **V2.4** Tokens for the rename check, so a renamed signal plants nothing.
- [ ] **V2.5** `modules.ts`: which file defines each module, who instantiates it, and which includes it needs.

### V3: run testbenches

- [ ] **V3.1** `testbench.ts`: a testbench is a module with no ports that reaches the changed module. Collect only the files it needs.
- [ ] **V3.2** `icarus.ts`: compile and run, teach `errorLines()` to recognise Icarus messages such as `bad.v:6: syntax error`, and return a `TestOutcome`.
- [ ] **V3.3** `verdict.ts`. Fixtures: `FAILS : 0` in a healthy run, print-only, a hang, `$fatal`, and output that differs between two clean runs.
- [ ] **V3.4** Run from a folder shaped like the project. The Ben Marshall testbenches write into `./work/` and fail without it.
- [ ] **V3.5** `mutagate run` works in a repository with no `package.json`.
- [ ] **V3.6** Follow the time budget rule from #43: a testbench cut short by the budget did not run, and is never counted as hung. This matters more here, because 37 of the 240 trial bugs hung. Cover the baseline run too, which #43 leaves open.

### V4: search and prove

- [ ] **V4.1** `structure.ts`, with fixtures for active-low reset, no reset, two clocks and a module whose only input is a clock.
- [ ] **V4.2** `stimulus.ts`, pure and seeded, with property tests: same seed, same sequence; reset always comes first.
- [ ] **V4.3** `compare.ts`, with a fixture whose ports are called `stop`, `t`, `mem` and `clk`.
- [ ] **V4.4** `testfile.ts` and the proof step through the existing rule.
- [ ] **V4.5** `shrink.ts`, including the new steps. Report lines before and after on the recorded gaps.
- [ ] **V4.6** The second pass, with the changed parameter named in the test's comment.
- [ ] **V4.7** Wire it into `closeGap`, the report and the time budget. Every simulation and Yosys call gets only the time that is left. A search that was cut short is reported as not finished, never as undecided.

### V5: Yosys proofs

- [ ] **V5.1** `harmless.ts` with the version check and the simulation veto. Regression tests: the SipHash bug, and a fake Yosys that always answers "proven".
- [ ] **V5.2** `solver.ts`, replaying every counterexample before use.
- [ ] **V5.3** Prefer the shorter of two proven tests. Compare the full replay with the trial's numbers.

### V6: real pull requests

- [ ] **V6.1** The Action installs Icarus and Yosys only when Verilog changed. `init` writes a workflow without a lockfile.
- [ ] **V6.2** Comment and summary: Verilog code fences, a "changes" sentence for each new operator, the harmless count, and the "output changed" message.
- [ ] **V6.3** Write the rule for choosing 10 real pull requests or commits first, then run them. Record time, outcomes and every failure in `study/findings/`.
- [ ] **V6.4** Update `docs/security.md` with what simulated Verilog can do. It can read and write files through `$fopen` and `$readmemh`. Icarus 12 refused `$system`, so it could not run commands; check newer versions.
- [ ] **V6.5** The owner tries it on his own designs and labels 10 findings without seeing the tool's reasons.

### V7: release

- [ ] **V7.1** README section with an honest limits list, changelog, version 0.2.0, demo repository with a live pull request.
- [ ] **V7.2** Repeat the tool comparison. Update the claim if someone else got there first.
- [ ] **V7.3** Launch post for hardware readers, using only numbers from V6.

## Tests and fixtures

Three layers of tests keep this honest, and the recorded list of 240 bugs is the most important.

| Layer                                                  | What it checks                          | Runs                                     |
| ------------------------------------------------------ | --------------------------------------- | ---------------------------------------- |
| Golden JavaScript reports                              | V1 changed nothing                      | Every pull request in V1, then removed   |
| Small Verilog fixtures                                 | One behavior each, in under a second    | Every pull request                       |
| Recorded bugs, `study/verilog-spike/results/bugs.json` | The whole engine against known outcomes | At each gate, and on demand with a label |

Each entry in `bugs.json` holds the project, file, exact position, original text, replacement, testbench outcome, final outcome and the path of its proven test. Positions only match the commits in `fetch-designs.sh`.

### Fixtures to write under `fixtures/verilog-*`

| Fixture                                                                | Expected result                                           |
| ---------------------------------------------------------------------- | --------------------------------------------------------- |
| `verilog-simple`: a counter with a self-checking testbench and one gap | One proven gap, and it names the line                     |
| `verilog-print-only`                                                   | Missed, with "the output changed, but nothing checked it" |
| `verilog-healthy-summary`: prints `FAILS : 0`                          | Not read as a failure                                     |
| `verilog-hang`: a bug that stops `$finish` from being reached          | Hung, and no process is left running                      |
| `verilog-harmless`: a default assignment that is always overwritten    | Harmless, and left out of the score                       |
| `verilog-false-harmless`: a fake Yosys that always says "proven"       | The simulation veto wins                                  |
| `verilog-two-clocks`                                                   | Suspected, with the reason `more-than-one-clock`          |
| `verilog-clock-only`: no input but the clock                           | Runs without crashing                                     |
| `verilog-awkward-names`: ports called `stop`, `mem` and `t`            | Same result as with ordinary names                        |
| `verilog-slow`: a divider of 5,000                                     | Proven by the second pass                                 |
| `verilog-changed-lines`: one changed line in a large file              | Bugs only on that line                                    |
| `verilog-and-js`: both languages in one pull request                   | One report with both                                      |

Write these from scratch. Do not copy code from the five trial projects: `jamieiles/uart` is GPLv2, and `secworks/siphash` and `freecores/i2c` carry their own notices.

### Continuous integration

- Install Icarus and a pinned Yosys in the Linux job. Skipped Verilog tests must fail that job, the way skipped study tests do today.
- On macOS and Windows, run the parser, operator and verdict tests at least. Add full runs once the tools install reliably there.
- Keep the 90% coverage floor, and add `src/verilog` to the folders checked on their own.

## Risks and weak spots

The biggest risk is usefulness, not feasibility: a proven test that nobody would merge is worth little. The early check (V0b) tests this before any product code is written.

| Risk                                         | What we know                                                                                    | What to do                                                                                   |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Tests are too long to merge                  | In the trial 30 of 91 were over 60 lines. In round 2, set D: 0 of 148, median 25                | V0b asks people early. V4.5 copies the round 2 shrinking                                     |
| Tests use inputs the real design never sends | Every module was tested alone                                                                   | Say so beside each test. Later, record which input patterns the project's own testbench uses |
| The slow designs stay weak                   | Round 2 settled all but 1 of the trial's UART and SipHash bugs. AES and floating point are slow | Time budget applies. Report what is left as suspected                                        |
| A harmless proof is wrong                    | Once in 14 in the trial, at least 4 in 129 with its commands on unseen projects                 | Round 2 prover, simulation veto, and a test that asks it about bugs known to be real         |
| The verdict misreads a testbench             | Fail words are a guess, tried on six testbenches                                                | `failPattern` and `passPattern`, and show the line that decided it                           |
| Big designs are too slow                     | Nothing over about 1,600 lines was tried                                                        | Only the changed module is searched. Time budget applies                                     |
| Two parsers disagree                         | tree-sitter plants the bug, Icarus and Yosys read it                                            | A bug that does not compile is reported, never dropped                                       |
| Axiom adds plain testbenches                 | It is active and close                                                                          | Recheck in V7.2. Changed lines and test files are still ours                                 |
| The split breaks JavaScript                  | 13 files move                                                                                   | Golden reports first, small pull requests                                                    |
| Licence confusion                            | Generated tests contain only port names and values                                              | Keep third-party code out of the repo                                                        |

### The 26 undecided bugs

Round 2 settled 25 of them: see `study/verilog-spike/round2/results/tuning.json`. The one left is a clock edge swap. The list below is how they
looked after the trial. Filter `bugs.json` by `"outcome": "undecided"`.

- 8 are clock edge swaps, which 0.2.0 does not plant.
- 12 remove an assignment, mostly a reset or a default value that something else sets again. Some may be harmless in every state the design can reach.
- 6 change a number or an operator in slow logic.

## Working rules for agents

`CLAUDE.md` applies in full. These are additions for this work.

1. **One task, one pull request,** under about 300 changed lines. Name it after the task, such as `feat(verilog): V3.3 verdict rules`.
2. **Fixture, failing test, code, in that order.** Then break the code once and check that the test fails.
3. **Never edit `bugs.json` to make a gate pass.** If a recorded outcome looks wrong, show why and ask.
4. **Never call a bug harmless, caught or proven without a run behind it.**
5. **Seeds are fixed.** Two runs of the same commit give the same report, apart from timings.
6. **Treat Verilog from a pull request as untrusted.** Run it with the existing process rules: secrets removed, time limit, whole process tree killed.
7. **Check tool behavior in current docs before relying on it,** and log it in `docs/research-log.md`. Yosys options change between versions.
8. **Commits are the owner's,** with no co-author or session lines, as `CLAUDE.md` section 4 says.

### Ask the owner before

- Changing any JavaScript test or default.
- Adding a runtime dependency other than `web-tree-sitter`.
- Raising `schemaVersion`.
- Publishing anything to npm or the Marketplace.
- Moving a gate's threshold.

### End of every session

Tick finished tasks in this plan, update `PROGRESS.md`, and report under three headings: Verified (command and output), Not verified, Next.

### Kickoff prompt

```text
You are adding Verilog support to Mutagate. Read CLAUDE.md, then PROGRESS.md, then
docs/plans/verilog.md from top to bottom. Run git status, git log --oneline -15 and
npm run check, and tell me the starting state before you change anything.

Then take the first unticked task in the Work plan whose earlier gate is signed off.
Tell me your steps in a few lines, then build it: fixture first, failing test second,
code third. One task is one pull request.

Use the trial in study/verilog-spike as a reference for how the engine behaved, not as
code to copy: it was written quickly and has no tests. Never edit results/bugs.json.

Stop at the phase gate. Show me the real output that meets it, list what you did not
verify, and wait for my go-ahead.
```

## Owner's decisions

Settled on 30 December 2026:

- Verilog replaces Python in Phase 10.
- V0 comes first. V1 waits for the end of Phase 5b and for pull requests #39, #40 and #42.
- ADR 0010 is accepted: one tool, with a small language layer that both languages share.
- An early usefulness check (V0b) comes before V1, and the 57% is quoted before the 70%.
- Gates stay strict: a good product matters more than an early release.
- V0b passes only if all 3 Verilog people would merge the tests.
- On 31 December 2026: the generated tests were made easier to read and V0b.1 to V0b.3 repeated on new changes, before any reviewer saw a test.
- V6 needs 50% proven. At 40% to 50%, fix what is wrong and rerun it once, on new pull requests. Below that, or under 50% again, Verilog is not released.
- Verilog gets its own launch post, and Phase 6 does not wait for it.

Still open, and neither blocks V0 or V1:

- [ ] **What is the grammar package called?** Needed by V2.1. `mutagate-verilog-grammar` was free on npm on 30 December 2026. A published name is hard to take back.
- [ ] **Which of your own designs can be used in V6.5?** Course rules may limit sharing lab code.

## Appendix

### Projects tested

They were chosen before any result was seen: open source, one per author, with a plain Verilog testbench that runs in Icarus as downloaded.

| Project                                                       | Commit    | Licence             | Trial time for 40 bugs           |
| ------------------------------------------------------------- | --------- | ------------------- | -------------------------------- |
| [jamieiles/uart](https://github.com/jamieiles/uart)           | `b7a32ae` | GPLv2               | 67 s                             |
| [nandland/spi-master](https://github.com/nandland/spi-master) | `1ab5819` | MIT                 | 124 s                            |
| [ben-marshall/uart](https://github.com/ben-marshall/uart)     | `5fd2db8` | MIT                 | Receiver 18 s, transmitter 209 s |
| [freecores/i2c](https://github.com/freecores/i2c)             | `3b067f0` | Notice in each file | 364 s                            |
| [secworks/siphash](https://github.com/secworks/siphash)       | `5e83b29` | BSD style           | 207 s                            |

Times are from 2 cores and include the Yosys proof and solver limits. The second pass is not included.

### Modules and what was detected

| Module                 | Possible bugs | Clock      | Reset          | Parameters set by the testbench     |
| ---------------------- | ------------- | ---------- | -------------- | ----------------------------------- |
| `baud_rate_gen`        | 20            | `clk_50m`  | None           | None                                |
| `transmitter`          | 16            | `clk_50m`  | None           | None                                |
| `receiver`             | 47            | `clk_50m`  | None           | None                                |
| `SPI_Master`           | 99            | `i_Clk`    | `i_Rst_L`, low | `SPI_MODE=3`, `CLKS_PER_HALF_BIT=4` |
| `uart_rx`              | 69            | `clk`      | `resetn`, low  | `BIT_RATE=115200`                   |
| `uart_tx`              | 69            | `clk`      | `resetn`, low  | None                                |
| `i2c_master_top`       | 105           | `wb_clk_i` | `arst_i`, low  | `ARST_LVL=0`                        |
| `i2c_master_byte_ctrl` | 158           | `clk`      | `nReset`, low  | None                                |
| `i2c_master_bit_ctrl`  | 320           | `clk`      | `nReset`, low  | None                                |
| `siphash_core`         | 314           | `clk`      | `reset_n`, low | None                                |

### Tool versions

| Tool                        | Version                     | Used for                                 |
| --------------------------- | --------------------------- | ---------------------------------------- |
| Icarus Verilog              | 12.0                        | Every simulation                         |
| Yosys                       | 0.33 from Ubuntu 24.04      | Structure, solver, first harmless proofs |
| Yosys                       | 0.72 through `yowasp-yosys` | Rechecking all 14 harmless proofs        |
| `tree-sitter-systemverilog` | 0.5.0                       | Parsing                                  |
| `web-tree-sitter`           | 0.27.3                      | Parsing                                  |
| Node.js                     | 22.24                       | Everything else                          |

Versions 0.33, 0.53, 0.62, 0.64, 0.65 and 0.66 all gave the false proof. Versions 0.67 and 0.72 did not. The minimum stays at 0.72, because only that version rechecked all 14 proofs. A ten-line example with the same shape did not reproduce it.

### The trial bundle

It is in `study/verilog-spike/`.

| Path                | What it is                                                                   |
| ------------------- | ---------------------------------------------------------------------------- |
| `README.md`         | How to run everything                                                        |
| `fetch-designs.sh`  | Downloads the five projects at the commits above                             |
| `replay.mjs`        | Proves all 91 tests again; `--testbench` also reruns the projects' own tests |
| `results/bugs.json` | All 240 bugs with their outcomes                                             |
| `tests/`            | The 91 proven testbenches                                                    |
| `scripts/`          | The trial's engine, for reference                                            |

### Other tools to recheck

- [Axiom](https://github.com/meetbhadra701-cloud/Axiom): closest for Verilog, cocotb only.
- [MCY](https://github.com/YosysHQ/mcy): from the Yosys team, set up by hand.
- [uvm-testbench-generator-agent](https://github.com/Ana2601/uvm-testbench-generator-agent): a model writes the testbench, scored by planted bugs.
- [caelum-rtl-mutator](https://github.com/sohamm-khadse/caelum-rtl-mutator): a benchmark for generated assertions.
- [MutantGate](https://github.com/luckystore1/mutantgate): JavaScript only, but it has nearly the same name and pitch as Mutagate.
