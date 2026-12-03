import { existsSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { fee } from "./fee.js";

test("small orders are free", () => expect(fee(10)).toBe(0));

// Deterministically flaky: fails on every other run in the same temp folder.
test("sometimes fails", () => {
  const marker = join(tmpdir(), "fixture-flaky-marker");
  const failNow = !existsSync(marker);
  if (failNow) writeFileSync(marker, "1");
  else rmSync(marker);
  expect(failNow ? fee(500) === -1 : true).toBe(true);
});
