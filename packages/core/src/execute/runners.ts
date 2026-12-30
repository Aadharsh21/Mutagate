/**
 * Test runner adapters. Vitest and Jest are run directly from the repository's own
 * node_modules (never npx, which may reach the network) with a JSON reporter, so a
 * kill is read from structured results, never from console text (CLAUDE.md section 7).
 * A "command" runner has only an exit code and says so in the report.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

export type RunnerKind = "vitest" | "jest" | "command";

export type TestOutcome = {
  /** The runner produced a readable structured report. */
  reported: boolean;
  total: number;
  failed: string[];
  passed: string[];
  /** Test files that failed to load or run at all. */
  suiteErrors: number;
  /** Test files that failed to load, as repository paths. */
  brokenSuites: string[];
  /** Failure text from the runner's report (failed tests, then suites that failed to load), trimmed. */
  messages: string[];
};

export type Invocation = { command: string; args: string[] };

export type PackageJson = {
  devDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
  scripts?: Record<string, string>;
};

/**
 * Vitest or Jest from the package's dependencies, or, in a workspace where the runner is
 * installed once at the top (hoisted), from a `test` script that calls it directly while
 * `installed(kind)` says it is in node_modules.
 */
export function detectRunner(
  pkgJson: PackageJson,
  installed: (kind: "vitest" | "jest") => boolean = () => false,
): RunnerKind {
  const deps = { ...pkgJson.dependencies, ...pkgJson.devDependencies };
  if ("vitest" in deps) return "vitest";
  if ("jest" in deps) return "jest";
  for (const kind of ["vitest", "jest"] as const)
    if (installed(kind) && scriptHints(pkgJson.scripts?.test, kind).found) return kind;
  return "command";
}

/**
 * Why no runner was found and what to do, from the package's test script. A script that
 * hands the tests to other packages (cd into another folder, turbo, nx, lerna, pnpm
 * --filter, npm -w, yarn workspace) means the tests live in a package folder: Phase 4, ajnart/dcm and
 * Huxpro/vue-lynx.
 */
export function noRunnerHelp(pkgJson: PackageJson): { why: string; fix: string } {
  const script = pkgJson.scripts?.test;
  const delegates =
    script !== undefined &&
    /^\s*cd\s+\S+\s*&&|\b(?:turbo|nx|lerna)\b|\bpnpm\b.*(?:\s-r\b|--recursive|--filter|\s-F\b)|\bnpm\b.*(?:\s-w\b|--workspace)|\byarn\s+workspaces?\b/.test(
      script,
    );
  if (delegates)
    return {
      why: `the test script "${script}" hands the tests to other packages, so there is no runner at this folder.`,
      fix: "run Mutagate inside the package that holds the tests and the changed code: mutagate run --cwd <package folder>.",
    };
  return {
    why: `this version runs Vitest or Jest, found in package.json${script ? ` (the test script is "${script}")` : " (there is no test script)"}.`,
    fix: 'if the tests use Vitest or Jest, set "runner": "vitest" or "jest" in mutagate.config.json.',
  };
}

export type ScriptHints = {
  /** True when the script calls the runner. */
  found: boolean;
  env: Record<string, string>;
  args: string[];
};

/**
 * What the repository's own `test` script adds to the runner, so Mutagate runs the tests
 * the way the project does: leading `NAME=value` settings (also after `cross-env`), such as
 * `NODE_OPTIONS=--experimental-vm-modules` for ESM Jest, and the config file flag. Other
 * flags (watch mode, coverage, reporters) are left out on purpose. Phase 4: michaellatman/
 * mcp-get could not load a test file without its NODE_OPTIONS.
 */
export function scriptHints(script: string | undefined, kind: "vitest" | "jest"): ScriptHints {
  const hints: ScriptHints = { found: false, env: {}, args: [] };
  if (!script) return hints;
  const runnerToken = (t: string): boolean => t === kind || t.endsWith(`/${kind}`);
  const segment = script
    .split(/&&|\|\||;/)
    .map((p) => p.trim())
    .find((p) => p.split(/\s+/).some(runnerToken));
  if (!segment) return hints;
  hints.found = true;
  const tokens = segment.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [];
  const unquote = (t: string): string =>
    t.replace(/^(["'])(.*)\1$/, "$2").replace(/=(["'])(.*)\1$/, "=$2");
  let i = 0;
  for (; i < tokens.length && !runnerToken(tokens[i] ?? ""); i++) {
    const m = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(unquote(tokens[i] ?? ""));
    if (m?.[1] && m[2] !== undefined) hints.env[m[1]] = m[2];
  }
  for (i++; i < tokens.length; i++) {
    const t = unquote(tokens[i] ?? "");
    if (t === "--config" || t === "-c") {
      const v = tokens[i + 1];
      if (v !== undefined) hints.args.push("--config", unquote(v));
      i++;
    } else if (t.startsWith("--config=")) hints.args.push(t);
  }
  return hints;
}

/** scriptHints for the package.json in `root`. */
export function repoScriptHints(root: string, kind: "vitest" | "jest"): ScriptHints {
  try {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
    };
    return scriptHints(pkg.scripts?.test, kind);
  } catch {
    return { found: false, env: {}, args: [] };
  }
}

/**
 * Where a package is installed for code in `root`: the nearest node_modules at or above it, as
 * Node looks it up. In a workspace the runner is often installed only at the top.
 */
export function installedFolder(root: string, name: string): string | null {
  for (let d = root; ; d = dirname(d)) {
    const at = join(d, "node_modules", name);
    if (existsSync(join(at, "package.json"))) return at;
    if (dirname(d) === d) return null;
  }
}

/**
 * How to start a runner from the repository's own install: Node on the package's bin
 * script. Starting `node_modules/.bin/<name>` directly fails on Windows, where it is a
 * .cmd file that Node will not spawn without a shell.
 */
export function runnerCommand(root: string, kind: Exclude<RunnerKind, "command">): Invocation {
  const pkgFile = join(
    installedFolder(root, kind) ?? join(root, "node_modules", kind),
    "package.json",
  );
  try {
    const pkg = JSON.parse(readFileSync(pkgFile, "utf8")) as {
      bin?: string | Record<string, string>;
    };
    const entry = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.[kind];
    if (entry !== undefined)
      return { command: process.execPath, args: [join(dirname(pkgFile), entry)] };
  } catch {
    // not installed where expected; fall through to the .bin link, which reports itself
  }
  return { command: join(root, "node_modules", ".bin", kind), args: [] };
}

/** Major version of the installed runner, or undefined when it cannot be read. */
export function runnerMajor(
  root: string,
  kind: Exclude<RunnerKind, "command">,
): number | undefined {
  const folder = installedFolder(root, kind);
  if (folder === null) return undefined;
  try {
    const { version } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as {
      version?: unknown;
    };
    const m = typeof version === "string" ? /^(\d+)\./.exec(version) : null;
    return m ? Number(m[1]) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Flags that cap a run's test workers. Vitest 1 to 3 also need `--minWorkers`, or a cap below
 * the default minimum is refused; Vitest 4 dropped `--minWorkers` (vitest.dev CLI, read
 * 2026-12-22). Before 1.0 the names differ, so no cap: the run behaves as before.
 */
function workerFlags(kind: Exclude<RunnerKind, "command">, root: string, n: number): string[] {
  if (kind === "jest") return [`--maxWorkers=${String(n)}`];
  const major = runnerMajor(root, kind);
  if (major === undefined || major < 1) return [];
  return major < 4
    ? ["--minWorkers=1", `--maxWorkers=${String(n)}`]
    : [`--maxWorkers=${String(n)}`];
}

/**
 * Command for a run. `related` limits the run to tests related to that source file;
 * `only` runs just that test file (Vitest file filter, Jest `--runTestsByPath`);
 * `maxWorkers` caps the runner's own workers when several runs share the machine.
 */
export function invocation(
  kind: Exclude<RunnerKind, "command">,
  root: string,
  outFile: string,
  opts: { related?: string | string[]; only?: string; bail: boolean; maxWorkers?: number },
): Invocation {
  const bin = runnerCommand(root, kind);
  const hints = repoScriptHints(root, kind);
  if (kind === "vitest") {
    const related = opts.related === undefined ? [] : [opts.related].flat();
    // Vitest reads these names from the `root` in its config, which can be a subfolder; a full
    // path means the same file from anywhere. The real path, because that is what Vite uses.
    const args = opts.related
      ? ["related", ...related.map((f) => resolve(realRootOf(root), f)), "--run"]
      : opts.only
        ? ["run", opts.only]
        : ["run"];
    args.push("--reporter=json", `--outputFile=${outFile}`, "--passWithNoTests");
    if (opts.bail) args.push("--bail=1");
    if (opts.maxWorkers !== undefined) args.push(...workerFlags(kind, root, opts.maxWorkers));
    return { command: bin.command, args: [...bin.args, ...args, ...hints.args] };
  }
  const args = ["--ci", "--json", `--outputFile=${outFile}`, "--passWithNoTests"];
  if (opts.related) args.push("--findRelatedTests", ...[opts.related].flat());
  else if (opts.only) args.push("--runTestsByPath", opts.only);
  if (opts.maxWorkers !== undefined) args.push(...workerFlags(kind, root, opts.maxWorkers));
  // No --bail for Jest: Jest 30 with --bail exited without writing --outputFile in our runs
  // (docs/research-log.md Q12), and a missing report reads as a crash. The mutant still dies
  // on the first failure; the run just finishes the remaining files.
  return { command: bin.command, args: [...bin.args, ...args, ...hints.args] };
}

type JsonReport = {
  numTotalTests?: number;
  numFailedTestSuites?: number;
  testResults?: {
    name: string;
    status?: string;
    message?: string;
    assertionResults?: {
      fullName?: string;
      title?: string;
      status: string;
      failureMessages?: string[];
    }[];
  }[];
};

export function realRootOf(root: string): string {
  try {
    return realpathSync.native(root);
  } catch {
    return root;
  }
}

/**
 * A runner's absolute file path as a repository path with "/" separators. Runners report
 * real paths, so the root is compared as a real path too: on macOS the temp folder
 * /var/... is really /private/var/..., and a plain relative() would climb out with "..".
 */
export function repoPath(realRoot: string, file: string): string {
  let real = file;
  try {
    real = realpathSync.native(file);
  } catch {
    // a suite that failed to load may name a file that no longer exists
  }
  return relative(realRoot, real).split(sep).join("/");
}

/** Read a Jest-format JSON report (Vitest writes the same format). */
export function readJsonReport(file: string, root: string): TestOutcome {
  const empty: TestOutcome = {
    reported: false,
    total: 0,
    failed: [],
    passed: [],
    suiteErrors: 0,
    brokenSuites: [],
    messages: [],
  };
  if (!existsSync(file)) return empty;
  let data: JsonReport;
  try {
    data = JSON.parse(readFileSync(file, "utf8")) as JsonReport;
  } catch {
    return empty;
  }
  const failed: string[] = [];
  const passed: string[] = [];
  let suiteErrors = 0;
  const brokenSuites: string[] = [];
  const messages: string[] = [];
  const trim = (m: string): string => m.split("\n").slice(0, 12).join("\n").slice(0, 1500);
  const realRoot = realRootOf(root);
  for (const suite of data.testResults ?? []) {
    const rel = repoPath(realRoot, suite.name);
    const asserts = suite.assertionResults ?? [];
    if (suite.status === "failed" && asserts.every((a) => a.status !== "failed")) {
      suiteErrors++;
      brokenSuites.push(rel);
      if (suite.message) messages.push(trim(suite.message));
    }
    for (const a of asserts) {
      const id = `${rel} > ${a.fullName ?? a.title ?? "?"}`;
      if (a.status === "passed") passed.push(id);
      else if (a.status === "failed") {
        failed.push(id);
        for (const m of a.failureMessages ?? []) messages.push(trim(`${id}: ${m}`));
      }
    }
  }
  return {
    reported: true,
    total: data.numTotalTests ?? passed.length + failed.length,
    failed: failed.sort(),
    passed: passed.sort(),
    suiteErrors: Math.max(
      suiteErrors,
      data.numFailedTestSuites && failed.length === 0 ? data.numFailedTestSuites : 0,
    ),
    brokenSuites: brokenSuites.sort(),
    messages,
  };
}
