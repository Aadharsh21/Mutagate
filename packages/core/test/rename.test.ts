import { describe, expect, it } from "vitest";
import type { Hunk } from "../src/diff/parse.js";
import { unchangedLogicLines } from "../src/target/rename.js";

/** One hunk per differing line, as `git diff --unified=0` gives for same-length edits. */
function hunksOf(oldCode: string, newCode: string): Hunk[] {
  const a = oldCode.split("\n");
  const b = newCode.split("\n");
  if (a.length !== b.length) throw new Error("helper only handles same-length edits");
  const out: Hunk[] = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) out.push({ oldStart: i + 1, oldCount: 1, newStart: i + 1, newCount: 1 });
  }
  return out;
}
const check = (oldCode: string, newCode: string, path = "src/x.js"): number[] =>
  [...unchangedLogicLines(path, oldCode, newCode, hunksOf(oldCode, newCode))].sort();

describe("unchangedLogicLines", () => {
  it("treats a consistent rename of every use as unchanged logic", () => {
    const before = "export function f(gardens) {\n  return gardens.filter((g) => g.size > 0);\n}";
    const after = "export function f(plots) {\n  return plots.filter((g) => g.size > 0);\n}";
    expect(check(before, after)).toEqual([1, 2]);
  });

  it("treats whitespace and comment changes as unchanged logic", () => {
    const before = "const a = b+c;\nconst d = 1; // one";
    const after = "const a = b + c;\nconst d = 1; // uno";
    expect(check(before, after)).toEqual([1, 2]);
  });

  it("handles a reformat that joins lines into one hunk", () => {
    const before = "const a = f(\n  1,\n  2,\n);";
    const after = "const a = f(1, 2);";
    const h: Hunk[] = [{ oldStart: 1, oldCount: 4, newStart: 1, newCount: 1 }];
    expect([...unchangedLogicLines("src/x.js", before, after, h)]).toEqual([1]);
  });

  it("does not treat swapped variables as a rename", () => {
    expect(check("const r = x - y;\nuse(x, y);", "const r = y - x;\nuse(x, y);")).toEqual([]);
  });

  it("does not treat switching to another existing variable as a rename", () => {
    const before = "const max = 9;\nconst ok = total > limit;\nuse(limit);";
    const after = "const max = 9;\nconst ok = total > max;\nuse(limit);";
    expect(check(before, after)).toEqual([]);
  });

  it("does not treat one old name becoming two different names as a rename", () => {
    const before = "const a = n + 1;\nconst b = n + 2;";
    const after = "const a = p + 1;\nconst b = q + 2;";
    expect(check(before, after)).toEqual([1]);
  });

  it("treats changed operators, literals and strings as real changes", () => {
    expect(check("const a = b > c;", "const a = b >= c;")).toEqual([]);
    expect(check("const a = 1;", "const a = 2;")).toEqual([]);
    expect(check('const a = "x";', 'const a = "y";')).toEqual([]);
    expect(check("const a = /x/g;", "const a = /y/g;")).toEqual([]);
  });

  it("ignores pure additions and pure deletions", () => {
    const h: Hunk[] = [
      { oldStart: 0, oldCount: 0, newStart: 1, newCount: 1 },
      { oldStart: 2, oldCount: 1, newStart: 1, newCount: 0 },
    ];
    expect([...unchangedLogicLines("src/x.js", "a();\nb();", "c();\na();", h)]).toEqual([]);
  });

  it("returns nothing when the old side does not parse", () => {
    const h: Hunk[] = [{ oldStart: 1, oldCount: 1, newStart: 1, newCount: 1 }];
    expect([...unchangedLogicLines("src/x.js", "const = ;", "const a = 1;", h)]).toEqual([]);
  });

  it("works on TypeScript", () => {
    const before = "export const f = (n: number): number => n * 2;";
    const after = "export const f = (count: number): number => count * 2;";
    expect(check(before, after, "src/x.ts")).toEqual([1]);
  });
});
