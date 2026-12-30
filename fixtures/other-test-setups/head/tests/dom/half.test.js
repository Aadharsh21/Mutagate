import { expect, test } from "vitest";
import { half } from "../../src/half.js";

test("a negative number gives zero", () => {
  expect(half(-8)).toBe(0);
});
