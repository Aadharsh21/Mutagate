/**
 * Stages 6 and 7, Executor and Classifier (plan section 6.6).
 *
 * The baseline is mandatory: tests run twice on untouched code. A test failing both
 * times stops the run (exit code 3); a test with mixed results is flaky, listed, and
 * never counted as a killer. Then each mutant is applied to pristine source in a work
 * directory, the related tests run with a timeout, and the file is restored.
 */
import { allowModulesReporter } from "./allow-modules.js";
import { applyMutant, type Mutant } from "../mutants/types.js";
import { runCommand, tempEnv, type RunResult } from "./process.js";
import {
  invocation,
  type Invocation,
  readJsonReport,
  readScripts,
  repoScriptHints,
  runInPackage,
  type RunnerKind,
  scriptHints,
  type TestOutcome,
} from "./runners.js";
import { testsByImports } from "./related.js";
import type { ResultCache } from "./result-cache.js";
import { WorkDir } from "./workdir.js";
import { readFileSync, rmSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";

export type MutantStatus =
  | "Killed"
  | "Survived"
  | "NoCoverage"
  | "Timeout"
  | "CompileError"
  | "RuntimeError"
  | "Ignored"
  | "Pending";

export type MutantResult = {
  mutant: Mutant;
  status: MutantStatus;
  killedBy?: string[];
  durationMs: number;
  /** Why a mutant is Ignored or RuntimeError, in plain words. */
  detail?: string;
  /** Reused from an earlier run whose inputs were byte-identical (result-cache.ts). */
  cached?: boolean;
};

/** Which probed changed lines of a file the related tests ran (tests: -1 when unknown). */
export type LineCoverage = { probed: number[]; hit: number[]; tests: number };

export type Baseline = {
  durationMs: number;
  tests: number;
  flaky: string[];
  /** Tests that failed both times, when the config allows some (`allowFailingTests`). */
  failing: string[];
  /** Per changed file, from probes placed during the second baseline run. */
  coverage?: Map<string, LineCoverage>;
  /** Vitest could not name the related tests, so they come from the imports (related.ts). */
  pickedByImports?: boolean;
};

/** Tests whose failure says nothing about a planted bug: flaky, or failing without one. */
export const unreliableTests = (base: Baseline): Set<string> =>
  new Set([...base.flaky, ...base.failing]);

/** A changed file with probes in it: see detect/unchecked.ts probeSource. */
export type Probe = {
  file: string;
  original: string;
  probed: string;
  marker: string;
  lines: number[];
};

/** A stop condition the user must fix before mutation means anything. */
export class BaselineError extends Error {
  override name = "BaselineError";
  constructor(
    readonly what: string,
    readonly why: string,
    readonly fix: string,
    readonly failing: string[] = [],
  ) {
    super(`${what}\n  Why: ${why}\n  Fix: ${fix}`);
  }
}

export type ExecOptions = {
  runner: Exclude<RunnerKind, "command">;
  /** No mutant starts or keeps running after this long, counted from the first mutant. */
  timeBudgetMs: number;
  /** Cores the parallel runs share; default os.availableParallelism(). */
  cores?: number;
  onProgress?: (done: number, total: number, last: MutantResult) => void;
  /** Reuse results from earlier runs and store new ones (plan Phase 5b D). */
  cache?: ResultCache;
};

const NO_TEST_FILES = /\bNo test files found\b|\bNo tests found\b/;

/**
 * Older Vitest versions print "No test files found" and write no report when a related run
 * selects nothing, even with --passWithNoTests (Phase 4: pensarai/apex#388). That is a run
 * with zero tests, not a crash. Exported for tests.
 */
export function withoutReport(
  outcome: TestOutcome,
  run: Pick<RunResult, "timedOut" | "stdout" | "stderr">,
): TestOutcome {
  if (!outcome.reported && !run.timedOut && NO_TEST_FILES.test(run.stdout + run.stderr))
    return { ...outcome, reported: true, total: 0 };
  return outcome;
}

/** NoCoverage details: no test was selected for the file, or the tests never reach the line. */
export const NO_TESTS = "no test file imports this file";
export const NOT_RUN = "no test runs this line";
/** Details of valid mutants without a result, so nobody knows whether the tests catch them. */
export const TIME_BUDGET_REACHED = "time budget reached";
export const OVER_MUTANT_CAP = "over the mutant cap";

/** Pure: turn one run into a status. Exported for tests. */
export function classify(
  run: Pick<RunResult, "timedOut" | "exitCode">,
  outcome: TestOutcome,
  unreliable: Set<string>,
): { status: MutantStatus; killedBy?: string[]; detail?: string } {
  if (run.timedOut) return { status: "Timeout" };
  if (!outcome.reported)
    return { status: "RuntimeError", detail: "the test runner crashed or wrote no report" };
  const killers = outcome.failed.filter((t) => !unreliable.has(t));
  if (killers.length > 0) return { status: "Killed", killedBy: killers };
  if (outcome.suiteErrors > 0)
    return { status: "RuntimeError", detail: "a test file failed to load" };
  if (outcome.total === 0) return { status: "NoCoverage" };
  if (outcome.failed.length > 0)
    return {
      status: "Survived",
      detail: "the only tests that failed are flaky or fail without it too",
    };
  return { status: "Survived" };
}

/** The runner command for one run, every option passed through. Exported for tests. */
export function testInvocation(
  runner: ExecOptions["runner"],
  root: string,
  out: string,
  opts: {
    related?: string | string[];
    only?: string | string[];
    bail: boolean;
    maxWorkers?: number;
    script?: string | undefined;
    reporter?: string;
  },
): Invocation {
  return invocation(runner, root, out, {
    bail: opts.bail,
    ...(opts.related === undefined ? {} : { related: opts.related }),
    ...(opts.only === undefined ? {} : { only: opts.only }),
    ...(opts.maxWorkers === undefined ? {} : { maxWorkers: opts.maxWorkers }),
    ...(opts.script === undefined ? {} : { script: opts.script }),
    ...(opts.reporter === undefined ? {} : { reporter: opts.reporter }),
  });
}

const NOTHING_TO_RUN: RunResult = {
  exitCode: 0,
  signal: null,
  timedOut: false,
  stdout: "",
  stderr: "",
  durationMs: 0,
};
const NO_TESTS_RAN: TestOutcome = {
  reported: true,
  total: 0,
  failed: [],
  passed: [],
  suiteErrors: 0,
  brokenSuites: [],
  messages: [],
};

export async function runTests(
  work: WorkDir,
  runner: ExecOptions["runner"],
  n: number,
  opts: {
    related?: string | string[];
    only?: string | string[];
    bail: boolean;
    timeoutMs: number;
    maxWorkers?: number;
    /** With `related`: test files written since the baseline, which must run too. */
    also?: string[];
  },
): Promise<{ run: RunResult; outcome: TestOutcome }> {
  const { also = [], ...pass } = opts;
  if (opts.related !== undefined && work.relatedTests) {
    const picked = [opts.related].flat().flatMap((f) => work.relatedTests?.get(f) ?? []);
    const only = [...new Set([...picked, ...also])];
    if (only.length === 0) return { run: NOTHING_TO_RUN, outcome: NO_TESTS_RAN };
    pass.only = only;
    delete pass.related;
  }
  const out = join(work.tmp, `report-${String(n)}.json`);
  rmSync(out, { force: true }); // a stale report must never stand in for a run that wrote none
  const inv = testInvocation(runner, work.path, out, {
    ...pass,
    script: work.testScript,
    ...(runner === "vitest" ? { reporter: allowModulesReporter(work.tmp) } : {}),
  });
  const run = await runCommand(inv.command, inv.args, {
    cwd: work.path,
    timeoutMs: opts.timeoutMs,
    env: {
      ...repoScriptHints(work.path, runner, work.testScript).env,
      ...tempEnv(work.tmp),
      FORCE_COLOR: "0",
    },
  });
  return { run, outcome: withoutReport(readJsonReport(out, work.path), run) };
}

/**
 * The lines of a runner's output that say what went wrong. The end of the output is often no help:
 * Vitest closes an unhandled error with a dump of the source file that caused it.
 */
export function errorLines(output: string): string {
  // Vitest colors its error lines even with FORCE_COLOR=0.
  const lines = stripVTControlCharacters(output)
    .split("\n")
    .map((l) => l.trim());
  const named = lines.filter((l) => /^(?:[A-Za-z]*Error\b.*?:|error\b:?)\s*\S/.test(l));
  const picked =
    named.length > 0 ? [...new Set(named)].slice(0, 3) : lines.filter(Boolean).slice(-5);
  return picked.map((l) => (l.length > 300 ? `${l.slice(0, 300)}...` : l)).join("\n");
}

/** The first failure the runner reported, short, to add to a "Why:" line. */
function firstFailure({ messages }: TestOutcome): string {
  const lines = stripVTControlCharacters(messages[0] ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^at |^❯/.test(l));
  return lines.length > 0 ? ` The first one: ${lines.slice(0, 4).join("\n").slice(0, 500)}` : "";
}

/** The last resort in every baseline message: name the script that runs the tests. */
function orOtherScript(root: string, used = "test"): string {
  const scripts = readScripts(root);
  const others = Object.keys(scripts).filter(
    (s) =>
      s !== used && (["vitest", "jest"] as const).some((k) => scriptHints(scripts[s], k).found),
  );
  const which = others.length > 0 ? ` (these start Vitest or Jest: ${others.join(", ")})` : "";
  return `Or set "testScript" in mutagate.config.json to the package.json script that runs them${which}.`;
}

/**
 * Run the tests twice on unchanged code. With `related` (the changed source files), only
 * the tests related to them run: the only ones a mutant will ever run, so the only ones
 * whose flakiness matters (Phase 4: openclaw/clawhub spent 130 s of a 6-minute run on two
 * runs of all 802 tests). When no test is related, the whole suite runs once to tell "no
 * test touches this change" from "this repository has no tests".
 */
export async function baseline(
  work: WorkDir,
  runner: ExecOptions["runner"],
  timeoutMs = 10 * 60_000,
  related?: string[],
  probes: Probe[] = [],
  allowFailing = 0,
): Promise<Baseline> {
  const scope = related && related.length > 0 ? { related } : {};
  const plain = (n: number) => runTests(work, runner, n, { bail: false, timeoutMs, ...scope });
  let first = await plain(0);
  let pickedByImports = false;
  if (runner === "vitest" && related?.length && !first.outcome.reported && !first.run.timedOut) {
    // `vitest related` stopped before any test ran. Pick the tests from the imports instead; if
    // the runner is what is broken, this run stops too and its error is the one reported.
    const tests = await testsByImports(work, related);
    if (tests) {
      work.relatedTests = tests;
      pickedByImports = true;
      first = await plain(0);
    }
  }
  // The second run carries the probes, so line coverage costs no extra run (Phase 4: a
  // separate probe run per file took 209 s on Mutagate's own repository). Probes only append
  // to a file through process.getBuiltinModule, which module mocks cannot reach.
  for (const p of probes) rmSync(p.marker, { force: true });
  let second = await withFiles(work, probes, () => plain(1));
  let coverage: Map<string, LineCoverage> | undefined;
  if (probes.length > 0) {
    const firstFailed = new Set(first.outcome.failed);
    const extra =
      second.run.timedOut ||
      !second.outcome.reported ||
      second.outcome.suiteErrors > first.outcome.suiteErrors ||
      second.outcome.failed.some((t) => !firstFailed.has(t));
    if (extra) {
      // Something only the probed run did: never blame the code for it. Run once more
      // without probes for the flakiness check, and do without line coverage.
      second = await plain(2);
    } else {
      coverage = new Map();
      for (const p of probes) {
        let hits: number[];
        try {
          hits = readFileSync(p.marker, "utf8").split("\n").filter(Boolean).map(Number);
        } catch {
          hits = [];
        }
        coverage.set(p.file, {
          probed: p.lines,
          hit: [...new Set(hits)].sort((a, b) => a - b),
          // Zero related tests means none for any changed file; otherwise unknown per file.
          tests: second.outcome.total === 0 ? 0 : -1,
        });
      }
    }
  }
  const runs = [first, second];
  const there = runInPackage(work.path, related ?? []);
  const orScript = `${there}${orOtherScript(work.path, work.testScript)}`;
  if (
    "related" in scope &&
    runs.every((r) => r.outcome.reported && r.outcome.total === 0 && r.outcome.suiteErrors === 0)
  ) {
    const all = await runTests(work, runner, 999_999, { bail: false, timeoutMs });
    if (all.outcome.reported && all.outcome.total > 0)
      return {
        durationMs: Math.max(...runs.map((r) => r.run.durationMs)),
        tests: 0,
        flaky: [],
        failing: [],
      };
  }
  for (const { run, outcome } of runs) {
    if (run.timedOut)
      throw new BaselineError(
        "The test suite did not finish on unchanged code.",
        `It ran longer than ${String(Math.round(timeoutMs / 1000))} seconds.`,
        `Make the suite faster. ${orScript}`,
      );
    if (!outcome.reported)
      throw new BaselineError(
        "The test runner wrote no report on unchanged code.",
        errorLines(run.stderr || run.stdout) || "It exited without output.",
        `Run ${runner} yourself in the repository and fix what it reports. ${orScript}`,
      );
  }
  const [a, b] = runs.map((r) => r.outcome) as [TestOutcome, TestOutcome];
  if (a.total === 0 && b.total === 0 && a.suiteErrors + b.suiteErrors === 0)
    throw new BaselineError(
      "No tests were found.",
      `${runner} ran but collected zero tests.`,
      `Add tests. ${orScript}`,
    );
  const failedA = new Set(a.failed);
  const failedB = new Set(b.failed);
  const both = [...failedA].filter((t) => failedB.has(t)).sort();
  const nonePasses = a.failed.length >= a.total;
  if (both.length > allowFailing || (both.length > 0 && nonePasses)) {
    const limit = nonePasses
      ? "No test passes, so nothing could catch a planted bug."
      : allowFailing > 0
        ? `${String(both.length)} tests fail and the config allows ${String(allowFailing)}.`
        : "Mutation results mean nothing while the suite is already failing.";
    const orAllow = nonePasses
      ? ""
      : ` Or leave them out: set "allowFailingTests": ${String(both.length)} in mutagate.config.json. Planted bugs only they would catch then count as missed.`;
    throw new BaselineError(
      "Tests fail on unchanged code.",
      `${limit}${firstFailure(a)}`,
      `${there}Fix or skip these tests, then run again.${orAllow}`,
      both,
    );
  }
  if (a.suiteErrors > 0 && b.suiteErrors > 0)
    throw new BaselineError(
      "A test file fails to load on unchanged code.",
      `Mutation results mean nothing while part of the suite cannot run.${firstFailure(a)}`,
      `Run ${runner} yourself on the files below and fix them. If your test script sets options Mutagate does not copy, set them in the runner's config file. ${orScript}`,
      [...new Set([...a.brokenSuites, ...b.brokenSuites])].sort(),
    );
  const flaky = [...new Set([...failedA, ...failedB])]
    .filter((t) => !(failedA.has(t) && failedB.has(t)))
    .sort();
  return {
    durationMs: Math.max(runs[0]?.run.durationMs ?? 0, runs[1]?.run.durationMs ?? 0),
    tests: Math.max(a.total, b.total),
    flaky,
    failing: both,
    ...(coverage ? { coverage } : {}),
    ...(pickedByImports ? { pickedByImports } : {}),
  };
}

/** Write every probed file, run `fn`, and restore them all, each verified by withFile. */
function withFiles<T>(work: WorkDir, probes: Probe[], fn: () => Promise<T>): Promise<T> {
  const [p, ...rest] = probes;
  if (!p) return fn();
  return work.withFile(p.file, p.original, p.probed, () => withFiles(work, rest, fn));
}

/**
 * Timeout and worker cap for one mutant run. Alone, a run gets every core and three times the
 * baseline. With `slots` runs at once, each gets its share of the cores, so it may be up to
 * `slots` times slower than the baseline (which used them all), and its timeout grows to
 * match. Without the cap, four copies of a suite that already fills the machine time out
 * together: on PR #20 every one of 13 parallel mutants hit the 3x timeout, then each was caught
 * in about 13 s when run again alone.
 */
export function runLimits(
  baseMs: number,
  slots: number,
  cores: number,
): { timeoutMs: number; maxWorkers?: number } {
  const alone = { timeoutMs: Math.max(3 * baseMs + 5000, 15000) };
  if (slots <= 1) return alone;
  return {
    timeoutMs: Math.max(3 * baseMs * slots + 5000, 15000),
    maxWorkers: Math.max(1, Math.floor(cores / slots)),
  };
}

/**
 * Run each mutant in a work directory and classify it. With several work directories the
 * mutants run in parallel, one per directory (plan 6.6); results keep the input order. A
 * parallel run is slower per mutant than the baseline, so every Timeout from a parallel run
 * is run again alone before it counts: a busy machine must never pass as a caught bug.
 * The time budget also stops the mutants still running when it ends. On PR #40's self-run,
 * with a suite of 2 minutes, two planted bugs that never end ran for 24 minutes each.
 */
export async function execute(
  work: WorkDir | WorkDir[],
  mutants: Mutant[],
  sources: Map<string, string>,
  base: Baseline,
  opts: ExecOptions,
): Promise<MutantResult[]> {
  const works = Array.isArray(work) ? work : [work];
  const first = works[0];
  if (!first) throw new Error("execute needs at least one work directory");
  const unreliable = unreliableTests(base);
  const shared = runLimits(base.durationMs, works.length, opts.cores ?? availableParallelism());
  const alone = runLimits(base.durationMs, 1, 1);
  const results: (MutantResult | undefined)[] = new Array<MutantResult | undefined>(mutants.length);
  const started = performance.now();
  let n = 2;
  let next = 0;
  let done = 0;
  const timeLeft = (): number => opts.timeBudgetMs - (performance.now() - started);
  const outOfTime = (m: Mutant): MutantResult => ({
    mutant: m,
    status: "Ignored",
    durationMs: 0,
    detail: TIME_BUDGET_REACHED,
  });
  const mutated = (m: Mutant): string => applyMutant(sources.get(m.file) ?? "", m);
  const runOne = async (
    w: WorkDir,
    m: Mutant,
    limits: { timeoutMs: number; maxWorkers?: number } = shared,
  ): Promise<MutantResult> => {
    const original = sources.get(m.file);
    if (original === undefined) throw new Error(`no source for ${m.file}`);
    const left = timeLeft();
    if (left <= 0) return outOfTime(m);
    const timeoutMs = Math.min(limits.timeoutMs, left);
    const { run, outcome } = await w.withFile(m.file, original, applyMutant(original, m), () =>
      runTests(w, opts.runner, n++, {
        related: m.file,
        bail: unreliable.size === 0,
        ...limits,
        timeoutMs,
      }),
    );
    // Cut short by the budget, not by its own limit: it might have ended in time.
    if (run.timedOut && timeoutMs < limits.timeoutMs) return outOfTime(m);
    const c = classify(run, outcome, unreliable);
    const result: MutantResult = { mutant: m, status: c.status, durationMs: run.durationMs };
    if (c.killedBy) result.killedBy = c.killedBy;
    if (c.detail) result.detail = c.detail;
    return result;
  };
  // Files for which the runner selected no test at all. Related-test selection follows the
  // file's imports, which mutants never change, so every later mutant in the file would also
  // select none: it is NoCoverage without another runner start (Phase 4: team-mirai/marumie
  // spent 100 s starting Jest 40 times to learn this).
  const noTests = new Set<string>();
  const worker = async (w: WorkDir): Promise<void> => {
    for (let i = next++; i < mutants.length; i = next++) {
      const m = mutants[i] as Mutant;
      const hit = opts.cache?.get(m, mutated(m), unreliable);
      const result: MutantResult = hit
        ? hit
        : timeLeft() <= 0
          ? outOfTime(m)
          : noTests.has(m.file)
            ? {
                mutant: m,
                status: "NoCoverage",
                durationMs: 0,
                detail: NO_TESTS,
              }
            : await runOne(w, m);
      if (result.status === "NoCoverage") noTests.add(m.file);
      results[i] = result;
      opts.onProgress?.(++done, mutants.length, result);
    }
  };
  await Promise.all(works.map(worker));
  if (works.length > 1)
    for (const [i, r] of results.entries())
      if (r?.status === "Timeout" && !r.cached) results[i] = await runOne(first, r.mutant, alone);
  if (opts.cache) for (const r of results) if (r) opts.cache.set(r, mutated(r.mutant));
  return results as MutantResult[];
}
