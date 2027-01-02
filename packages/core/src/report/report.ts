/**
 * Stage 9, Reporter (plan section 9): the native report, the open mutation-testing
 * report (schema version 2, so existing viewers can render it) and a terminal summary.
 * Everything except timings is deterministic: same commit, same bytes.
 */
import type { AiStats } from "../ai/mutants.js";
import type { UncheckedFile } from "../detect/unchecked.js";
import type { GapInfo, KillStats, KillTest } from "../killtest/loop.js";
import { otherScriptsLine, uncollectedLine, type UncollectedTest } from "../detect/uncollected.js";
import {
  NOT_RUN,
  OVER_MUTANT_CAP,
  TIME_BUDGET_REACHED,
  type MutantResult,
  type MutantStatus,
} from "../execute/executor.js";
import type { FileSkip, LineSkipReason } from "../target/targeter.js";
import type { RejectReason } from "../validate/validator.js";
import { changes } from "./explain.js";

export type GapKind = "proven" | "suspected";
export type SuspectedReason =
  "needs-ui-render" | "needs-external" | "internal-only" | "test-rejected" | "not-attempted";
export type Gap = {
  mutantId: string;
  kind: GapKind;
  /** Set when kind is "suspected". */
  reason?: SuspectedReason;
  /** Why, in a few words: what blocked reachability, or why the last test was rejected. */
  detail?: string;
  changes: string;
  /** Set when kind is "proven": the new test and the behavior it pins. */
  testFile?: string;
  pins?: string;
};

export const STATUSES: MutantStatus[] = [
  "Killed",
  "Survived",
  "NoCoverage",
  "Timeout",
  "CompileError",
  "RuntimeError",
  "Ignored",
  "Pending",
];

export type Report = {
  schemaVersion: 1;
  tool: { name: string; version: string };
  commit: string;
  base: string;
  runner: string;
  totals: Record<MutantStatus, number>;
  score: number | null;
  results: MutantResult[];
  killTests: KillTest[];
  /** Kill-test loop health numbers: reachable, attempted, accepted, confirmed, calls. */
  killTestStats: KillStats;
  gaps: Gap[];
  /** Scripts the test script also calls whose tests were not run: Mutagate uses one setup. */
  otherTestScripts: string[];
  /** Test files this change added or changed that the runner never collects. */
  uncollectedTests: UncollectedTest[];
  /** Changed files with related tests where every planted bug survived. */
  uncheckedFiles: UncheckedFile[];
  /** Whether each detector ran: "on", "off: <reason>" or "not needed (...)". */
  detectors: { uncollectedTests: string; uncheckedFiles: string };
  flakyTests: string[];
  /** Tests that already fail without a planted bug, left out because the config allows them. */
  failingTests: string[];
  skipped: {
    files: FileSkip[];
    lines: Record<LineSkipReason, number>;
    rejected: Record<RejectReason, number>;
  };
  /** Validator step 5: "on", "off: <reason>" or "not needed (...)". */
  typecheck: string;
  /** AI round health numbers (plan Phase 2): proposed, invalid by reason, rejected, ran. */
  ai: AiStats & {
    rejected?: Record<RejectReason, number>;
    compileErrors: number;
    /** AI mutants that ran without a witness check (code no unit test can reach, or prompt v1). */
    unwitnessed: number;
    /** Up to five rejected witnesses with the reason, so the prompt can be fixed from data. */
    badWitnesses?: { witness: string; why: string }[];
    ran: number;
  };
  budget: {
    /** Wall time per stage in milliseconds (prepare, baseline, coverage, mutants, ...). */
    stagesMs?: Record<string, number>;
    timeMs: number;
    usedMs: number;
    /** Calls that reached the provider (cached replies excluded). */
    aiCalls: number;
    /** Estimated from token counts and config prices; 0 when every reply came from the cache. */
    aiCostUsd: number;
    aiCostCapUsd: number;
    /** Valid mutants that never ran: the time budget ran out, or they were over the cap. */
    skipped: number;
    /** Mutant results reused from earlier runs, and new ones stored; absent when off. */
    cache?: { hits: number; stored: number };
  };
  environment: { node: string; os: string; ci: boolean };
};

/** detected / (detected + undetected), plan 6.6; null when nothing was scored. */
export function score(totals: Record<MutantStatus, number>): number | null {
  const detected = totals.Killed + totals.Timeout;
  const undetected = totals.Survived + totals.NoCoverage;
  return detected + undetected === 0 ? null : detected / (detected + undetected);
}

export function totalsOf(results: MutantResult[]): Record<MutantStatus, number> {
  const t = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<MutantStatus, number>;
  for (const r of results) t[r.status]++;
  return t;
}

/**
 * Valid mutants that never ran, by cause. Mutants a person ignored are left out: skipping
 * those was a decision, not an incomplete run.
 */
export function neverRan(results: MutantResult[]): {
  timeBudget: number;
  overCap: number;
  total: number;
} {
  const count = (detail: string): number =>
    results.filter((r) => r.status === "Ignored" && r.detail === detail).length;
  const timeBudget = count(TIME_BUDGET_REACHED);
  const overCap = count(OVER_MUTANT_CAP);
  return { timeBudget, overCap, total: timeBudget + overCap };
}

/** Why planted bugs never ran, one sentence per cause. */
export function neverRanNotes(results: MutantResult[]): string[] {
  const n = neverRan(results);
  const bugs = (k: number): string => `${String(k)} planted bug${k === 1 ? "" : "s"} never ran`;
  return [
    ...(n.timeBudget > 0
      ? [`${bugs(n.timeBudget)}: the time budget ran out (timeBudgetSeconds in the config).`]
      : []),
    ...(n.overCap > 0
      ? [`${bugs(n.overCap)}: over the limit of planted bugs per run (maxMutants in the config).`]
      : []),
  ];
}

/**
 * The first line of every report. When planted bugs never ran, the total includes them, so
 * "17 of 18 caught" cannot stand for a run that left 95 more untried (PR #20).
 */
export function headlineText(caught: number, scored: number, notRun: number): string {
  const where = "planted bugs on the lines this change touched";
  if (notRun > 0)
    return `Mutagate checked ${String(scored)} of ${String(scored + notRun)} ${where}: ${String(caught)} caught, ${String(notRun)} never ran`;
  if (scored === 0) return "Mutagate: nothing mutable changed";
  return `Mutagate: ${String(caught)} of ${String(scored)} planted bugs caught on the lines this change touched`;
}

/** One gap per survivor: proven when an accepted kill test exists, else suspected with a reason. */
export function gapsOf(results: MutantResult[], info: Map<string, GapInfo> = new Map()): Gap[] {
  return results
    .filter((r) => r.status === "Survived" || r.status === "NoCoverage")
    .map((r): Gap => {
      const g = info.get(r.mutant.id);
      const base = { mutantId: r.mutant.id, changes: changes(r.mutant) };
      if (g && "proven" in g)
        return { ...base, kind: "proven", testFile: g.proven.testFile, pins: g.proven.pins };
      return {
        ...base,
        kind: "suspected",
        reason: g?.reason ?? "not-attempted",
        ...(g?.detail ? { detail: g.detail } : {}),
      };
    });
}

/** Accepted kill tests as one patch that adds each new file (`git apply` takes it). */
export function killTestPatch(tests: KillTest[]): string {
  return tests
    .filter((t) => t.accepted)
    .map((t) => {
      const lines = t.code.endsWith("\n") ? t.code.slice(0, -1).split("\n") : t.code.split("\n");
      return [
        `diff --git a/${t.testFile} b/${t.testFile}`,
        "new file mode 100644",
        "--- /dev/null",
        `+++ b/${t.testFile}`,
        `@@ -0,0 +1,${String(lines.length)} @@`,
        ...lines.map((l) => `+${l}`),
        ...(t.code.endsWith("\n") ? [] : ["\\ No newline at end of file"]),
      ].join("\n");
    })
    .join("\n")
    .concat(tests.some((t) => t.accepted) ? "\n" : "");
}

function language(path: string): string {
  return /\.[cm]?tsx?$/.test(path) ? "typescript" : "javascript";
}

/** The open mutation-testing report format. Lines and columns start at 1 there. */
export function toSchemaReport(report: Report, sources: Map<string, string>): object {
  const files: Record<string, { language: string; source: string; mutants: object[] }> = {};
  for (const r of report.results) {
    const m = r.mutant;
    const f = (files[m.file] ??= {
      language: language(m.file),
      source: sources.get(m.file) ?? "",
      mutants: [],
    });
    f.mutants.push({
      id: m.id,
      mutatorName: m.mutatorName,
      replacement: m.replacement,
      description: changes(m),
      location: {
        start: { line: m.location.start.line, column: m.location.start.column + 1 },
        end: { line: m.location.end.line, column: m.location.end.column + 1 },
      },
      status: r.status,
      ...(r.killedBy ? { killedBy: r.killedBy } : {}),
      ...(r.detail ? { statusReason: r.detail } : {}),
      duration: r.durationMs,
    });
  }
  return {
    schemaVersion: "2",
    thresholds: { high: 80, low: 60 },
    files,
    framework: { name: report.tool.name, version: report.tool.version },
  };
}

/** Says which tests were left out because they fail without a planted bug. */
export function leftOutLine(tests: string[]): string {
  const shown = tests.slice(0, 10).join("; ");
  const more = tests.length > 10 ? `; and ${String(tests.length - 10)} more` : "";
  const one = tests.length === 1;
  return `${String(tests.length)} test${one ? " already fails" : "s already fail"} without a planted bug and ${one ? "was" : "were"} left out: ${shown}${more}. Planted bugs only ${one ? "it" : "they"} would catch count as missed.`;
}

export function terminalSummary(report: Report): string {
  const t = report.totals;
  const scored = t.Killed + t.Timeout + t.Survived + t.NoCoverage;
  const lines = [`${headlineText(t.Killed + t.Timeout, scored, neverRan(report.results).total)}.`];
  if (report.failingTests.length > 0) lines.push(leftOutLine(report.failingTests));
  const byId = new Map(report.results.map((r) => [r.mutant.id, r]));
  const where = (id: string): string => {
    const r = byId.get(id);
    if (!r) return id;
    const m = r.mutant;
    return `${m.file}:${String(m.location.start.line)}:${String(m.location.start.column + 1)}`;
  };
  const tag = (id: string): string => {
    const m = byId.get(id)?.mutant;
    return m?.source === "ai" ? ` [AI: ${m.mutatorName.slice(3)}]` : "";
  };
  const proven = report.gaps.filter((g) => g.kind === "proven");
  const suspected = report.gaps.filter((g) => g.kind === "suspected");
  if (proven.length > 0) {
    lines.push(
      "",
      `${String(proven.length)} proven gap${proven.length === 1 ? "" : "s"} (a new test catches the planted bug; check that the pinned behavior is intended):`,
    );
    for (const g of proven) {
      lines.push(`  ${where(g.mutantId)}  ${g.changes}${tag(g.mutantId)}`);
      lines.push(`    test: ${g.testFile ?? "?"}`);
      lines.push(`    pins: ${g.pins ?? "?"}`);
    }
  }
  // A file whose changed code no test runs gets one line, not one line per planted bug:
  // the cause is the same for all of them (Phase 4: team-mirai/marumie listed 40).
  const neverRun = new Map<string, "no-test" | "not-run">();
  for (const u of report.uncheckedFiles)
    if (u.linesRun.length === 0) neverRun.set(u.file, "not-run");
  const byFile = new Map<string, typeof suspected>();
  for (const g of suspected) {
    const file = byId.get(g.mutantId)?.mutant.file ?? "?";
    byFile.set(file, [...(byFile.get(file) ?? []), g]);
  }
  for (const [file, gs] of byFile)
    if (gs.every((g) => byId.get(g.mutantId)?.status === "NoCoverage"))
      neverRun.set(
        file,
        gs.some((g) => byId.get(g.mutantId)?.detail === NOT_RUN) ? "not-run" : "no-test",
      );
  if (suspected.length > 0) {
    lines.push(
      "",
      `${String(suspected.length)} suspected gap${suspected.length === 1 ? "" : "s"} (every test still passed):`,
    );
    const LIMIT = 20;
    let listed = 0;
    for (const [file, gs] of byFile) {
      const kind = neverRun.get(file);
      if (kind) {
        const at = [
          ...new Set(gs.map((g) => byId.get(g.mutantId)?.mutant.location.start.line ?? 0)),
        ].sort((a, b) => a - b);
        const reasons = new Set(
          gs.map((g) =>
            g.reason === "not-attempted" ? "" : `${g.reason ?? ""}: ${g.detail ?? ""}`,
          ),
        );
        const [only] = reasons;
        const shared = reasons.size === 1 && only ? `  [${only}]` : "";
        lines.push(
          `  ${file}: ${String(gs.length)} planted bug${gs.length === 1 ? "" : "s"} on line${at.length === 1 ? "" : "s"} ${at.join(", ")}; ${kind === "no-test" ? "no test file imports this file" : "no test runs these lines"}${shared}`,
        );
        continue;
      }
      for (const g of gs) {
        if (listed++ >= LIMIT) continue;
        const noCov =
          byId.get(g.mutantId)?.status === "NoCoverage" ? " (no test ran this code)" : "";
        const why =
          g.reason === "not-attempted" && !g.detail
            ? ""
            : `  [${g.reason ?? ""}${g.detail ? `: ${g.detail}` : ""}]`;
        lines.push(`  ${where(g.mutantId)}  ${g.changes}${noCov}${tag(g.mutantId)}${why}`);
      }
    }
    if (listed > LIMIT)
      lines.push(`  ... and ${String(listed - LIMIT)} more, listed in mutagate-report.json.`);
  }
  const other = (["CompileError", "RuntimeError", "Ignored"] as const)
    .filter((s) => t[s] > 0)
    .map((s) => `${String(t[s])} ${s}`);
  if (other.length) lines.push("", `Not scored: ${other.join(", ")}.`);
  lines.push(...neverRanNotes(report.results));
  if (report.otherTestScripts.length > 0) lines.push("", otherScriptsLine(report.otherTestScripts));
  for (const u of report.uncollectedTests) lines.push("", uncollectedLine(u));
  for (const u of report.uncheckedFiles) {
    if (u.linesRun.length === 0 && byFile.has(u.file)) continue; // said in the gap list
    const bugs = `${String(u.survived)} planted bug${u.survived === 1 ? "" : "s"}`;
    lines.push(
      "",
      u.linesRun.length > 0
        ? `Tests run ${u.file} (changed lines ${u.linesRun.join(", ")} ran) but catch none of its ${bugs}.`
        : `Tests import ${u.file} but never run its changed code, so none of its ${bugs} was caught.`,
    );
  }
  for (const [name, state] of Object.entries(report.detectors))
    if (state.startsWith("off")) lines.push(`Detector ${name} ${state}.`);
  if (report.flakyTests.length)
    lines.push(`Flaky tests, never counted as killers: ${report.flakyTests.join("; ")}`);
  const sk = report.skipped.lines;
  const skippedText = (Object.keys(sk) as LineSkipReason[])
    .filter((k) => k !== "no-code" && sk[k] > 0)
    .map((k) => `${String(sk[k])} ${k}`);
  if (skippedText.length) lines.push(`Changed lines skipped: ${skippedText.join(", ")}.`);
  if (report.skipped.files.length)
    lines.push(
      `Files skipped: ${report.skipped.files.map((f) => `${f.path} (${f.reason})`).join(", ")}.`,
    );
  if (report.typecheck.startsWith("off"))
    lines.push(`Type check ${report.typecheck.replace(/^off: /, "off: ")}.`);
  lines.push(aiLine(report.ai));
  lines.push(killLine(report.killTestStats));
  const st = Object.entries(report.budget.stagesMs ?? {}).filter(([, ms]) => ms >= 1000);
  if (st.length > 0)
    lines.push(
      `Time: ${st.map(([name, ms]) => `${name} ${(ms / 1000).toFixed(0)} s`).join(", ")}.`,
    );
  const c = report.budget.cache;
  if (c && c.hits > 0)
    lines.push(
      `Cache: ${String(c.hits)} result${c.hits === 1 ? "" : "s"} reused from an earlier run with the same code, tests and setup.`,
    );
  if (report.budget.aiCalls > 0)
    lines.push(
      `AI cost: about $${report.budget.aiCostUsd.toFixed(4)} of a $${report.budget.aiCostCapUsd.toFixed(2)} cap (estimated from token counts and the prices in config).`,
    );
  return lines.join("\n");
}

function aiLine(ai: Report["ai"]): string {
  if (!ai.enabled)
    return `AI mutants: off, ${ai.offReason ?? "no reason recorded"}. Rule mutants ran as usual.`;
  const sum = (r: Record<string, number> | undefined): number =>
    r ? Object.values(r).reduce((a, b) => a + b, 0) : 0;
  const parts = [
    `${String(ai.units)} function${ai.units === 1 ? "" : "s"} sent`,
    `${String(ai.calls)} call${ai.calls === 1 ? "" : "s"}${ai.cachedCalls ? ` (${String(ai.cachedCalls)} cached)` : ""}${ai.failedCalls ? `, ${String(ai.failedCalls)} failed` : ""}`,
    `${String(ai.proposed)} proposed`,
    `${String(sum(ai.invalid))} discarded as malformed`,
    `${String(sum(ai.rejected))} rejected by checks`,
    `${String(ai.compileErrors)} do not type-check`,
    `${String(ai.ran)} ran`,
  ];
  const line = `AI mutants (${ai.provider ?? "?"}/${ai.model ?? "?"}): ${parts.join(", ")}.`;
  return ai.offReason ? `${line} AI stopped early: ${ai.offReason}` : line;
}

function killLine(k: Report["killTestStats"]): string {
  if (k.survivors === 0) return "Kill tests: none needed.";
  const reach = `${String(k.survivors - k.notReachable)} of ${String(k.survivors)} survivors reachable by a unit test`;
  if (!k.enabled) return `Kill tests: off, ${k.offReason ?? "no reason recorded"}. ${reach}.`;
  const line = `Kill tests: ${reach}, ${String(k.attempted)} attempted, ${String(k.accepted)} accepted, ${String(k.confirmed)} confirmed by re-running, ${String(k.calls)} calls${k.cachedCalls ? ` (${String(k.cachedCalls)} cached)` : ""}.`;
  return k.offReason ? `${line} Stopped early: ${k.offReason}` : line;
}
