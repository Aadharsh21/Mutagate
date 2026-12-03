import { describe, expect, it } from "vitest";
import { ruleMutants } from "../src/mutants/rule.js";
import { applyMutant } from "../src/mutants/types.js";
import { isFileSkip, targetFile } from "../src/target/targeter.js";

function mutants(code: string, lines?: { start: number; end: number }[], path = "src/a.ts") {
  const t = targetFile(path, code, lines ?? [{ start: 1, end: code.split("\n").length }]);
  if (isFileSkip(t)) throw new Error(`skipped: ${t.reason}`);
  return ruleMutants(t).map((m) => ({
    op: m.mutatorName,
    line: m.location.start.line,
    from: m.original,
    to: m.replacement,
    out: applyMutant(code, m),
  }));
}

const CART = [
  "export function canCheckout(total: number, limit: number): boolean {",
  "  if (total > limit) {",
  '    logger.warn("order over limit");',
  "    return false;",
  "  }",
  "  return true;",
  "}",
].join("\n");

describe("ruleMutants", () => {
  it("produces exactly the builder's-guide rule mutants M1 to M3 for lines 2 to 4", () => {
    const got = mutants(CART, [{ start: 2, end: 4 }]).map(({ op, line, from, to }) => ({
      op,
      line,
      from,
      to,
    }));
    expect(got).toEqual([
      { op: "ConditionalBoundary", line: 2, from: ">", to: ">=" },
      { op: "NegateConditional", line: 2, from: ">", to: "<=" },
      { op: "BooleanLiteral", line: 4, from: "false", to: "true" },
    ]);
  });

  it("never touches the arid logging line or unchanged lines", () => {
    const lines = mutants(CART, [{ start: 2, end: 4 }]).map((m) => m.line);
    expect(lines).not.toContain(3);
    expect(lines).not.toContain(6);
  });

  it("covers the remaining v1 operators", () => {
    const code = [
      "export async function f(a: number, b: number, o?: { x: number }) {",
      "  const s = a * b + 2;",
      "  const ok = a === b || b !== 0;",
      "  await save(s);",
      "  const v = o?.x;",
      "  if (ready) count++;",
      "  return [s, ok, v];",
      "}",
    ].join("\n");
    const ops = mutants(code).map((m) => `${String(m.line)} ${m.op} ${m.from} -> ${m.to}`);
    expect(ops).toEqual(
      expect.arrayContaining([
        "2 ArithmeticSwap * -> /",
        "2 ArithmeticSwap + -> -",
        "2 NumericOffByOne 2 -> 3",
        "3 NegateConditional === -> !==",
        "3 LogicalSwap || -> &&",
        "3 NegateConditional !== -> ===",
        "3 NumericOffByOne 0 -> 1",
        "4 RemoveStatement await save(s); -> ",
        "4 RemoveAwait await save(s) -> save(s)",
        "5 OptionalChain ?. -> .",
        "6 NegateConditional ready -> !(ready)",
        "6 RemoveStatement count++; -> ",
        "7 ReturnValue [s, ok, v] -> []",
      ]),
    );
  });

  it("does not mutate operators inside strings or template text", () => {
    expect(mutants('export const s = "a > b && c";\nexport const t = `x + y`;')).toEqual([]);
  });

  it("mutates code inside template expressions", () => {
    expect(mutants("export const t = `${a + b}`;").map((m) => m.out)).toEqual([
      "export const t = `${a - b}`;",
    ]);
  });

  it("finds the operator between parenthesised operands and ignores comments", () => {
    const got = mutants("export const x = (a) /* > */ > (b);");
    expect(got.map((m) => m.out)).toEqual([
      "export const x = (a) /* > */ >= (b);",
      "export const x = (a) /* > */ <= (b);",
    ]);
  });

  it("applies every mutant to pristine source and produces code that differs", () => {
    for (const m of mutants(CART)) expect(m.out).not.toBe(CART);
  });

  it("only mutates a multi-line expression when the edited token's lines are all changed", () => {
    const code = "export const ok =\n  a > 1 &&\n  b < 2;";
    const got = mutants(code, [{ start: 3, end: 3 }]).map((m) => `${String(m.line)} ${m.op}`);
    expect(got.every((g) => g.startsWith("3 "))).toBe(true);
    expect(got.length).toBeGreaterThan(0);
  });

  it("does not mutate inside an arid call that shares a line with real code", () => {
    const got = mutants("if (x) logger.warn(a + b);").map((m) => `${m.op} ${m.from}`);
    expect(got).toEqual(["NegateConditional x"]);
  });

  it("rejects an edit that reaches into unchanged lines", () => {
    const code = "save(\n  a,\n  b + 1);";
    const got = mutants(code, [{ start: 3, end: 3 }]).map((m) => m.op);
    expect(got).not.toContain("RemoveStatement");
    expect(got).toContain("ArithmeticSwap");
  });

  it("is deterministic", () => {
    expect(mutants(CART)).toEqual(mutants(CART));
  });
});

describe("applyMutant", () => {
  it("refuses a mutant that does not match the source", () => {
    expect(() =>
      applyMutant("a > b", { start: 2, end: 3, original: "<", replacement: "<=" }),
    ).toThrow(/does not match/);
  });
});
