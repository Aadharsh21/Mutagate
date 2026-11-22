/**
 * What to send to the model: one unit per function that holds mutable changed lines, so
 * the model sees the whole function (plan 7.1: one call per changed function). Changed
 * lines outside any function get a small window of surrounding lines.
 */
import type { Target } from "../target/targeter.js";
import { walk } from "../target/walk.js";

export type AiUnit = {
  file: string;
  /** First and last line sent, 1-based, inclusive. */
  startLine: number;
  endLine: number;
  /** Mutable changed lines inside the unit. */
  lines: number[];
};

const FUNCTION_TYPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ClassMethod",
  "ClassPrivateMethod",
  "ObjectMethod",
]);
const MAX_LINES = 150;
const WINDOW = 5;

export function aiUnits(target: Target): AiUnit[] {
  const lineCount = target.code.split("\n").length;
  const fns: { start: number; end: number }[] = [];
  walk(target.ast.program, (n) => {
    if (FUNCTION_TYPES.has(n.type) && n.loc)
      fns.push({ start: n.loc.start.line, end: n.loc.end.line });
  });
  const byKey = new Map<string, AiUnit>();
  for (const line of target.mutableLines) {
    // Outermost function holding the line: a top-level function or a class method.
    const fn = fns
      .filter((f) => f.start <= line && line <= f.end)
      .sort((a, b) => a.start - b.start || b.end - a.end)[0];
    let start: number;
    let end: number;
    if (fn && fn.end - fn.start + 1 <= MAX_LINES) {
      start = fn.start;
      end = fn.end;
    } else {
      start = Math.max(1, line - WINDOW);
      end = Math.min(lineCount, line + WINDOW);
    }
    const key = fn && fn.end - fn.start + 1 <= MAX_LINES ? `f${String(start)}` : `w${String(line)}`;
    const unit = byKey.get(key) ?? { file: target.path, startLine: start, endLine: end, lines: [] };
    unit.lines.push(line);
    byKey.set(key, unit);
  }
  // Merge overlapping windows so a line is never sent twice.
  const units = [...byKey.values()].sort((a, b) => a.startLine - b.startLine);
  const out: AiUnit[] = [];
  for (const u of units) {
    const last = out.at(-1);
    if (last && u.startLine <= last.endLine) {
      last.endLine = Math.max(last.endLine, u.endLine);
      last.lines = [...new Set([...last.lines, ...u.lines])].sort((a, b) => a - b);
    } else out.push({ ...u, lines: [...u.lines].sort((a, b) => a - b) });
  }
  return out;
}
