import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { baseline, type Baseline } from "../src/execute/executor.js";
import { WorkDir } from "../src/execute/workdir.js";
import { prove } from "../src/killtest/proof.js";
import { positionOf } from "../src/mutants/rule.js";
import { mutantId, type Mutant } from "../src/mutants/types.js";
import { fixtureRepo } from "./helpers/fixture-repo.js";

const repo = fixtureRepo("js-simple");
let work: WorkDir;
let base: Baseline;
const SRC = readFileSync(join(repo.dir, "src/cart.js"), "utf8");
const at = SRC.indexOf(">");
const M: Mutant = {
  id: mutantId("src/cart.js", at, at + 1, ">="),
  file: "src/cart.js",
  start: at,
  end: at + 1,
  location: { start: positionOf(SRC, at), end: positionOf(SRC, at + 1) },
  original: ">",
  replacement: ">=",
  source: "rule",
  mutatorName: "ConditionalBoundary",
};
const HEAD = 'import { expect, test } from "vitest";\nimport { canCheckout } from "./cart.js";\n';
const test1 = (file: string, body: string) => ({ file, code: HEAD + body, pins: "p" });

beforeAll(async () => {
  work = WorkDir.create(repo.dir);
  base = await baseline(work, "vitest");
}, 120_000);
afterAll(() => {
  work.dispose();
  repo.dispose();
});

describe("prove (real Vitest runs on js-simple, mutant `>` to `>=`)", () => {
  it("accepts a test that passes 3 of 3 on the original and fails on the mutant by assertion", async () => {
    const t = test1(
      "src/cart.limit.test.js",
      'test("at the limit", () => expect(canCheckout(100, 100)).toBe(true));\n',
    );
    const r = await prove(work, "vitest", base, t, M, SRC, 1);
    expect(r).toEqual({
      ok: true,
      proof: { originalRuns: 3, originalPasses: 3, failsOnMutant: true, failureKind: "assertion" },
    });
    expect(existsSync(join(work.path, t.file))).toBe(false);
    expect(readFileSync(join(work.path, "src/cart.js"), "utf8")).toBe(SRC);
  }, 120_000);

  it("rejects a test that fails on the original", async () => {
    const t = test1(
      "src/cart.a.test.js",
      'test("wrong", () => expect(canCheckout(100, 100)).toBe(false));\n',
    );
    const r = await prove(work, "vitest", base, t, M, SRC, 2);
    expect(r).toMatchObject({
      ok: false,
      reason: "fails-on-original",
      proof: { originalRuns: 1, originalPasses: 0 },
    });
    expect(r.ok ? "" : r.output).toMatch(/expected/i);
  }, 120_000);

  it("rejects a test that still passes on the mutant", async () => {
    const t = test1(
      "src/cart.b.test.js",
      'test("far below", () => expect(canCheckout(50, 100)).toBe(true));\n',
    );
    const r = await prove(work, "vitest", base, t, M, SRC, 3);
    expect(r).toMatchObject({
      ok: false,
      reason: "passes-on-mutant",
      proof: { originalPasses: 3, failsOnMutant: false },
    });
  }, 120_000);

  it("rejects a test that fails to load", async () => {
    const t = {
      file: "src/cart.c.test.js",
      code: 'import { nope } from "./missing.js";\nimport { test } from "vitest";\ntest("x", () => nope());\n',
      pins: "p",
    };
    const r = await prove(work, "vitest", base, t, M, SRC, 4);
    expect(r).toMatchObject({ ok: false, reason: "does-not-load" });
    expect(existsSync(join(work.path, t.file))).toBe(false);
  }, 120_000);
});
