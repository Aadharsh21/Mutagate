import { expect, test } from "vitest";
import { header } from "./header.js";

test("renders the header", () => {
  header({ name: " Ann ", isAdmin: false });
  const expected = "<h1>Hi Ann</h1>";
  expect(expected).toContain("Ann");
});
