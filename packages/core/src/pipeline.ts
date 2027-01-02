/**
 * The pipeline: diff, target, rule mutants, validate, plan, baseline, execute, then a
 * second round of AI-written mutants, then report. Kill tests (stage 8) arrive in Phase 3.
 *
 * AI round (plan Phase 2, "spend AI where it adds most"): only functions whose rule
 * mutants were all caught, or that rule operators could not mutate, are sent to the model.
 * A function that already has a surviving rule mutant has a known gap, so it is skipped.
 */
import { execFileSync } from "node:child_process";
import { availableParallelism } from "node:os";
import { readFileSync, statfsSync } from "node:fs";
import { platform, release } from "node:os";
import { join } from "node:path";
import { ConfigError, globToRegExp, type Config } from "./config.js";
import { readBaseFile, readDiff } from "./diff/git.js";
import {
  BaselineError,
  OVER_MUTANT_CAP,
  baseline,
  execute,
  type Baseline,
  type MutantResult,
} from "./execute/executor.js";
import { runShell, setPassEnv, tempEnv } from "./execute/process.js";
import {
  configuredRunner,
  detectRunner,
  installedFolder,
  noRunnerHelp,
  onlySetup,
  repoScriptHints,
  runInPackage,
  sameSetup,
  testSetups,
  type PackageJson,
  type TestSetup,
} from "./execute/runners.js";
import { copiesThatFit, dirBytes, WorkDir } from "./execute/workdir.js";
import { TOOL_NAME, TOOL_VERSION } from "./tool.js";
import { ruleMutants } from "./mutants/rule.js";
import type { Mutant } from "./mutants/types.js";
import { plan } from "./plan/planner.js";
import { gapsOf, leftOutLine, neverRan, score, totalsOf, type Report } from "./report/report.js";
import {
  isFileSkip,
  targetFile,
  type FileSkip,
  type LineSkipReason,
  type Target,
} from "./target/targeter.js";
import { unchangedLogicLines } from "./target/rename.js";
import { TypeChecker } from "./validate/typecheck.js";
import { callableNames, witnessCheck } from "./validate/witness.js";
import { validate, type RejectReason } from "./validate/validator.js";
import { AiCache } from "./ai/cache.js";
import { ResultCache } from "./execute/result-cache.js";
import { providerFor } from "./ai/factory.js";
import { aiMutants, emptyAiStats, type AiStats } from "./ai/mutants.js";
import type { Provider } from "./ai/provider.js";
import { Spend } from "./ai/spend.js";
import { aiUnits, type AiUnit } from "./ai/units.js";
import { killTests, type GapInfo, type KillStats, type KillTest } from "./killtest/loop.js";
import { KILLTEST_PROMPT_VERSION } from "./killtest/generate.js";
import {
  findUnchecked,
  probesFor,
  splitByCoverage,
  type LineCoverage,
  type UncheckedFile,
} from "./detect/unchecked.js";
import { findUncollected, TEST_FILE_NAME, type UncollectedTest } from "./detect/uncollected.js";

function groupByFile(ms: Mutant[]): Map<string, Mutant[]> {
  const out = new Map<string, Mutant[]>();
  for (const m of ms) out.set(m.file, [...(out.get(m.file) ?? []), m]);
  return out;
}

/** A code fragment on one short line, for progress output. */
function oneLine(code: string): string {
  const flat = code.replace(/\s+/g, " ").trim();
  return flat.length > 80 ? `${flat.slice(0, 77)}...` : flat;
}

export type RunResultBundle = { report: Report; sources: Map<string, string> };

export type PipelineDeps = {
  /** Replaces the provider chosen from config and environment (tests use FakeProvider). */
  provider?: Provider | { off: string };
  /** Send every changed function to the model, not only those with no surviving rule mutant. For prompt evaluation (plan 7.3). */
  aiAllFunctions?: boolean;
  /** Where AI replies are cached; default `<root>/.mutagate/cache/ai`. Batch runs share one. */
  cacheDir?: string;
  /** Where mutant results are cached; default `<root>/.mutagate/cache/results`. */
  resultCacheDir?: string;
};

const TS_FILE = /\.[cm]?tsx?$/;

/** Report order: file, position, source, operator, id. Deterministic. */
function byPosition(a: MutantResult, b: MutantResult): number {
  return (
    a.mutant.file.localeCompare(b.mutant.file) ||
    a.mutant.start - b.mutant.start ||
    a.mutant.source.localeCompare(b.mutant.source) ||
    a.mutant.mutatorName.localeCompare(b.mutant.mutatorName) ||
    a.mutant.id.localeCompare(b.mutant.id)
  );
}

function compileErrorResults(list: { mutant: Mutant; message: string }[]): MutantResult[] {
  return list.map(({ mutant, message }) => ({
    mutant,
    status: "CompileError" as const,
    durationMs: 0,
    detail: message,
  }));
}

/**
 * Which runner to start and which script's setup to start it with. Says so when that is not simply
 * `test`, and names the scripts `test` also calls whose tests will not run.
 */
function chooseRunner(
  root: string,
  pkg: PackageJson,
  config: Config,
  log: (line: string) => void,
): { runner: "vitest" | "jest" | null; otherTestScripts: string[] } {
  const scripts = pkg.scripts ?? {};
  const name = config.testScript;
  if (name !== undefined && !Object.hasOwn(scripts, name))
    throw new ConfigError(
      `"testScript" names a script that is not in package.json: "${name}".\n  Why: Mutagate reads how to start the tests from it.\n  Fix: use one of these: ${Object.keys(scripts).join(", ") || "(package.json has no scripts)"}.`,
    );
  const detected = detectRunner(pkg, (kind) => installedFolder(root, kind) !== null, name);
  const runner = config.runner ?? (detected === "command" ? configuredRunner(root) : detected);
  if (runner === null) return { runner, otherTestScripts: [] };
  const [used, ...rest] = testSetups(scripts, runner, name);
  if (name !== undefined && used === undefined)
    throw new ConfigError(
      `The script "${name}" does not start ${runner}.\n  Why: "testScript" must be a script that starts Vitest or Jest, itself or through another script here. It is "${scripts[name] ?? ""}".\n  Fix: name the script that starts it${config.runner ? `, or change "runner", which is set to "${config.runner}"` : ""}.`,
    );
  const others = rest.filter((s) => used && !sameSetup(s.hints, used.hints));
  const label = (s: TestSetup): string =>
    s.script === used?.script ? `"${s.command}" in the script "${s.script}"` : s.script;
  const otherTestScripts = [...new Set(others.map(label))];
  if (used && used.script !== "test") log(`Tests: the way the script "${used.script}" runs them.`);
  return { runner, otherTestScripts };
}

export async function runPipeline(
  root: string,
  config: Config,
  log: (line: string) => void = () => undefined,
  deps: PipelineDeps = {},
): Promise<RunResultBundle> {
  const t0 = performance.now();
  // Wall time per stage, so a slow run says where the time went (Phase 4 real repositories).
  const stages: Record<string, number> = {};
  let mark = t0;
  const lap = (name: string): void => {
    const now = performance.now();
    stages[name] = (stages[name] ?? 0) + Math.round(now - mark);
    mark = now;
  };
  setPassEnv(config.passEnv);
  const files = await readDiff(root, config.base);
  const exclude = config.exclude.map(globToRegExp);

  const targets: Target[] = [];
  const skippedFiles: FileSkip[] = [];
  const lines: Record<LineSkipReason, number> = {
    arid: 0,
    import: 0,
    "type-only": 0,
    "no-code": 0,
    "renamed-or-reformatted": 0,
  };
  const sources = new Map<string, string>();
  const changedLines = new Map<string, Set<number>>();
  const skippedLines = new Map<string, Set<number>>();
  for (const f of files) {
    if (exclude.some((re) => re.test(f.path))) {
      skippedFiles.push({ path: f.path, reason: "not-source", detail: "excluded by config" });
      continue;
    }
    const code = readFileSync(join(root, f.path), "utf8");
    const before =
      f.status === "added" ? null : await readBaseFile(root, config.base, f.oldPath ?? f.path);
    const unchanged =
      before === null ? new Set<number>() : unchangedLogicLines(f.path, before, code, f.hunks);
    const t = targetFile(f.path, code, f.ranges, unchanged);
    if (isFileSkip(t)) {
      skippedFiles.push(t);
      continue;
    }
    for (const s of t.skippedLines) lines[s.reason]++;
    targets.push(t);
    sources.set(f.path, code);
    changedLines.set(
      f.path,
      new Set(
        f.ranges.flatMap((r) => Array.from({ length: r.end - r.start + 1 }, (_, k) => r.start + k)),
      ),
    );
    skippedLines.set(
      f.path,
      new Set(t.skippedLines.filter((s) => s.reason !== "no-code").map((s) => s.line)),
    );
  }

  // Validator step 5 needs a tsconfig; it is built only when a TypeScript file changed.
  let typecheck: TypeChecker | undefined;
  let typecheckState = "not needed (no TypeScript files changed)";
  if (targets.some((t) => TS_FILE.test(t.path))) {
    const tc = TypeChecker.create(root);
    if (tc instanceof TypeChecker) {
      typecheck = tc;
      typecheckState = "on";
    } else typecheckState = `off: ${tc.off}`;
  }

  const candidates: Mutant[] = targets.flatMap(ruleMutants);
  const validated = validate(candidates, { changedLines, skippedLines, sources, typecheck });
  lap("prepare");
  // Mutants a person ignored never run and never take a slot under the cap, but each one is
  // still reported as Ignored with its reason, so the score never hides them.
  const ignoreReasons = new Map(config.ignore.map((i) => [i.id, i.reason]));
  const ignoredByPerson = (ms: Mutant[]): MutantResult[] =>
    ms
      .filter((m) => ignoreReasons.has(m.id))
      .map((m) => ({
        mutant: m,
        status: "Ignored" as const,
        durationMs: 0,
        detail: `ignored in config: ${ignoreReasons.get(m.id) ?? ""}`,
      }));
  const planned = plan(
    validated.accepted.filter((m) => !ignoreReasons.has(m.id)),
    targets,
    config.maxMutants,
  );
  log(
    `${String(files.length)} changed files, ${String(targets.length)} targeted, ${String(candidates.length)} rule mutants proposed, ${String(validated.accepted.length)} valid, ${String(validated.compileErrors.length)} do not type-check, ${String(planned.run.length)} to run.`,
  );

  let pkg: PackageJson = {};
  try {
    pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as typeof pkg;
  } catch {
    pkg = {};
  }
  const { runner, otherTestScripts } = chooseRunner(root, pkg, config, log);
  // The time budget covers the whole run from here (plan rule 5). Rule mutants may start
  // until 70% of it is gone and AI mutants until 90%, so the later rounds and the kill tests
  // always get a share (Phase 4: on Mutagate's own repository the rule round used all of it).
  const budgetMs = config.timeBudgetSeconds * 1000;
  const leftUntil = (share: number): number =>
    Math.max(0, share * budgetMs - (performance.now() - t0));

  const results: MutantResult[] = [];
  let coverage = new Map<string, LineCoverage>();
  let flaky: string[] = [];
  let failing: string[] = [];
  let aiStats: AiStats;
  let aiRejected: Record<RejectReason, number> | undefined;
  let aiCompileErrors = 0;
  let aiUnwitnessed = 0;
  const badWitnesses: { witness: string; why: string }[] = [];
  let aiRan = 0;

  let kills: KillTest[] = [];
  let gapInfo = new Map<string, GapInfo>();
  let killStats: KillStats = {
    enabled: false,
    offReason: "no surviving mutants",
    promptVersion: KILLTEST_PROMPT_VERSION,
    survivors: 0,
    notReachable: 0,
    attempted: 0,
    accepted: 0,
    confirmed: 0,
    calls: 0,
    cachedCalls: 0,
    failedCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
  };
  let uncollected: UncollectedTest[] = [];
  let unchecked: UncheckedFile[] = [];
  const detectors = {
    uncollectedTests: "not needed (no test files changed)",
    uncheckedFiles: "not needed (no file where every planted bug survived)",
  };

  const spend = new Spend(config.ai.prices, config.ai.maxCostUsd);
  let work: WorkDir | null = null;
  let base: Baseline | null = null;
  const extra: WorkDir[] = [];
  let workers = config.concurrency ?? Math.min(4, availableParallelism());
  /** The first work directory plus copies of it (made after setup), up to `workers`. */
  let fit: number | null = null;
  const pool = (first: WorkDir, mutants: number): WorkDir[] => {
    let want = Math.min(workers, mutants);
    if (want > 1 && fit === null) {
      const size = dirBytes(first.path);
      const free = statfsSync(first.path);
      fit = 1 + copiesThatFit(size, free.bavail * free.bsize, workers - 1);
      if (fit < workers)
        log(
          `Running ${String(fit)} mutant${fit === 1 ? "" : "s"} at a time, not ${String(workers)}: each copy of the repository takes ${(size / 1e6).toFixed(0)} MB and the disk has ${((free.bavail * free.bsize) / 1e9).toFixed(1)} GB free.`,
        );
    }
    want = Math.min(want, fit ?? want);
    while (extra.length + 1 < want) extra.push(first.copy());
    return [first, ...extra.slice(0, Math.max(0, want - 1))];
  };
  const ready = async (): Promise<{
    work: WorkDir;
    base: Baseline;
    runner: NonNullable<typeof runner>;
  }> => {
    if (!runner)
      throw new ConfigError(
        `No supported test runner found.\n  Why: ${noRunnerHelp(pkg).why}\n  Fix: ${
          runInPackage(
            root,
            targets.map((t) => t.path),
          ) || noRunnerHelp(pkg).fix
        }`,
      );
    if (work && base) return { work, base, runner };
    work = WorkDir.create(root, undefined, config.testScript);
    if (config.setup) {
      log(`Setup: ${config.setup}`);
      const r = await runShell(config.setup, {
        cwd: work.path,
        timeoutMs: 15 * 60_000,
        env: tempEnv(work.tmp),
      });
      if (r.exitCode !== 0)
        throw new BaselineError(
          "The setup command failed.",
          (r.stderr || r.stdout).trim().split("\n").slice(-5).join("\n"),
          "Run the setup command yourself and fix it.",
        );
    }
    log(`Baseline: running the tests related to the changed files twice, on unchanged code.`);
    lap("other");
    const first = work;
    const run = (): Promise<Baseline> =>
      baseline(
        first,
        runner,
        undefined,
        targets.map((t) => t.path),
        probesFor(targets, first.tmp),
        config.allowFailingTests,
      );
    const other = config.testScript ? undefined : onlySetup(pkg.scripts ?? {}, runner);
    base = await run().catch((e: unknown) => {
      if (!(e instanceof BaselineError) || other === undefined) throw e;
      log(
        `${e.message.split("\n")[0] ?? ""} The "test" script does not start ${runner}, so Mutagate runs the tests the way the script "${other}" does.`,
      );
      first.testScript = other;
      first.relatedTests = undefined;
      return run();
    });
    // Test files that cannot run side by side share something, and then copies of the suite cannot.
    if (config.concurrency === undefined && repoScriptHints(root, runner, work.testScript).serial) {
      workers = 1;
      log(
        'Running one planted bug at a time, because the test script runs one test file at a time. Set "concurrency" in mutagate.config.json to run more.',
      );
    }
    flaky = base.flaky;
    failing = base.failing;
    if (failing.length > 0) log(leftOutLine(failing));
    if (base.pickedByImports)
      log(
        "Vitest stopped while looking for the related tests (it reads every file every test imports), so Mutagate picks them from the imports.",
      );
    log(
      `Baseline: ${String(base.tests)} related tests, ${String(base.flaky.length)} flaky, ${String(base.durationMs)} ms.`,
    );
    lap("baseline");
    return { work, base, runner };
  };
  // Built once the runner is known; undefined when off or when it could not be set up.
  let cache = null as ResultCache | undefined | null; // "as": set inside closures
  const cacheFor = (r: {
    runner: string;
    work: WorkDir;
    base: Baseline;
  }): ResultCache | undefined => {
    if (cache !== null) return cache;
    cache = undefined;
    if (!config.cache) return cache;
    try {
      cache = new ResultCache(
        root,
        deps.resultCacheDir ?? join(root, ".mutagate", "cache", "results"),
        {
          tool: TOOL_VERSION,
          runner: r.runner,
          setup: config.setup ?? null,
          testScript: r.work.testScript ?? null,
          passEnv: config.passEnv,
          // A bug these tests would catch is stored as missed, which ends once they pass.
          ...(r.base.failing.length > 0 ? { failing: r.base.failing } : {}),
        },
      );
    } catch (e) {
      log(`Result cache off: ${(e instanceof Error ? e.message : String(e)).split("\n")[0] ?? ""}`);
    }
    return cache;
  };
  const withCache = (c: ResultCache | undefined): { cache?: ResultCache } =>
    c ? { cache: c } : {};
  const progress = (done: number, total: number, last: MutantResult): void => {
    log(
      `[${String(done)}/${String(total)}] ${last.status.padEnd(12)} ${last.mutant.file}:${String(last.mutant.location.start.line)} ${oneLine(last.mutant.original)} -> ${oneLine(last.mutant.replacement)}${last.cached ? " (cached)" : ""}`,
    );
  };

  try {
    // Round 1: rule mutants, the deterministic floor that always runs.
    if (planned.run.length > 0) {
      const r = await ready();
      // Probes in the second baseline run show which changed lines the tests never reach;
      // a mutant there cannot be caught, so it is NoCoverage without a run (Phase 4:
      // agent-era/devteam ran 16 mutants on lines no test reaches).
      coverage = r.base.coverage ?? new Map<string, LineCoverage>();
      const { run, notRun } = splitByCoverage(planned.run, coverage, r.base.tests);
      if (notRun.length > 0)
        log(`${String(notRun.length)} mutants are on lines no test runs, so they were not run.`);
      results.push(...notRun);
      const works = pool(r.work, run.length);
      if (works.length > 1) log(`Running ${String(works.length)} mutants at a time.`);
      const ran = await execute(works, run, sources, r.base, {
        runner: r.runner,
        timeBudgetMs: leftUntil(0.7),
        onProgress: progress,
        ...withCache(cacheFor(r)),
      });
      results.push(...ran);
      lap("rule mutants");
    }
    results.push(
      ...planned.overCap.map((m) => ({
        mutant: m,
        status: "Ignored" as const,
        durationMs: 0,
        detail: OVER_MUTANT_CAP,
      })),
      ...compileErrorResults(validated.compileErrors),
      ...ignoredByPerson(validated.accepted),
    );

    // Round 2: AI mutants where rule mutants found no gap.
    const provider = deps.provider ?? providerFor(config.ai, process.env);
    if ("off" in provider) {
      aiStats = emptyAiStats(provider.off);
    } else {
      const withGap = new Set(
        results
          .filter((r) => r.status === "Survived" || r.status === "NoCoverage")
          .map((r) => `${r.mutant.file}:${String(r.mutant.location.start.line)}`),
      );
      const all: AiUnit[] = targets.flatMap(aiUnits);
      const units = deps.aiAllFunctions
        ? all
        : all.filter((u) => !u.lines.some((l) => withGap.has(`${u.file}:${String(l)}`)));
      log(
        `AI: ${String(units.length)} of ${String(all.length)} changed functions sent to ${provider.name}/${provider.model}; the rest already have a surviving rule mutant.`,
      );
      const gen = await aiMutants(units, sources, {
        ...(provider.billable ? { spend } : {}),
        provider,
        cache: new AiCache(deps.cacheDir ?? join(root, ".mutagate", "cache", "ai")),
        maxCalls: config.ai.maxCalls,
        perCall: config.ai.mutantsPerCall,
        maxMutants: config.ai.maxMutants,
        promptVersion: config.ai.mutantPrompt,
        exportsByFile: new Map(targets.map((t) => [t.path, callableNames(t)])),
        plantedByFile: groupByFile(validated.accepted),
        log,
      });
      aiStats = gen.stats;
      const aiValidated = validate(gen.mutants, {
        changedLines,
        skippedLines,
        sources,
        typecheck,
        prior: validated.accepted,
      });
      aiRejected = aiValidated.counts;
      aiCompileErrors = aiValidated.compileErrors.length;
      results.push(...compileErrorResults(aiValidated.compileErrors));
      results.push(...ignoredByPerson(aiValidated.accepted));
      let toRun = aiValidated.accepted.filter((m) => !ignoreReasons.has(m.id));
      if (toRun.length > 0 && runner) {
        // Step 6: run each witness on the original and the mutant (plan 7.3).
        const r = await ready();
        const notes = new Map<string, string>();
        const verdicts = await witnessCheck(toRun, {
          root,
          work: r.work,
          runner: r.runner,
          base: r.base,
          targets,
          sources,
          notes,
        });
        for (const m of toRun) {
          const why = notes.get(m.id);
          if (why !== undefined && badWitnesses.length < 5)
            badWitnesses.push({ witness: m.witness ?? "", why });
        }
        toRun = toRun.filter((m) => {
          const v = verdicts.get(m.id) ?? "unwitnessed";
          if (v === "no-witness-difference" || v === "bad-witness") {
            aiValidated.counts[v]++;
            return false;
          }
          if (v === "unwitnessed") aiUnwitnessed++;
          return true;
        });
        log(
          `Witness check: ${String(aiValidated.counts["no-witness-difference"])} changed nothing, ${String(aiValidated.counts["bad-witness"])} had a bad witness, ${String(aiUnwitnessed)} unwitnessed.${badWitnesses[0] ? ` First bad one: \`${badWitnesses[0].witness.slice(0, 120)}\` (${badWitnesses[0].why.slice(0, 200)}).` : ""}`,
        );
      }
      if (toRun.length > 0) {
        const r = await ready();
        const left = leftUntil(0.9);
        const split = splitByCoverage(toRun, coverage, r.base.tests);
        results.push(...split.notRun);
        toRun = split.run;
        const aiResults = await execute(pool(r.work, toRun.length), toRun, sources, r.base, {
          runner: r.runner,
          timeBudgetMs: left,
          onProgress: progress,
          ...withCache(cacheFor(r)),
        });
        aiRan = aiResults.filter((x) => x.status !== "Ignored").length;
        results.push(...aiResults);
      }
    }

    lap("AI mutants");
    // Stage 8: kill tests for survivors, in report order.
    results.sort(byPosition);
    const survivors = results.filter((x) => x.status === "Survived" || x.status === "NoCoverage");
    if (survivors.length > 0 && runner) {
      const r = await ready();
      const k = await killTests(survivors, {
        ...("off" in provider || !provider.billable ? {} : { spend }),
        root,
        work: r.work,
        runner: r.runner,
        base: r.base,
        provider:
          config.ai.maxKillTests === 0 ? { off: "turned off (ai.maxKillTests is 0)" } : provider,
        cache: new AiCache(deps.cacheDir ?? join(root, ".mutagate", "cache", "ai")),
        maxSurvivors: config.ai.maxKillTests,
        deadline: t0 + budgetMs,
        sources,
        targets,
        results,
        log,
      });
      kills = k.tests;
      gapInfo = k.gaps;
      killStats = k.stats;
      log(
        `Kill tests: ${String(k.stats.attempted)} attempted, ${String(k.stats.accepted)} accepted, ${String(k.stats.confirmed)} confirmed.`,
      );
    }

    lap("kill tests");
    // Detector: changed test files the runner never collects.
    const changedTests = skippedFiles
      .filter((f) => f.reason === "test-file" && TEST_FILE_NAME.test(f.path))
      .map((f) => f.path);
    if (changedTests.length > 0) {
      if (!runner) detectors.uncollectedTests = "off: no supported test runner";
      else {
        const r = await ready();
        const u = await findUncollected(r.work, r.runner, changedTests);
        if ("off" in u) detectors.uncollectedTests = `off: ${u.off}`;
        else {
          uncollected = u;
          detectors.uncollectedTests = "on";
        }
      }
    }

    // Detector: files whose related tests exist but catch none of the planted bugs.
    const candidates = targets.flatMap((target) => {
      const mine = results.filter((x) => x.mutant.file === target.path);
      const killed = mine.filter((x) => x.status === "Killed" || x.status === "Timeout").length;
      const survived = mine.filter((x) => x.status === "Survived").length;
      return killed === 0 && survived > 0 ? [{ target, survived }] : [];
    });
    if (candidates.length > 0 && runner) {
      const r = await ready();
      unchecked = await findUnchecked(r.work, r.runner, r.base, candidates, coverage);
      detectors.uncheckedFiles = "on";
    }
    lap("detectors");
  } finally {
    (work as WorkDir | null)?.dispose();
    for (const w of extra) w.dispose();
  }
  results.sort(byPosition);

  const totals = totalsOf(results);
  const commit = (() => {
    try {
      return execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    } catch {
      return "";
    }
  })();
  const report: Report = {
    schemaVersion: 1,
    tool: { name: TOOL_NAME, version: TOOL_VERSION },
    commit,
    base: config.base,
    runner: runner ?? "none",
    totals,
    score: score(totals),
    results,
    killTests: kills,
    killTestStats: killStats,
    gaps: gapsOf(results, gapInfo),
    otherTestScripts,
    uncollectedTests: uncollected,
    uncheckedFiles: unchecked,
    detectors,
    flakyTests: flaky,
    failingTests: failing,
    skipped: { files: skippedFiles, lines, rejected: validated.counts },
    typecheck: typecheckState,
    ai: {
      ...aiStats,
      ...(aiRejected ? { rejected: aiRejected } : {}),
      compileErrors: aiCompileErrors,
      unwitnessed: aiUnwitnessed,
      ...(badWitnesses.length > 0 ? { badWitnesses } : {}),
      ran: aiRan,
    },
    budget: {
      timeMs: budgetMs,
      usedMs: Math.round(performance.now() - t0),
      stagesMs: stages,
      aiCalls: aiStats.calls - aiStats.cachedCalls + killStats.calls - killStats.cachedCalls,
      aiCostUsd: Math.round(spend.usd * 10_000) / 10_000,
      aiCostCapUsd: config.ai.maxCostUsd,
      skipped: neverRan(results).total,
      ...(cache ? { cache: { hits: cache.stats.hits, stored: cache.stats.stored } } : {}),
    },
    environment: {
      node: process.version,
      os: `${platform()} ${release()}`,
      ci: process.env.CI === "true",
    },
  };
  return { report, sources };
}
