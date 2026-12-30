import { expect, test } from "vitest";
import { canCheckout } from "./cart.js";

test("under the limit", () => expect(canCheckout(50)).toBe(true));
test("over the limit", () => expect(canCheckout(150)).toBe(false));
