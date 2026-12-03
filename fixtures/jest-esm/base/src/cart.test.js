import { expect, test } from "@jest/globals";
import { canCheckout } from "./cart.js";

test("under limit", () => expect(canCheckout(50, 100)).toBe(true));
test("over limit", () => expect(canCheckout(150, 100)).toBe(false));
