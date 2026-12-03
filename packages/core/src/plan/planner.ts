/**
 * Stage 5, Planner (plan section 6.5): order mutants so every line gets one mutant
 * before any line gets a second, then cut at the mutant cap. Inside a round, mutants in
 * functions with branching or a return come first, then rule mutants. Ties break by
 * file, position and operator, so the plan is the same on every run.
 */
import type { Node } from "@babel/types";
import type { Mutant } from "../mutants/types.js";
import type { Target } from "../target/targeter.js";
import { walk } from "../target/walk.js";

export type Plan = { run: Mutant[]; overCap: Mutant[] };

const FUNCTIONS = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ObjectMethod",
  "ClassMethod",
  "ClassPrivateMethod",
]);
const BRANCHING = new Set([
  "IfStatement",
  "ConditionalExpression",
  "ReturnStatement",
  "SwitchStatement",
  "LogicalExpression",
]);

/** Character ranges of functions that branch or return. */
export function branchingFunctions(target: Target): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  walk(target.ast.program, (fn) => {
    if (!FUNCTIONS.has(fn.type) || fn.start == null || fn.end == null) return true;
    const seen = { branches: false };
    walk(fn, (n: Node) => {
      if (n !== fn && FUNCTIONS.has(n.type)) return false;
      if (
        BRANCHING.has(n.type) ||
        (fn.type === "ArrowFunctionExpression" && n === fn.body && n.type !== "BlockStatement")
      )
        seen.branches = true;
      return !seen.branches;
    });
    if (seen.branches) out.push({ start: fn.start, end: fn.end });
    return true;
  });
  return out;
}

export function plan(mutants: Mutant[], targets: Target[], maxMutants: number): Plan {
  const branchy = new Map(targets.map((t) => [t.path, branchingFunctions(t)]));
  const score = (m: Mutant): number => {
    const inBranchy = (branchy.get(m.file) ?? []).some((r) => m.start >= r.start && m.end <= r.end);
    return 2 * (inBranchy ? 1 : 0) + (m.source === "rule" ? 1 : 0);
  };
  const order = (a: Mutant, b: Mutant): number =>
    score(b) - score(a) ||
    a.file.localeCompare(b.file) ||
    a.start - b.start ||
    a.mutatorName.localeCompare(b.mutatorName) ||
    a.replacement.localeCompare(b.replacement);

  const byLine = new Map<string, Mutant[]>();
  for (const m of mutants) {
    const key = `${m.file}:${String(m.location.start.line)}`;
    byLine.set(key, [...(byLine.get(key) ?? []), m]);
  }
  for (const list of byLine.values()) list.sort(order);
  const ordered: Mutant[] = [];
  for (let round = 0; ordered.length < mutants.length; round++) {
    const layer = [...byLine.values()]
      .map((l) => l[round])
      .filter((m): m is Mutant => m !== undefined);
    ordered.push(...layer.sort(order));
  }
  return { run: ordered.slice(0, maxMutants), overCap: ordered.slice(maxMutants) };
}
