import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseUnifiedDiff, unquoteGitPath } from "../src/diff/parse.js";

const fixture = readFileSync(new URL("./fixtures/diff/tricky.diff", import.meta.url), "utf8");

describe("parseUnifiedDiff on a real git diff", () => {
  const files = parseUnifiedDiff(fixture);
  const byPath = new Map(files.map((f) => [f.path, f]));

  it("keeps only the + side of each hunk, with an omitted count meaning one line", () => {
    expect(byPath.get("keep.ts")?.ranges).toEqual([
      { start: 2, end: 2 },
      { start: 5, end: 5 },
    ]);
  });

  it("treats a +c,0 hunk as a pure deletion with nothing to mutate", () => {
    // keep.ts has "@@ -4 +3,0 @@": no range for it
    expect(byPath.get("keep.ts")?.ranges.some((r) => r.start === 3)).toBe(false);
  });

  it("drops deleted files, binary files and mode-only changes", () => {
    expect(byPath.has("del.ts")).toBe(false);
    expect(byPath.has("bin.dat")).toBe(false);
    expect(byPath.has("mode.sh")).toBe(false);
  });

  it("follows a rename to its new path and keeps the old path", () => {
    expect(byPath.get("new name.ts")).toEqual({
      path: "new name.ts",
      oldPath: "old name.ts",
      status: "renamed",
      ranges: [{ start: 3, end: 3 }],
      hunks: [{ oldStart: 3, oldCount: 1, newStart: 3, newCount: 1 }],
    });
  });

  it("handles paths with spaces (git adds a trailing tab) and new files", () => {
    expect(byPath.get("added file.ts")).toEqual({
      path: "added file.ts",
      status: "added",
      ranges: [{ start: 1, end: 2 }],
      hunks: [{ oldStart: 0, oldCount: 0, newStart: 1, newCount: 2 }],
    });
  });

  it("decodes git's quoted octal paths", () => {
    expect(byPath.get("ünï.ts")?.ranges).toEqual([{ start: 1, end: 1 }]);
  });

  it("handles CRLF content and 'No newline at end of file' markers", () => {
    expect(byPath.get("crlf.ts")?.ranges).toEqual([{ start: 2, end: 2 }]);
    expect(byPath.get("nonl.ts")?.ranges).toEqual([{ start: 1, end: 1 }]);
  });

  it("returns files in path order", () => {
    expect(files.map((f) => f.path)).toEqual([
      "added file.ts",
      "crlf.ts",
      "keep.ts",
      "new name.ts",
      "nonl.ts",
      "ünï.ts",
    ]);
  });
});

describe("parseUnifiedDiff edge cases", () => {
  it("does not mistake removed or added lines that start with --- or +++ for file headers", () => {
    const diff = [
      "diff --git a/q.sql b/q.sql",
      "index 1..2 100644",
      "--- a/q.sql",
      "+++ b/q.sql",
      "@@ -1,2 +1,2 @@",
      "--- old comment",
      "-x",
      "+++ new comment",
      "+y",
      "",
    ].join("\n");
    expect(parseUnifiedDiff(diff)).toEqual([
      {
        path: "q.sql",
        status: "modified",
        ranges: [{ start: 1, end: 2 }],
        hunks: [{ oldStart: 1, oldCount: 2, newStart: 1, newCount: 2 }],
      },
    ]);
  });

  it("merges a file split across hunks into sorted, non-overlapping ranges", () => {
    const diff = [
      "diff --git a/f b/f",
      "--- a/f",
      "+++ b/f",
      "@@ -9 +9 @@",
      "-a",
      "+b",
      "@@ -1 +1,2 @@",
      "-c",
      "+d",
      "+e",
      "",
    ].join("\n");
    expect(parseUnifiedDiff(diff)[0]?.ranges).toEqual([
      { start: 1, end: 2 },
      { start: 9, end: 9 },
    ]);
  });

  it("keeps both sides of every hunk, in diff order, including pure deletions", () => {
    const diff = [
      "diff --git a/f b/f",
      "--- a/f",
      "+++ b/f",
      "@@ -2 +2 @@",
      "-a",
      "+b",
      "@@ -4 +3,0 @@",
      "-gone",
      "@@ -7,0 +7,2 @@",
      "+x",
      "+y",
      "",
    ].join("\n");
    const [f] = parseUnifiedDiff(diff);
    expect(f?.hunks).toEqual([
      { oldStart: 2, oldCount: 1, newStart: 2, newCount: 1 },
      { oldStart: 4, oldCount: 1, newStart: 3, newCount: 0 },
      { oldStart: 7, oldCount: 0, newStart: 7, newCount: 2 },
    ]);
    expect(f?.ranges).toEqual([
      { start: 2, end: 2 },
      { start: 7, end: 8 },
    ]);
  });

  it("returns nothing for an empty diff", () => {
    expect(parseUnifiedDiff("")).toEqual([]);
  });

  it("rejects a hunk that ends early instead of guessing", () => {
    const diff = ["diff --git a/f b/f", "--- a/f", "+++ b/f", "@@ -1 +1,3 @@", "-a", "+b", ""].join(
      "\n",
    );
    expect(() => parseUnifiedDiff(diff)).toThrow(/hunk.*f.*expected 3 added lines, found 1/);
  });
});

describe("unquoteGitPath", () => {
  it("leaves plain paths alone and decodes C-style quoting", () => {
    expect(unquoteGitPath("src/a.ts")).toBe("src/a.ts");
    expect(unquoteGitPath('"a/\\303\\274.ts"')).toBe("a/ü.ts");
    expect(unquoteGitPath('"tab\\there \\"q\\" back\\\\slash"')).toBe('tab\there "q" back\\slash');
  });
});
