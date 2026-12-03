import { expect, test } from "vitest";
import { applyCoupon, loyaltyTier, splitBill, subtotal, taxFor } from "./pricing.js";

test("subtotal adds price times quantity", () => {
  expect(
    subtotal([
      { price: 2, qty: 3 },
      { price: 1.5, qty: 2 },
    ]),
  ).toBe(9);
});
test("SAVE10 takes ten percent off", () => {
  expect(applyCoupon(100, "SAVE10")).toBe(90);
  expect(applyCoupon(100, undefined)).toBe(100);
});
test("tax in California", () => {
  expect(taxFor(100, "CA")).toBe(7.25);
});
test("splits a bill fairly", () => {
  expect(splitBill(10, 3)).toEqual([3.34, 3.33, 3.33]);
});
test("tiers", () => {
  expect(loyaltyTier(1500)).toBe("gold");
  expect(loyaltyTier(0)).toBe("bronze");
});
