import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// fast-check 5 has no default export.
import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { GitDiffError, readDiff } from "../src/diff/git.js";
import { GIT_ENV } from "./helpers/fixture-repo.js";

const ENV = GIT_ENV;
const dirs: string[] = [];
const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, env: ENV, encoding: "utf8" }).trim();

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), "mutagate-diff-"));
  dirs.push(dir);
  git(dir, "init", "-q", "-b", "main");
  return dir;
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** Independent oracle: lines that git blame attributes to the head commit. */
function blamedToHead(dir: string, file: string): number[] {
  const head = git(dir, "rev-parse", "HEAD");
  const out = git(dir, "blame", "--porcelain", "--diff-algorithm=myers", "HEAD", "--", file);
  const lines: number[] = [];
  for (const l of out.split("\n")) {
    const m = /^([0-9a-f]{40}) \d+ (\d+)/.exec(l);
    if (m && m[1] === head) lines.push(Number(m[2]));
  }
  return lines.sort((a, b) => a - b);
}

describe("readDiff against real git", () => {
  it("matches git blame on random edits (property)", async () => {
    const line = fc.constantFrom("a", "b", "c", "-- x", "++ y", "--- z", "+++ w", "", " ");
    const fileArb = fc.array(line, { minLength: 0, maxLength: 25 });
    await fc.assert(
      fc.property(
        fileArb,
        fileArb,
        fc.boolean(),
        fc.boolean(),
        async (before, after, crlf, finalNewline) => {
          const dir = repo();
          const eol = crlf ? "\r\n" : "\n";
          const write = (lines: string[]): void => {
            writeFileSync(
              join(dir, "f.txt"),
              lines.join(eol) + (finalNewline && lines.length ? eol : ""),
            );
          };
          write(before);
          git(dir, "add", "-A");
          git(dir, "commit", "-q", "--allow-empty", "-m", "base");
          git(dir, "checkout", "-q", "-b", "feat");
          write(after);
          git(dir, "add", "-A");
          git(dir, "commit", "-q", "--allow-empty", "-m", "feat");
          const files = await readDiff(dir, "main");
          const parsed = (files.find((f) => f.path === "f.txt")?.ranges ?? []).flatMap((r) =>
            Array.from({ length: r.end - r.start + 1 }, (_, k) => r.start + k),
          );
          const expected = after.length === 0 ? [] : blamedToHead(dir, "f.txt");
          expect(parsed).toEqual(expected);
        },
      ),
      { numRuns: 40, seed: 20261121 },
    );
  }, 120_000);

  it("uses the three-dot diff: changes on the base branch after the split are ignored", async () => {
    const dir = repo();
    writeFileSync(join(dir, "a.ts"), "1\n2\n3\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");
    git(dir, "checkout", "-q", "-b", "feat");
    writeFileSync(join(dir, "a.ts"), "1\nTWO\n3\n");
    git(dir, "commit", "-qam", "feat");
    git(dir, "checkout", "-q", "main");
    writeFileSync(join(dir, "b.ts"), "main only\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "main moves on");
    git(dir, "checkout", "-q", "feat");
    expect(await readDiff(dir, "main")).toMatchObject([
      { path: "a.ts", status: "modified", ranges: [{ start: 2, end: 2 }] },
    ]);
  });

  it("run from a package folder, reads only that folder's changes, with paths relative to it", async () => {
    const dir = repo();
    mkdirSync(join(dir, "packages", "a", "src"), { recursive: true });
    writeFileSync(join(dir, "packages", "a", "src", "x.js"), "1\n");
    writeFileSync(join(dir, "root.js"), "1\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");
    git(dir, "checkout", "-q", "-b", "feat");
    writeFileSync(join(dir, "packages", "a", "src", "x.js"), "1\n2\n");
    writeFileSync(join(dir, "root.js"), "1\n2\n");
    git(dir, "commit", "-qam", "feat");
    const files = await readDiff(join(dir, "packages", "a"), "main");
    expect(files.map((f) => f.path)).toEqual(["src/x.js"]);
    expect((await readDiff(dir, "main")).map((f) => f.path).sort()).toEqual([
      "packages/a/src/x.js",
      "root.js",
    ]);
  });

  it("explains a missing base instead of crashing", async () => {
    const dir = repo();
    writeFileSync(join(dir, "a.ts"), "1\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "only");
    const err = await readDiff(dir, "origin/main").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitDiffError);
    expect((err as GitDiffError).fix).toMatch(/fetch-depth: 0/);
  });

  it("explains unrelated histories", async () => {
    const dir = repo();
    writeFileSync(join(dir, "a.ts"), "1\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "one");
    git(dir, "checkout", "-q", "--orphan", "other");
    git(dir, "commit", "-q", "--allow-empty", "-m", "two");
    const err = await readDiff(dir, "main").catch((e: unknown) => e);
    expect((err as GitDiffError).what).toMatch(/share no history/);
  });

  it("explains a folder that is not a repository", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mutagate-norepo-"));
    dirs.push(dir);
    const err = await readDiff(dir, "main").catch((e: unknown) => e);
    expect((err as GitDiffError).what).toMatch(/not inside a git repository/);
  });
});
