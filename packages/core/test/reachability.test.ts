import { describe, expect, it } from "vitest";
import { reachability } from "../src/killtest/reachability.js";
import { isFileSkip, targetFile, type Target } from "../src/target/targeter.js";

function target(path: string, code: string): Target {
  const t = targetFile(path, code, [{ start: 1, end: code.split("\n").length }]);
  if (isFileSkip(t)) throw new Error(t.reason);
  return t;
}
/** Reachability of an edit at the first occurrence of `needle`. */
function at(path: string, code: string, needle: string) {
  const start = code.indexOf(needle);
  if (start < 0) throw new Error(`no ${needle}`);
  return reachability(target(path, code), start);
}

describe("reachability", () => {
  it("reaches an exported function directly", () => {
    const code = "export function f(a) {\n  return a > 1;\n}\n";
    expect(at("src/f.js", code, ">")).toEqual({ reachable: true, via: ["f"] });
  });

  it("reaches an internal helper through the exported functions that call it", () => {
    const code = [
      "function helper(a) { return a > 1; }",
      "const unused = (a) => a * 2;",
      "export const run = (a) => helper(a) ? 1 : 0;",
      "export default function main(a) { return run(a) + helper(a); }",
    ].join("\n");
    expect(at("src/f.js", code, ">")).toEqual({ reachable: true, via: ["default", "run"] });
    expect(at("src/f.js", code, "*")).toMatchObject({ reachable: false, reason: "internal-only" });
  });

  it("handles export lists, renames and CommonJS exports", () => {
    const esm = "function a(x) { return x + 1; }\nexport { a as plusOne };\n";
    expect(at("src/a.js", esm, "+")).toEqual({ reachable: true, via: ["plusOne"] });
    const cjs = "function b(x) { return x - 1; }\nmodule.exports = { b };\n";
    expect(at("src/b.cjs", cjs, "-")).toEqual({ reachable: true, via: ["b"] });
    const cjs2 = "exports.c = function (x) { return x * 3; };\n";
    expect(at("src/c.cjs", cjs2, "*")).toEqual({ reachable: true, via: ["c"] });
  });

  it("reaches methods of an exported class and exported constants", () => {
    const code =
      "export class Cart {\n  total(a) { return a > 0 ? a : 0; }\n}\nexport const MAX = 2 + 1;\n";
    expect(at("src/c.js", code, ">")).toEqual({ reachable: true, via: ["Cart"] });
    expect(at("src/c.js", code, "2 + 1")).toEqual({ reachable: true, via: ["MAX"] });
  });

  it("marks code inside a component that renders JSX or calls hooks as needing a UI render", () => {
    const code = [
      'import { useState } from "react";',
      "export function Badge({ n }) {",
      "  const [open] = useState(n > 3);",
      "  return <span>{open ? 'many' : 'few'}</span>;",
      "}",
      "export const label = (n) => (n > 9 ? 'lots' : 'some');",
    ].join("\n");
    expect(at("src/Badge.jsx", code, "n > 3")).toMatchObject({
      reachable: false,
      reason: "needs-ui-render",
    });
    // A pure helper in the same file is still testable.
    expect(at("src/Badge.jsx", code, "n > 9")).toEqual({ reachable: true, via: ["label"] });
  });

  it("marks code that uses a database or network client, or fetch, as needing an external service", () => {
    const code = [
      'import { Pool } from "pg";',
      "const pool = new Pool();",
      "export async function count(t) { const r = await pool.query(t); return r.rows.length > 0; }",
      "export async function ping(u) { const r = await fetch(u); return r.status === 200; }",
      "export const pure = (n) => n > 0;",
    ].join("\n");
    expect(at("src/db.js", code, "> 0;")).toMatchObject({
      reachable: false,
      reason: "needs-external",
    });
    expect(at("src/db.js", code, "=== 200")).toMatchObject({
      reachable: false,
      reason: "needs-external",
    });
    expect(at("src/db.js", code, "n > 0")).toEqual({ reachable: true, via: ["pure"] });
  });

  it("marks unexported module-level code as internal", () => {
    const code = "const limit = 2 + 2;\nexport const f = () => 1;\n";
    expect(at("src/m.js", code, "2 + 2")).toMatchObject({
      reachable: false,
      reason: "internal-only",
    });
  });
});
