import { describe, expect, it } from "vitest";
import { lintTest } from "../src/killtest/lint.js";

const CTX = {
  path: "src/cart.test.js",
  sourceSpecifier: "./cart.js",
  sourceExports: ["canCheckout"],
};
const ok =
  'import { expect, test } from "vitest";\nimport { canCheckout } from "./cart.js";\ntest("x", () => expect(canCheckout(100, 100)).toBe(true));\n';
const withBody = (body: string): string => `${ok}\n${body}\n`;

describe("lintTest", () => {
  it("accepts a plain deterministic test", () => {
    expect(lintTest(ok, CTX)).toBeNull();
  });

  it.each([
    ["const = ;", "does-not-parse"],
    ['import http from "node:http";', "uses-network"],
    ['const axios = require("axios");', "uses-network"],
    ['test("n", async () => { await fetch("https://x"); });', "uses-network"],
    ["const t = Date.now();", "uses-clock"],
    ["const d = new Date();", "uses-clock"],
    ["const p = performance.now();", "uses-clock"],
    ["const r = Math.random();", "uses-randomness"],
    ["const id = crypto.randomUUID();", "uses-randomness"],
    ["setTimeout(() => {}, 10);", "uses-sleep"],
    ["await new Promise((r) => setTimeout(r, 5));", "uses-sleep"],
    ['vi.mock("./cart.js");', "mocks-code-under-test"],
    ['jest.mock("./cart");', "mocks-code-under-test"],
    ['import * as cart from "./cart.js";\nvi.spyOn(cart, "canCheckout");', "mocks-code-under-test"],
  ])("rejects %s as %s", (body, reason) => {
    expect(lintTest(withBody(body), CTX)).toBe(reason);
  });

  it("allows a fixed date, fake timers and mocking something else", () => {
    expect(
      lintTest(
        withBody('const d = new Date("2026-01-01");\nvi.useFakeTimers();\nvi.mock("./logger.js");'),
        CTX,
      ),
    ).toBeNull();
  });

  it("parses TypeScript test files", () => {
    expect(
      lintTest('import { test } from "vitest";\nconst n: number = 1;\ntest("t", () => {});\n', {
        ...CTX,
        path: "src/a.test.ts",
      }),
    ).toBeNull();
  });
});
