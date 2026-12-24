/**
 * Stage 3a, rule operators (plan section 6.3). Deterministic, no model: the floor that
 * always runs. Mutants come only from syntax nodes, only on changed mutable lines, never
 * inside excluded ranges (imports, types, arid calls), and never inside string or
 * template text, because operators only match code nodes. At most one mutant per
 * operator per node.
 */
import type { CallExpression, Node, OptionalCallExpression } from "@babel/types";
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
  | "OptionalChain"
  // v2 (plan section 6.3, after StrykerJS's supported mutators)
  | "MethodSwap"
  | "MethodRemoval"
  | "Regex"
  | "StringLiteral"
  | "ArrayDeclaration"
  | "AssignmentSwap"
  | "UpdateSwap";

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
const METHOD_SWAP: Record<string, string> = {
  startsWith: "endsWith",
  endsWith: "startsWith",
  toUpperCase: "toLowerCase",
  toLowerCase: "toUpperCase",
  toLocaleUpperCase: "toLocaleLowerCase",
  toLocaleLowerCase: "toLocaleUpperCase",
  trimStart: "trimEnd",
  trimEnd: "trimStart",
  some: "every",
  every: "some",
};
const MATH_SWAP: Record<string, string> = { min: "max", max: "min" };
/** Calls whose result has the receiver's type, so dropping them still runs. */
const METHOD_REMOVE = new Set([
  "trim",
  "trimStart",
  "trimEnd",
  "replace",
  "replaceAll",
  "slice",
  "substring",
  "substr",
  "sort",
  "reverse",
  "filter",
  "toLowerCase",
  "toUpperCase",
]);
const ASSIGN_SWAP: Record<string, string> = {
  "+=": "-=",
  "-=": "+=",
  "*=": "/=",
  "/=": "*=",
  "&&=": "||=",
  "||=": "&&=",
  "??=": "&&=",
};

/** Regex pattern edits, each kept only if the result still compiles with the same flags. */
export function regexEdits(pattern: string, flags: string): { kind: string; pattern: string }[] {
  const out: { kind: string; pattern: string }[] = [];
  const ok = (p: string): boolean => {
    try {
      new RegExp(p, flags);
      return true;
    } catch {
      return false;
    }
  };
  // Positions of unescaped characters outside character classes.
  const free: number[] = [];
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (inClass) {
      if (c === "]") inClass = false;
      continue;
    }
    if (c === "[") inClass = true;
    else free.push(i);
  }
  const at = (i: number): string => pattern[i] ?? "";
  if (free[0] === 0 && at(0) === "^") out.push({ kind: "anchor-start", pattern: pattern.slice(1) });
  const last = free[free.length - 1];
  if (last === pattern.length - 1 && at(last) === "$")
    out.push({ kind: "anchor-end", pattern: pattern.slice(0, -1) });
  const plus = free.find((i) => at(i) === "+" && i > 0);
  if (plus !== undefined)
    out.push({ kind: "quantifier", pattern: pattern.slice(0, plus) + pattern.slice(plus + 1) });
  const cls = /\\[dswDSW]/.exec(pattern.replace(/\\\\/g, "__"));
  if (cls) {
    const ch = pattern[cls.index + 1] ?? "";
    const flip = ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase();
    out.push({
      kind: "class",
      pattern: pattern.slice(0, cls.index + 1) + flip + pattern.slice(cls.index + 2),
    });
  }
  return out.filter((e) => ok(e.pattern));
}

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

/**
 * The step of a `for` loop (`i++`, `i -= 1`). Turning it around makes the loop run until the
 * timeout, which costs the longest run and tells nothing (seen on Mutagate's own PR #20).
 */
function isLoopStep(n: Node, parent: Node | null): boolean {
  return parent?.type === "ForStatement" && parent.update === n;
}

/** `[a, b]` given as the dependency list of `useEffect`, `useMemo` and the other `use*` hooks. */
function isHookDeps(n: Node, parent: Node | null): boolean {
  if (parent?.type !== "CallExpression" || parent.arguments[1] !== n) return false;
  const c = parent.callee;
  const name =
    c.type === "Identifier"
      ? c.name
      : c.type === "MemberExpression" && !c.computed && c.property.type === "Identifier"
        ? c.property.name
        : "";
  return /^use[A-Z]/.test(name);
}

/** Nodes that hold a list of statements, so one can be deleted without another taking its place. */
const STATEMENT_LISTS = new Set(["Program", "BlockStatement", "StaticBlock", "SwitchCase"]);

const EQUALITY = new Set(["==", "===", "!=", "!=="]);
/** Methods whose first argument is a pattern the string is matched against. */
const MATCH_METHODS = new Set([
  "includes",
  "startsWith",
  "endsWith",
  "indexOf",
  "lastIndexOf",
  "split",
  "replace",
  "replaceAll",
  "match",
  "matchAll",
  "search",
]);

/**
 * Whether emptying this string changes what the code decides: it is compared with an
 * equality operator, it is a `case` label, or it is the pattern given to a string-matching
 * method. Display text, labels, keys, messages and versions are left alone: on the Phase 5b
 * measurement, emptying them gave only noise (19 of 19 new mutants on agent-era/devteam#12).
 */
function stringCarriesBehavior(n: Node, parent: Node): boolean {
  switch (parent.type) {
    case "BinaryExpression":
      return EQUALITY.has(parent.operator);
    case "SwitchCase":
      return parent.test === n;
    case "CallExpression":
    case "OptionalCallExpression": {
      const c = parent.callee;
      return (
        parent.arguments[0] === n &&
        (c.type === "MemberExpression" || c.type === "OptionalMemberExpression") &&
        !c.computed &&
        c.property.type === "Identifier" &&
        MATCH_METHODS.has(c.property.name)
      );
    }
    default:
      return false;
  }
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
  const ids = new Set<string>();
  // Parents, for filters that look two levels up (a string inside a JSX attribute).
  const parents = new Map<Node, Node | null>();
  walk(target.ast.program, (n, parent) => {
    parents.set(n, parent);
    return true;
  });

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
    kind = "",
  ): void => {
    const key = `${String(node.start)}:${String(node.end)}:${op}:${kind}`;
    if (seen.has(key) || !allowed(start, end)) return;
    const original = code.slice(start, end);
    if (original === replacement) return;
    const id = mutantId(target.path, start, end, replacement);
    // Two operators can arrive at the same edit (ReturnValue and a dropped negation).
    if (ids.has(id)) return;
    seen.add(key);
    ids.add(id);
    out.push({
      id,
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

  /**
   * The text of `n` with the parentheses written around it. Babel leaves them out of a node's
   * range, and an edit that keeps only the operand needs them: `(a || b).trim() + c` must
   * become `(a || b) + c`, not `a || b + c`. `from` and `to` bound the search, so that
   * parentheses belonging to the surrounding code are not taken.
   */
  const textWithParens = (n: Node, from: number, to: number): string => {
    const start = n.start ?? from;
    const end = n.end ?? to;
    // Comments are tokens too, so look at the source character, not at the token's value.
    const open = toks.find((t) => t.start >= from && t.end <= start && code[t.start] === "(");
    const close = toks.findLast((t) => t.start >= end && t.end <= to && code[t.start] === ")");
    return code.slice(open?.start ?? start, close?.end ?? end);
  };

  /**
   * What to leave where a whole statement was. Deleting the body of `if (ok) foo();` would make
   * the next statement the body, so it becomes `{}` (TypeScript rejects `if (ok) ;`). In a list
   * nothing is left, unless the next line starts with a character that would continue the line
   * before: without the `;`, `a = b`, `foo();`, `(c).d()` would become the call `b(c).d()`.
   */
  const emptyStatement = (n: Node, parent: Node | null): string => {
    if (!parent || !STATEMENT_LISTS.has(parent.type)) return "{}";
    const next = toks.find((t) => t.start >= (n.end ?? 0) && !/^\/[/*]/.test(code.slice(t.start)));
    return next && /[([`+\-/<]/.test(code[next.start] ?? "") ? ";" : "";
  };

  /** MethodSwap and MethodRemoval on `x.m(...)` and `x?.m(...)`. */
  const methodOps = (n: CallExpression | OptionalCallExpression, parent: Node | null): void => {
    const callee = n.callee;
    if (
      (callee.type !== "MemberExpression" && callee.type !== "OptionalMemberExpression") ||
      callee.computed ||
      callee.property.type !== "Identifier" ||
      callee.property.start == null ||
      callee.property.end == null
    )
      return;
    const name = callee.property.name;
    const onMath = callee.object.type === "Identifier" && callee.object.name === "Math";
    const swap = onMath ? MATH_SWAP[name] : METHOD_SWAP[name];
    if (swap) add(n, "MethodSwap", callee.property.start, callee.property.end, swap);
    // A call that is a whole statement is RemoveStatement's; dropping it here would
    // leave a bare expression that does nothing.
    const statement =
      parent?.type === "ExpressionStatement" ||
      (parent?.type === "AwaitExpression" && parents.get(parent)?.type === "ExpressionStatement");
    if (!onMath && METHOD_REMOVE.has(name) && !statement && n.start != null && n.end != null)
      add(
        n,
        "MethodRemoval",
        n.start,
        n.end,
        textWithParens(callee.object, n.start, callee.property.start),
      );
  };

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
        else if (arg.type === "UnaryExpression" && arg.operator === "!")
          repl = textWithParens(arg.argument, arg.start, arg.end);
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
          add(n, "RemoveStatement", n.start, n.end, emptyStatement(n, parent));
        }
        break;
      }
      case "NumericLiteral":
        if (parent && (parent.type === "BinaryExpression" || parent.type === "AssignmentPattern")) {
          add(n, "NumericOffByOne", n.start, n.end, String(n.value + 1));
        }
        break;
      case "AwaitExpression":
        // A whole statement needs no parentheses, and starting it with one would, in code
        // without semicolons, turn the line before it into a call.
        add(
          n,
          "RemoveAwait",
          n.start,
          n.end,
          parent?.type === "ExpressionStatement"
            ? text(n.argument)
            : textWithParens(n.argument, n.start, n.end),
        );
        break;
      case "OptionalMemberExpression":
      case "OptionalCallExpression": {
        if (n.type === "OptionalCallExpression") methodOps(n, parent);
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
      case "CallExpression":
        methodOps(n, parent);
        break;
      case "RegExpLiteral": {
        for (const e of regexEdits(n.pattern, n.flags))
          add(n, "Regex", n.start, n.end, `/${e.pattern}/${n.flags}`, e.kind);
        break;
      }
      case "StringLiteral": {
        if (!parent || !stringCarriesBehavior(n, parent)) break;
        const q = code[n.start] === "'" ? "'" : '"';
        add(n, "StringLiteral", n.start, n.end, n.value === "" ? `${q}mutagate${q}` : `${q}${q}`);
        break;
      }
      case "ArrayExpression":
        // ReturnValue already empties a returned array; a React hook's dependency list is
        // rarely observable by a test (Phase 5b measurement).
        if (n.elements.length > 0 && parent?.type !== "ReturnStatement" && !isHookDeps(n, parent))
          add(n, "ArrayDeclaration", n.start, n.end, "[]");
        break;
      case "AssignmentExpression": {
        if (isLoopStep(n, parent)) break;
        const swap = ASSIGN_SWAP[n.operator];
        const tok = swap ? operatorToken(n.left, n.right, n.operator) : undefined;
        if (tok && swap) add(n, "AssignmentSwap", tok.start, tok.end, swap);
        break;
      }
      case "UpdateExpression": {
        if (isLoopStep(n, parent)) break;
        const tok = toks.find(
          (t) =>
            (t.value === "++" || t.value === "--") &&
            t.start >= (n.start ?? 0) &&
            t.end <= (n.end ?? 0),
        );
        if (tok) add(n, "UpdateSwap", tok.start, tok.end, tok.value === "++" ? "--" : "++");
        break;
      }
      case "UnaryExpression":
        // `!x` to `x`, keeping any parentheses: v1 left `if (!x)` with no mutant at all.
        if (n.operator === "!")
          add(n, "NegateConditional", n.start, n.end, code.slice(n.start + 1, n.end));
        break;
      default:
        break;
    }
    return true;
  });
  return out.sort((a, b) => a.start - b.start || a.mutatorName.localeCompare(b.mutatorName));
}
