import { expect, test } from "vitest";
import { maskEmail, parseCsvLine, slugify, titleCase, truncate } from "./text.js";

test("slugify", () => {
  expect(slugify("  Hello, World!  ")).toBe("hello-world");
});
test("truncate long text", () => {
  expect(truncate("abcdefgh", 4)).toBe("abc…");
});
test("title case keeps small words lower", () => {
  expect(titleCase("the lord of the rings")).toBe("The Lord of the Rings");
});
test("masks an email", () => {
  expect(maskEmail("alice@example.com")).toBe("al***@example.com");
});
test("parses quoted fields", () => {
  expect(parseCsvLine('a,"b,c",d')).toEqual(["a", "b,c", "d"]);
});
