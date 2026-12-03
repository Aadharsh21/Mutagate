/**
 * Test runner adapters. Vitest and Jest are run directly from the repository's own
 * node_modules (never npx, which may reach the network) with a JSON reporter, so a
 * kill is read from structured results, never from console text (CLAUDE.md section 7).
 * A "command" runner has only an exit code and says so in the report.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export type RunnerKind = "vitest" | "jest" | "command";

export type TestOutcome = {
  /** The runner produced a readable structured report. */
  reported: boolean;
  total: number;
  failed: string[];
  passed: string[];
  /** Test files that failed to load or run at all. */
  suiteErrors: number;
  /** Failure text from the runner's report (failed tests, then suites that failed to load), trimmed. */
  messages: string[];
};

export type Invocation = { command: string; args: string[] };

export function detectRunner(pkgJson: {
  devDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
}): RunnerKind {
  const deps = { ...pkgJson.dependencies, ...pkgJson.devDependencies };
  if ("vitest" in deps) return "vitest";
  if ("jest" in deps) return "jest";
  return "command";
}

/**
 * Command for a run. `related` limits the run to tests related to that source file;
 * `only` runs just that test file (Vitest file filter, Jest `--runTestsByPath`).
 */
export function invocation(
  kind: Exclude<RunnerKind, "command">,
  root: string,
  outFile: string,
  opts: { related?: string; only?: string; bail: boolean },
): Invocation {
  const bin = join(root, "node_modules", ".bin", kind);
  if (kind === "vitest") {
    const args = opts.related
      ? ["related", opts.related, "--run"]
      : opts.only
        ? ["run", opts.only]
        : ["run"];
    args.push("--reporter=json", `--outputFile=${outFile}`, "--passWithNoTests");
    if (opts.bail) args.push("--bail=1");
    return { command: bin, args };
  }
  const args = ["--ci", "--json", `--outputFile=${outFile}`, "--passWithNoTests"];
  if (opts.related) args.push("--findRelatedTests", opts.related);
  else if (opts.only) args.push("--runTestsByPath", opts.only);
  if (opts.bail) args.push("--bail");
  return { command: bin, args };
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

/** Read a Jest-format JSON report (Vitest writes the same format). */
export function readJsonReport(file: string, root: string): TestOutcome {
  const empty: TestOutcome = {
    reported: false,
    total: 0,
    failed: [],
    passed: [],
    suiteErrors: 0,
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
  const messages: string[] = [];
  const trim = (m: string): string => m.split("\n").slice(0, 12).join("\n").slice(0, 1500);
  for (const suite of data.testResults ?? []) {
    const rel = relative(root, suite.name);
    const asserts = suite.assertionResults ?? [];
    if (suite.status === "failed" && asserts.every((a) => a.status !== "failed")) {
      suiteErrors++;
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
    messages,
  };
}
