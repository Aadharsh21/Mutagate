import { expect, test } from "vitest";
import { bumpVersion, clamp, median, parseQuery, validatePassword } from "./held.js";

test("a strong password has no problems", () => {
  expect(validatePassword("Correct-Horse-9")).toEqual([]);
});
test("parses a query string", () => {
  expect(parseQuery("?a=1&b=two+words")).toEqual({ a: "1", b: "two words" });
});
test("clamps", () => {
  expect(clamp(15, 0, 10)).toBe(10);
});
test("bumps the minor version", () => {
  expect(bumpVersion("1.4.2", "minor")).toBe("1.5.0");
});
test("median of an odd list", () => {
  expect(median([3, 1, 2])).toBe(2);
});
