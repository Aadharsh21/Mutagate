import { describe, expect, it } from "vitest";
import { lintWitness } from "../src/validate/witness.js";

const NAMES = new Set(["canCheckout", "uniqueBy", "groupBy", "Cart", "subject"]);

describe("lintWitness", () => {
  it.each([
    "canCheckout(100, 100)",
    "canCheckout(-1, 0)",
    "subject('x', [1, 2], { a: 1, 'b-c': null })",
    "uniqueBy([{ id: 1 }, { id: 1 }], (x) => x.id)",
    "groupBy(['ab', 'b'], (s) => s[0])",
    "groupBy(['ab'], (s) => s.startsWith('a') ? 'yes' : 'no')",
    "await canCheckout(1, 2)",
    "new Cart([1])",
    "canCheckout(1n, undefined, NaN, `plain`)",
  ])("allows %s", (w) => {
    expect(lintWitness(w.replace("new Cart([1])", "new Cart([1])"), NAMES)).toBe(true);
  });

  it.each([
    ["no exported call", "1 + 2"],
    ["a function that is not exported", "helper(1)"],
    ["a global", "process.exit(1)"],
    ["globalThis", "canCheckout(globalThis.x, 1)"],
    ["the clock", "canCheckout(Date.now(), 1)"],
    ["randomness", "canCheckout(Math.random(), 1)"],
    ["this", "canCheckout(this, 1)"],
    ["import.meta", "canCheckout(import.meta.url, 1)"],
    ["a spread", "canCheckout(...[1, 2])"],
    ["a computed key", "subject({ [k]: 1 })"],
    ["a template with expressions", "canCheckout(`${1}`, 1)"],
    ["a block-bodied callback", "uniqueBy([1], (x) => { return x; })"],
    ["a callback reaching a global", "uniqueBy([1], (x) => process.env)"],
    ["an empty string", ""],
    ["something that does not parse", "canCheckout(1,"],
  ])("refuses %s", (_why, w) => {
    expect(lintWitness(w, NAMES)).toBe(false);
  });
});
