/**
 * The Phase 1 pipeline: diff, target, rule mutants, validate, plan, baseline, execute,
 * report. AI mutants (stage 3b) and kill tests (stage 8) arrive in Phases 2 and 3.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { platform, release } from "node:os";
import { join } from "node:path";
import { ConfigError, globToRegExp, type Config } from "./config.js";
import { readBaseFile, readDiff } from "./diff/git.js";
import { BaselineError, baseline, execute, type MutantResult } from "./execute/executor.js";
import { runCommand } from "./execute/process.js";
import { detectRunner } from "./execute/runners.js";
import { WorkDir } from "./execute/workdir.js";
import { TOOL_NAME, TOOL_VERSION } from "./tool.js";
import { ruleMutants } from "./mutants/rule.js";
import type { Mutant } from "./mutants/types.js";
import { plan } from "./plan/planner.js";
import { gapsOf, score, totalsOf, type Report } from "./report/report.js";
import {
  isFileSkip,
  targetFile,
  type FileSkip,
  type LineSkipReason,
  type Target,
} from "./target/targeter.js";
import { unchangedLogicLines } from "./target/rename.js";
import { validate } from "./validate/validator.js";

export type RunResultBundle = { report: Report; sources: Map<string, string> };

export async function runPipeline(
  root: string,
  config: Config,
  log: (line: string) => void = () => undefined,
): Promise<RunResultBundle> {
  const t0 = performance.now();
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
  }

  const candidates: Mutant[] = targets.flatMap(ruleMutants);
  const validated = validate(candidates, { changedLines, sources });
  const planned = plan(validated.accepted, targets, config.maxMutants);
  log(
    `${String(files.length)} changed files, ${String(targets.length)} targeted, ${String(candidates.length)} mutants proposed, ${String(validated.accepted.length)} valid, ${String(planned.run.length)} to run.`,
  );

  let pkg: { devDependencies?: Record<string, string>; dependencies?: Record<string, string> } = {};
  try {
    pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as typeof pkg;
  } catch {
    pkg = {};
  }
  const detected = detectRunner(pkg);
  const runner = config.runner ?? (detected === "command" ? null : detected);

  let results: MutantResult[] = [];
  let flaky: string[] = [];
  if (planned.run.length > 0) {
    if (!runner)
      throw new ConfigError(
        'No supported test runner found.\n  Why: this version runs Vitest or Jest, read from package.json.\n  Fix: set "runner": "vitest" or "jest" in mutagate.config.json.',
      );
    const work = WorkDir.create(root);
    try {
      if (config.setup) {
        log(`Setup: ${config.setup}`);
        const r = await runCommand("sh", ["-c", config.setup], {
          cwd: work.path,
          timeoutMs: 15 * 60_000,
          env: { TMPDIR: work.tmp },
        });
        if (r.exitCode !== 0)
          throw new BaselineError(
            "The setup command failed.",
            (r.stderr || r.stdout).trim().split("\n").slice(-5).join("\n"),
            "Run the setup command yourself and fix it.",
          );
      }
      log(`Baseline: running ${runner} twice on unchanged code.`);
      const base = await baseline(work, runner);
      flaky = base.flaky;
      log(
        `Baseline: ${String(base.tests)} tests, ${String(base.flaky.length)} flaky, ${String(base.durationMs)} ms.`,
      );
      results = await execute(work, planned.run, sources, base, {
        runner,
        timeBudgetMs: config.timeBudgetSeconds * 1000,
        onProgress: (done, total, last) => {
          log(
            `[${String(done)}/${String(total)}] ${last.status.padEnd(12)} ${last.mutant.file}:${String(last.mutant.location.start.line)} ${last.mutant.original} -> ${last.mutant.replacement}`,
          );
        },
      });
    } finally {
      work.dispose();
    }
  }
  results = [
    ...results,
    ...planned.overCap.map((m) => ({
      mutant: m,
      status: "Ignored" as const,
      durationMs: 0,
      detail: "over the mutant cap",
    })),
  ];
  results.sort(
    (a, b) =>
      a.mutant.file.localeCompare(b.mutant.file) ||
      a.mutant.start - b.mutant.start ||
      a.mutant.mutatorName.localeCompare(b.mutant.mutatorName),
  );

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
    killTests: [],
    gaps: gapsOf(results),
    uncollectedTests: [],
    uncheckedFiles: [],
    flakyTests: flaky,
    skipped: { files: skippedFiles, lines, rejected: validated.counts },
    budget: {
      timeMs: config.timeBudgetSeconds * 1000,
      usedMs: Math.round(performance.now() - t0),
      aiCalls: 0,
      skipped: totals.Ignored,
    },
    environment: {
      node: process.version,
      os: `${platform()} ${release()}`,
      ci: process.env.CI === "true",
    },
  };
  return { report, sources };
}
