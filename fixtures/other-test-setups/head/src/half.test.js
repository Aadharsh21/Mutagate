import { expect, test } from "vitest";
import { half } from "./half.js";

test("halves", () => {
  expect(half(8)).toBe(4);
});

test("halves an odd number", () => {
  expect(half(5)).toBe(2.5);
});
