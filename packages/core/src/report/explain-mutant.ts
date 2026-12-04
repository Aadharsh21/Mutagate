/**
 * `mutagate explain <mutantId>`: everything the last report knows about one planted bug,
 * read from the report alone (nothing is re-run): where it is, what it changes, how the
 * tests did, and the proof behind any kill test.
 */
import type { Report } from "./report.js";
import { changes } from "./explain.js";

/** The report entry for `id` (a full id or a unique prefix of at least 4 characters). */
export function findMutant(
  report: Report,
  id: string,
): { ok: true; index: number } | { ok: false; why: string } {
  const want = id.trim().toLowerCase();
  if (!/^[0-9a-f]{4,12}$/.test(want))
    return { ok: false, why: `"${id}" is not a mutant id (4 to 12 hex characters).` };
  const hits = report.results
    .map((r, index) => ({ id: r.mutant.id, index }))
    .filter((r) => r.id.startsWith(want));
  if (hits.length === 1 && hits[0]) return { ok: true, index: hits[0].index };
  if (hits.length === 0)
    return {
      ok: false,
      why: `No mutant ${want} in the last report. Ids are listed in mutagate-report.json under results[].mutant.id.`,
    };
  return {
    ok: false,
    why: `${want} matches ${String(hits.length)} mutants (${hits.map((h) => h.id).join(", ")}). Give more characters.`,
  };
}

export function explainMutant(report: Report, index: number): string {
  const r = report.results[index];
  if (!r) return "";
  const m = r.mutant;
  // Columns are stored from 0; people (and the terminal summary) count from 1.
  const where = `${m.file}:${String(m.location.start.line)}:${String(m.location.start.column + 1)}`;
  const out = [
    `Mutant ${m.id} at ${where}`,
    `  Planted by: ${m.source === "ai" ? "a model" : "a rule"} (${m.mutatorName})`,
    `  Change:     ${m.original.trim()}  ->  ${m.replacement.trim()}`,
    `  Meaning:    ${changes(m)}`,
  ];
  if (m.rationale) out.push(`  Model's reason: ${m.rationale}`);
  if (m.witness) out.push(`  Witness:    ${m.witness}`);
  out.push(`  Result:     ${r.status}${r.detail ? ` (${r.detail})` : ""}`);
  if (r.killedBy?.length) out.push(`  Caught by:  ${r.killedBy.join("\n              ")}`);
  const gap = report.gaps.find((g) => g.mutantId === m.id);
  if (gap)
    out.push(
      gap.kind === "proven"
        ? `  Gap:        proven, by the new test ${gap.testFile ?? "?"}`
        : `  Gap:        suspected (${gap.reason ?? "?"}${gap.detail ? `: ${gap.detail}` : ""})`,
    );
  const kt = report.killTests.find((t) => t.mutantId === m.id);
  if (kt) {
    const p = kt.proof;
    out.push(
      `  Kill test:  ${kt.accepted ? "accepted" : `rejected (${kt.rejectReason ?? "?"})`}${kt.testFile ? `, ${kt.testFile}` : ""}`,
      `  Proof:      passed ${String(p.originalPasses)} of ${String(p.originalRuns)} runs on your code; ${p.failsOnMutant ? `failed on the mutant (${p.failureKind})` : "did not fail on the mutant"}${kt.confirmedKilled === undefined ? "" : `; ${kt.confirmedKilled ? "confirmed" : "not confirmed"} by re-running with all new tests`}`,
    );
    if (kt.pins) out.push(`  Pins:       ${kt.pins} (check that this is the behavior you want)`);
    if (kt.attempts.length) out.push(`  Rejected attempts: ${kt.attempts.join(", ")}`);
  }
  out.push(
    "",
    `To stop planting this mutant: mutagate ignore ${m.id} --reason "<why it does not matter>"`,
  );
  return out.join("\n");
}
