/**
 * Detector: code that runs but is never checked (plan Phase 2). A changed file where
 * related tests exist but every planted bug survives may be exercised without being
 * asserted on (Phase 0: agent-era/devteam#12 rendered the app, then asserted a copy).
 *
 * "Runs" is measured, not assumed: an instrumented copy of the file records which changed
 * statements execute while its related tests run. Each probe is one line,
 * `process.getBuiltinModule("node:fs").appendFileSync(marker, "<line>\n")`, which needs
 * no import (Node 22.3 and later). Only statements inside functions are probed, because
 * module-level code runs on import whether or not a test uses it. Raw V8 coverage could
 * not be used: under Vitest, transformed modules have no file URL (research log Q8).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "@babel/parser";
import type { Node } from "@babel/types";
import {
  NO_TESTS,
  NOT_RUN,
  runTests,
  type Baseline,
  type LineCoverage,
  type Probe,
  unreliableTests,
} from "../execute/executor.js";

export type { LineCoverage } from "../execute/executor.js";
import type { RunnerKind } from "../execute/runners.js";
import type { WorkDir } from "../execute/workdir.js";
import type { MutantResult } from "../execute/executor.js";
import type { Mutant } from "../mutants/types.js";
import { plugins, type Target } from "../target/targeter.js";
import { walk } from "../target/walk.js";

export type UncheckedFile = {
  file: string;
  /** Surviving mutants in the file; none was killed. */
  survived: number;
  /** Changed lines whose statements ran during the related tests. Empty: none ran. */
  linesRun: number[];
};

const FUNCTION_TYPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ClassMethod",
  "ClassPrivateMethod",
  "ObjectMethod",
]);
const NOT_PROBED = /^(?:FunctionDeclaration|ClassDeclaration|Import|Export|TS|Declare)/;

/** Instrumented source and the lines probed, or null when nothing can be probed. */
export function probeSource(
  target: Target,
  marker: string,
): { code: string; lines: number[] } | null {
  const mutable = new Set(target.mutableLines);
  const bodies: { start: number; end: number }[] = [];
  walk(target.ast.program, (n) => {
    if (FUNCTION_TYPES.has(n.type) && n.start != null && n.end != null)
      bodies.push({ start: n.start, end: n.end });
    return undefined;
  });
  const inside = (at: number): boolean => bodies.some((b) => at > b.start && at < b.end);
  const at = new Map<number, number>();
  walk(target.ast.program, (n: Node) => {
    const list =
      n.type === "BlockStatement" || n.type === "StaticBlock"
        ? n.body
        : n.type === "SwitchCase"
          ? n.consequent
          : null;
    for (const s of list ?? []) {
      const line = s.loc?.start.line;
      if (line === undefined || s.start == null || !mutable.has(line) || at.has(line)) continue;
      if (NOT_PROBED.test(s.type) || !inside(s.start)) continue;
      at.set(line, s.start);
    }
    return undefined;
  });
  if (at.size === 0) return null;
  let code = target.code;
  for (const [line, offset] of [...at].sort((a, b) => b[1] - a[1])) {
    const probe = `process.getBuiltinModule("node:fs").appendFileSync(${JSON.stringify(marker)}, "${String(line)}\\n");`;
    code = code.slice(0, offset) + probe + code.slice(offset);
  }
  try {
    parse(code, { sourceType: "unambiguous", plugins: plugins(target.path) });
  } catch {
    return null;
  }
  return { code, lines: [...at.keys()].sort((a, b) => a - b) };
}

/**
 * Which probed changed lines the related tests run, per file: one instrumented run of the
 * file's related tests. A file is left out (coverage unknown) when nothing can be probed,
 * or when the instrumented run does not pass the way the baseline did: then nothing about
 * its lines may be concluded.
 */
export async function lineCoverage(
  work: WorkDir,
  runner: Exclude<RunnerKind, "command">,
  base: Baseline,
  targets: Target[],
): Promise<Map<string, LineCoverage>> {
  const out = new Map<string, LineCoverage>();
  const unreliable = unreliableTests(base);
  for (const [i, target] of targets.entries()) {
    const marker = join(work.tmp, `probe-${String(i)}.log`);
    const probed = probeSource(target, marker);
    if (!probed) continue;
    const { run, outcome } = await work.withFile(target.path, target.code, probed.code, () =>
      runTests(work, runner, 1000 + i, {
        related: target.path,
        bail: false,
        timeoutMs: Math.max(3 * base.durationMs + 5000, 15000),
      }),
    );
    const clean =
      !run.timedOut &&
      outcome.reported &&
      outcome.suiteErrors === 0 &&
      outcome.failed.every((t) => unreliable.has(t));
    if (!clean) continue;
    let hits: number[];
    try {
      hits = readFileSync(marker, "utf8").split("\n").filter(Boolean).map(Number);
    } catch {
      hits = [];
    }
    out.set(target.path, {
      probed: probed.lines,
      hit: [...new Set(hits)].sort((a, b) => a - b),
      tests: outcome.total,
    });
  }
  return out;
}

/** Files where related tests exist but every planted bug survived, with the lines that ran. */
export async function findUnchecked(
  work: WorkDir,
  runner: Exclude<RunnerKind, "command">,
  base: Baseline,
  candidates: { target: Target; survived: number }[],
  known: Map<string, LineCoverage> = new Map(),
): Promise<UncheckedFile[]> {
  const missing = candidates.filter((c) => !known.has(c.target.path)).map((c) => c.target);
  const measured = new Map([...known, ...(await lineCoverage(work, runner, base, missing))]);
  return candidates.flatMap(({ target, survived }) => {
    const c = measured.get(target.path);
    return c ? [{ file: target.path, survived, linesRun: c.hit }] : [];
  });
}

/** Mutants on a probed line the tests never ran become NoCoverage results; the rest run. */
export function splitByCoverage(
  mutants: Mutant[],
  coverage: Map<string, LineCoverage>,
  relatedTests = -1,
): { run: Mutant[]; notRun: MutantResult[] } {
  const run: Mutant[] = [];
  const notRun: MutantResult[] = [];
  // No test is related to any changed file (the baseline counted zero): nothing can run.
  if (relatedTests === 0)
    return {
      run,
      notRun: mutants.map((m) => ({
        mutant: m,
        status: "NoCoverage",
        durationMs: 0,
        detail: NO_TESTS,
      })),
    };
  for (const m of mutants) {
    const c = coverage.get(m.file);
    const line = m.location.start.line;
    if (c && c.probed.includes(line) && !c.hit.includes(line))
      notRun.push({
        mutant: m,
        status: "NoCoverage",
        durationMs: 0,
        detail: c.tests === 0 ? NO_TESTS : NOT_RUN,
      });
    else run.push(m);
  }
  return { run, notRun };
}

/** Probes for every changed file that has probeable lines, each with its own marker file. */
export function probesFor(targets: Target[], markerDir: string): Probe[] {
  return targets.flatMap((t, i) => {
    const marker = join(markerDir, `probe-base-${String(i)}.log`);
    const p = probeSource(t, marker);
    return p ? [{ file: t.path, original: t.code, probed: p.code, marker, lines: p.lines }] : [];
  });
}
