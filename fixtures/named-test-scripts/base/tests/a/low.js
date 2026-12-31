import { expect, test } from "vitest";
import { band } from "../../src/band.js";

test("low", () => expect(band(1)).toBe("low"));
