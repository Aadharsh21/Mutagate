/**
 * Finds changed lines whose logic the pull request did not change: the hunk differs from
 * the old side only by whitespace, comments, or a consistent rename of identifiers.
 *
 * Phase 0 found 84 survivors on such lines (plan section 1, Phase 1 lessons). Mutating
 * them tests code the author never touched, so they are skipped with a reason.
 *
 * A rename counts only when it is one-to-one across the whole file, every old name is gone
 * from the new file, and every new name was absent from the old file. That keeps swaps
 * (`x - y` to `y - x`) and switches to another existing variable as real changes.
 */
import { parse } from "@babel/parser";
import type { Hunk } from "../diff/parse.js";
import { plugins } from "./targeter.js";

/** `value` is the token's source text, so regexes, numbers and strings compare exactly. */
type Tok = { line: number; label: string; value: string };

function tokens(path: string, code: string): Tok[] | null {
  let ast;
  try {
    ast = parse(code, {
      sourceType: "unambiguous",
      plugins: plugins(path),
      tokens: true,
      errorRecovery: false,
    });
  } catch {
    return null;
  }
  const out: Tok[] = [];
  for (const t of ast.tokens ?? []) {
    const tok = t as {
      type: unknown;
      start: number;
      end: number;
      loc: { start: { line: number } };
    };
    if (tok.type === "CommentLine" || tok.type === "CommentBlock") continue;
    const label =
      typeof tok.type === "object" && tok.type !== null
        ? String((tok.type as { label?: string }).label)
        : String(tok.type);
    if (label === "eof") continue;
    out.push({ line: tok.loc.start.line, label, value: code.slice(tok.start, tok.end) });
  }
  return out;
}

/** Tokens of a hunk, minus trailing commas, which formatters add and remove freely. */
function within(toks: Tok[], start: number, count: number): Tok[] {
  const inHunk = toks.filter((t) => t.line >= start && t.line < start + count);
  return inHunk.filter((t, i) => !(t.label === "," && /^[)\]}]$/.test(inHunk[i + 1]?.label ?? "")));
}

const isName = (t: Tok): boolean => t.label === "name";

/** New-side line numbers (1-based) whose logic is unchanged. */
export function unchangedLogicLines(
  path: string,
  oldCode: string,
  newCode: string,
  hunks: Hunk[],
): Set<number> {
  const result = new Set<number>();
  const oldToks = tokens(path, oldCode);
  const newToks = tokens(path, newCode);
  if (!oldToks || !newToks) return result;
  const oldNames = new Set(oldToks.filter(isName).map((t) => t.value));
  const newNames = new Set(newToks.filter(isName).map((t) => t.value));
  const forward = new Map<string, string>();
  const backward = new Map<string, string>();

  for (const h of hunks) {
    if (h.oldCount === 0 || h.newCount === 0) continue;
    const a = within(oldToks, h.oldStart, h.oldCount);
    const b = within(newToks, h.newStart, h.newCount);
    if (a.length !== b.length) continue;
    const pairs = new Map<string, string>();
    let same = true;
    for (let i = 0; i < a.length && same; i++) {
      const x = a[i];
      const y = b[i];
      if (!x || !y || x.label !== y.label) same = false;
      else if (!isName(x)) same = x.value === y.value;
      else if (x.value !== y.value) {
        const prev = pairs.get(x.value);
        if (prev !== undefined && prev !== y.value) same = false;
        else pairs.set(x.value, y.value);
      }
    }
    if (!same) continue;
    const consistent = [...pairs].every(
      ([o, n]) =>
        !newNames.has(o) &&
        !oldNames.has(n) &&
        (forward.get(o) ?? n) === n &&
        (backward.get(n) ?? o) === o,
    );
    const values = [...pairs.values()];
    if (!consistent || new Set(values).size !== values.length) continue;
    for (const [o, n] of pairs) {
      forward.set(o, n);
      backward.set(n, o);
    }
    for (let line = h.newStart; line < h.newStart + h.newCount; line++) result.add(line);
  }
  return result;
}
