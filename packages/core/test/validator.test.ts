import { describe, expect, it } from "vitest";
import { mutantId, type Mutant } from "../src/mutants/types.js";
import { positionOf } from "../src/mutants/rule.js";
import type { TypeChecker } from "../src/validate/typecheck.js";
import { validate } from "../src/validate/validator.js";

const FILE = "src/a.ts";
const CODE =
  "export function f(a: number, b: number) {\n  const s = a + b; // sum\n  return s > 0 ? s : 0;\n}\n";

function m(
  start: number,
  end: number,
  replacement: string,
  source: Mutant["source"] = "rule",
): Mutant {
  return {
    id: mutantId(FILE, start, end, replacement),
    file: FILE,
    start,
    end,
    location: { start: positionOf(CODE, start), end: positionOf(CODE, end) },
    original: CODE.slice(start, end),
    replacement,
    source,
    mutatorName: "test",
  };
}
const at = (needle: string, from = 0): number => CODE.indexOf(needle, from);
const opts = (lines: number[]) => ({
  changedLines: new Map([[FILE, new Set(lines)]]),
  sources: new Map([[FILE, CODE]]),
});

describe("validate", () => {
  it("accepts a real change and counts nothing as rejected", () => {
    const plus = at("+");
    const r = validate([m(plus, plus + 1, "-")], opts([2, 3]));
    expect(r.accepted).toHaveLength(1);
    expect(Object.values(r.counts).every((c) => c === 0)).toBe(true);
  });

  it("rejects each bad mutant once, under the right reason", () => {
    const plus = at("+");
    const gt = at(">");
    const comment = at("// sum");
    const cases: [Mutant, string][] = [
      [m(gt, gt + 1, ">="), "outside-changed-lines"], // line 3 not changed in this run
      [m(plus, plus + 1, "-".repeat(1).padEnd(300, " ")), "too-large"],
      [m(plus, plus + 1, "+*"), "does-not-parse"], // "a + + b" would parse (unary plus)
      [m(comment, comment + 6, "// total"), "equivalent-normalized"],
      [m(plus - 2, plus + 3, "(a + b)"), "equivalent-minified"], // "b + a" is not equivalent: strings
      [m(plus, plus + 1, "-"), "accepted"],
      [m(plus, plus + 1, " - "), "duplicate"],
    ];
    const r = validate(
      cases.map(([mm]) => mm),
      opts([2]),
    );
    const reasons = new Map(r.rejected.map((x) => [x.mutant.id, x.reason]));
    for (const [mm, want] of cases) {
      if (want === "accepted") expect(r.accepted.map((a) => a.id)).toContain(mm.id);
      else expect(reasons.get(mm.id)).toBe(want);
    }
    expect(r.counts).toEqual({
      "outside-changed-lines": 1,
      "touches-skipped-line": 0,
      "too-large": 1,
      "does-not-parse": 1,
      "equivalent-normalized": 1,
      "equivalent-minified": 1,
      duplicate: 1,
      "no-witness-difference": 0,
      "bad-witness": 0,
    });
  });

  it("rejects an edit spanning more lines than allowed", () => {
    const start = at("const s");
    const end = at("0;") + 2;
    const r = validate([m(start, end, "return 1;")], { ...opts([2, 3]), maxLines: 1 });
    expect(r.counts["too-large"]).toBe(1);
  });

  it("rejects an edit on a line the Targeter skipped", () => {
    const plus = at("+");
    const r = validate([m(plus, plus + 1, "-")], {
      ...opts([2, 3]),
      skippedLines: new Map([[FILE, new Set([2])]]),
    });
    expect(r.counts["touches-skipped-line"]).toBe(1);
    expect(r.accepted).toEqual([]);
  });

  it("returns mutants that add a type error as compile errors, not accepted or rejected", () => {
    const gt = at(">");
    const plus = at("+");
    const calls: string[] = [];
    const typecheck = {
      covers: (f: string) => f === FILE,
      check: (_f: string, code: string) => {
        calls.push(code);
        return code.includes('"x"')
          ? "TS2322: Type 'string' is not assignable to type 'number'."
          : null;
      },
    } as unknown as TypeChecker;
    const bad = m(plus - 2, plus + 3, '"x"');
    const r = validate([m(gt, gt + 1, ">="), bad, m(plus, plus + 1, "?")], {
      ...opts([2, 3]),
      typecheck,
    });
    expect(r.accepted.map((x) => x.replacement)).toEqual([">="]);
    expect(r.compileErrors).toEqual([
      { mutant: bad, message: "TS2322: Type 'string' is not assignable to type 'number'." },
    ]);
    // The cheap parse check ran first: the unparseable mutant never reached the type check.
    expect(r.counts["does-not-parse"]).toBe(1);
    expect(calls).toHaveLength(2);
  });
});
