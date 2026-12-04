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
    // Shapes Haiku wrote in the 2026-12-02 eval, all refused by the first version:
    "uniqueBy([1, 2, 3], (x) => x).length",
    "groupBy([1], (x) => x)[0]",
    "canCheckout(100, 100) === true",
    "JSON.stringify(groupBy(['a,'], (s) => s))",
    "Object.keys(groupBy(['ab'], (s) => s[0]))",
    "uniqueBy([1], (x) => x).join(',')",
    "typeof canCheckout(1, 2)",
    // An exported value read beside a call (Mutagate's own pull request, 2026-12-04).
    "canCheckout(1, 2) === uniqueBy",
    // Pure Math helpers (prompt v3 names them; Haiku used Math.floor in run 47287014936).
    "uniqueBy([1, 2, 3, 4], (x) => Math.floor(x / 2))",
    // Shapes from eval run 47323367945: try/catch, and keeping an input to show a change.
    "(() => { try { return JSON.stringify(uniqueBy([1, 2], (x) => x)); } catch (e) { return 'threw'; } })()",
    "((v) => { canCheckout(v, 1); return v; })([3, 1, 2])",
    "uniqueBy([1], (x) => { return x; })",
    "(() => { const r = canCheckout(1, 2); return r === true; })()",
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
    ["a block-bodied callback with a loop", "uniqueBy([1], (x) => { while (x) {} return x; })"],
    ["a callback reaching a global", "uniqueBy([1], (x) => process.env)"],
    ["the Function constructor", 'canCheckout(1, 2).constructor.constructor("return 1").call()'],
    ["the Function constructor by key", 'canCheckout(1, 2)["constructor"]'],
    ["a prototype", "uniqueBy([1], (x) => x.__proto__)"],
    ["a computed key from a value", "uniqueBy(['constructor'], (k) => canCheckout(1, 2)[k])"],
    ["a helper not on the list", "Object.assign(canCheckout(1, 2), {})"],
    ["randomness", "canCheckout(Math.random(), 2)"],
    ["a loop in a block", "(() => { for (;;) {} return canCheckout(1, 2); })()"],
    ["assignment to a name", "((v) => { v = process; return canCheckout(1, 2); })(1)"],
    ["let in a block", "(() => { let x = 1; return canCheckout(x, 2); })()"],
    ["finally", "(() => { try { return canCheckout(1, 2); } finally { } })()"],
    [
      "a global in a catch",
      "(() => { try { return canCheckout(1, 2); } catch { return process.env; } })()",
    ],
    ["a block with no export call", "(() => { return 1; })()"],
    ["a global method", "JSON.parse(canCheckout(1, 2))"],
    ["a forbidden object key", "subject({ __proto__: 1 })"],
    ["a method named constructor on an export", "Cart.constructor(1)"],
    ["an empty string", ""],
    ["something that does not parse", "canCheckout(1,"],
  ])("refuses %s", (_why, w) => {
    expect(lintWitness(w, NAMES)).toBe(false);
  });
});
