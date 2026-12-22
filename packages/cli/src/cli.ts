/**
 * `mutagate run --base main`: the whole Phase 1 pipeline from the command line.
 * Exit codes (plan section 9): 0 ran, 1 gate failed by policy (Phase 4), 2 usage or
 * config error, 3 baseline tests failing or missing, 4 internal error.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  addIgnore,
  BaselineError,
  ConfigError,
  DigestSchema,
  digestOf,
  evaluateGate,
  isFixedLineComment,
  lineCommentId,
  renderComment,
  renderFixedLineComment,
  renderLineComment,
  renderSummary,
  STICKY_MARKER,
  stoppedDigest,
  TOOL_NAME,
  type Digest,
  type StopKind,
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
import { GitHub, GitHubError } from "./github.js";
import { init, stepFor } from "./init.js";

const HELP = `mutagate ${TOOL_VERSION}

Usage:
  mutagate init [--cwd <dir>]
  mutagate run [--base <ref>] [--cwd <dir>] [--out <dir>] [--max-mutants <n>] [--no-ai] [--no-cache] [--quiet]
  mutagate explain <mutantId> [--cwd <dir>] [--out <dir>]
  mutagate ignore <mutantId> --reason "<why>" [--cwd <dir>]
  mutagate comment --repo <owner/name> [--pr <n>] [--expect-sha <sha>] [--run-url <url>] [--lines] [--out <dir>]

Plants small bugs in the lines your branch changed since <ref> (default: main, or
"base" in mutagate.config.json), runs your tests against each, and reports the ones
they miss. Reports are written to <out> (default: .mutagate):
  mutagate-report.json   native report
  mutation-report.json   open mutation-testing report format
  digest.json            the findings the pull request comment is made from
  summary.md, comment.md the CI job summary and the pull request comment
Inside GitHub Actions the summary is also added to the job summary. Exit code 1
means the gate in mutagate.config.json failed; it is off unless configured.

AI-written mutants run when ANTHROPIC_API_KEY is set, only on functions where rule
mutants found no gap. --no-ai turns them off.

A mutant's result is reused on the next run while its file, the code it and its tests
import, the tests and the setup are byte-identical (in .mutagate/cache). --no-cache runs
every mutant again.

explain shows what the last report knows about one mutant: the change, the result,
and the proof behind its kill test. ignore records the mutant and your reason in
mutagate.config.json; later runs report it as Ignored with that reason.

init writes mutagate.config.json and two GitHub workflows (one runs Mutagate on pull
requests, one posts the comment), from your lockfile, build script and test runner. It
never overwrites a file.

comment posts or updates one comment on the pull request from <out>/digest.json,
with GITHUB_TOKEN. --expect-sha refuses unless the pull request's head is that commit
(use it when the digest comes from a fork's run). --lines also puts each proven gap (up
to 5) as a review comment on its line, edited on later pushes and marked once the gap
is no longer reported.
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
        "no-cache": { type: "boolean", default: false },
        quiet: { type: "boolean", default: false },
        reason: { type: "string" },
        repo: { type: "string" },
        pr: { type: "string" },
        "expect-sha": { type: "string" },
        "run-url": { type: "string" },
        lines: { type: "boolean", default: false },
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
  if (command === "init" && positionals.length === 1) return initCommand(root, io);
  if (command === "comment" && positionals.length === 1)
    return comment(resolve(root, values.out ?? ".mutagate"), values, io);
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
  const outDir = resolve(root, values.out ?? ".mutagate");
  let base = values.base ?? "main";
  try {
    const config = loadConfig(root, {
      ...(values.base ? { base: values.base } : {}),
      ...(maxMutants ? { maxMutants } : {}),
    });
    base = config.base;
    if (values["no-ai"]) config.ai.enabled = false;
    if (values["no-cache"]) config.cache = false;
    const { report, sources } = await runPipeline(
      root,
      config,
      values.quiet
        ? undefined
        : (l) => {
            io.err(l);
          },
    );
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
    const gate = evaluateGate(report, config.gate);
    const digest = digestOf(report, gate);
    writePullRequestOutputs(outDir, digest);
    io.out(terminalSummary(report));
    if (accepted.length > 0)
      io.out(
        `\nNew tests are in ${relative(root, join(outDir, "tests")) || "."}; apply them all with: git apply ${relative(root, join(outDir, "kill-tests.patch"))}`,
      );
    if (gate.failed) {
      io.out(`\nGate failed: ${gate.reasons.join("; ")}.`);
      return 1;
    }
    return 0;
  } catch (e) {
    // The pull request still gets a comment saying why nothing was planted.
    const stop = (kind: StopKind, message: string, failing: string[] = []): void => {
      try {
        writePullRequestOutputs(outDir, stoppedDigest(kind, message, failing, metaOf(root, base)));
      } catch {
        // The error below is what matters; a read-only folder must not hide it.
      }
    };
    if (e instanceof ConfigError || e instanceof GitDiffError) {
      io.err(e.message);
      stop("config", e.message);
      return 2;
    }
    if (e instanceof BaselineError) {
      io.err(
        e.message + (e.failing.length ? `\n  Failing tests:\n    ${e.failing.join("\n    ")}` : ""),
      );
      stop("baseline", e.message, e.failing);
      return 3;
    }
    io.err(
      `Internal error: ${(e as Error).stack ?? String(e)}\nPlease report this with the command you ran.`,
    );
    // The first line only: a stack trace has paths from the runner and helps nobody in a comment.
    stop("internal", (e instanceof Error ? e.message : String(e)).split("\n")[0] ?? "");
    return 4;
  }
}

/** digest.json, summary.md, comment.md, pr.json, and the Actions job summary. */
function writePullRequestOutputs(outDir: string, digest: Digest): void {
  mkdirSync(outDir, { recursive: true });
  const summary = renderSummary(digest);
  writeFileSync(join(outDir, "digest.json"), JSON.stringify(digest, null, 2) + "\n");
  writeFileSync(join(outDir, "summary.md"), summary);
  writeFileSync(join(outDir, "comment.md"), renderComment(digest));
  const pr = pullRequestOf(process.env.GITHUB_EVENT_PATH);
  if (pr) writeFileSync(join(outDir, "pr.json"), JSON.stringify(pr) + "\n");
  const stepSummary = process.env.GITHUB_STEP_SUMMARY;
  if (stepSummary) appendFileSync(stepSummary, summary);
}

function metaOf(root: string, base: string): { tool: string; commit: string; base: string } {
  let commit = "unknown";
  try {
    commit = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    // not a git repository: the comment says "unknown"
  }
  return { tool: `${TOOL_NAME} ${TOOL_VERSION}`, commit, base };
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

/** The pull request this Actions run is for, from the event payload; null elsewhere. */
function pullRequestOf(eventPath: string | undefined): { number: number; headSha: string } | null {
  if (!eventPath || !existsSync(eventPath)) return null;
  try {
    const ev = JSON.parse(readFileSync(eventPath, "utf8")) as {
      pull_request?: { number?: unknown; head?: { sha?: unknown } };
    };
    const n = ev.pull_request?.number;
    const sha = ev.pull_request?.head?.sha;
    return typeof n === "number" && typeof sha === "string" ? { number: n, headSha: sha } : null;
  } catch {
    return null;
  }
}

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA = /^[0-9a-f]{40}$/;

/**
 * Post or update the sticky comment. Everything read from <out> may come from a fork's run,
 * so the digest is parsed with a schema and re-rendered here, never posted as found.
 */
async function comment(
  outDir: string,
  v: { repo?: string; pr?: string; "expect-sha"?: string; "run-url"?: string; lines?: boolean },
  io: Io,
): Promise<number> {
  const fail = (what: string, why: string, fix: string): number => {
    io.err(`${what}\n  Why: ${why}\n  Fix: ${fix}`);
    return 2;
  };
  const token = process.env.GITHUB_TOKEN;
  if (!token)
    return fail(
      "No GITHUB_TOKEN.",
      "comment calls the GitHub API.",
      "set env GITHUB_TOKEN: ${{ github.token }} on the step, with permission pull-requests: write.",
    );
  if (!v.repo || !REPO.test(v.repo))
    return fail(
      "--repo is missing or not owner/name.",
      "the comment needs a repository.",
      "pass --repo ${{ github.repository }}.",
    );
  const sha = v["expect-sha"];
  if (sha !== undefined && !SHA.test(sha))
    return fail(
      "--expect-sha is not a full commit SHA.",
      "it is compared to the pull request's head.",
      "pass the 40-character SHA.",
    );
  const digestFile = join(outDir, "digest.json");
  if (!existsSync(digestFile))
    return fail(
      `No digest at ${digestFile}.`,
      "comment posts what the run found.",
      'run "mutagate run" first, or pass --out with the folder it wrote (or the downloaded artifact).',
    );
  const parsed = DigestSchema.safeParse(safeJson(readFileSync(digestFile, "utf8")));
  if (!parsed.success)
    return fail(
      `${digestFile} is not a Mutagate digest.`,
      "it does not match the expected format, or a different Mutagate version wrote it.",
      "use the same Mutagate version for run and comment.",
    );
  let pr = v.pr === undefined ? undefined : Number(v.pr);
  if (pr === undefined) {
    const ctx = safeJson(
      existsSync(join(outDir, "pr.json")) ? readFileSync(join(outDir, "pr.json"), "utf8") : "",
    ) as { number?: unknown } | null;
    if (typeof ctx?.number === "number") pr = ctx.number;
  }
  if (pr === undefined || !Number.isInteger(pr) || pr < 1)
    return fail(
      "No pull request number.",
      "neither --pr nor pr.json gave one.",
      "pass --pr, or run inside a pull_request workflow so run writes pr.json.",
    );
  const gh = new GitHub(token, process.env.GITHUB_API_URL);
  try {
    if (sha !== undefined) {
      const head = await gh.pullHeadSha(v.repo, pr);
      if (head !== sha) {
        // Not an error: a newer push is usually running and will comment for itself.
        io.out(
          `Not posted: pull request #${String(pr)} is at ${head.slice(0, 12)}, not ${sha.slice(0, 12)}, the commit this report is for.`,
        );
        return 0;
      }
    }
    const mine = (await gh.comments(v.repo, pr)).find(
      (c) => c.user?.type === "Bot" && (c.body ?? "").startsWith(STICKY_MARKER),
    );
    const runUrl = v["run-url"];
    const body = renderComment(parsed.data, {
      ...(mine?.body !== undefined ? { previous: mine.body } : {}),
      ...(runUrl ? { runUrl } : {}),
    });
    if (mine) {
      await gh.updateComment(v.repo, mine.id, body);
      io.out(`Updated the Mutagate comment on #${String(pr)}.`);
    } else {
      await gh.createComment(v.repo, pr, body);
      io.out(`Posted the Mutagate comment on #${String(pr)}.`);
    }
    if (v.lines) await lineComments(gh, v.repo, pr, parsed.data, io);
    return 0;
  } catch (e) {
    if (e instanceof GitHubError) {
      const perm =
        e.status === 403 || e.status === 404
          ? "give the job permissions: pull-requests: write. On a fork pull request the token is read-only: post from a workflow_run workflow (see the README)."
          : "check the message above; GitHub may be unavailable, so a re-run may work.";
      return fail(e.message, "GitHub refused the request.", perm);
    }
    throw e;
  }
}

const MAX_LINE_COMMENTS = 5;

/**
 * Each proven gap (up to 5) as a review comment on its line, found again by its hidden gap id:
 * edited when it is still reported, marked as no longer reported when it is gone. Only Bot
 * comments are touched. A comment GitHub refuses (a line outside the diff) is reported and
 * skipped; the summary comment is already up.
 */
async function lineComments(
  gh: GitHub,
  repo: string,
  pr: number,
  d: Digest,
  io: Io,
): Promise<void> {
  const proven = d.findings.filter((f) => f.kind === "proven").slice(0, MAX_LINE_COMMENTS);
  const mine = new Map<string, { id: number; body: string }>();
  for (const c of await gh.reviewComments(repo, pr)) {
    const id = c.user?.type === "Bot" ? lineCommentId(c.body ?? "") : null;
    if (id && !mine.has(id)) mine.set(id, { id: c.id, body: c.body ?? "" });
  }
  let posted = 0;
  let updated = 0;
  let fixed = 0;
  for (const f of proven) {
    const body = renderLineComment(f);
    const old = mine.get(f.id);
    try {
      if (!old) {
        await gh.createReviewComment(repo, pr, {
          body,
          commit: d.commit,
          path: f.file,
          line: f.line,
        });
        posted++;
      } else if (old.body !== body) {
        await gh.updateReviewComment(repo, old.id, body);
        updated++;
      }
    } catch (e) {
      if (!(e instanceof GitHubError) || e.status !== 422) throw e;
      io.err(`Line comment for ${f.file}:${String(f.line)} not posted: ${e.message}`);
    }
  }
  const now = new Set(proven.map((f) => f.id));
  for (const [id, c] of mine) {
    if (now.has(id) || isFixedLineComment(c.body)) continue;
    await gh.updateReviewComment(repo, c.id, renderFixedLineComment(id, d.commit));
    fixed++;
  }
  io.out(
    `Line comments: ${String(posted)} posted, ${String(updated)} updated, ${String(fixed)} marked as no longer reported.`,
  );
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function initCommand(root: string, io: Io): number {
  const r = init(root);
  const lines: string[] = [];
  for (const f of r.written) lines.push(`Wrote ${f}`);
  for (const f of r.kept) lines.push(`Kept ${f} (already there; not changed)`);
  lines.push(
    "",
    `Detected: ${r.setup.manager}, install with "${r.setup.install}"${r.setup.build ? `, build with "${r.setup.build}"` : ", no build script"}, runner ${r.setup.runner ?? "unknown"}, base branch ${r.setup.base}.`,
  );
  for (const n of r.setup.notes) lines.push(`Check: ${n}`);
  lines.push(
    "",
    "Next:",
    "  1. Try it here first: npx mutagate-cli run",
    "  2. Optional: add an ANTHROPIC_API_KEY repository secret for AI-written bugs and tests.",
    "  3. Commit and merge the workflows. The comment workflow starts only once it is on the default branch.",
    "",
    "To run Mutagate inside the job that already runs your tests instead, paste this step after its install and build:",
    "",
    stepFor().trimEnd(),
  );
  io.out(lines.join("\n"));
  return 0;
}
