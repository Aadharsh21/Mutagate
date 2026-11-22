/**
 * Stage 9, Reporter (plan section 9): the native report, the open mutation-testing
 * report (schema version 2, so existing viewers can render it) and a terminal summary.
 * Everything except timings is deterministic: same commit, same bytes.
 */
import type { AiStats } from "../ai/mutants.js";
import type { UncheckedFile } from "../detect/unchecked.js";
import type { UncollectedTest } from "../detect/uncollected.js";
import type { MutantResult, MutantStatus } from "../execute/executor.js";
import type { FileSkip, LineSkipReason } from "../target/targeter.js";
import type { RejectReason } from "../validate/validator.js";
import { changes } from "./explain.js";

export type GapKind = "proven" | "suspected";
export type SuspectedReason =
  "needs-ui-render" | "needs-external" | "internal-only" | "test-rejected" | "not-attempted";
export type Gap = { mutantId: string; kind: GapKind; reason?: SuspectedReason; changes: string };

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
  killTests: never[];
  gaps: Gap[];
  /** Test files this change added or changed that the runner never collects. */
  uncollectedTests: UncollectedTest[];
  /** Changed files with related tests where every planted bug survived. */
  uncheckedFiles: UncheckedFile[];
  /** Whether each detector ran: "on", "off: <reason>" or "not needed (...)". */
  detectors: { uncollectedTests: string; uncheckedFiles: string };
  flakyTests: string[];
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
    ran: number;
  };
  budget: { timeMs: number; usedMs: number; aiCalls: number; skipped: number };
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

/** Phase 1 has no kill tests yet, so every gap is suspected and not attempted. */
export function gapsOf(results: MutantResult[]): Gap[] {
  return results
    .filter((r) => r.status === "Survived" || r.status === "NoCoverage")
    .map((r) => ({
      mutantId: r.mutant.id,
      kind: "suspected",
      reason: "not-attempted",
      changes: changes(r.mutant),
    }));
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

export function terminalSummary(report: Report): string {
  const t = report.totals;
  const scored = t.Killed + t.Timeout + t.Survived + t.NoCoverage;
  const lines: string[] = [];
  if (scored === 0) {
    lines.push("Mutagate: nothing mutable changed.");
  } else {
    lines.push(
      `Mutagate: ${String(t.Killed + t.Timeout)} of ${String(scored)} planted bugs caught on the lines this change touched.`,
    );
  }
  const gaps = report.results.filter((r) => r.status === "Survived" || r.status === "NoCoverage");
  if (gaps.length > 0) {
    lines.push(
      "",
      `${String(gaps.length)} suspected gap${gaps.length === 1 ? "" : "s"} (every test still passed):`,
    );
    for (const r of gaps) {
      const m = r.mutant;
      lines.push(
        `  ${m.file}:${String(m.location.start.line)}:${String(m.location.start.column + 1)}  ${changes(m)}${r.status === "NoCoverage" ? " (no test ran this code)" : ""}${m.source === "ai" ? ` [AI: ${m.mutatorName.slice(3)}]` : ""}`,
      );
    }
  }
  const other = (["CompileError", "RuntimeError", "Ignored"] as const)
    .filter((s) => t[s] > 0)
    .map((s) => `${String(t[s])} ${s}`);
  if (other.length) lines.push("", `Not scored: ${other.join(", ")}.`);
  for (const u of report.uncollectedTests)
    lines.push("", `Test file that never runs: ${u.file}. ${u.reason}`);
  for (const u of report.uncheckedFiles) {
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
  lines.push("Generated tests are not written yet in this version: gaps are reported, not proven.");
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
