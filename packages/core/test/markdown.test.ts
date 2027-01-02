import { describe, expect, it } from "vitest";
import {
  stoppedDigest,
  richText,
  digestOf,
  DigestSchema,
  evaluateGate,
  inlineCode,
  fenced,
  plainText,
  isFixedLineComment,
  lineCommentId,
  previousGapIds,
  renderComment,
  renderFixedLineComment,
  renderLineComment,
  renderSummary,
  STICKY_MARKER,
  COMMENT_LIMIT,
  OVER_MUTANT_CAP,
  score,
  terminalSummary,
  TIME_BUDGET_REACHED,
  totalsOf,
  type Digest,
  type Report,
} from "../src/index.js";

function only<T>(xs: T[]): T {
  const [x] = xs;
  if (x === undefined) throw new Error("empty");
  return x;
}

/** The worked example in CLAUDE.md section 2: M1 survives and gets a proven kill test. */
function cartReport(over: Partial<Report> = {}): Report {
  const mutant = (id: string, line: number, original: string, replacement: string) => ({
    id,
    file: "src/cart.ts",
    start: 0,
    end: 0,
    location: { start: { line, column: 6 }, end: { line, column: 19 } },
    original,
    replacement,
    source: "rule" as const,
    mutatorName: "EqualityOperator",
  });
  const results = [
    {
      mutant: mutant("aaaaaaaaaaa1", 2, "total > limit", "total >= limit"),
      status: "Survived" as const,
      durationMs: 5,
    },
    {
      mutant: mutant("aaaaaaaaaaa2", 2, "total > limit", "total <= limit"),
      status: "Killed" as const,
      durationMs: 5,
    },
    {
      mutant: mutant("aaaaaaaaaaa3", 4, "return false", "return true"),
      status: "Killed" as const,
      durationMs: 5,
    },
    {
      mutant: mutant("aaaaaaaaaaa4", 9, "a && b", "a || b"),
      status: "NoCoverage" as const,
      durationMs: 0,
    },
  ];
  const totals = {
    Killed: 2,
    Survived: 1,
    NoCoverage: 1,
    Timeout: 0,
    CompileError: 0,
    RuntimeError: 0,
    Ignored: 0,
    Pending: 0,
  };
  return {
    schemaVersion: 1,
    tool: { name: "mutagate", version: "0.1.0" },
    commit: "abc123",
    base: "main",
    runner: "vitest",
    totals,
    score: 0.5,
    results,
    killTests: [
      {
        mutantId: "aaaaaaaaaaa1",
        testFile: "src/cart.mutagate.test.ts",
        code: 'test("total exactly at limit can check out", () =>\n  expect(canCheckout(100, 100)).toBe(true));\n',
        pins: "a total exactly at the limit can check out",
        proof: {} as never,
        accepted: true,
        attempts: [],
        confirmedKilled: true,
      },
    ],
    killTestStats: {} as never,
    gaps: [
      {
        mutantId: "aaaaaaaaaaa1",
        kind: "proven",
        changes: "`>` became `>=`",
        testFile: "src/cart.mutagate.test.ts",
        pins: "a total exactly at the limit can check out",
      },
      {
        mutantId: "aaaaaaaaaaa4",
        kind: "suspected",
        reason: "not-attempted",
        changes: "`&&` became `||`",
      },
    ],
    otherTestScripts: [],
    uncollectedTests: [],
    uncheckedFiles: [],
    detectors: { uncollectedTests: "on", uncheckedFiles: "on" },
    flakyTests: [],
    failingTests: [],
    skipped: { files: [], lines: {} as never, rejected: {} as never },
    typecheck: "on",
    ai: {
      enabled: false,
      offReason: "no ANTHROPIC_API_KEY",
      promptVersion: "mutants-v5",
      units: 0,
      unitsSkipped: 0,
      calls: 0,
      cachedCalls: 0,
      failedCalls: 0,
      proposed: 0,
      invalid: {} as never,
      inputTokens: 0,
      outputTokens: 0,
      compileErrors: 0,
      unwitnessed: 0,
      ran: 0,
    },
    budget: {
      timeMs: 600000,
      usedMs: 1000,
      aiCalls: 0,
      aiCostUsd: 0,
      aiCostCapUsd: 0.5,
      skipped: 0,
    },
    environment: { node: "v24", os: "linux", ci: true },
    ...over,
  };
}

describe("escaping (the report can come from a fork, so every string is untrusted)", () => {
  it("inline code survives backticks and newlines", () => {
    expect(inlineCode("a`b")).toBe("``a`b``");
    expect(inlineCode("`x`")).toBe("`` `x` ``");
    expect(inlineCode("a\nb")).toBe("`a b`");
  });
  it("a fence is longer than any backtick run inside", () => {
    const f = fenced("x\n```\ny", "ts");
    expect(f.startsWith("````ts\n")).toBe(true);
    expect(f.endsWith("\n````")).toBe(true);
  });
  it("plain text cannot mention people, open HTML or format", () => {
    const t = plainText("@octocat <img src=x> **bold** [link](http://e.x)");
    expect(t).not.toMatch(/@octocat/);
    expect(t).not.toContain("<img");
    expect(t).not.toContain("**");
    expect(t).not.toContain("](");
  });
});

describe("rich text", () => {
  it("keeps the code spans Mutagate writes and escapes everything else", () => {
    expect(richText("the comparison `>` becomes `>=`, @team")).toBe(
      "the comparison `>` becomes `>=`, @\u200bteam",
    );
    expect(richText("`a`b` <x>")).toBe("`a`b\\` &lt;x&gt;");
    expect(richText("no code")).toBe("no code");
  });
});

describe("digest", () => {
  it("puts proven gaps first and carries the kill test", () => {
    const d = digestOf(cartReport());
    expect(d.findings.map((f) => f.kind)).toEqual(["proven", "suspected"]);
    expect(d.findings[0]).toMatchObject({ file: "src/cart.ts", line: 2 });
    expect(d.findings[0]?.testCode).toContain("canCheckout(100, 100)");
    expect(d.findings[1]).toMatchObject({ noTestRan: true });
    expect(d.caught).toBe(2);
    expect(d.scored).toBe(4);
  });
  it("round-trips through the schema and rejects a malformed one", () => {
    const d = digestOf(cartReport());
    expect(DigestSchema.parse(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(() => DigestSchema.parse({ ...d, findings: [{ id: "../../etc" }] })).toThrow();
  });
});

describe("digest edges (survivors from running Mutagate on this file)", () => {
  it("defaults to a passed gate", () => {
    expect(digestOf(cartReport()).gate).toEqual({ failed: false, reasons: [] });
  });
  it("sorts proven gaps first whatever the input order", () => {
    const report = cartReport();
    report.gaps.reverse();
    expect(digestOf(report).findings.map((f) => f.kind)).toEqual(["proven", "suspected"]);
  });
  it("keeps a string exactly at its cap and shortens one past it", () => {
    const report = cartReport();
    const g = only(report.gaps);
    g.changes = "x".repeat(2000);
    expect(digestOf(report).findings[0]?.changes).toBe("x".repeat(2000));
    g.changes = "x".repeat(2001);
    const cut = digestOf(report).findings[0]?.changes ?? "";
    expect(cut).toHaveLength(2000);
    expect(cut.endsWith("...")).toBe(true);
  });
  it("lists at most 500 findings", () => {
    const report = cartReport();
    const r = only(report.results);
    for (let i = 0; i < 501; i++) {
      const id = i.toString(16).padStart(12, "e");
      report.gaps.push({ mutantId: id, kind: "suspected", reason: "not-attempted", changes: "x" });
      report.results.push({ ...r, mutant: { ...r.mutant, id } });
    }
    expect(digestOf(report).findings).toHaveLength(500);
  });
  it("marks AI-written bugs and gives suspected gaps, not proven ones, a reason", () => {
    const report = cartReport();
    only(report.results).mutant.source = "ai";
    report.gaps[1] = {
      ...only(report.gaps.slice(1)),
      reason: "needs-external",
      detail: "calls fetch",
    };
    const [proven, suspected] = digestOf(report).findings;
    expect(proven).toMatchObject({ ai: true });
    expect(proven?.why).toBeUndefined();
    expect(suspected).toMatchObject({
      ai: false,
      why: "testing it needs a network, database or other outside service: calls fetch",
    });
    expect(renderComment(digestOf(report))).toContain("(AI-written bug)");
  });
  it("says no test was written when the AI call failed, and notes an early stop", () => {
    const report = cartReport();
    report.gaps[1] = {
      ...only(report.gaps.slice(1)),
      reason: "test-rejected",
      detail: "provider-failed",
    };
    report.ai.enabled = true;
    report.ai.offReason = "HTTP 401 invalid x-api-key";
    report.killTestStats = { ...report.killTestStats, offReason: "HTTP 401 invalid x-api-key" };
    const d = digestOf(report);
    expect(d.findings[1]?.why).toBe("no test was written: the AI call failed");
    expect(d.notes).toEqual([
      "AI mutants stopped early: HTTP 401 invalid x-api-key",
      "Generated tests stopped early: HTTP 401 invalid x-api-key",
    ]);
    report.gaps[1] = { ...only(report.gaps.slice(1)), reason: "test-rejected", detail: "cost-cap" };
    expect(digestOf(report).findings[1]?.why).toBe(
      "no test was written: the AI cost cap was reached",
    );
    report.gaps[1] = {
      ...only(report.gaps.slice(1)),
      reason: "test-rejected",
      detail: "assertion-passed-on-mutant",
    };
    expect(digestOf(report).findings[1]?.why).toBe(
      "no generated test passed the proof: assertion-passed-on-mutant",
    );
    report.gaps[1] = {
      ...only(report.gaps.slice(1)),
      reason: "test-rejected",
      detail: "not-collected",
    };
    expect(digestOf(report).findings[1]?.why).toBe(
      "no generated test passed the proof: the test runner did not pick up the test file",
    );
    report.gaps[1] = {
      ...only(report.gaps.slice(1)),
      reason: "test-rejected",
      detail: "passes-on-mutant",
    };
    expect(digestOf(report).findings[1]?.why).toBe(
      "no generated test passed the proof: the test also passed with the bug in place",
    );
  });
  it("does not say generated tests stopped early when nothing needed a test", () => {
    const report = cartReport({ gaps: [], score: 1 });
    report.ai.enabled = true;
    delete report.ai.offReason;
    report.killTestStats = { ...report.killTestStats, offReason: "no surviving mutants" };
    expect(digestOf(report).notes).toEqual([]);
    report.gaps = cartReport().gaps.slice(0, 1);
    expect(digestOf(report).notes).toEqual(["Generated tests stopped early: no surviving mutants"]);
  });
  it("warns about tests left out, naming at most 10", () => {
    const report = cartReport();
    const names = (n: number): string[] => Array.from({ length: n }, (_, i) => `t${String(i + 1)}`);
    report.failingTests = names(10);
    expect(digestOf(report).warning).toMatch(/left out: t1; .*; t10\. Planted bugs/);
    report.failingTests = names(12);
    expect(digestOf(report).warning).toMatch(
      /^12 tests already fail .*; t10; and 2 more\. Planted/,
    );
  });
  it("notes flaky tests", () => {
    const report = cartReport();
    report.flakyTests = ["cart > sometimes"];
    expect(digestOf(report).notes).toEqual([
      "Rule mutants only: AI mutants were off (no ANTHROPIC_API_KEY).",
      "Flaky tests, never counted as catching a bug: cart > sometimes",
    ]);
  });
});

/** The cart report plus planted bugs with status Ignored, one per reason given. */
function withIgnored(details: string[], over: Partial<Report> = {}): Report {
  const report = cartReport(over);
  report.ai.enabled = true;
  delete report.ai.offReason;
  const { mutant } = only(report.results);
  details.forEach((detail, i) => {
    const id = i.toString(16).padStart(12, "d");
    report.results.push({ mutant: { ...mutant, id }, status: "Ignored", durationMs: 0, detail });
  });
  report.totals = totalsOf(report.results);
  report.score = score(report.totals);
  return report;
}
const times = (n: number, s: string): string[] => Array.from({ length: n }, () => s);

describe("planted bugs that never ran", () => {
  const partial =
    "Mutagate checked 4 of 99 planted bugs on the lines this change touched: 2 caught, 95 never ran";

  it("are in the headline of the comment, the job summary and the terminal", () => {
    // PR #20: "17 of 18 planted bugs caught" with 95 that never ran in a note near the bottom.
    const report = withIgnored(times(95, TIME_BUDGET_REACHED), {
      skipped: { files: [], lines: {}, rejected: {} } as never,
    });
    const d = digestOf(report);
    expect(d.notRun).toBe(95);
    expect(DigestSchema.parse(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(renderComment(d)).toContain(`### ${partial}\n`);
    expect(renderSummary(d)).toContain(`## ${partial}\n`);
    expect(terminalSummary(report).split("\n")[0]).toBe(`${partial}.`);
  });

  it("are not counted twice, and the score says what it covers", () => {
    const report = withIgnored([...times(3, TIME_BUDGET_REACHED), "ignored in config: equivalent"]);
    const c = renderComment(digestOf(report));
    expect(c).toContain("checked 4 of 7 planted bugs");
    expect(c).toContain("score 50% of the 4 checked · 1 not scored\n");
  });

  it("say why, per cause, and leave out bugs a person ignored", () => {
    const report = withIgnored([
      ...times(2, TIME_BUDGET_REACHED),
      OVER_MUTANT_CAP,
      "ignored in config: equivalent",
    ]);
    expect(digestOf(report).notRun).toBe(3);
    expect(digestOf(report).notes).toEqual([
      "2 planted bugs never ran: the time budget ran out (timeBudgetSeconds in the config).",
      "1 planted bug never ran: over the limit of planted bugs per run (maxMutants in the config).",
    ]);
  });

  it("leave the usual headline alone when a person ignored the only bugs that did not run", () => {
    const d = digestOf(withIgnored(["ignored in config: equivalent"]));
    expect(d.notRun).toBeUndefined();
    expect(d.notes).toEqual([]);
    const c = renderComment(d);
    expect(c).toContain(
      "### Mutagate: 2 of 4 planted bugs caught on the lines this change touched\n",
    );
    expect(c).toContain("score 50% · 1 not scored\n");
  });

  it("keep a clean result from reading as all clear", () => {
    const report = withIgnored(times(2, TIME_BUDGET_REACHED), { gaps: [] });
    for (const out of [renderComment(digestOf(report)), renderSummary(digestOf(report))]) {
      expect(out).toContain(
        "No gaps found among the 4 planted bugs checked. The 2 that never ran could still show some.",
      );
      expect(out).not.toContain("caught every planted bug");
    }
  });

  it("are not called 'nothing mutable changed' when none ran at all", () => {
    const report = withIgnored(times(3, TIME_BUDGET_REACHED), { gaps: [] });
    report.results = report.results.filter((r) => r.status === "Ignored");
    report.totals = totalsOf(report.results);
    report.score = score(report.totals);
    for (const out of [renderComment(digestOf(report)), renderSummary(digestOf(report))]) {
      expect(out).toContain(
        "Mutagate checked 0 of 3 planted bugs on the lines this change touched: 0 caught, 3 never ran\n",
      );
      expect(out).toContain(
        "No planted bug was checked, so this run says nothing about the tests.",
      );
      expect(out).not.toContain("nothing mutable changed");
      expect(out).not.toContain("No gaps found");
    }
  });

  it("change every line when exactly one never ran, for either cause", () => {
    // Found by Mutagate on #30: no test had a single bug that never ran.
    const note = {
      [TIME_BUDGET_REACHED]: "the time budget ran out (timeBudgetSeconds in the config).",
      [OVER_MUTANT_CAP]: "over the limit of planted bugs per run (maxMutants in the config).",
    };
    for (const [cause, why] of Object.entries(note)) {
      const d = digestOf(withIgnored([cause], { gaps: [] }));
      expect(d.notRun).toBe(1);
      expect(d.notes).toEqual([`1 planted bug never ran: ${why}`]);
      for (const out of [renderComment(d), renderSummary(d)]) {
        expect(out).toContain("checked 4 of 5 planted bugs");
        expect(out).toContain("2 caught, 1 never ran\n");
        // Nothing after the score: the headline already counts the one that never ran.
        expect(out).toContain("score 50% of the 4 checked\n");
        expect(out).toContain("No gaps found among the 4 planted bugs checked. The 1 that");
      }
    }
  });

  it("are explained in the terminal, where a timeout counts as caught", () => {
    const report = withIgnored([TIME_BUDGET_REACHED], {
      skipped: { files: [], lines: {}, rejected: {} } as never,
    });
    only(report.results).status = "Timeout";
    report.totals = totalsOf(report.results);
    const text = terminalSummary(report);
    expect(text).toContain(
      "checked 4 of 5 planted bugs on the lines this change touched: 3 caught",
    );
    expect(text).toContain(
      "1 planted bug never ran: the time budget ran out (timeBudgetSeconds in the config).",
    );
  });

  it("say so when only one bug was checked", () => {
    const d = { ...digestOf(withIgnored([TIME_BUDGET_REACHED], { gaps: [] })), scored: 1 };
    expect(renderComment(d)).toContain("No gaps found among the 1 planted bug checked.");
  });

  it("may include gaps from the last push, so the comment does not suggest they were fixed", () => {
    const previous = renderComment(digestOf(cartReport()));
    const now = (details: string[]): string =>
      renderComment(digestOf(withIgnored(details, { gaps: [] })), { previous });
    const gone = "2 gaps from the previous push are no longer reported";
    expect(now([])).toContain(`${gone}.\n`);
    expect(now([TIME_BUDGET_REACHED])).toContain(
      `${gone}, but may be among the planted bugs that never ran.\n`,
    );
  });
});

describe("gate", () => {
  it("passes by default", () => {
    expect(evaluateGate(cartReport(), { failUnder: null, failOnProvenGaps: false })).toEqual({
      failed: false,
      reasons: [],
    });
  });
  it("fails under the score and on proven gaps, with reasons", () => {
    const g = evaluateGate(cartReport(), { failUnder: 80, failOnProvenGaps: true });
    expect(g.failed).toBe(true);
    expect(g.reasons).toHaveLength(2);
    expect(g.reasons[0]).toContain("50%");
    expect(g.reasons[0]).toContain("80%");
    expect(g.reasons[1]).toBe("1 proven gap and gate.failOnProvenGaps is on");
  });
  it("counts only proven gaps for failOnProvenGaps", () => {
    const report = cartReport();
    const suspected = only(report.gaps.slice(1));
    report.gaps = [suspected, { ...suspected, mutantId: "aaaaaaaaaaa9" }];
    expect(evaluateGate(report, { failUnder: null, failOnProvenGaps: true }).failed).toBe(false);
    const proven = only(report.gaps.slice(0, 0).concat(cartReport().gaps.slice(0, 1)));
    report.gaps = [proven, { ...proven, mutantId: "aaaaaaaaaaa8" }];
    expect(evaluateGate(report, { failUnder: null, failOnProvenGaps: true }).reasons).toEqual([
      "2 proven gaps and gate.failOnProvenGaps is on",
    ]);
  });
  it("a score just under the bar fails", () => {
    expect(evaluateGate(cartReport(), { failUnder: 50.1, failOnProvenGaps: false }).failed).toBe(
      true,
    );
  });
  it("a score exactly at the bar passes", () => {
    expect(evaluateGate(cartReport(), { failUnder: 50, failOnProvenGaps: false }).failed).toBe(
      false,
    );
  });
  it("nothing scored is not a failure", () => {
    expect(
      evaluateGate(cartReport({ score: null }), { failUnder: 90, failOnProvenGaps: false }).failed,
    ).toBe(false);
  });

  /** The cart report caught 2 of 4; these add planted bugs that did not run. */
  const failUnder = (percent: number, details: string[]) =>
    evaluateGate(withIgnored(details), { failUnder: percent, failOnProvenGaps: false });

  it("fails when bugs that never ran could put the score under the bar", () => {
    // 2 of 4 is 50%, but only 2 of 7 are known to be caught.
    expect(failUnder(40, times(3, TIME_BUDGET_REACHED))).toEqual({
      failed: true,
      reasons: [
        "3 of 7 planted bugs never ran, so the mutation score could be as low as 28.5%, under the 40% set in gate.failUnder (raise timeBudgetSeconds to run them)",
      ],
    });
  });
  it("names the setting that stopped the bugs from running", () => {
    expect(only(failUnder(40, times(3, OVER_MUTANT_CAP)).reasons)).toContain(
      "(raise maxMutants to",
    );
    expect(
      only(failUnder(40, [...times(2, TIME_BUDGET_REACHED), OVER_MUTANT_CAP]).reasons),
    ).toContain("(raise timeBudgetSeconds and maxMutants to");
  });
  it("passes an incomplete run that meets the bar even if every bug that never ran is missed", () => {
    // 2 of 5 is exactly 40%.
    expect(failUnder(40, [TIME_BUDGET_REACHED]).failed).toBe(false);
    expect(failUnder(40, times(2, TIME_BUDGET_REACHED)).failed).toBe(true);
    // One bug that never ran: 2 of 5 is just under a 40.1% bar.
    expect(only(failUnder(40.1, [TIME_BUDGET_REACHED]).reasons)).toContain(
      "(raise timeBudgetSeconds to",
    );
  });
  it("does not fail a run exactly at the bar through a rounding error", () => {
    // 29 / 100 * 100 is 28.999999999999996 in floating point.
    const report = withIgnored(times(71, TIME_BUDGET_REACHED));
    const { mutant } = only(report.results);
    report.results = report.results.filter((r) => r.status === "Ignored");
    // A bug that makes the tests time out is caught too.
    for (let i = 0; i < 29; i++)
      report.results.push({ mutant, status: i < 28 ? "Killed" : "Timeout", durationMs: 1 });
    report.totals = totalsOf(report.results);
    report.score = score(report.totals);
    expect(evaluateGate(report, { failUnder: 29, failOnProvenGaps: false }).failed).toBe(false);
  });
  it("gives the score itself as the reason when the bugs that ran are already under the bar", () => {
    expect(failUnder(80, times(3, TIME_BUDGET_REACHED)).reasons).toEqual([
      "mutation score 50% is under the 80% set in gate.failUnder",
    ]);
  });
  it("does not count bugs a person ignored against the score", () => {
    expect(failUnder(50, times(5, "ignored in config: equivalent")).failed).toBe(false);
  });
  it("fails when bugs were planted and none ran", () => {
    const report = withIgnored(times(3, TIME_BUDGET_REACHED));
    report.results = report.results.filter((r) => r.status === "Ignored");
    report.totals = totalsOf(report.results);
    report.score = score(report.totals);
    const at = (percent: number | null) =>
      evaluateGate(report, { failUnder: percent, failOnProvenGaps: false });
    expect(only(at(1).reasons)).toContain("3 of 3 planted bugs never ran");
    expect(at(0).failed).toBe(false);
    expect(at(null).failed).toBe(false);
  });
});

describe("comment", () => {
  const d = (): Digest => digestOf(cartReport());

  it("starts with the sticky marker and lists the proven gap with its test and what it pins", () => {
    const c = renderComment(d());
    expect(c.startsWith(STICKY_MARKER)).toBe(true);
    expect(c).toContain("2 of 4 planted bugs caught");
    expect(c).toContain("`src/cart.ts:2`");
    expect(c).toContain("a total exactly at the limit can check out");
    expect(c).toContain("canCheckout(100, 100)");
    expect(c).toMatch(/thumbs up/i);
    expect(c).not.toContain("—");
  });

  it("shows at most five findings and says where the rest are", () => {
    const report = cartReport();
    const many = Array.from({ length: 9 }, (_, i) => ({
      mutantId: `bbbbbbbbbbb${String(i)}`,
      kind: "suspected" as const,
      reason: "not-attempted" as const,
      changes: "x",
    }));
    report.gaps.push(...many);
    report.results.push(
      ...many.map((g, i) => ({
        mutant: {
          ...only(report.results).mutant,
          id: g.mutantId,
          location: { start: { line: 20 + i, column: 0 }, end: { line: 20 + i, column: 1 } },
        },
        status: "Survived" as const,
        durationMs: 1,
      })),
    );
    const c = renderComment(digestOf(report), { runUrl: "https://github.com/o/r/actions/runs/1" });
    expect((c.match(/^\d\. /gm) ?? []).length).toBe(5);
    expect(c).toContain("6 more");
    expect(c).toContain("https://github.com/o/r/actions/runs/1");
  });

  it("stays under GitHub's comment limit when tests are huge", () => {
    const report = cartReport();
    only(report.killTests).code = "x".repeat(19000) + "\n";
    const gaps = Array.from({ length: 5 }, (_, i) => ({
      ...only(report.gaps),
      mutantId: `ccccccccccc${String(i)}`,
    }));
    report.gaps = gaps;
    report.killTests = gaps.map((g) => ({ ...only(report.killTests), mutantId: g.mutantId }));
    report.results.push(
      ...gaps.map((g) => ({
        ...only(report.results),
        mutant: { ...only(report.results).mutant, id: g.mutantId },
      })),
    );
    const c = renderComment(digestOf(report));
    expect(c.length).toBeLessThan(COMMENT_LIMIT);
    expect(c).toContain("ccccccccccc4");
  });

  it("says which gaps from the last push are no longer reported", () => {
    const prev = renderComment(d());
    expect(previousGapIds(prev)).toEqual(["aaaaaaaaaaa1", "aaaaaaaaaaa4"]);
    const report = cartReport();
    report.gaps = report.gaps.slice(1);
    const c = renderComment(digestOf(report), { previous: prev });
    expect(c).toContain("1 gap from the previous push is no longer reported");
  });

  it("ignores gap ids it cannot read", () => {
    expect(previousGapIds("<!-- mutagate:gaps=zzz,aaaaaaaaaaa1 -->")).toEqual(["aaaaaaaaaaa1"]);
    expect(previousGapIds("nothing here")).toEqual([]);
  });

  it("reports a failed gate and rule-only runs", () => {
    const digest = digestOf(cartReport(), { failed: true, reasons: ["score 50% is under 80%"] });
    const c = renderComment(digest);
    expect(c).toContain("Gate failed");
    expect(c).toContain("score 50% is under 80%");
    expect(c).toContain("Rule mutants only");
  });

  it("an all-caught change gets a short comment", () => {
    const report = cartReport({ gaps: [], score: 1 });
    const c = renderComment(digestOf(report));
    expect(c).toContain("No gaps found");
    expect(c.length).toBeLessThan(1500);
  });
});

describe("footer", () => {
  it("ends every comment and summary with the tool, the short commit and the base", () => {
    const foot =
      "<sub>mutagate 0.1.0 · commit <code>abc123</code> against <code>main</code></sub>\n";
    for (const report of [cartReport(), cartReport({ gaps: [], score: 1 })]) {
      expect(renderComment(digestOf(report)).endsWith(foot)).toBe(true);
      expect(renderSummary(digestOf(report)).endsWith(foot)).toBe(true);
    }
  });
});

describe("job summary", () => {
  it("lists every finding, not just five", () => {
    const report = cartReport();
    const s = renderSummary(digestOf(report));
    expect(s).toContain("src/cart.ts:2");
    expect(s).toContain("src/cart.ts:9");
    expect(s).not.toContain(STICKY_MARKER);
  });
});

describe("a run that stopped before planting anything", () => {
  const meta = { tool: "mutagate 0.1.2", commit: "abc123", base: "main" };

  it("explains failing tests instead of a score, and lists them", () => {
    const d = stoppedDigest(
      "baseline",
      "The tests fail before any bug is planted.\n  Why: 2 tests failed.\n  Fix: make them pass.",
      ["cart > total", "cart > @everyone <b>x</b>"],
      meta,
    );
    expect(DigestSchema.parse(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(d).toMatchObject({ scored: 0, findings: [], score: null });
    const c = renderComment(d);
    expect(c.startsWith(STICKY_MARKER)).toBe(true);
    expect(c).toContain("### Mutagate did not run: the tests already fail on this change");
    expect(c).toContain("Fix: make them pass.");
    expect(c).toContain("`cart > total`");
    // Inside a code span GitHub neither notifies the mention nor renders the HTML.
    expect(c).toContain("- `cart > @everyone <b>x</b>`");
    expect(c).not.toMatch(/thumbs up/i);
    expect(c).not.toContain("planted bugs caught");
    expect(renderSummary(d)).toContain(
      "## Mutagate did not run: the tests already fail on this change",
    );
  });

  it("says no earlier gap was fixed: a stopped run reports nothing", () => {
    const prev = renderComment(digestOf(cartReport()));
    const c = renderComment(stoppedDigest("config", "Bad config.", [], meta), { previous: prev });
    expect(c).not.toContain("no longer reported");
    expect(c).toContain("### Mutagate did not run: it could not set up for this repository");
  });

  it("asks for a report on an internal error and keeps the message in a code block", () => {
    const c = renderComment(stoppedDigest("internal", "TypeError: x is ```undefined```", [], meta));
    expect(c).toContain("### Mutagate did not run: it hit an internal error");
    expect(c).toContain("https://github.com/Aadharsh21/Mutagate/issues");
    expect(c).toContain("````\nTypeError: x is ```undefined```\n````");
  });

  it("passes the gate, names the failing tests under a heading, and keeps the footer", () => {
    const d = stoppedDigest("baseline", "x", ["a"], meta);
    expect(d.gate).toEqual({ failed: false, reasons: [] });
    for (const out of [renderComment(d), renderSummary(d)]) {
      expect(out).toContain("Failing tests:\n\n- `a`");
      expect(out).toContain(
        "<sub>mutagate 0.1.2 · commit <code>abc123</code> against <code>main</code></sub>",
      );
    }
    expect(renderComment(stoppedDigest("baseline", "x", [], meta))).not.toContain("Failing tests:");
  });

  it("keeps a tool name exactly at its cap", () => {
    const tool = "m".repeat(100);
    expect(stoppedDigest("config", "x", [], { ...meta, tool }).tool).toBe(tool);
    expect(stoppedDigest("config", "x", [], { ...meta, tool: tool + "m" }).tool).toHaveLength(100);
  });

  it("counts the tests past ten exactly", () => {
    const tests = (n: number): string[] => Array.from({ length: n }, (_, i) => `t${String(i)}`);
    expect(renderComment(stoppedDigest("baseline", "x", tests(10), meta))).not.toContain("more");
    expect(renderComment(stoppedDigest("baseline", "x", tests(11), meta))).toContain(
      "- and 1 more",
    );
  });

  it("caps the failing-test list", () => {
    const many = Array.from({ length: 30 }, (_, i) => `t${String(i)}`);
    const c = renderComment(stoppedDigest("baseline", "x", many, meta));
    expect(c).toContain("`t9`");
    expect(c).not.toContain("`t10`");
    expect(c).toContain("and 20 more");
  });
});

describe("line comments", () => {
  const f = {
    id: "aaaaaaaaaaa2",
    kind: "proven" as const,
    file: "src/cart.js",
    line: 2,
    column: 12,
    changes: "the comparison `>` becomes `>=`",
    ai: false,
    noTestRan: false,
    testFile: "src/cart.limit.test.js",
    testCode: "test('x', () => {});\n",
    pins: "a total at the limit can check out",
  };

  it("asks for a reaction, which is how each finding is rated", () => {
    expect(renderLineComment(f).trimEnd().split("\n").at(-1)).toContain(
      "React with thumbs up or thumbs down",
    );
  });

  it("marks only a well-formed gap id as no longer reported", () => {
    const body = renderFixedLineComment("aaaaaaaaaaa2", "b".repeat(40));
    expect(lineCommentId(body)).toBe("aaaaaaaaaaa2");
    expect(isFixedLineComment(body)).toBe(true);
    for (const bad of ["xaaaaaaaaaaa2", "aaaaaaaaaaa2b", "aaaaaaaaaa2", "-->aaaaaaaaaaa2"])
      expect(() => renderFixedLineComment(bad, "b".repeat(40))).toThrow("not a gap id");
  });

  it("is found again only by a marker at the very start", () => {
    expect(lineCommentId(renderLineComment(f))).toBe("aaaaaaaaaaa2");
    expect(lineCommentId("As the bot said: <!-- mutagate:gap=aaaaaaaaaaa2 -->")).toBeNull();
    expect(lineCommentId("<!-- mutagate:gap=AAAAAAAAAAA2 -->")).toBeNull();
  });

  it("stays under GitHub's comment limit for the largest digest the schema accepts", () => {
    // Found by Mutagate on #26: nothing tested the size budget.
    const worst = renderLineComment({
      ...f,
      changes: "<".repeat(2000),
      pins: "<".repeat(2000),
      testFile: "<".repeat(1000),
      testCode: "`".repeat(20_000),
    });
    expect(
      DigestSchema.safeParse({
        ...digestOf(cartReport()),
        findings: [{ ...f, testCode: "x".repeat(20_001) }],
      }).success,
    ).toBe(false);
    // Escaped, this would be about 80,000 characters with the test: the test is left out and
    // the comment points to the artifact instead.
    expect(worst.length).toBeLessThan(COMMENT_LIMIT);
    expect(worst).not.toContain("<summary>The test");
    expect(worst).toContain("in the run's artifact");
    const normal = renderLineComment(f);
    expect(normal).toContain("<summary>The test");
    expect(normal).not.toContain("in the run's artifact");
  });
});
