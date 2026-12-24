import { parseExpression } from "@babel/parser";
import { describe, expect, it } from "vitest";
import { regexEdits, ruleMutants } from "../src/mutants/rule.js";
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
        "6 RemoveStatement count++; -> {}",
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

describe("RemoveStatement removes only the statement it names", () => {
  /** The mutated file for removing the call to `foo`, one entry per mutant. */
  const without = (code: string): string[] =>
    mutants(code)
      .filter((m) => m.op === "RemoveStatement" && m.from.includes("foo("))
      .map((m) => m.out);

  it.each([
    ["if (ok) foo();\nbar();", "if (ok) {}\nbar();"],
    ["if (ok) foo();\nelse baz();", "if (ok) {}\nelse baz();"],
    ["if (ok) foo()\nelse baz()", "if (ok) {}\nelse baz()"],
    ["if (ok) baz();\nelse foo();\nbar();", "if (ok) baz();\nelse {}\nbar();"],
    ["if (ok) await foo();\nbar();", "if (ok) {}\nbar();"],
    ["for (let i = 0; i < 3; i++) foo(i);\nbar();", "for (let i = 0; i < 3; i++) {}\nbar();"],
    ["for (const x of xs) foo(x);\nbar();", "for (const x of xs) {}\nbar();"],
    ["for (const x in xs) foo(x);\nbar();", "for (const x in xs) {}\nbar();"],
    ["while (next()) foo();\nbar();", "while (next()) {}\nbar();"],
    ["do foo(); while (next());\nbar();", "do {} while (next());\nbar();"],
    ["here: foo();\nbar();", "here: {}\nbar();"],
  ])("leaves an empty body, so the next line stays outside: %j", (code, expected) => {
    expect(without(code)).toEqual([expected]);
  });

  it.each([
    ["{ foo(); bar(); }", "{  bar(); }"],
    ["if (ok) { foo(); }\nbar();", "if (ok) {  }\nbar();"],
    ["switch (a) {\n  case 1:\n    foo();\n    bar();\n}", null],
    ["class A {\n  static {\n    foo();\n    bar();\n  }\n}", null],
  ])("deletes it from a list of statements: %j", (code, expected) => {
    expect(without(code)).toEqual([expected ?? code.replace("foo();", "")]);
  });

  it.each([
    // Style without semicolons: the ; that guards the next line belongs to foo().
    ["const a = b\nfoo()\n;[1].map(f)", "const a = b\n;[1].map(f)"],
    ["const a = b\nfoo();\n(c || d).e()", "const a = b\n;\n(c || d).e()"],
    ["const a = b\nfoo();\n`x`.trim()", "const a = b\n;\n`x`.trim()"],
    ["const a = b\nfoo();\n/x/.test(c)", "const a = b\n;\n/x/.test(c)"],
    ["const a = b\nfoo();\n+c", "const a = b\n;\n+c"],
    ["const a = b\nfoo(); // note\n(c || d).e()", "const a = b\n; // note\n(c || d).e()"],
    // Found by Mutagate on its own PR #31: a comment further down must not hide the next line.
    ["const a = b\nfoo();\n(c || d).e()\n// end", "const a = b\n;\n(c || d).e()\n// end"],
    // A comment is not code that could join the line before.
    ["const a = b\nfoo();\n/* note */\nc()", "const a = b\n\n/* note */\nc()"],
  ])("does not join the lines around it: %j", (code, expected) => {
    expect(without(code)).toEqual([expected]);
  });
});

describe("applyMutant", () => {
  it("refuses a mutant that does not match the source", () => {
    expect(() =>
      applyMutant("a > b", { start: 2, end: 3, original: "<", replacement: "<=" }),
    ).toThrow(/does not match/);
  });
});

describe("ruleMutants v2 operators (plan section 6.3)", () => {
  const ops = (code: string, path = "src/a.ts") =>
    mutants(code, undefined, path).map(({ op, from, to }) => ({ op, from, to }));

  it("drops the call that held the ufo withoutBase fix", () => {
    // unjs/ufo 5cd9e67: removing .replace re-opens a protocol-relative URL injection.
    const code =
      'export const f = (input: string, n: number) => {\n  const t = input.slice(n).replace(/^\\/+/, "");\n  return "/" + t;\n};\n';
    const got = ops(code);
    expect(got).toContainEqual({
      op: "MethodRemoval",
      from: 'input.slice(n).replace(/^\\/+/, "")',
      to: "input.slice(n)",
    });
    expect(got).toContainEqual({ op: "MethodRemoval", from: "input.slice(n)", to: "input" });
    expect(got).toContainEqual({ op: "Regex", from: "/^\\/+/", to: "/\\/+/" });
    expect(got).toContainEqual({ op: "Regex", from: "/^\\/+/", to: "/^\\//" });
  });

  it("swaps paired methods, both ways, and Math.min with Math.max", () => {
    const got = ops(
      "export const g = (s: string, a: number[]) => [s.startsWith('x'), s.toLowerCase(), a.some(Boolean), Math.max(1, 2)];\n",
    );
    expect(got).toContainEqual({ op: "MethodSwap", from: "startsWith", to: "endsWith" });
    expect(got).toContainEqual({ op: "MethodSwap", from: "toLowerCase", to: "toUpperCase" });
    expect(got).toContainEqual({ op: "MethodSwap", from: "some", to: "every" });
    expect(got).toContainEqual({ op: "MethodSwap", from: "max", to: "min" });
    // A method of the same name on something other than Math is left alone.
    expect(ops("export const h = (o: { max(): number }) => o.max();\n")).not.toContainEqual(
      expect.objectContaining({ op: "MethodSwap" }),
    );
  });

  it("also mutates optional calls like a?.trim()", () => {
    const got = ops("export const t = (s?: string) => s?.trim() === s?.startsWith('x');\n");
    expect(got).toContainEqual({ op: "MethodRemoval", from: "s?.trim()", to: "s" });
    expect(got).toContainEqual({ op: "MethodSwap", from: "startsWith", to: "endsWith" });
    expect(got).toContainEqual({ op: "OptionalChain", from: "?.", to: "." });
  });

  it("does not remove a call that is a whole statement (RemoveStatement covers it)", () => {
    const got = ops("export function k(a: number[]) {\n  a.sort();\n  return a;\n}\n");
    expect(got.filter((m) => m.op === "MethodRemoval")).toEqual([]);
    expect(got).toContainEqual({ op: "RemoveStatement", from: "a.sort();", to: "" });
  });

  it("mutates regex anchors, quantifiers and classes, and never writes an invalid regex", () => {
    const got = ops("export const r = /^\\d+-\\s$/;\n").filter((m) => m.op === "Regex");
    expect(got.map((m) => m.to)).toEqual([
      "/\\d+-\\s$/",
      "/^\\d+-\\s/",
      "/^\\d-\\s$/",
      "/^\\D+-\\s$/",
    ]);
    // Found by Mutagate on its own PR #20: escapes, class ends, an escaped backslash, and an
    // edit that no longer compiles each need a case.
    const regexTo = (re: string): string[] =>
      ops(`export const r = ${re};\n`)
        .filter((m) => m.op === "Regex")
        .map((m) => m.to);
    expect(regexTo("/\\[+/")).toEqual(["/\\[/"]); // an escaped [ opens no class
    expect(regexTo("/[a+]x/")).toEqual([]); // the class ends at ], not at a
    expect(regexTo("/\\\\d/")).toEqual([]); // \\d is a backslash then d, not \d
    expect(regexTo("/[\\d-z]/u")).toEqual([]); // [\D-z] is not a valid class with the u flag
    // An edit that no longer compiles is dropped (an unknown flag makes every edit fail).
    expect(regexEdits("^a+$", "q")).toEqual([]);
    expect(regexEdits("^a+$", "").map((e) => e.kind)).toEqual([
      "anchor-start",
      "anchor-end",
      "quantifier",
    ]);
    // An escaped dollar is not an anchor, a plus inside a class is not a quantifier.
    const esc = ops("export const r = /a[+]\\$/;\n").filter((m) => m.op === "Regex");
    expect(esc).toEqual([]);
  });

  it("empties only strings that decide behavior: compared, a case label, or a match pattern", () => {
    // Phase 5b measurement: emptying display text ('✓', labels, versions) was 19 of 19 new
    // mutants on agent-era/devteam#12, all noise. Strings that are compared or matched decide
    // what the code does, so those are the ones a test should pin.
    const got = ops(
      [
        'export const mode = (x) => typeof x === "string" ? "text" : "";',
        'export const s = (st) => { switch (st) { case "MERGED": return 1; default: return 0; } };',
        'export const m = (u) => u.startsWith("http") && u.split(",").length > 1;',
        'export const label = (ok) => ok ? "✓" : "✗";',
        'export const o = { "key": "value" };',
        'export function fail() { throw new Error("boom"); }',
        'const p = require("path");',
        "export const v = p;",
      ].join("\n") + "\n",
      "src/a.js",
    ).filter((x) => x.op === "StringLiteral");
    expect(got).toEqual([
      { op: "StringLiteral", from: '"string"', to: '""' },
      { op: "StringLiteral", from: '"MERGED"', to: '""' },
      { op: "StringLiteral", from: '"http"', to: '""' },
      { op: "StringLiteral", from: '","', to: '""' },
    ]);
    const jsx = ops(
      'export const B = (s) => <b className="x" title={s ? "a" : "b"}>{"y"}</b>;\n',
      "src/b.tsx",
    );
    expect(jsx.filter((m) => m.op === "StringLiteral")).toEqual([]);
  });

  it("empties arrays, swaps compound assignments and updates, and drops a negation", () => {
    const got = ops(
      [
        "export function z(a: number, xs: number[], f?: string) {",
        "  const ys = [1, 2];",
        "  a += 1;",
        "  f ??= 'd';",
        "  a++;",
        "  if (!f) return ys;",
        "  return xs;",
        "}",
      ].join("\n") + "\n",
    );
    expect(got).toContainEqual({ op: "ArrayDeclaration", from: "[1, 2]", to: "[]" });
    expect(got).toContainEqual({ op: "AssignmentSwap", from: "+=", to: "-=" });
    expect(got).toContainEqual({ op: "AssignmentSwap", from: "??=", to: "&&=" });
    expect(got).toContainEqual({ op: "UpdateSwap", from: "++", to: "--" });
    expect(got).toContainEqual({ op: "NegateConditional", from: "!f", to: "f" });
  });

  it("leaves React hook dependency lists alone", () => {
    // Phase 5b measurement (pensarai/apex#297): emptying a deps list is rarely observable.
    const got = ops(
      "export const H = (a: number, b: number) => { useEffect(() => f(a), [a, b]); return useMemo(() => [a], [a]); };\n",
      "src/h.tsx",
    ).filter((m) => m.op === "ArrayDeclaration");
    expect(got).toEqual([{ op: "ArrayDeclaration", from: "[a]", to: "[]" }]);
  });

  it("does not turn a for loop's step around (it would only loop forever)", () => {
    const got = ops(
      "export function c(xs: number[]) {\n  let n = 0;\n  for (let i = 0; i < xs.length; i++) n++;\n  return n;\n}\n",
    ).filter((m) => m.op === "UpdateSwap");
    expect(got).toEqual([{ op: "UpdateSwap", from: "++", to: "--" }]);
    expect(
      ops("export function d() {\n  for (let i = 9; i > 0; i -= 1) f(i);\n}\n").filter(
        (m) => m.op === "AssignmentSwap",
      ),
    ).toEqual([]);
  });

  it("never plants two mutants with the same edit", () => {
    const all = mutants("export const n = (x: boolean) => {\n  return !x;\n};\n");
    const edits = all.map((m) => `${m.from}->${m.to}`);
    expect(new Set(edits).size).toBe(edits.length);
  });

  it("keeps parentheses when dropping a negation", () => {
    const got = ops("export const p = (a: boolean, b: boolean, c: boolean) => c || !(a && b);\n");
    const neg = got.find((m) => m.op === "NegateConditional" && m.from === "!(a && b)");
    expect(neg?.to).toBe("(a && b)");
  });
});

describe("ruleMutants keeps parentheses that hold an operand together", () => {
  const outs = (code: string, op: string): string[] =>
    mutants(code)
      .filter((m) => m.op === op)
      .map((m) => m.out);

  /** The syntax tree without positions or parentheses, to compare how two texts group. */
  const shape = (expression: string): string =>
    JSON.stringify(
      parseExpression(expression, { plugins: ["typescript"], sourceType: "module" }),
      (key, value: unknown) =>
        /^(start|end|loc|extra|errors|comments|\w+Comments)$/.test(key) ? undefined : value,
    );

  it("MethodRemoval: (a || b).trim() + s does not become a || b + s", () => {
    expect(outs('const x = (a || b).trim() + "!";', "MethodRemoval")).toEqual([
      'const x = (a || b) + "!";',
    ]);
    expect(outs('const x = (a ?? b)?.trim() + "!";', "MethodRemoval")).toEqual([
      'const x = (a ?? b) + "!";',
    ]);
    expect(outs("const f = () => ({ a }).slice(1);", "MethodRemoval")).toEqual([
      "const f = () => ({ a });",
    ]);
  });

  it("RemoveAwait: await (a || b) + s does not become a || b + s", () => {
    expect(outs("const f = async () => await (a || b) + 1;", "RemoveAwait")).toEqual([
      "const f = async () => (a || b) + 1;",
    ]);
    // Without its parentheses this would pass three arguments instead of two.
    expect(outs("const f = async () => g(await (a, b), 1);", "RemoveAwait")).toEqual([
      "const f = async () => g((a, b), 1);",
    ]);
  });

  it("does not take a parenthesis inside a comment for a real one", () => {
    expect(outs("const f = async () => [await /*(*/ a];", "RemoveAwait")).toEqual([
      "const f = async () => [a];",
    ]);
    expect(outs("const x = [a /*)*/.trim()];", "MethodRemoval")).toEqual(["const x = [a];"]);
  });

  it("RemoveAwait on a whole statement adds no leading parenthesis", () => {
    // Without semicolons, `foo()` followed by a line starting with `(` is a call: foo()(a || b).
    const code = "async function f() {\n  foo()\n  await (a || b)\n}";
    expect(outs(code, "RemoveAwait")).toEqual(["async function f() {\n  foo()\n  a || b\n}"]);
  });

  it("plants one mutant, not two, for return !(a || b)", () => {
    const got = mutants("function f() {\n  return !(a || b);\n}").map((m) => m.out);
    expect(got.filter((o) => !o.includes("!"))).toEqual(["function f() {\n  return (a || b);\n}"]);
  });

  it("groups the same as the original for every operand and surrounding expression", () => {
    const operands = [
      "a",
      "(a || b)",
      "((a ?? b))",
      "(a, b)",
      "(c ? a : b)",
      "(a + b)",
      "(a = b)",
      "(() => a)",
      "( /* ) */ a || b /* ( */ )",
      "(a || b).c",
      "g(a, (b))",
    ];
    const contexts = [
      "_",
      '_ + "!"',
      '"!" + _',
      "g(_, 1)",
      "_.length",
      "!_",
      "[_, 1]",
      "_ ? 1 : 2",
    ];
    const removals: [string, (operand: string) => string][] = [
      ["MethodRemoval", (o) => `${o}.trim()`],
      ["MethodRemoval", (o) => `${o}?.trim()`],
      ["MethodRemoval", (o) => `${o} /* ) */ .trim()`],
      ["RemoveAwait", (o) => `(await ${o})`],
      ["RemoveAwait", (o) => `await ${o}`],
    ];
    let checked = 0;
    for (const [op, write] of removals)
      for (const operand of operands)
        for (const context of contexts) {
          const original = context.replace("_", () => write(operand));
          // `await x.length` awaits x.length, so there the operand is not x alone.
          if (context === "_.length" && write(operand).startsWith("await")) continue;
          const got = outs(`const f = async () => [${original}];`, op);
          expect(got, original).toHaveLength(1);
          const expected = `async () => [${context.replace("_", () => `(${operand})`)}]`;
          expect(shape((got[0] ?? "").slice("const f = ".length, -1)), original).toBe(
            shape(expected),
          );
          checked++;
        }
    expect(checked).toBe(429);
  });
});
