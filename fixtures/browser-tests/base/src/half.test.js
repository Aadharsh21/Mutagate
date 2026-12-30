import { expect, test } from "vitest";
import { half } from "./half.js";

test("halves", () => {
  expect(half(8)).toBe(4);
});
