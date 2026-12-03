/**
 * Stage 4, Validator, plan section 6.4, cheapest first. Every rejection is counted by
 * reason: a validator that silently drops everything would look like a perfect score
 * (CLAUDE.md section 7). Step 5 (type check) does not reject: a mutant that does not
 * type-check is returned in `compileErrors` and reported with status CompileError.
 */
import { parse } from "@babel/parser";
import { transformSync } from "esbuild";
import { applyMutant, type Mutant } from "../mutants/types.js";
import type { TypeChecker } from "./typecheck.js";

export type RejectReason =
  | "outside-changed-lines"
  | "touches-skipped-line"
  | "too-large"
  | "does-not-parse"
  | "equivalent-normalized"
  | "equivalent-minified"
  | "duplicate"
  /** Step 6, AI mutants: the witness call returned the same result on both versions. */
  | "no-witness-difference"
  /** Step 6: the witness was missing, unsafe, or could not run on the original. */
  | "bad-witness";

export type ValidationResult = {
  accepted: Mutant[];
  rejected: { mutant: Mutant; reason: RejectReason }[];
  counts: Record<RejectReason, number>;
  /** Passed steps 1 to 4 but adds a type error: never run, reported as CompileError. */
  compileErrors: { mutant: Mutant; message: string }[];
};

export type ValidatorOptions = {
  /** Changed lines per file, 1-based. */
  changedLines: Map<string, Set<number>>;
  /** Changed lines the Targeter skipped (logging, imports, type-only, renamed). */
  skippedLines?: Map<string, Set<number>>;
  /** Mutants accepted earlier (the rule round): an AI mutant equal to one is a duplicate. */
  prior?: Mutant[];
  /** Step 5; off when the repository has no usable tsconfig.json. */
  typecheck?: TypeChecker | undefined;
  /** Pristine source per file. */
  sources: Map<string, string>;
  maxLines?: number;
  maxChars?: number;
};

function loader(path: string): "ts" | "tsx" | "js" | "jsx" {
  if (/\.[cm]?tsx$/.test(path)) return "tsx";
  if (/\.[cm]?ts$/.test(path)) return "ts";
  if (/\.jsx$/.test(path)) return "jsx";
  return "js";
}

function plugins(path: string): ("typescript" | "jsx")[] {
  const l = loader(path);
  return l === "tsx" ? ["typescript", "jsx"] : l === "ts" ? ["typescript"] : ["jsx"];
}

/** Tokens without comments or whitespace, joined: the "normalized" text of step 3. */
function normalized(code: string, path: string): string | null {
  try {
    const ast = parse(code, { sourceType: "unambiguous", plugins: plugins(path), tokens: true });
    return (ast.tokens ?? [])
      .filter((t) => {
        const type = (t as { type: unknown }).type;
        return type !== "CommentLine" && type !== "CommentBlock";
      })
      .map((t) => code.slice((t as { start: number }).start, (t as { end: number }).end))
      .join(" ");
  } catch {
    return null;
  }
}

function minified(code: string, path: string): string | null {
  try {
    return transformSync(code, { loader: loader(path), minify: true }).code;
  } catch {
    return null;
  }
}

export function validate(mutants: Mutant[], opts: ValidatorOptions): ValidationResult {
  const maxLines = opts.maxLines ?? 3;
  const maxChars = opts.maxChars ?? 200;
  const counts: Record<RejectReason, number> = {
    "outside-changed-lines": 0,
    "touches-skipped-line": 0,
    "too-large": 0,
    "does-not-parse": 0,
    "equivalent-normalized": 0,
    "equivalent-minified": 0,
    duplicate: 0,
    "no-witness-difference": 0,
    "bad-witness": 0,
  };
  const accepted: Mutant[] = [];
  const compileErrors: ValidationResult["compileErrors"] = [];
  const rejected: ValidationResult["rejected"] = [];
  const reject = (mutant: Mutant, reason: RejectReason): void => {
    counts[reason]++;
    rejected.push({ mutant, reason });
  };
  const baseCache = new Map<string, { norm: string | null; min: string | null }>();
  const seen = new Set<string>();
  for (const p of opts.prior ?? []) {
    const src = opts.sources.get(p.file);
    const norm = src === undefined ? null : normalized(applyMutant(src, p), p.file);
    if (norm !== null) seen.add(`${p.file}\0${norm}`);
  }

  for (const m of mutants) {
    const source = opts.sources.get(m.file);
    const changed = opts.changedLines.get(m.file);
    if (source === undefined || changed === undefined) {
      reject(m, "outside-changed-lines");
      continue;
    }
    // Step 1: inside changed lines, and small.
    let inside = true;
    for (let l = m.location.start.line; l <= m.location.end.line; l++)
      if (!changed.has(l)) inside = false;
    if (!inside) {
      reject(m, "outside-changed-lines");
      continue;
    }
    const skipped = opts.skippedLines?.get(m.file);
    let touchesSkipped = false;
    for (let l = m.location.start.line; l <= m.location.end.line; l++)
      if (skipped?.has(l)) touchesSkipped = true;
    if (touchesSkipped) {
      reject(m, "touches-skipped-line");
      continue;
    }
    const lines = m.location.end.line - m.location.start.line + 1;
    if (lines > maxLines || m.original.length > maxChars || m.replacement.length > maxChars) {
      reject(m, "too-large");
      continue;
    }
    // Step 2: parses.
    const mutated = applyMutant(source, m);
    const mutNorm = normalized(mutated, m.file);
    if (mutNorm === null) {
      reject(m, "does-not-parse");
      continue;
    }
    // Step 3: normalized and minified comparison with the original.
    let base = baseCache.get(m.file);
    if (!base) {
      base = { norm: normalized(source, m.file), min: minified(source, m.file) };
      baseCache.set(m.file, base);
    }
    if (mutNorm === base.norm) {
      reject(m, "equivalent-normalized");
      continue;
    }
    const mutMin = minified(mutated, m.file);
    if (mutMin !== null && mutMin === base.min) {
      reject(m, "equivalent-minified");
      continue;
    }
    // Step 4: dedupe on the normalized mutated file, so two edits that produce the same
    // program are one mutant, whatever their ranges or sources.
    const key = `${m.file}\0${mutNorm}`;
    if (seen.has(key)) {
      reject(m, "duplicate");
      continue;
    }
    seen.add(key);
    // Step 5: type check, last because it is the slowest.
    if (opts.typecheck?.covers(m.file)) {
      const error = opts.typecheck.check(m.file, mutated);
      if (error !== null) {
        compileErrors.push({ mutant: m, message: error });
        continue;
      }
    }
    accepted.push(m);
  }
  return { accepted, rejected, counts, compileErrors };
}
