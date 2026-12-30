import assert from "node:assert/strict";
import { test } from "node:test";
import { half } from "../../src/half.js";

test("zero stays zero", () => {
  assert.equal(half(0), 0);
});
