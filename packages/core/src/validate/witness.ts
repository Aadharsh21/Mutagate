/**
 * Validator step 6, AI mutants only (plan 7.3): the witness check. The model names one call
 * where the original and its mutant return different results; Mutagate runs that call on
 * both versions and drops the mutant when the results match. "No equivalent survivors"
 * then rests on a test run, not on the model's word (design rule 1).
 *
 * A witness may only call the file's exported functions with literal arguments, then read
 * or compare the result (see lintWitness), checked on its syntax tree before anything runs. It runs through the
 * repository's own test runner, in a generated test file, so TypeScript, module style and
 * path aliases behave exactly as in the repository's tests. Each witness's outcome is
 * printed with `util.inspect` (sorted keys) or as the error it throws.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseExpression } from "@babel/parser";
import type { Node } from "@babel/types";
import { runTests, type Baseline } from "../execute/executor.js";
import type { RunnerKind } from "../execute/runners.js";
import type { WorkDir } from "../execute/workdir.js";
import { planTest } from "../killtest/generate.js";
import { exportsOf, reachability } from "../killtest/reachability.js";
import { applyMutant, type Mutant } from "../mutants/types.js";
import type { Target } from "../target/targeter.js";

export type WitnessVerdict = "differs" | "no-witness-difference" | "bad-witness" | "unwitnessed";

const GLOBALS = new Set(["undefined", "NaN", "Infinity"]);
/** Pure helpers a witness may call to make a result comparable: `JSON.stringify(f(x))`. */
const HELPERS = new Map([
  ["JSON", new Set(["stringify"])],
  ["Object", new Set(["keys", "values", "entries"])],
  ["Array", new Set(["isArray"])],
  ["Number", new Set(["isNaN", "isFinite"])],
  [
    "Math",
    new Set(["abs", "ceil", "floor", "max", "min", "pow", "round", "sign", "sqrt", "trunc"]),
  ],
]);
/**
 * Property names that reach the Function constructor or rewrite prototypes:
 * `f(1).constructor.constructor("code").call()` would run any code at all.
 */
const FORBIDDEN_KEYS = new Set([
  "constructor",
  "prototype",
  "__proto__",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
]);
const LITERALS = new Set([
  "StringLiteral",
  "NumericLiteral",
  "BooleanLiteral",
  "NullLiteral",
  "BigIntLiteral",
]);

/**
 * True when `expr` is a safe witness: it calls at least one of `names`, and otherwise uses
 * only literals, arrays, objects, operators, `await`, property reads and method calls on
 * values it made, a few pure helpers (`JSON.stringify`), and inline arrow functions with
 * expression bodies. It can name no global, module or variable of its own, so it cannot
 * reach the environment, the clock, the file system or the network, and it can never read
 * a property that leads to the Function constructor.
 */
export function lintWitness(expr: string, names: ReadonlySet<string>): boolean {
  if (expr.length === 0 || expr.length > 400) return false;
  let ast: Node;
  try {
    ast = parseExpression(expr, { sourceType: "module", plugins: [] });
  } catch {
    return false;
  }
  let callsExport = false;
  const safeKey = (n: Node, computed: boolean): boolean =>
    computed
      ? n.type === "NumericLiteral" || (n.type === "StringLiteral" && !FORBIDDEN_KEYS.has(n.value))
      : n.type === "Identifier" && !FORBIDDEN_KEYS.has(n.name);
  const ok = (n: Node, params: ReadonlySet<string>): boolean => {
    if (LITERALS.has(n.type)) return true;
    switch (n.type) {
      case "TemplateLiteral":
        return n.expressions.length === 0;
      case "Identifier":
        // An export may be read as a value too: `f(x) === LIMIT`.
        return GLOBALS.has(n.name) || params.has(n.name) || names.has(n.name);
      case "UnaryExpression":
        return ["-", "+", "!", "typeof"].includes(n.operator) && ok(n.argument, params);
      case "ArrayExpression":
        return n.elements.every((e) => e !== null && e.type !== "SpreadElement" && ok(e, params));
      case "ObjectExpression":
        return n.properties.every(
          (p) =>
            p.type === "ObjectProperty" &&
            !p.computed &&
            (p.key.type === "Identifier" || p.key.type === "StringLiteral") &&
            !FORBIDDEN_KEYS.has(p.key.type === "Identifier" ? p.key.name : p.key.value) &&
            ok(p.value as Node, params),
        );
      case "AwaitExpression":
        return ok(n.argument, params);
      case "CallExpression":
      case "NewExpression": {
        const c = n.callee;
        const exported =
          (c.type === "Identifier" && names.has(c.name)) ||
          (n.type === "CallExpression" &&
            c.type === "MemberExpression" &&
            !c.computed &&
            c.object.type === "Identifier" &&
            names.has(c.object.name) &&
            safeKey(c.property, false));
        const helper =
          n.type === "CallExpression" &&
          c.type === "MemberExpression" &&
          !c.computed &&
          c.object.type === "Identifier" &&
          c.property.type === "Identifier" &&
          (HELPERS.get(c.object.name)?.has(c.property.name) ?? false);
        // A method of a value the witness made: f(1).join(","), xs.map((x) => x.id).
        const onValue =
          n.type === "CallExpression" &&
          c.type === "MemberExpression" &&
          safeKey(c.property, c.computed) &&
          ok(c.object, params);
        // An arrow called on the spot: ((v) => { f(v); return v; })([3, 1, 2]).
        const immediate =
          n.type === "CallExpression" && c.type === "ArrowFunctionExpression" && ok(c, params);
        if (exported) callsExport = true;
        return (
          (exported || helper || onValue || immediate) &&
          n.arguments.every((a) => a.type !== "SpreadElement" && ok(a as Node, params))
        );
      }
      case "ArrowFunctionExpression": {
        if (!n.params.every((p) => p.type === "Identifier")) return false;
        const inner = new Set([...params, ...n.params.map((p) => (p as { name: string }).name)]);
        return n.body.type === "BlockStatement" ? block(n.body.body, inner) : ok(n.body, inner);
      }
      case "MemberExpression":
        return safeKey(n.property, n.computed) && ok(n.object, params);
      case "BinaryExpression":
        return n.left.type !== "PrivateName" && ok(n.left, params) && ok(n.right, params);
      case "LogicalExpression":
        return ok(n.left, params) && ok(n.right, params);
      case "ConditionalExpression":
        return ok(n.test, params) && ok(n.consequent, params) && ok(n.alternate, params);
      default:
        return false;
    }
  };
  /**
   * A block body: only `const` names given safe values, expression statements, `return`,
   * and try/catch around the same. No loops, no assignment to outer names. Models wrap a
   * call in try/catch or keep an input to show it was changed (eval run 47323367945).
   */
  function block(body: Node[], outer: ReadonlySet<string>): boolean {
    const names = new Set(outer);
    return body.every((st) => {
      switch (st.type) {
        case "ExpressionStatement":
          return ok(st.expression, names);
        case "ReturnStatement":
          return st.argument === null || st.argument === undefined || ok(st.argument, names);
        case "VariableDeclaration":
          return (
            st.kind === "const" &&
            st.declarations.every((d) => {
              if (d.id.type !== "Identifier" || !d.init || !ok(d.init, names)) return false;
              names.add(d.id.name);
              return true;
            })
          );
        case "TryStatement": {
          if (st.finalizer) return false;
          const inCatch = new Set(names);
          if (st.handler?.param) {
            if (st.handler.param.type !== "Identifier") return false;
            inCatch.add(st.handler.param.name);
          }
          return (
            block(st.block.body, names) && (!st.handler || block(st.handler.body.body, inCatch))
          );
        }
        default:
          return false;
      }
    });
  }
  // Anything not listed in ok() (this, globalThis.x, process.env, import.meta) is refused.
  return ok(ast, new Set()) && callsExport;
}

function witnessFile(
  runner: Exclude<RunnerKind, "command">,
  importLine: string,
  marker: string,
  witnesses: string[],
): string {
  const head = runner === "vitest" ? 'import { test } from "vitest";\n' : "";
  // The newline before ")" ends a trailing // comment the model may add (eval, 2026-12-03:
  // one such comment broke the file and every other witness in it).
  const fns = witnesses.map((w) => `  async () => (\n${w}\n  ),`).join("\n");
  return `${head}${importLine}
// Generated by Mutagate's witness check. Never committed.
const fs = process.getBuiltinModule("node:fs");
const util = process.getBuiltinModule("node:util");
const witnesses = [
${fns}
];
test("mutagate witness", async () => {
  const out = [];
  for (const w of witnesses) {
    try {
      out.push(util.inspect(await w(), { depth: 8, sorted: true, breakLength: Infinity }));
    } catch (e) {
      out.push("throws " + String(e && e.name) + ": " + String(e && e.message));
    }
  }
  fs.writeFileSync(${JSON.stringify(marker)}, JSON.stringify(out));
});
`;
}

function tail(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /error|fail|cannot|not /i.test(l));
  return (lines.slice(0, 2).join(" | ") || "no output").slice(0, 200);
}

/** Names a witness may call: the file's named exports, and "subject" for its default export. */
export function callableNames(target: Target): string[] {
  return exportsOf(target).map((e) => (e === "default" ? "subject" : e));
}

export type WitnessOptions = {
  root: string;
  work: WorkDir;
  runner: Exclude<RunnerKind, "command">;
  base: Baseline;
  targets: Target[];
  sources: Map<string, string>;
  /** Filled with a short reason for each bad witness, by mutant id, for the report. */
  notes?: Map<string, string>;
};

/** Verdict for each AI mutant, by id. Mutants without a witness field are unwitnessed. */
export async function witnessCheck(
  mutants: Mutant[],
  opts: WitnessOptions,
): Promise<Map<string, WitnessVerdict>> {
  const verdicts = new Map<string, WitnessVerdict>();
  const byFile = new Map<string, Mutant[]>();
  for (const m of mutants) {
    const target = opts.targets.find((t) => t.path === m.file);
    if (m.witness === undefined || !target || !reachability(target, m.start).reachable) {
      verdicts.set(m.id, "unwitnessed");
      continue;
    }
    byFile.set(m.file, [...(byFile.get(m.file) ?? []), m]);
  }
  let runId = 9000;
  for (const [file, list] of byFile) {
    const target = opts.targets.find((t) => t.path === file);
    const source = opts.sources.get(file);
    if (!target || source === undefined) continue;
    const exported = exportsOf(target);
    const plan = planTest(opts.root, target, opts.runner, exported);
    const names = new Set(callableNames(target));
    const checked = list.filter((m) => {
      const good = lintWitness(m.witness ?? "", names);
      if (!good) {
        verdicts.set(m.id, "bad-witness");
        opts.notes?.set(m.id, "refused by the witness rules");
      }
      return good;
    });
    if (checked.length === 0) continue;
    let name = "";
    for (let n = 0; ; n++) {
      name = `${plan.dir}/mutagate-witness-${String(n)}${plan.suffix}`;
      if (!existsSync(join(opts.work.path, name))) break;
    }
    const abs = join(opts.work.path, name);
    const marker = join(opts.work.tmp, `witness-${String(runId)}.json`);
    let lastRun = "";
    const run = async (): Promise<string[] | null> => {
      rmSync(marker, { force: true });
      // A witness calls the repository's own code, which may write files; undo that.
      const {
        value: { run: r, outcome },
      } = await opts.work.guarded([name, file], () =>
        runTests(opts.work, opts.runner, runId++, {
          only: name,
          bail: false,
          timeoutMs: Math.max(3 * opts.base.durationMs + 5000, 15000),
        }),
      );
      lastRun = r.timedOut
        ? "timed out"
        : outcome.reported && outcome.total === 0
          ? `${opts.runner} does not collect ${name}`
          : `exit ${String(r.exitCode)}: ${tail([...outcome.messages, r.stdout, r.stderr].join("\n"))}`;
      if (r.timedOut) return null;
      try {
        return JSON.parse(readFileSync(marker, "utf8")) as string[];
      } catch {
        return null;
      }
    };
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(
      abs,
      witnessFile(
        opts.runner,
        plan.importLine,
        marker,
        checked.map((m) => m.witness ?? ""),
      ),
    );
    try {
      const original = await run();
      for (const [i, m] of checked.entries()) {
        if (!original) {
          verdicts.set(m.id, "bad-witness");
          opts.notes?.set(m.id, `did not run on the original code (${lastRun})`);
          continue;
        }
        const mutated = await opts.work.withFile(file, source, applyMutant(source, m), run);
        // A mutant that crashes the witness run (null) changes behavior, so it is kept.
        verdicts.set(
          m.id,
          mutated === null || mutated[i] !== original[i] ? "differs" : "no-witness-difference",
        );
      }
    } finally {
      rmSync(abs, { force: true });
    }
  }
  return verdicts;
}
