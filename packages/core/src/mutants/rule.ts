/**
 * Stage 3a, rule operators (plan section 6.3). Deterministic, no model: the floor that
 * always runs. Mutants come only from syntax nodes, only on changed mutable lines, never
 * inside excluded ranges (imports, types, arid calls), and never inside string or
 * template text, because operators only match code nodes. At most one mutant per
 * operator per node.
 */
import type { Node } from "@babel/types";
import type { Target } from "../target/targeter.js";
import { walk } from "../target/walk.js";
import { mutantId, type Mutant } from "./types.js";

export type OperatorName =
  | "ConditionalBoundary"
  | "NegateConditional"
  | "ArithmeticSwap"
  | "LogicalSwap"
  | "BooleanLiteral"
  | "ReturnValue"
  | "RemoveStatement"
  | "NumericOffByOne"
  | "RemoveAwait"
  | "OptionalChain";

const BOUNDARY: Record<string, string> = { "<": "<=", "<=": "<", ">": ">=", ">=": ">" };
const NEGATE: Record<string, string> = {
  "==": "!=",
  "!=": "==",
  "===": "!==",
  "!==": "===",
  "<": ">=",
  "<=": ">",
  ">": "<=",
  ">=": "<",
};
const ARITH: Record<string, string> = { "+": "-", "-": "+", "*": "/", "/": "*", "%": "*" };
const LOGICAL: Record<string, string> = { "&&": "||", "||": "&&" };

type Tok = { start: number; end: number; value: string; line: number; column: number };

function tokenIndex(target: Target): Tok[] {
  const out: Tok[] = [];
  for (const t of target.ast.tokens ?? []) {
    const tok = t as {
      start: number;
      end: number;
      value?: unknown;
      loc: { start: { line: number; column: number } };
    };
    out.push({
      start: tok.start,
      end: tok.end,
      value: typeof tok.value === "string" ? tok.value : target.code.slice(tok.start, tok.end),
      line: tok.loc.start.line,
      column: tok.loc.start.column,
    });
  }
  return out;
}

/** Line and column of an offset. Lines start at 1, columns at 0 (Babel's convention). */
export function positionOf(code: string, offset: number): { line: number; column: number } {
  let line = 1;
  let lineStart = 0;
  for (let i = code.indexOf("\n"); i !== -1 && i < offset; i = code.indexOf("\n", i + 1)) {
    line++;
    lineStart = i + 1;
  }
  return { line, column: offset - lineStart };
}

export function ruleMutants(target: Target): Mutant[] {
  const { code } = target;
  const mutable = new Set(target.mutableLines);
  const noCode = new Set(
    target.skippedLines.filter((s) => s.reason === "no-code").map((s) => s.line),
  );
  const toks = tokenIndex(target);
  const out: Mutant[] = [];
  const seen = new Set<string>();

  const allowed = (start: number, end: number): boolean => {
    if (target.excluded.some((r) => start < r.end && end > r.start)) return false;
    const a = positionOf(code, start).line;
    const b = positionOf(code, Math.max(start, end - 1)).line;
    let anyMutable = false;
    for (let l = a; l <= b; l++) {
      if (mutable.has(l)) anyMutable = true;
      else if (!noCode.has(l)) return false;
    }
    return anyMutable;
  };

  const add = (
    node: Node,
    op: OperatorName,
    start: number,
    end: number,
    replacement: string,
  ): void => {
    const key = `${String(node.start)}:${String(node.end)}:${op}`;
    if (seen.has(key) || !allowed(start, end)) return;
    const original = code.slice(start, end);
    if (original === replacement) return;
    seen.add(key);
    out.push({
      id: mutantId(target.path, start, end, replacement),
      file: target.path,
      start,
      end,
      location: { start: positionOf(code, start), end: positionOf(code, end) },
      original,
      replacement,
      source: "rule",
      mutatorName: op,
    });
  };

  const operatorToken = (left: Node, right: Node, op: string): Tok | undefined =>
    toks.find(
      (t) =>
        t.value === op &&
        left.end != null &&
        right.start != null &&
        t.start >= left.end &&
        t.end <= right.start,
    );

  const text = (n: Node): string => code.slice(n.start ?? 0, n.end ?? 0);

  walk(target.ast.program, (n, parent) => {
    if (n.start == null || n.end == null) return true;
    switch (n.type) {
      case "BinaryExpression": {
        if (n.left.type === "PrivateName") break;
        const tok = operatorToken(n.left, n.right, n.operator);
        if (!tok) break;
        const b = BOUNDARY[n.operator];
        if (b) add(n, "ConditionalBoundary", tok.start, tok.end, b);
        const neg = NEGATE[n.operator];
        if (neg) add(n, "NegateConditional", tok.start, tok.end, neg);
        const ar = ARITH[n.operator];
        if (ar) add(n, "ArithmeticSwap", tok.start, tok.end, ar);
        break;
      }
      case "LogicalExpression": {
        const tok = operatorToken(n.left, n.right, n.operator);
        const swap = LOGICAL[n.operator];
        if (tok && swap) add(n, "LogicalSwap", tok.start, tok.end, swap);
        break;
      }
      case "IfStatement":
      case "WhileStatement":
      case "DoWhileStatement":
      case "ConditionalExpression": {
        const test = n.test;
        // Comparisons are already negated operator by operator above.
        if (
          test.start != null &&
          test.end != null &&
          !(test.type === "BinaryExpression" && NEGATE[test.operator]) &&
          !(test.type === "UnaryExpression" && test.operator === "!")
        ) {
          add(n, "NegateConditional", test.start, test.end, `!(${text(test)})`);
        }
        break;
      }
      case "BooleanLiteral":
        add(n, "BooleanLiteral", n.start, n.end, n.value ? "false" : "true");
        break;
      case "ReturnStatement": {
        const arg = n.argument;
        if (!arg || arg.start == null || arg.end == null || arg.type === "BooleanLiteral") break;
        let repl: string;
        if (arg.type === "NumericLiteral") repl = arg.value === 0 ? "1" : "0";
        else if (arg.type === "StringLiteral" || arg.type === "TemplateLiteral") repl = '""';
        else if (arg.type === "ArrayExpression") repl = "[]";
        else if (arg.type === "NullLiteral") repl = "undefined";
        else if (arg.type === "UnaryExpression" && arg.operator === "!") repl = text(arg.argument);
        else repl = "null";
        add(n, "ReturnValue", arg.start, arg.end, repl);
        break;
      }
      case "ExpressionStatement": {
        const e = n.expression.type === "AwaitExpression" ? n.expression.argument : n.expression;
        if (
          e.type === "CallExpression" ||
          e.type === "OptionalCallExpression" ||
          e.type === "AssignmentExpression" ||
          e.type === "UpdateExpression"
        ) {
          add(n, "RemoveStatement", n.start, n.end, "");
        }
        break;
      }
      case "NumericLiteral":
        if (parent && (parent.type === "BinaryExpression" || parent.type === "AssignmentPattern")) {
          add(n, "NumericOffByOne", n.start, n.end, String(n.value + 1));
        }
        break;
      case "AwaitExpression":
        if (n.argument.start != null && n.argument.end != null) {
          add(n, "RemoveAwait", n.start, n.end, text(n.argument));
        }
        break;
      case "OptionalMemberExpression":
      case "OptionalCallExpression": {
        if (!n.optional) break;
        const start = n.type === "OptionalMemberExpression" ? n.object.end : n.callee.end;
        const tok =
          start == null
            ? undefined
            : toks.find((t) => t.value === "?." && t.start >= start && t.end <= (n.end ?? 0));
        if (tok)
          add(
            n,
            "OptionalChain",
            tok.start,
            tok.end,
            n.type === "OptionalMemberExpression" && n.computed
              ? ""
              : n.type === "OptionalCallExpression"
                ? ""
                : ".",
          );
        break;
      }
      default:
        break;
    }
    return true;
  });
  return out.sort((a, b) => a.start - b.start || a.mutatorName.localeCompare(b.mutatorName));
}
