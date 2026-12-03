import { expect, test } from "vitest";
import { discount } from "./discount.js";

test("small orders pay full price", () => {
  expect(discount(5, true)).toBe(5);
});
test("members get 10% off from 10", () => {
  expect(discount(10, true)).toBe(9);
});
test("others pay full price", () => {
  expect(discount(20, false)).toBe(20);
});
