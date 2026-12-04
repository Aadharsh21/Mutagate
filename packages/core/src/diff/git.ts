/**
 * Runs git for stage 1. Every flag that user config could change is pinned, so the
 * same commits always give the same ranges: prefixes, quoting, renames, external diff
 * drivers, text conversion and the diff algorithm.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseUnifiedDiff, type ChangedFile } from "./parse.js";

const run = promisify(execFile);

/** An error a user can hit: says what happened, why, and what to do. */
export class GitDiffError extends Error {
  override name = "GitDiffError";
  constructor(
    readonly what: string,
    readonly why: string,
    readonly fix: string,
  ) {
    super(`${what}\n  Why: ${why}\n  Fix: ${fix}`);
  }
}

async function git(
  cwd: string,
  args: string[],
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await run("git", args, {
      cwd,
      maxBuffer: 256 * 1024 * 1024,
      encoding: "utf8",
    });
    return { ok: true, stdout, stderr };
  } catch (e) {
    const err = e as { code?: string | number; stdout?: string; stderr?: string };
    if (err.code === "ENOENT") {
      throw new GitDiffError(
        "git is not installed or not on PATH.",
        "Mutagate reads the pull request's changes with git.",
        "Install git and run again.",
      );
    }
    return { ok: false, stdout: err.stdout ?? "", stderr: err.stderr ?? "" };
  }
}

export const DIFF_ARGS = [
  "-c",
  "core.quotePath=true",
  "diff",
  "--unified=0",
  "--no-color",
  "--no-ext-diff",
  "--no-textconv",
  "--src-prefix=a/",
  "--dst-prefix=b/",
  "--find-renames",
  "--diff-algorithm=myers",
  // Run from a package folder inside a monorepo: only that folder's changes, with paths
  // relative to it (git-diff docs, --relative). A no-op at the repository root.
  "--relative",
] as const;

/**
 * Lines added or changed on `head` since it split from `base` (three-dot diff, plan 6.1).
 * Fails with a fix-it message when the base is missing or shares no history, which is
 * what a shallow CI checkout looks like.
 */
export async function readDiff(cwd: string, base: string, head = "HEAD"): Promise<ChangedFile[]> {
  const inside = await git(cwd, ["rev-parse", "--is-inside-work-tree"]);
  if (!inside.ok) {
    throw new GitDiffError(
      `${cwd} is not inside a git repository.`,
      "Mutagate compares two commits of a repository.",
      "Run Mutagate from inside the repository's folder.",
    );
  }
  for (const ref of [base, head]) {
    const found = await git(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    if (!found.ok) {
      throw new GitDiffError(
        `Cannot find the commit "${ref}".`,
        "CI checkouts often fetch only the pull request's own commit, so the base branch is missing.",
        `Fetch it first (git fetch origin ${ref}), or check out with full history (actions/checkout with fetch-depth: 0).`,
      );
    }
  }
  const mb = await git(cwd, ["merge-base", base, head]);
  if (!mb.ok) {
    throw new GitDiffError(
      `"${base}" and "${head}" share no history.`,
      "Either the clone is shallow, so the commit where they split is missing, or the branches are unrelated.",
      "Use a full clone (actions/checkout with fetch-depth: 0, or git fetch --unshallow) and check the base name.",
    );
  }
  const diff = await git(cwd, [...DIFF_ARGS, `${base}...${head}`]);
  if (!diff.ok) {
    throw new GitDiffError(
      `git diff ${base}...${head} failed.`,
      diff.stderr.trim() || "git gave no reason.",
      "Run the same git diff by hand to see the problem.",
    );
  }
  return parseUnifiedDiff(diff.stdout);
}

/**
 * The file as it was where `head` split from `base`, or null if it did not exist there.
 * Used to tell a real change from a rename or reformat.
 */
export async function readBaseFile(
  cwd: string,
  base: string,
  path: string,
  head = "HEAD",
): Promise<string | null> {
  const mb = await git(cwd, ["merge-base", base, head]);
  if (!mb.ok) return null;
  const shown = await git(cwd, ["show", `${mb.stdout.trim()}:${path}`]);
  return shown.ok ? shown.stdout : null;
}
