import { expect, test } from "vitest";
import { isBusy } from "./Badge.jsx";

test("busy above 10", () => {
  expect(isBusy(10)).toBe(false);
  expect(isBusy(11)).toBe(true);
});
