import { expect, test } from "vitest";
import { half } from "./half.js";

test("negative numbers give zero", () => {
  expect(half(-4)).toBe(0);
});
