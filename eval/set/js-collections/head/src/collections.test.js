import { expect, test } from "vitest";
import { chunk, groupBy, mergeSorted, paginate, uniqueBy } from "./collections.js";

test("chunks", () => {
  expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
});
test("unique by key keeps the first", () => {
  expect(
    uniqueBy(
      [
        { id: 1, n: "a" },
        { id: 1, n: "b" },
      ],
      (x) => x.id,
    ),
  ).toEqual([{ id: 1, n: "a" }]);
});
test("groups", () => {
  expect(groupBy(["ab", "ac", "b"], (s) => s[0])).toEqual({ a: ["ab", "ac"], b: ["b"] });
});
test("paginates", () => {
  expect(paginate([1, 2, 3, 4, 5], 2, 2)).toEqual({ items: [3, 4], page: 2, pages: 3 });
});
test("merges", () => {
  expect(mergeSorted([1, 4], [2, 3])).toEqual([1, 2, 3, 4]);
});
