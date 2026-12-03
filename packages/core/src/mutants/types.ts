/**
 * Mutant shape shared by every source (plan section 5).
 *
 * Positions: `start`/`end` are offsets into the file's JavaScript string (UTF-16 code
 * units, what Babel and String.slice use) and are the only representation used to apply
 * an edit. `location` is line and column for people and reports: lines start at 1,
 * columns at 0 here, converted to 1-based only when written to the mutation-testing
 * report schema.
 */
import { createHash } from "node:crypto";

export type Position = { line: number; column: number };

export type Mutant = {
  id: string;
  file: string;
  start: number;
  end: number;
  location: { start: Position; end: Position };
  original: string;
  replacement: string;
  source: "rule" | "ai";
  mutatorName: string;
  /** AI only. Shown to users, never used for decisions. */
  rationale?: string;
  /** AI only: a call whose result the model says differs on this mutant (prompt v2). */
  witness?: string;
};

export function mutantId(file: string, start: number, end: number, replacement: string): string {
  return createHash("sha1")
    .update(`${file}\0${String(start)}\0${String(end)}\0${replacement}`)
    .digest("hex")
    .slice(0, 12);
}

/** Apply one mutant to pristine source. Never chain mutants (CLAUDE.md section 7). */
export function applyMutant(
  code: string,
  m: Pick<Mutant, "start" | "end" | "original" | "replacement">,
): string {
  const found = code.slice(m.start, m.end);
  if (found !== m.original) {
    throw new Error(
      `mutant does not match the source at ${String(m.start)}-${String(m.end)}: expected ${JSON.stringify(m.original)}, found ${JSON.stringify(found)}`,
    );
  }
  return code.slice(0, m.start) + m.replacement + code.slice(m.end);
}
