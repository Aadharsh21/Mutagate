import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, globToRegExp, loadConfig } from "../src/config.js";
import { ruleMutants } from "../src/mutants/rule.js";
import { plan } from "../src/plan/planner.js";
import { isFileSkip, targetFile, type Target } from "../src/target/targeter.js";

function t(code: string): Target {
  const x = targetFile("src/a.ts", code, [{ start: 1, end: code.split("\n").length }]);
  if (isFileSkip(x)) throw new Error(x.reason);
  return x;
}

describe("plan", () => {
  const target = t(
    [
      "export const k = a + b - c;",
      "export function f(x: number) {",
      "  if (x > 1) return 2;",
      "  return 3;",
      "}",
    ].join("\n"),
  );
  const mutants = ruleMutants(target);

  it("gives every line one mutant before any line gets a second", () => {
    const lines = new Set(mutants.map((m) => m.location.start.line));
    const first = plan(mutants, [target], 1000)
      .run.slice(0, lines.size)
      .map((m) => m.location.start.line);
    expect(new Set(first)).toEqual(lines);
  });

  it("puts mutants in functions that branch or return before others in the same round", () => {
    const first = plan(mutants, [target], 1000).run[0];
    expect(first?.location.start.line).toBeGreaterThan(1);
  });

  it("cuts at the cap and keeps the rest as over-cap", () => {
    const p = plan(mutants, [target], 2);
    expect(p.run).toHaveLength(2);
    expect(p.overCap).toHaveLength(mutants.length - 2);
  });

  it("is deterministic whatever the input order", () => {
    expect(plan([...mutants].reverse(), [target], 1000).run.map((m) => m.id)).toEqual(
      plan(mutants, [target], 1000).run.map((m) => m.id),
    );
  });
});

describe("loadConfig", () => {
  const dir = (): string => mkdtempSync(join(tmpdir(), "mutagate-cfg-"));

  it("uses defaults without a file, and lets overrides win", () => {
    const d = dir();
    expect(loadConfig(d)).toMatchObject({
      base: "main",
      maxMutants: 60,
      timeBudgetSeconds: 600,
      exclude: [],
      ignore: [],
      ai: { model: "claude-haiku-5-5", maxCostUsd: 0.5 },
    });
    expect(loadConfig(d, { base: "develop" }).base).toBe("develop");
    rmSync(d, { recursive: true });
  });

  it("explains an unknown field or a wrong type", () => {
    const d = dir();
    writeFileSync(
      join(d, "mutagate.config.json"),
      JSON.stringify({ maxMutants: "lots", colour: "red" }),
    );
    expect(() => loadConfig(d)).toThrow(ConfigError);
    expect(() => loadConfig(d)).toThrow(/maxMutants[\s\S]*Fix:/);
    rmSync(d, { recursive: true });
  });

  it("explains broken JSON", () => {
    const d = dir();
    writeFileSync(join(d, "mutagate.config.json"), "{ nope");
    expect(() => loadConfig(d)).toThrow(/not valid JSON/);
    rmSync(d, { recursive: true });
  });
});

describe("globToRegExp", () => {
  it.each([
    ["src/gen/**", "src/gen/a/b.ts", true],
    ["src/gen/**", "src/general.ts", false],
    ["**/*.gen.ts", "a/b/c.gen.ts", true],
    ["**/*.gen.ts", "c.gen.ts", true],
    ["src/*.ts", "src/a/b.ts", false],
    ["src/?.ts", "src/a.ts", true],
    ["src/a.ts", "src/aXts", false],
  ])("%s matches %s: %s", (glob, path, want) => {
    expect(globToRegExp(glob).test(path)).toBe(want);
  });
});
