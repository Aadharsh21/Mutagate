/**
 * `mutagate run --base main`: the whole Phase 1 pipeline from the command line.
 * Exit codes (plan section 9): 0 ran, 1 gate failed by policy (Phase 4), 2 usage or
 * config error, 3 baseline tests failing or missing, 4 internal error.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  addIgnore,
  BaselineError,
  ConfigError,
  explainMutant,
  findMutant,
  GitDiffError,
  loadConfig,
  runPipeline,
  killTestPatch,
  terminalSummary,
  toSchemaReport,
  TOOL_VERSION,
  type Report,
} from "@mutagate/core";

const HELP = `mutagate ${TOOL_VERSION}

Usage:
  mutagate run [--base <ref>] [--cwd <dir>] [--out <dir>] [--max-mutants <n>] [--no-ai] [--quiet]
  mutagate explain <mutantId> [--cwd <dir>] [--out <dir>]
  mutagate ignore <mutantId> --reason "<why>" [--cwd <dir>]

Plants small bugs in the lines your branch changed since <ref> (default: main, or
"base" in mutagate.config.json), runs your tests against each, and reports the ones
they miss. Reports are written to <out> (default: .mutagate):
  mutagate-report.json   native report
  mutation-report.json   open mutation-testing report format

AI-written mutants run when ANTHROPIC_API_KEY is set, only on functions where rule
mutants found no gap. --no-ai turns them off.

explain shows what the last report knows about one mutant: the change, the result,
and the proof behind its kill test. ignore records the mutant and your reason in
mutagate.config.json; later runs report it as Ignored with that reason.
`;

export type Io = { out: (s: string) => void; err: (s: string) => void };

export async function main(argv: string[], io: Io): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        base: { type: "string" },
        cwd: { type: "string" },
        out: { type: "string" },
        "max-mutants": { type: "string" },
        "no-ai": { type: "boolean", default: false },
        quiet: { type: "boolean", default: false },
        reason: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", default: false },
      },
    });
  } catch (e) {
    io.err(`${(e as Error).message}\n\n${HELP}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.version) {
    io.out(TOOL_VERSION);
    return 0;
  }
  if (values.help || positionals.length === 0) {
    io.out(HELP);
    return values.help ? 0 : 2;
  }
  const root = resolve(values.cwd ?? process.cwd());
  const [command, arg, ...rest] = positionals;
  if ((command === "explain" || command === "ignore") && arg !== undefined && rest.length === 0)
    return command === "explain"
      ? explain(resolve(root, values.out ?? ".mutagate"), arg, io)
      : ignore(root, resolve(root, values.out ?? ".mutagate"), arg, values.reason, io);
  if (command !== "run" || positionals.length > 1) {
    io.err(`Unknown command: ${positionals.join(" ")}\n\n${HELP}`);
    return 2;
  }
  const maxMutants =
    values["max-mutants"] === undefined ? undefined : Number(values["max-mutants"]);
  if (maxMutants !== undefined && (!Number.isInteger(maxMutants) || maxMutants < 1)) {
    io.err("--max-mutants must be a whole number above 0.");
    return 2;
  }
  try {
    const config = loadConfig(root, {
      ...(values.base ? { base: values.base } : {}),
      ...(maxMutants ? { maxMutants } : {}),
    });
    if (values["no-ai"]) config.ai.enabled = false;
    const { report, sources } = await runPipeline(
      root,
      config,
      values.quiet
        ? undefined
        : (l) => {
            io.err(l);
          },
    );
    const outDir = resolve(root, values.out ?? ".mutagate");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "mutagate-report.json"), JSON.stringify(report, null, 2) + "\n");
    writeFileSync(
      join(outDir, "mutation-report.json"),
      JSON.stringify(toSchemaReport(report, sources), null, 2) + "\n",
    );
    const accepted = report.killTests.filter((t) => t.accepted);
    if (accepted.length > 0) {
      // Offered, never committed: copies under the report folder plus one patch.
      for (const t of accepted) {
        const dest = join(outDir, "tests", t.testFile);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, t.code);
      }
      writeFileSync(join(outDir, "kill-tests.patch"), killTestPatch(report.killTests));
    }
    io.out(terminalSummary(report));
    if (accepted.length > 0)
      io.out(
        `\nNew tests are in ${relative(root, join(outDir, "tests")) || "."}; apply them all with: git apply ${relative(root, join(outDir, "kill-tests.patch"))}`,
      );
    return 0;
  } catch (e) {
    if (e instanceof ConfigError || e instanceof GitDiffError) {
      io.err(e.message);
      return 2;
    }
    if (e instanceof BaselineError) {
      io.err(
        e.message + (e.failing.length ? `\n  Failing tests:\n    ${e.failing.join("\n    ")}` : ""),
      );
      return 3;
    }
    io.err(
      `Internal error: ${(e as Error).stack ?? String(e)}\nPlease report this with the command you ran.`,
    );
    return 4;
  }
}

function readReport(outDir: string, io: Io): Report | null {
  const file = join(outDir, "mutagate-report.json");
  if (!existsSync(file)) {
    io.err(
      `No report at ${file}.\n  Why: explain reads the last run's report.\n  Fix: run "mutagate run" first, or pass --out with the folder it wrote to.`,
    );
    return null;
  }
  return JSON.parse(readFileSync(file, "utf8")) as Report;
}

function explain(outDir: string, id: string, io: Io): number {
  const report = readReport(outDir, io);
  if (!report) return 2;
  const hit = findMutant(report, id);
  if (!hit.ok) {
    io.err(hit.why);
    return 2;
  }
  io.out(explainMutant(report, hit.index));
  return 0;
}

function ignore(
  root: string,
  outDir: string,
  id: string,
  reason: string | undefined,
  io: Io,
): number {
  if (!reason?.trim()) {
    io.err(
      'ignore needs a reason.\n  Why: every ignored mutant is reported with the reason, so a reader can judge it.\n  Fix: mutagate ignore <mutantId> --reason "<why it does not matter>"',
    );
    return 2;
  }
  // A prefix is resolved against the last report, so the full id is what gets stored.
  let full = id.trim().toLowerCase();
  const reportFile = join(outDir, "mutagate-report.json");
  const report = existsSync(reportFile)
    ? (JSON.parse(readFileSync(reportFile, "utf8")) as Report)
    : null;
  if (report) {
    const hit = findMutant(report, full);
    if (hit.ok) full = report.results[hit.index]?.mutant.id ?? full;
    else if (full.length < 12) {
      io.err(hit.why);
      return 2;
    }
  }
  try {
    const file = addIgnore(root, full, reason);
    io.out(
      `Ignored ${full}: ${reason.trim()}\nRecorded in ${relative(root, file)}. Commit it so CI ignores it too.`,
    );
    return 0;
  } catch (e) {
    if (e instanceof ConfigError) {
      io.err(e.message);
      return 2;
    }
    throw e;
  }
}
