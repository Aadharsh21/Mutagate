/**
 * Detector: tests that never run (plan Phase 2). A test file the pull request added or
 * changed that the runner does not collect proves nothing, however good it looks
 * (Phase 0: michaellatman/mcp-get#131 added a `.test.js` file to a Jest setup that only
 * collects `*.test.ts`).
 *
 * The runner itself says which files it collects (`vitest list --filesOnly --json`,
 * `jest --listTests --json`), and when asked to run a file it does not collect it prints
 * the patterns that left it out. Both were checked by experiment (research log Q8).
 */
import { runCommand, tempEnv } from "../execute/process.js";
import {
  realRootOf,
  repoPath,
  repoScriptHints,
  runnerCommand,
  type RunnerKind,
} from "../execute/runners.js";
import type { WorkDir } from "../execute/workdir.js";

export type UncollectedTest = { file: string; reason: string };

/** A file named like a test, not a helper or fixture that sits in a test folder. */
export const TEST_FILE_NAME = /(?:^|\/)__tests__\/.+\.[cm]?[jt]sx?$|\.(?:test|spec)\.[cm]?[jt]sx?$/;

type Runner = Exclude<RunnerKind, "command">;

function listArgs(runner: Runner): string[] {
  return runner === "vitest"
    ? ["list", "--filesOnly", "--json"]
    : ["--listTests", "--json", "--ci"];
}

/** Absolute paths from either runner's JSON listing, made relative to `root`. */
export function parseListing(stdout: string, root: string): Set<string> | null {
  const start = stdout.indexOf("[");
  if (start < 0) return null;
  try {
    const data = JSON.parse(stdout.slice(start)) as unknown;
    if (!Array.isArray(data)) return null;
    const files = data.map((x) =>
      typeof x === "string"
        ? x
        : typeof x === "object" && x !== null
          ? (x as { file?: unknown }).file
          : undefined,
    );
    if (files.some((f) => typeof f !== "string")) return null;
    const realRoot = realRootOf(root);
    return new Set((files as string[]).map((f) => repoPath(realRoot, f)));
  } catch {
    return null;
  }
}

/** The runner's own explanation: the pattern lines it prints when no file matches. */
export function reasonFrom(output: string, runner: Runner): string {
  // eslint-disable-next-line no-control-regex
  const text = output.replace(/\x1b\[[0-9;]*m/g, "");
  const keys =
    runner === "vitest"
      ? ["include", "exclude"]
      : ["testMatch", "testPathIgnorePatterns", "testRegex"];
  const found: string[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*([A-Za-z]+):\s*(.*?)\s*$/.exec(line);
    if (!m?.[1] || !keys.includes(m[1])) continue;
    const value = (m[2] ?? "").replace(/(?:^|\s+)-\s+\d+ match(?:es)?$/, "").trim();
    if (value) found.push(`${m[1]}: ${value}`);
  }
  const name = runner === "vitest" ? "Vitest" : "Jest";
  return found.length
    ? `${name} does not collect it. Its patterns are ${found.join("; ")}.`
    : `${name} does not collect it and printed no pattern that explains why.`;
}

/**
 * Changed test files the runner never runs. `{ off }` when the runner could not list its
 * files, so the report can say the detector was off instead of claiming none.
 */
export async function findUncollected(
  work: WorkDir,
  runner: Runner,
  files: string[],
): Promise<UncollectedTest[] | { off: string }> {
  const tests = files.filter((f) => TEST_FILE_NAME.test(f));
  if (tests.length === 0) return [];
  const bin = runnerCommand(work.path, runner);
  const hints = repoScriptHints(work.path, runner);
  const env = { ...hints.env, ...tempEnv(work.tmp), FORCE_COLOR: "0", NO_COLOR: "1" };
  const listed = await runCommand(bin.command, [...bin.args, ...listArgs(runner), ...hints.args], {
    cwd: work.path,
    timeoutMs: 120_000,
    env,
  });
  const collected = parseListing(listed.stdout, work.path);
  if (!collected)
    return { off: `${runner} could not list its test files (exit ${String(listed.exitCode)})` };
  const out: UncollectedTest[] = [];
  for (const file of tests.sort()) {
    if (collected.has(file)) continue;
    const args = runner === "vitest" ? ["run", file] : [file, "--ci"];
    const r = await runCommand(bin.command, [...bin.args, ...args, ...hints.args], {
      cwd: work.path,
      timeoutMs: 120_000,
      env,
    });
    out.push({ file, reason: reasonFrom(`${r.stdout}\n${r.stderr}`, runner) });
  }
  return out;
}
