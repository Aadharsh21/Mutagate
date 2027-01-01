/**
 * Test runner adapters. Vitest and Jest are run directly from the repository's own
 * node_modules (never npx, which may reach the network) with a JSON reporter, so a
 * kill is read from structured results, never from console text (CLAUDE.md section 7).
 * A "command" runner has only an exit code and says so in the report.
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { globToRegExp } from "../config.js";
import { scrubEnv } from "./process.js";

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
 * The runner that the package's test script starts, if it is a dependency or `installed(kind)` says
 * it is in node_modules (in a workspace it is often installed once at the top). Otherwise Vitest
 * or Jest from the package's dependencies.
 */
export function detectRunner(
  pkgJson: PackageJson,
  installed: (kind: "vitest" | "jest") => boolean = () => false,
  script = "test",
): RunnerKind {
  const deps = { ...pkgJson.dependencies, ...pkgJson.devDependencies };
  for (const kind of ["vitest", "jest"] as const)
    if ((kind in deps || installed(kind)) && testSetups(pkgJson.scripts ?? {}, kind, script).length)
      return kind;
  if ("vitest" in deps) return "vitest";
  if ("jest" in deps) return "jest";
  return "command";
}

/**
 * The runner whose config file is in `root`, if it is installed there or above. In an Nx
 * workspace a package often has that file and no test script (microsoft/fluentui).
 */
export function configuredRunner(root: string): "vitest" | "jest" | null {
  let files: string[];
  try {
    files = readdirSync(root);
  } catch {
    return null;
  }
  for (const kind of ["vitest", "jest"] as const)
    if (files.some((f) => f.startsWith(`${kind}.config.`)) && installedFolder(root, kind))
      return kind;
  return null;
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
  /** Flags the script gives Node itself, as in `node --experimental-vm-modules .../jest.js`. */
  nodeArgs: string[];
  args: string[];
  /** True when the script runs one test file at a time, often because the files share something. */
  serial: boolean;
};

/** Flags that make each runner run one test file at a time, as `name` or `name=value`. */
const SERIAL_FLAGS = {
  vitest:
    /^--(?:no-file-?parallelism|file-?parallelism=false|max-?workers=1|single-?thread|pool-?options\.\w+\.single-?(?:thread|fork))(?:=true)?$/i,
  jest: /^(?:--run-?in-?band|-i|--detect-?open-?handles|--max-?workers=1|-w=1)(?:=true)?$/i,
};

/** Runner flags that decide which tests there are and how they load. Others are left out. */
const KEPT_FLAGS = {
  vitest: /^(?:--config|-c|--root|-r|--dir|--project|--environment|--mode)$/,
  jest: /^(?:--config|-c|--rootDir|--projects|--selectProjects|--testEnvironment|--env|--preset)$/,
};
/** Jest flags that take every value up to the next flag. */
const LIST_FLAGS = /^--(?:projects|selectProjects)$/;

const words = (command: string): string[] => command.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [];
const unquote = (t: string): string =>
  t.replace(/^(["'])(.*)\1$/, "$2").replace(/=(["'])(.*)\1$/, "=$2");
const commandsOf = (script: string): string[] => script.split(/&&|\|\||;/).map((p) => p.trim());

/** `$NAME`, `${NAME}` and `%NAME%` as the shell would fill them in, never with a secret. */
function expand(value: string): string {
  const env = scrubEnv(process.env);
  return value
    .replace(
      /\$\{(\w+)(?::?-([^}]*))?\}|\$(\w+)|%(\w+)%/g,
      (_, braced?: string, fallback?: string, plain?: string, windows?: string) =>
        env[braced ?? plain ?? windows ?? ""] ?? fallback ?? "",
    )
    .trim();
}

/**
 * What the repository's own test script adds to the runner, so Mutagate runs the tests the way
 * the project does: leading `NAME=value` settings (also after `cross-env`), such as
 * `NODE_OPTIONS=--experimental-vm-modules` for ESM Jest, flags for Node, and the flags that pick
 * the tests, such as the config file. Other flags (watch mode, coverage, reporters) are left out
 * on purpose. Phase 4: michaellatman/mcp-get could not load a test file without its NODE_OPTIONS.
 */
export function scriptHints(script: string | undefined, kind: "vitest" | "jest"): ScriptHints {
  const hints: ScriptHints = { found: false, env: {}, nodeArgs: [], args: [], serial: false };
  if (!script) return hints;
  const runnerToken = (t: string): boolean =>
    t === kind ||
    t.endsWith(`/${kind}`) ||
    /(?:^|\/)(jest\.js|vitest\.mjs)$/.exec(t)?.[1]?.startsWith(`${kind}.`) === true;
  const segment = commandsOf(script).find((p) => p.split(/\s+/).some(runnerToken));
  if (!segment) return hints;
  hints.found = true;
  const tokens = words(segment).map(unquote);
  const at = tokens.findIndex(runnerToken);
  const node = tokens.slice(0, at).lastIndexOf("node");
  if (node >= 0) hints.nodeArgs = tokens.slice(node + 1, at);
  for (const t of tokens.slice(0, node >= 0 ? node : at)) {
    const m = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(t);
    if (m?.[1] && m[2] !== undefined) hints.env[m[1]] = expand(m[2]);
  }
  for (let i = at + 1; i < tokens.length; i++) {
    const t = tokens[i] ?? "";
    const [name = "", value] = t.split(/=(.*)/s);
    hints.serial ||= [t, `${t}=${tokens[i + 1] ?? ""}`].some((f) => SERIAL_FLAGS[kind].test(f));
    if (!KEPT_FLAGS[kind].test(name)) continue;
    if (value !== undefined) {
      hints.args.push(t);
      continue;
    }
    const isValue = (v: string | undefined): v is string => v !== undefined && !v.startsWith("-");
    if (!isValue(tokens[i + 1])) continue;
    hints.args.push(name === "-c" ? "--config" : name === "-r" ? "--root" : name);
    do hints.args.push(tokens[++i] ?? "");
    while (LIST_FLAGS.test(name) && isValue(tokens[i + 1]));
  }
  return hints;
}

export type Scripts = Record<string, string>;
/** A command of a package.json script that starts the runner itself, and how. */
export type TestSetup = { script: string; command: string; hints: ScriptHints };

/**
 * Every way the script `name` starts the runner, following the scripts of the same package it
 * calls (`npm run test:unit`, `pnpm test:unit`, `run-s test:*`). vercel/ai's `test` is `pnpm
 * test:node && pnpm test:edge`, each with its own config, and Mutagate used to run Vitest with
 * neither. Calls into other packages (`pnpm -r test`, `npm test -w a`) are not followed.
 */
export function testSetups(
  scripts: Scripts,
  kind: "vitest" | "jest",
  name = "test",
  extra = "",
  seen: string[] = [],
): TestSetup[] {
  const script = Object.hasOwn(scripts, name) ? scripts[name] : undefined;
  if (script === undefined || seen.includes(name)) return [];
  const out: TestSetup[] = [];
  for (const command of commandsOf(`${script} ${extra}`)) {
    const hints = scriptHints(command, kind);
    if (hints.found) out.push({ script: name, command, hints });
    else if (/^cd\s/.test(command))
      break; // what follows runs in another folder
    else
      for (const c of calledScripts(command, scripts))
        out.push(...testSetups(scripts, kind, c.name, c.extra, [...seen, name]));
  }
  return out;
}

/** The scripts of this package that one command calls, with the arguments it adds. */
function calledScripts(command: string, scripts: Scripts): { name: string; extra: string }[] {
  const all = words(command);
  const start = all.findIndex((t) => /^(?:npm|pnpm|yarn|bun|run-s|run-p|npm-run-all\d?)$/.test(t));
  if (start < 0) return [];
  const tokens = all.slice(start + 1);
  if (/^(?:run-|npm-run-all)/.test(all[start] ?? ""))
    return tokens.map(unquote).flatMap((t) => {
      // In these tools `*` stops at ":" and `**` does not.
      const re = globToRegExp(t.replaceAll(":", "/"));
      return Object.keys(scripts)
        .filter((s) => re.test(s.replaceAll(":", "/")))
        .map((name) => ({ name, extra: "" }));
    });
  const pattern = all[start] === "pnpm" ? scriptPattern(tokens) : null;
  if (pattern)
    return Object.keys(scripts)
      .filter((s) => pattern.test(s))
      .map((name) => ({ name, extra: "" }));
  while (/^(?:run|run-script|-s|--silent)$/.test(tokens[0] ?? "")) tokens.shift();
  const name = tokens.shift() ?? "";
  const toNpm = tokens.slice(0, tokens.includes("--") ? tokens.indexOf("--") : undefined);
  const elsewhere =
    all[start] === "npm" && toNpm.some((t) => /^(?:-w|-ws|--workspaces?)(?:=|$)/.test(t));
  if (!Object.hasOwn(scripts, name) || elsewhere) return [];
  return [{ name, extra: tokens.filter((t) => t !== "--").join(" ") }];
}

/** The expression in `pnpm "/^test:(unit|types)$/"`, which runs every script it matches. */
function scriptPattern(tokens: string[]): RegExp | null {
  if (
    tokens.some((t) =>
      /^(?:-r|--recursive|-F|--filter|-C|--dir|-w|--workspace-root)(?:=|$)/.test(t),
    )
  )
    return null; // in other packages
  const source = tokens.map(unquote).flatMap((t) => /^\/(.+)\/$/.exec(t)?.[1] ?? [])[0];
  try {
    return source === undefined ? null : new RegExp(source);
  } catch {
    return null;
  }
}

export function readScripts(root: string): Scripts {
  try {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as PackageJson;
    return pkg.scripts ?? {};
  } catch {
    return {};
  }
}

/**
 * The script to try when the `test` script starts no runner we know (it may run `node --test` or
 * Turborepo) and the runner fails without one: the script that starts it, if all such scripts
 * start it the same way.
 */
export function onlySetup(scripts: Scripts, kind: "vitest" | "jest"): string | undefined {
  if (testSetups(scripts, kind).length > 0) return undefined;
  const [first, ...rest] = Object.keys(scripts).flatMap((s) => testSetups(scripts, kind, s));
  return first && rest.every((s) => sameSetup(s.hints, first.hints)) ? first.script : undefined;
}

/** Whether two commands start the runner the same way, apart from how many files run at once. */
export function sameSetup(a: ScriptHints, b: ScriptHints): boolean {
  return isDeepStrictEqual({ ...a, serial: false }, { ...b, serial: false });
}

/**
 * How the package in `root` starts the runner from its script `name`: the first way found. In
 * `jest unit && jest -i integration` both commands are one setup here, which is then serial.
 */
export function repoScriptHints(root: string, kind: "vitest" | "jest", name?: string): ScriptHints {
  const all = testSetups(readScripts(root), kind, name).map((s) => s.hints);
  const first = all[0] ?? scriptHints(undefined, kind);
  return { ...first, serial: all.some((h) => h.serial && sameSetup(h, first)) };
}

/**
 * The folders below `root` that hold `files` and have a test script or a runner config of their own.
 * From the top of a monorepo the tests of a package often fail: they read files relative to it.
 */
export function packagesWithTests(root: string, files: string[]): string[] {
  const found = new Set<string>();
  for (const file of files)
    for (let d = dirname(file); d !== "." && d !== dirname(d); d = dirname(d)) {
      const scripts = readScripts(join(root, d));
      const ways = testSetups(scripts, "vitest").length + testSetups(scripts, "jest").length;
      if (ways === 0 && configuredRunner(join(root, d)) === null) continue;
      found.add(d);
      break;
    }
  return [...found].sort();
}

/** What to say when the changed code is in packages that run their own tests, or nothing. */
export function runInPackage(root: string, files: string[]): string {
  const [first, ...more] = packagesWithTests(root, files);
  if (first === undefined) return "";
  const where = more.length > 0 ? `${first}, ${more.join(", ")}` : first;
  return `The changed code is in ${where}, which ${more.length > 0 ? "have their" : "has its"} own test setup: run Mutagate there, with --cwd ${first} (working-directory in the GitHub Action). `;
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
export function runnerCommand(
  root: string,
  kind: Exclude<RunnerKind, "command">,
  nodeArgs: string[] = [],
): Invocation {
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
      return { command: process.execPath, args: [...nodeArgs, join(dirname(pkgFile), entry)] };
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
 * `only` runs just those test files (Vitest file filter, Jest `--runTestsByPath`);
 * `maxWorkers` caps the runner's own workers when several runs share the machine;
 * `script` is the package.json script whose setup to use, `test` by default.
 */
export function invocation(
  kind: Exclude<RunnerKind, "command">,
  root: string,
  outFile: string,
  opts: {
    related?: string | string[];
    only?: string | string[];
    bail: boolean;
    maxWorkers?: number;
    script?: string;
    /** A second Vitest reporter, by path. */
    reporter?: string;
  },
): Invocation {
  const hints = repoScriptHints(root, kind, opts.script);
  const bin = runnerCommand(root, kind, hints.nodeArgs);
  const maxWorkers = hints.serial ? 1 : opts.maxWorkers;
  if (kind === "vitest") {
    // Vitest reads these names from the `root` in its config, which can be a subfolder; a full
    // path means the same file from anywhere. The real path, because that is what Vite uses.
    const full = (f: string): string => resolve(realRootOf(root), f);
    const args = opts.related
      ? ["related", ...[opts.related].flat().map(full), "--run"]
      : opts.only
        ? ["run", ...[opts.only].flat().map(full)]
        : ["run"];
    args.push("--reporter=json");
    if (opts.reporter !== undefined && (runnerMajor(root, kind) ?? 0) >= 2)
      args.push(`--reporter=${opts.reporter}`);
    args.push(`--outputFile=${outFile}`, "--passWithNoTests");
    if (opts.bail) args.push("--bail=1");
    if (maxWorkers !== undefined) args.push(...workerFlags(kind, root, maxWorkers));
    return { command: bin.command, args: [...bin.args, ...args, ...hints.args] };
  }
  const args = ["--ci", "--json", `--outputFile=${outFile}`, "--passWithNoTests"];
  if (opts.related) args.push("--findRelatedTests", ...[opts.related].flat());
  else if (opts.only) args.push("--runTestsByPath", ...[opts.only].flat());
  if (maxWorkers !== undefined) args.push(...workerFlags(kind, root, maxWorkers));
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
