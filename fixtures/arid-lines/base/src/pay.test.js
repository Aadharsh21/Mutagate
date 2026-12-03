import { expect, test } from "vitest";
import { pay } from "./pay.js";

test("doubles", () => expect(pay(2)).toBe(4));
