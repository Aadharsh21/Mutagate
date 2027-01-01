/**
 * Detector: tests that never run (plan Phase 2). A test file the pull request added or
 * changed that the runner does not collect proves nothing, however good it looks
 * (Phase 0: michaellatman/mcp-get#131 added a `.test.js` file to a Jest setup that only
 * collects `*.test.ts`).
 *
 * The runner itself says which files it collects (`vitest list --filesOnly --json`,
 * `jest --listTests --json`), and when asked to run a file it does not collect it prints
 * the patterns that left it out. Both were checked by experiment (research log Q8).
 *
 * A project can have more than one test setup: a second config behind `test:dom`, or a
 * `node --test` suite next to Vitest. A file such a script runs does run, only not here, so it
 * is reported as that and never as a test that never runs.
 */
import { globToRegExp } from "../config.js";
import { runCommand, tempEnv } from "../execute/process.js";
import {
  readScripts,
  realRootOf,
  repoPath,
  repoScriptHints,
  runnerCommand,
  scriptHints,
  type RunnerKind,
  type ScriptHints,
} from "../execute/runners.js";
import type { WorkDir } from "../execute/workdir.js";

export type UncollectedTest = {
  file: string;
  reason: string;
  /** The package.json script that does run this file, with another config or another runner. */
  runBy?: string;
  /** A script that starts a runner Mutagate cannot ask for its files, so it may run this one. */
  mayBeRunBy?: string;
};

/** What the report says about one changed test file the runner did not collect. */
export function uncollectedLine(u: UncollectedTest): string {
  if (u.mayBeRunBy !== undefined)
    return `Test file Mutagate did not run: ${u.file}. The script "${u.mayBeRunBy}" starts another test runner that may run it, and Mutagate did not start that one. Planted bugs that file would catch are counted as missed here.`;
  return u.runBy === undefined
    ? `Test file that never runs: ${u.file}. ${u.reason}`
    : `Test file Mutagate did not run: ${u.file}. The script "${u.runBy}" runs it, but with a different setup from the one Mutagate used. Planted bugs that file would catch are counted as missed here.`;
}

/** What the report says when the test script runs more tests than the ones Mutagate used. */
export function otherScriptsLine(scripts: string[]): string {
  return `Mutagate did not run the tests of: ${scripts.join(", ")}. The test script calls ${scripts.length === 1 ? "that script" : "those scripts"} too, and Mutagate uses one setup per run. Planted bugs only those tests would catch are counted as missed here. To use another setup, set "testScript" in mutagate.config.json.`;
}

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

export type OtherSetup = { script: string } & (
  { hints: ScriptHints; kind: Runner } | { patterns: RegExp[] }
);

/**
 * The test setups in package.json besides the one Mutagate used: scripts that start Vitest or
 * Jest with a different config, and scripts with "test" in their name whose command names test
 * files itself (`node --test tests/*.test.mjs`).
 */
export function otherSetups(
  scripts: Record<string, string>,
  used: Runner,
  usedArgs: string[],
): OtherSetup[] {
  const out: OtherSetup[] = [];
  for (const [script, command] of Object.entries(scripts)) {
    let starts = false;
    for (const kind of ["vitest", "jest"] as const) {
      const hints = scriptHints(command, kind);
      starts ||= hints.found;
      if (hints.found && (kind !== used || hints.args.join(" ") !== usedArgs.join(" ")))
        out.push({ script, kind, hints });
    }
    if (starts || !/test/i.test(script)) continue;
    const patterns = command
      .split(/\s+/)
      .map((t) => t.replace(/^["']|["']$/g, "").replace(/^\.\//, ""))
      .filter((t) => /\.(?:test|spec)\.[^/]+$/.test(t))
      .map(globToRegExp);
    if (patterns.length > 0) out.push({ script, patterns });
  }
  return out;
}

/** Runners that find their own test files, from a config Mutagate does not read. */
const OTHER_RUNNER =
  /(?:^|[\s/])(?:playwright test|cypress run|mocha|ava|bun test|node (?:\S+ )*--test|tsx (?:\S+ )*--test)(?=\s|$)/;

/** The first script that starts such a runner without naming test files. */
export function unlistedSetup(scripts: Record<string, string>): string | undefined {
  return Object.keys(scripts).find(
    (s) => OTHER_RUNNER.test(scripts[s] ?? "") && !/\.(?:test|spec)\./.test(scripts[s] ?? ""),
  );
}

/** The files a runner collects with these hints, or null when it could not list them. */
export async function collect(
  work: WorkDir,
  runner: Runner,
  hints: ScriptHints,
): Promise<{ files: Set<string> | null; exitCode: number | null }> {
  const bin = runnerCommand(work.path, runner, hints.nodeArgs);
  const listed = await runCommand(bin.command, [...bin.args, ...listArgs(runner), ...hints.args], {
    cwd: work.path,
    timeoutMs: 120_000,
    env: { ...hints.env, ...tempEnv(work.tmp), FORCE_COLOR: "0", NO_COLOR: "1" },
  });
  return { files: parseListing(listed.stdout, work.path), exitCode: listed.exitCode };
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
  const hints = repoScriptHints(work.path, runner, work.testScript);
  const bin = runnerCommand(work.path, runner, hints.nodeArgs);
  const env = { ...hints.env, ...tempEnv(work.tmp), FORCE_COLOR: "0", NO_COLOR: "1" };
  const { files: collected, exitCode } = await collect(work, runner, hints);
  if (!collected)
    return { off: `${runner} could not list its test files (exit ${String(exitCode)})` };
  const missed = tests.filter((f) => !collected.has(f)).sort();
  const runBy = new Map<string, string>();
  const scripts = readScripts(work.path);
  for (const setup of otherSetups(scripts, runner, hints.args)) {
    const left = missed.filter((f) => !runBy.has(f));
    if (left.length === 0) break;
    const files = "patterns" in setup ? null : (await collect(work, setup.kind, setup.hints)).files;
    for (const f of left)
      if ("patterns" in setup ? setup.patterns.some((p) => p.test(f)) : files?.has(f))
        runBy.set(f, setup.script);
  }
  const maybe = unlistedSetup(scripts);
  const out: UncollectedTest[] = [];
  for (const file of missed) {
    const script = runBy.get(file);
    const args = runner === "vitest" ? ["run", file] : [file, "--ci"];
    const r = await runCommand(bin.command, [...bin.args, ...args, ...hints.args], {
      cwd: work.path,
      timeoutMs: 120_000,
      env,
    });
    const reason = reasonFrom(`${r.stdout}\n${r.stderr}`, runner);
    out.push({
      file,
      reason,
      ...(script !== undefined
        ? { runBy: script }
        : maybe !== undefined
          ? { mayBeRunBy: maybe }
          : {}),
    });
  }
  return out;
}
