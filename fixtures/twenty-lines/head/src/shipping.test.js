import { expect, test } from "vitest";
import { shippingCost } from "./shipping.js";

test("rejects a weight of zero", () => {
  expect(() => shippingCost(0, "city", false)).toThrow();
});
test("light parcel in the city", () => {
  expect(shippingCost(1, "city", false)).toBe(5);
});
test("heavy parcel to a remote zone", () => {
  expect(shippingCost(4, "remote", false)).toBe(16);
});
test("local delivery is cheaper", () => {
  expect(shippingCost(1, "local", false)).toBe(3);
});
test("members get a discount on large orders", () => {
  expect(shippingCost(10, "city", true)).toBe(15.3);
});
