import { expect, test } from "vitest";
import { band } from "../../src/band.js";

test("high", () => expect(band(20)).toBe("high"));
test("limit", () => expect(band(10)).toBe("low"));
