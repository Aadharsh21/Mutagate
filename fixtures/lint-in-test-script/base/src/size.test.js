import { expect, test } from "vitest";
import { isBig } from "./size.js";

test("big", () => expect(isBig(50)).toBe(true));
test("small", () => expect(isBig(1)).toBe(false));
