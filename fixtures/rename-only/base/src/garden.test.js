import { expect, test } from "vitest";
import * as m from "./garden.js";

test("keeps non-empty", () => {
  const fn = m.listGardens ?? m.listPhantoms;
  expect(fn([{ size: 1 }, { size: 0 }])).toEqual([{ size: 1 }]);
});
