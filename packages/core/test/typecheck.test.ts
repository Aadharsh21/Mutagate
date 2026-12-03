import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { TypeChecker } from "../src/validate/typecheck.js";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "mutagate-tc-"));
  dirs.push(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

const TSCONFIG = JSON.stringify({
  compilerOptions: { strict: true, target: "es2022", module: "nodenext", noEmit: true },
  include: ["src"],
});

describe("TypeChecker", () => {
  const root = project({
    "tsconfig.json": TSCONFIG,
    "src/cart.ts": [
      'import { limitFor } from "./limits.js";',
      "export function canCheckout(total: number, user: string): boolean {",
      "  return total <= limitFor(user);",
      "}",
      "",
    ].join("\n"),
    "src/limits.ts": "export const limitFor = (u: string): number => u.length * 10;\n",
    // A type error that exists before any mutant: must not be blamed on mutants.
    "src/old.ts": "export const broken: number = 'not a number';\n",
  });
  const tc = TypeChecker.create(root);

  it("finds the project's tsconfig", () => {
    expect(tc).toBeInstanceOf(TypeChecker);
  });

  it("accepts a mutant that type-checks", () => {
    if (!(tc instanceof TypeChecker)) throw new Error(tc.off);
    const code =
      'import { limitFor } from "./limits.js";\nexport function canCheckout(total: number, user: string): boolean {\n  return total < limitFor(user);\n}\n';
    expect(tc.check("src/cart.ts", code)).toBeNull();
  });

  it("reports the first new error for a mutant that does not type-check", () => {
    if (!(tc instanceof TypeChecker)) throw new Error(tc.off);
    const code =
      'import { limitFor } from "./limits.js";\nexport function canCheckout(total: number, user: string): boolean {\n  return total <= limitFor(total);\n}\n';
    expect(tc.check("src/cart.ts", code)).toMatch(/not assignable to parameter of type 'string'/);
  });

  it("ignores errors that were already in the file before the mutant", () => {
    if (!(tc instanceof TypeChecker)) throw new Error(tc.off);
    expect(tc.check("src/old.ts", "export const broken: number = 'still not';\n")).toBeNull();
  });

  it("does report a second copy of an error that already existed", () => {
    if (!(tc instanceof TypeChecker)) throw new Error(tc.off);
    const code = "export const broken: number = 'a';\nexport const again: number = 'b';\n";
    expect(tc.check("src/old.ts", code)).toMatch(/not assignable/);
  });

  it("skips files outside the program and plain JavaScript", () => {
    if (!(tc instanceof TypeChecker)) throw new Error(tc.off);
    expect(tc.covers("src/cart.ts")).toBe(true);
    expect(tc.covers("scripts/x.ts")).toBe(false);
    expect(tc.covers("src/x.js")).toBe(false);
  });

  it("is off, with a reason, when there is no tsconfig", () => {
    const off = TypeChecker.create(project({ "src/a.ts": "export const a = 1;\n" }));
    expect(off).toEqual({ off: "no tsconfig.json at the repository root" });
  });

  it("is off, with a reason, when the tsconfig does not parse", () => {
    const off = TypeChecker.create(project({ "tsconfig.json": "{ nope" }));
    expect("off" in off && off.off).toMatch(/^tsconfig.json could not be read: /);
  });
});
