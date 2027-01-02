/**
 * Markdown for the pull request comment and the CI job summary (plan section 9 and Phase 5).
 *
 * The comment workflow of a fork pull request reads a digest the pull request's own code
 * produced, so everything here treats the digest as untrusted: it is parsed with a schema,
 * and every string is escaped so it cannot mention people, inject HTML, or break out of
 * a code block. The renderers are pure: same digest, same bytes.
 */
import { z } from "zod";
import { otherScriptsLine, uncollectedLine } from "../detect/uncollected.js";
import type { KillTestReject } from "../killtest/loop.js";
import {
  headlineText,
  leftOutLine,
  neverRan,
  neverRanNotes,
  type Report,
  type SuspectedReason,
} from "./report.js";

/** GitHub refuses comments over 65,536 characters (research log Q-comments). */
export const COMMENT_LIMIT = 65536;
/** Leave room for the parts written after the findings. */
const COMMENT_BUDGET = 60000;
/** Each step's job summary is limited to 1 MiB (GitHub docs, workflow commands, 2026-12-04). */
const SUMMARY_BUDGET = 900_000;
/** First line of every Mutagate comment; the poster updates the comment that starts with it. */
export const STICKY_MARKER = "<!-- mutagate:sticky -->";
const MAX_COMMENT_FINDINGS = 5;
const MAX_SUMMARY_FINDINGS = 100;

const ID = z.string().regex(/^[0-9a-f]{12}$/);
const str = (max: number) => z.string().max(max);

export const GateSchema = z
  .object({ failed: z.boolean(), reasons: z.array(str(500)).max(10) })
  .strict();
export type GateResult = z.infer<typeof GateSchema>;

export const FindingSchema = z
  .object({
    id: ID,
    kind: z.enum(["proven", "suspected"]),
    file: str(1000),
    line: z.number().int().nonnegative(),
    column: z.number().int().nonnegative(),
    changes: str(2000),
    ai: z.boolean(),
    /** Suspected only: why no test was proven, in plain words. */
    why: str(2000).optional(),
    noTestRan: z.boolean(),
    testFile: str(1000).optional(),
    testCode: str(20000).optional(),
    pins: str(2000).optional(),
  })
  .strict();
export type Finding = z.infer<typeof FindingSchema>;

/** The small, versioned contract between `mutagate run` and `mutagate comment`. */
export const DigestSchema = z
  .object({
    digestVersion: z.literal(1),
    tool: str(100),
    commit: str(100),
    base: str(500),
    caught: z.number().int().nonnegative(),
    scored: z.number().int().nonnegative(),
    score: z.number().min(0).max(1).nullable(),
    notScored: z.number().int().nonnegative(),
    /** Planted bugs that never ran (time budget or cap); part of notScored, absent when none. */
    notRun: z.number().int().positive().optional(),
    findings: z.array(FindingSchema).max(500),
    notes: z.array(str(2000)).max(30),
    /** What the reader must know before the counts mean anything; shown above the findings. */
    warning: str(2000).optional(),
    gate: GateSchema,
    /** Set when the run stopped before planting anything; counts are then zero. */
    stopped: z
      .object({
        kind: z.enum(["baseline", "config", "internal"]),
        message: str(4000),
        failing: z.array(str(500)).max(50),
        failingTotal: z.number().int().nonnegative(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type Digest = z.infer<typeof DigestSchema>;
export type StopKind = NonNullable<Digest["stopped"]>["kind"];

/**
 * The digest of a run that stopped before planting anything, so the pull request still gets
 * a comment saying why instead of a failed comment workflow.
 */
export function stoppedDigest(
  kind: StopKind,
  message: string,
  failing: string[],
  meta: { tool: string; commit: string; base: string },
): Digest {
  return {
    digestVersion: 1,
    tool: cap(meta.tool, 100),
    commit: cap(meta.commit, 100),
    base: cap(meta.base, 500),
    caught: 0,
    scored: 0,
    score: null,
    notScored: 0,
    findings: [],
    notes: [],
    gate: { failed: false, reasons: [] },
    stopped: {
      kind,
      message: cap(message, 4000),
      failing: failing.slice(0, 50).map((f) => cap(f, 500)),
      failingTotal: failing.length,
    },
  };
}

export type GatePolicy = { failUnder: number | null; failOnProvenGaps: boolean };

const pct = (x: number): string => `${String(Math.floor(x * 1000) / 10)}%`;

/**
 * Why a run does not meet gate.failUnder, or null when it does. Nobody knows whether the tests
 * catch a planted bug that never ran, so an incomplete run passes only when it would still meet
 * the bar with all of those missed.
 */
function underBar(report: Report, failUnder: number): string | null {
  const bar = `under the ${String(failUnder)}% set in gate.failUnder`;
  if (report.score !== null && report.score * 100 < failUnder)
    return `mutation score ${pct(report.score)} is ${bar}`;
  const missing = neverRan(report.results);
  if (missing.total === 0) return null;
  const t = report.totals;
  const caught = t.Killed + t.Timeout;
  const planted = caught + t.Survived + t.NoCoverage + missing.total;
  // Multiplied first: 29 / 100 * 100 is just under 29 in floating point.
  if ((caught * 100) / planted >= failUnder) return null;
  const raise = [
    ...(missing.timeBudget > 0 ? ["timeBudgetSeconds"] : []),
    ...(missing.overCap > 0 ? ["maxMutants"] : []),
  ].join(" and ");
  return `${String(missing.total)} of ${String(planted)} planted bugs never ran, so the mutation score could be as low as ${pct(caught / planted)}, ${bar} (raise ${raise} to run them)`;
}

/** Plan section 9: exit 1 when the configured policy fails. Off unless configured. */
export function evaluateGate(report: Report, policy: GatePolicy): GateResult {
  const reasons: string[] = [];
  if (policy.failUnder !== null) {
    const under = underBar(report, policy.failUnder);
    if (under) reasons.push(under);
  }
  const proven = report.gaps.filter((g) => g.kind === "proven").length;
  if (policy.failOnProvenGaps && proven > 0)
    reasons.push(
      `${String(proven)} proven gap${proven === 1 ? "" : "s"} and gate.failOnProvenGaps is on`,
    );
  return { failed: reasons.length > 0, reasons };
}

const WHY: Record<SuspectedReason, string> = {
  "needs-ui-render": "testing it needs a rendered UI",
  "needs-external": "testing it needs a network, database or other outside service",
  "internal-only": "the file's exports cannot reach it",
  "test-rejected": "no generated test passed the proof",
  "not-attempted": "",
};

/** Why a generated test failed the proof, in plain words (raw codes stay in the JSON report). */
const REJECTED: Record<Exclude<KillTestReject, "provider-failed" | "cost-cap">, string> = {
  "malformed-reply": "the model's reply could not be read",
  "bad-file-name": "the model gave an unusable file name",
  "edits-existing-file": "the test edited an existing file",
  "does-not-parse": "the test did not parse",
  "uses-network": "the test used the network",
  "uses-clock": "the test depended on the clock",
  "uses-randomness": "the test depended on randomness",
  "uses-sleep": "the test waited on a timer",
  "mocks-code-under-test": "the test mocked the code it should check",
  "does-not-load": "the test file did not load",
  "not-collected": "the test runner did not pick up the test file",
  "fails-on-original": "the test failed on the unchanged code",
  "flaky-on-original": "the test was flaky on the unchanged code",
  "timeout-on-original": "the test timed out on the unchanged code",
  "passes-on-mutant": "the test also passed with the bug in place",
  "not-a-test-failure":
    "the test failed with the bug only by crashing or timing out, not on an assertion",
};
const plainDetail = (d: string): string =>
  d in REJECTED ? ((REJECTED as Record<string, string>)[d] ?? d) : d;

/** Kill-test outcomes where no test was written at all, so "failed the proof" would be wrong. */
const NO_TEST: Record<string, string> = {
  "provider-failed": "the AI call failed",
  "cost-cap": "the AI cost cap was reached",
};

const cap = (s: string, n: number): string => (s.length <= n ? s : s.slice(0, n - 3) + "...");

export function digestOf(
  report: Report,
  gate: GateResult = { failed: false, reasons: [] },
): Digest {
  const byId = new Map(report.results.map((r) => [r.mutant.id, r]));
  const tests = new Map(report.killTests.filter((t) => t.accepted).map((t) => [t.mutantId, t]));
  const findings: Finding[] = [];
  for (const g of [...report.gaps].sort(
    (a, b) => Number(b.kind === "proven") - Number(a.kind === "proven"),
  )) {
    const r = byId.get(g.mutantId);
    if (!r || findings.length >= 500) continue;
    const noTestRan = r.status === "NoCoverage";
    const t = tests.get(g.mutantId);
    const why =
      g.reason === "test-rejected" && g.detail && g.detail in NO_TEST
        ? `no test was written: ${NO_TEST[g.detail] ?? ""}`
        : [g.reason ? WHY[g.reason] : "", g.detail ? plainDetail(g.detail) : ""]
            .filter(Boolean)
            .join(": ");
    findings.push({
      id: g.mutantId,
      kind: g.kind,
      file: cap(r.mutant.file, 1000),
      line: r.mutant.location.start.line,
      column: r.mutant.location.start.column,
      changes: cap(g.changes, 2000),
      ai: r.mutant.source === "ai",
      noTestRan,
      ...(g.kind === "suspected" && why ? { why: cap(why, 2000) } : {}),
      ...(g.kind === "proven" && t
        ? { testFile: cap(t.testFile, 1000), testCode: cap(t.code, 20000), pins: cap(t.pins, 2000) }
        : {}),
    });
  }
  const t = report.totals;
  const notRun = neverRan(report.results).total;
  const notes: string[] = [];
  if (!report.ai.enabled)
    notes.push(
      `Rule mutants only: AI mutants were off (${report.ai.offReason ?? "no reason recorded"}).`,
    );
  else if (report.ai.offReason)
    notes.push(cap(`AI mutants stopped early: ${report.ai.offReason}`, 2000));
  const ktStop = report.killTestStats.offReason;
  // Only worth saying when there was a gap a test could have been written for.
  if (ktStop && report.gaps.length > 0)
    notes.push(cap(`Generated tests stopped early: ${ktStop}`, 2000));
  notes.push(...neverRanNotes(report.results));
  if (report.otherTestScripts.length > 0)
    notes.push(cap(otherScriptsLine(report.otherTestScripts), 2000));
  for (const u of report.uncollectedTests) notes.push(cap(uncollectedLine(u), 2000));
  if (report.flakyTests.length)
    notes.push(
      cap(`Flaky tests, never counted as catching a bug: ${report.flakyTests.join("; ")}`, 2000),
    );
  return {
    digestVersion: 1,
    tool: cap(`${report.tool.name} ${report.tool.version}`, 100),
    commit: cap(report.commit, 100),
    base: cap(report.base, 500),
    caught: t.Killed + t.Timeout,
    scored: t.Killed + t.Timeout + t.Survived + t.NoCoverage,
    score: report.score,
    notScored: t.CompileError + t.RuntimeError + t.Ignored,
    ...(notRun > 0 ? { notRun } : {}),
    findings,
    notes: notes.slice(0, 30),
    ...(report.failingTests.length > 0
      ? { warning: cap(leftOutLine(report.failingTests), 2000) }
      : {}),
    gate,
  };
}

// ---------------------------------------------------------------- escaping

/** An inline code span that holds `s` whatever backticks it contains. */
export function inlineCode(s: string): string {
  const one = s.replace(/\r?\n/g, " ");
  const longest = Math.max(0, ...(one.match(/`+/g) ?? []).map((r) => r.length));
  const ticks = "`".repeat(longest + 1);
  const pad = one.startsWith("`") || one.endsWith("`") ? " " : "";
  return `${ticks}${pad}${one}${pad}${ticks}`;
}

/** A fenced block whose fence is longer than any backtick run inside. */
export function fenced(s: string, lang = ""): string {
  const longest = Math.max(2, ...(s.match(/`+/g) ?? []).map((r) => r.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${/^[a-z]{1,10}$/.test(lang) ? lang : ""}\n${s.replace(/\n$/, "")}\n${fence}`;
}

/** Text that renders as itself: no HTML, no formatting, no links, no @mentions. */
export function plainText(s: string): string {
  return s
    .replace(/\r?\n/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\`*_{}[\]()#+!|~])/g, "\\$1")
    .replace(/@/g, "@\u200b");
}

/**
 * Text with the `code` spans Mutagate writes kept as code: each span goes through
 * inlineCode, everything between goes through plainText, so neither can inject anything.
 */
export function richText(s: string): string {
  return s
    .split(/(`[^`\n]+`)/)
    .map((part, i) => (i % 2 === 1 ? inlineCode(part.slice(1, -1)) : plainText(part)))
    .join("");
}

const html = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/@/g, "&#64;");

const LANG: Record<string, string> = {
  ts: "ts",
  tsx: "tsx",
  mts: "ts",
  cts: "ts",
  js: "js",
  jsx: "jsx",
  mjs: "js",
  cjs: "js",
};
const langOf = (file: string): string => LANG[/\.([a-z]+)$/.exec(file)?.[1] ?? ""] ?? "";

// ---------------------------------------------------------------- rendering

const plural = (n: number, one: string, many = one + "s"): string =>
  `${String(n)} ${n === 1 ? one : many}`;

const STOPPED: Record<StopKind, { title: string; why: string }> = {
  baseline: {
    title: "Mutagate did not run: the tests already fail on this change",
    why: "With failing tests every planted bug would look caught, so Mutagate stops instead of reporting a score it cannot back up.",
  },
  config: {
    title: "Mutagate did not run: it could not set up for this repository",
    why: "Nothing was planted, so there is nothing to report yet.",
  },
  internal: {
    title: "Mutagate did not run: it hit an internal error",
    why: "This is a bug in Mutagate, not in your code. Please report it at https://github.com/Aadharsh21/Mutagate/issues with the run's log.",
  },
};
const MAX_FAILING_SHOWN = 10;

function stoppedBody(stop: NonNullable<Digest["stopped"]>): string[] {
  const out = ["", STOPPED[stop.kind].why, "", fenced(stop.message)];
  if (stop.failing.length) {
    out.push("", "Failing tests:", "");
    for (const t of stop.failing.slice(0, MAX_FAILING_SHOWN)) out.push(`- ${inlineCode(t)}`);
    const more = stop.failingTotal - Math.min(stop.failing.length, MAX_FAILING_SHOWN);
    if (more > 0) out.push(`- and ${String(more)} more`);
  }
  return out;
}

function headline(d: Digest): string {
  if (d.stopped) return STOPPED[d.stopped.kind].title;
  return headlineText(d.caught, d.scored, d.notRun ?? 0);
}

function counts(d: Digest): string {
  const proven = d.findings.filter((f) => f.kind === "proven").length;
  const suspected = d.findings.length - proven;
  const parts = [plural(proven, "proven gap"), plural(suspected, "suspected gap")];
  const notRun = d.notRun ?? 0;
  if (d.score !== null)
    parts.push(`score ${pct(d.score)}${notRun > 0 ? ` of the ${String(d.scored)} checked` : ""}`);
  // The headline already gives the ones that never ran.
  const other = d.notScored - notRun;
  if (other > 0) parts.push(`${String(other)} not scored`);
  return parts.join(" · ");
}

/** What a run without findings shows, which is less when some planted bugs never ran. */
function noGaps(d: Digest): string {
  const notRun = d.notRun ?? 0;
  if (notRun === 0) return "No gaps found: the tests caught every planted bug they could run.";
  if (d.scored === 0)
    return "No planted bug was checked, so this run says nothing about the tests.";
  return `No gaps found among the ${plural(d.scored, "planted bug")} checked. The ${String(notRun)} that never ran could still show some.`;
}

function warningBlock(d: Digest): string[] {
  return d.warning ? ["", `**Note:** ${plainText(d.warning)}`] : [];
}

function gateBlock(d: Digest): string[] {
  if (!d.gate.failed) return [];
  return ["", `**Gate failed:** ${d.gate.reasons.map(plainText).join("; ")}.`];
}

/** One finding. `withTest` false leaves the test code out (size budget). */
function finding(f: Finding, n: number | null, withTest: boolean): string[] {
  const where = inlineCode(`${f.file}:${String(f.line)}`);
  const lead = n === null ? "- " : `${String(n)}. `;
  const ai = f.ai ? " (AI-written bug)" : "";
  // Sub-paragraphs are indented and set off by blank lines so they stay in the list item.
  const sub = (s: string): string[] => ["", ...s.split("\n").map((l) => (l ? `   ${l}` : ""))];
  const out: string[] = [];
  if (f.kind === "proven") {
    out.push(
      `${lead}**Proven gap** at ${where}${ai}: ${richText(f.changes)}, and every existing test still passed.`,
    );
    if (f.pins)
      out.push(
        ...sub(
          `A new test catches it. It pins this behavior: "${plainText(f.pins)}". Check that this is what the code should do.`,
        ),
      );
    if (withTest && f.testCode && f.testFile)
      out.push(
        ...sub(`<details><summary>The test (<code>${html(f.testFile)}</code>)</summary>`),
        ...sub(fenced(f.testCode, langOf(f.testFile))),
        ...sub("</details>"),
      );
    else if (f.testFile)
      out.push(...sub(`The test is in the run's artifact as ${inlineCode(f.testFile)}.`));
  } else {
    const cause = f.noTestRan ? "no test ran this code" : "every test still passed";
    out.push(`${lead}**Suspected gap** at ${where}${ai}: ${richText(f.changes)}, and ${cause}.`);
    if (f.why) out.push(...sub(`No test was proven: ${richText(f.why)}.`));
  }
  out.push("");
  return out;
}

const footer = (d: Digest): string =>
  `<sub>${html(d.tool)} · commit <code>${html(d.commit.slice(0, 12))}</code> against <code>${html(d.base)}</code></sub>`;

const LINE_MARKER = /^<!-- mutagate:gap=([0-9a-f]{12}) -->/;
const FIXED_MARKER = "<!-- mutagate:fixed -->";

/** The gap id of a Mutagate line comment, or null for any other comment. */
export function lineCommentId(body: string): string | null {
  return LINE_MARKER.exec(body)?.[1] ?? null;
}

/** Whether a Mutagate line comment already says its gap is no longer reported. */
export const isFixedLineComment = (body: string): boolean => body.includes(FIXED_MARKER);

/**
 * A proven gap as a review comment on its line (plan Phase 5b E). The hidden marker lets a
 * later push edit this comment instead of adding another, and reactions count per finding.
 */
export function renderLineComment(f: Finding): string {
  const ai = f.ai ? " (AI-written bug)" : "";
  const out = [
    `<!-- mutagate:gap=${f.id} -->`,
    `**Proven gap${ai}:** ${richText(f.changes)}, and every existing test still passed.`,
  ];
  if (f.pins)
    out.push(
      "",
      `A new test catches it. It pins this behavior: "${plainText(f.pins)}". Check that this is what the code should do; the test shows the tests now notice this change, not that the code is right.`,
    );
  const test =
    f.testCode && f.testFile
      ? [
          "",
          `<details><summary>The test (<code>${html(f.testFile)}</code>)</summary>`,
          "",
          fenced(f.testCode, langOf(f.testFile)),
          "",
          "</details>",
        ]
      : [];
  if (out.join("\n").length + test.join("\n").length < COMMENT_BUDGET) out.push(...test);
  else if (f.testFile)
    out.push("", `The test is in the run's artifact as ${inlineCode(f.testFile)}.`);
  out.push("", "<sub>Mutagate. Useful? React with thumbs up or thumbs down on this comment.</sub>");
  return out.join("\n") + "\n";
}

/** What a line comment becomes once its gap is no longer reported. */
export function renderFixedLineComment(id: string, commit: string): string {
  if (!/^[0-9a-f]{12}$/.test(id)) throw new Error(`not a gap id: ${id}`);
  return (
    [
      `<!-- mutagate:gap=${id} -->`,
      FIXED_MARKER,
      `**No longer reported** at commit <code>${html(commit.slice(0, 12))}</code>: the tests now catch this planted bug, or the line changed.`,
    ].join("\n") + "\n"
  );
}

/** Gap ids listed in a previous Mutagate comment's hidden line, validated one by one. */
export function previousGapIds(body: string): string[] {
  const m = /<!-- mutagate:gaps=([^\s>]*) -->/.exec(body);
  if (!m?.[1]) return [];
  return m[1].split(",").filter((id) => /^[0-9a-f]{12}$/.test(id));
}

export type CommentOptions = {
  /** Body of the comment this one replaces, to say which gaps went away. */
  previous?: string;
  /** Link to the workflow run, for the full list and the artifact. Must be https. */
  runUrl?: string;
};

export function renderComment(d: Digest, opts: CommentOptions = {}): string {
  if (d.stopped)
    return (
      [STICKY_MARKER, `### ${headline(d)}`, ...stoppedBody(d.stopped), "", footer(d)].join("\n") +
      "\n"
    );
  const ids = d.findings.map((f) => f.id);
  const head = [
    STICKY_MARKER,
    `<!-- mutagate:gaps=${ids.join(",")} -->`,
    `### ${headline(d)}`,
    "",
    counts(d),
  ];
  head.push(...warningBlock(d), ...gateBlock(d));
  if (opts.previous !== undefined) {
    const now = new Set(ids);
    const gone = previousGapIds(opts.previous).filter((id) => !now.has(id)).length;
    if (gone > 0)
      head.push(
        "",
        `${plural(gone, "gap")} from the previous push ${gone === 1 ? "is" : "are"} no longer reported${d.notRun ? ", but may be among the planted bugs that never ran" : ""}.`,
      );
  }
  const runUrl = opts.runUrl && /^https:\/\/[^\s"<>]+$/.test(opts.runUrl) ? opts.runUrl : undefined;
  const tail: string[] = [];
  if (d.findings.length > MAX_COMMENT_FINDINGS)
    tail.push(
      "",
      `${plural(d.findings.length - MAX_COMMENT_FINDINGS, "more finding")} ${runUrl ? `in the [job summary](${runUrl})` : "in the job summary"}.`,
    );
  for (const note of d.notes.slice(0, 5)) tail.push("", plainText(note));
  if (d.findings.some((f) => f.kind === "proven"))
    tail.push(
      "",
      "A generated test asserts what the code does today. It shows the tests now notice this change, not that the code is right.",
    );
  if (d.findings.length > 0)
    tail.push(
      "",
      "Was this useful? React with thumbs up or thumbs down on this comment. Mutagate is judged by those reactions.",
    );
  tail.push("", footer(d));

  let body: string[] = [];
  if (d.findings.length === 0) body = ["", noGaps(d)];
  else {
    body.push("");
    let size = [...head, ...tail].join("\n").length;
    d.findings.slice(0, MAX_COMMENT_FINDINGS).forEach((f, i) => {
      let lines = finding(f, i + 1, true);
      if (size + lines.join("\n").length + 1 > COMMENT_BUDGET) lines = finding(f, i + 1, false);
      size += lines.join("\n").length + 1;
      body.push(...lines);
    });
  }
  return [...head, ...body, ...tail].join("\n") + "\n";
}

/** The CI job summary: every finding (up to 100) with its test, and the notes. */
export function renderSummary(d: Digest): string {
  if (d.stopped)
    return [`## ${headline(d)}`, ...stoppedBody(d.stopped), "", footer(d)].join("\n") + "\n";
  const out = [`## ${headline(d)}`, "", counts(d), ...warningBlock(d), ...gateBlock(d)];
  if (d.findings.length === 0) out.push("", noGaps(d));
  else {
    out.push("");
    let size = out.join("\n").length;
    for (const f of d.findings.slice(0, MAX_SUMMARY_FINDINGS)) {
      let lines = finding(f, null, true);
      if (size + lines.join("\n").length > SUMMARY_BUDGET) lines = finding(f, null, false);
      size += lines.join("\n").length + 1;
      out.push(...lines);
    }
    if (d.findings.length > MAX_SUMMARY_FINDINGS)
      out.push(
        "",
        `${plural(d.findings.length - MAX_SUMMARY_FINDINGS, "more finding")} in mutagate-report.json.`,
      );
  }
  for (const note of d.notes) out.push("", plainText(note));
  out.push("", footer(d));
  return out.join("\n") + "\n";
}
