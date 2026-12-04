import { afterAll, describe, expect, it } from "vitest";
import { RESPONSE_SCHEMA } from "../src/ai/mutants.js";
import { FakeProvider, type CompletionRequest } from "../src/ai/provider.js";
import { loadConfig } from "../src/config.js";
import { runPipeline } from "../src/pipeline.js";
import { terminalSummary } from "../src/report/report.js";
import { fixtureRepo } from "./helpers/fixture-repo.js";

const cleanups: (() => void)[] = [];
/** Mutant-generation requests only; kill-test requests use another schema. */
const mutantCalls = (p: FakeProvider): CompletionRequest[] =>
  p.calls.filter((c) => c.schema === RESPONSE_SCHEMA);
afterAll(() => {
  for (const c of cleanups) c();
});

const edit = (
  startLine: number,
  replacement: string,
  category: string,
  witness = "discount(15, true)",
) => ({
  startLine,
  endLine: startLine,
  replacement,
  category,
  rationale: `rationale for ${category}`,
  witness,
});

/** One edit of every kind the acceptance check names, plus two malformed ones. */
const REPLY = JSON.stringify({
  mutants: [
    // A trailing line comment, as models write them, must not break the other witnesses.
    edit(
      7,
      "  return Math.round(total - total * rate);",
      "good-survives",
      "discount(15, true) // 13.5 on the original, 14 on the mutant",
    ),
    edit(6, "  const rate = isMember ? 0 : 0.1;", "good-killed", "discount(20, false)"),
    // Non-members already pay full price, so this changes nothing: the witness proves it.
    edit(2, "  if (total < 10 || !isMember) {", "changes-nothing", "discount(20, false)"),
    edit(6, "  const rate = isMember ? 0.2 : 0;", "unsafe-witness", "process.exit(1)"),
    edit(6, '  const rate = isMember ? "0.1" : 0;', "does-not-compile"),
    edit(2, "  if (total <= 10) {", "same-as-a-rule-mutant"),
    edit(1, "export function discount(total: number, isMember = false): number {", "outside"),
    edit(40, "x", "past-the-function"),
    edit(7, "  return total - total * rate; // price for members", "comment-only"),
    edit(5, '  console.log("price", total);', "logging"),
    { startLine: 6 },
  ],
});

describe("AI round, end to end with a fake provider (real Vitest runs)", () => {
  it("lets exactly the good AI mutants reach the executor and counts each rejection by reason", async () => {
    const repo = fixtureRepo("ai-mutants");
    cleanups.push(repo.dispose);
    const provider = new FakeProvider("fake-model", () => REPLY);
    const config = loadConfig(repo.dir, { base: "main" });
    config.ai.mutantsPerCall = 12; // above the config maximum, so all 11 cases are read
    const { report } = await runPipeline(repo.dir, config, () => undefined, { provider });

    // Every rule mutant that ran was killed, so the function was eligible: one call.
    expect(mutantCalls(provider)).toHaveLength(1);
    expect(mutantCalls(provider)[0]?.user).toContain(
      "Lines changed by this pull request: 2-3, 6-7",
    );
    // The rule mutants already planted in the function are listed, so they are not repeated.
    const rules = report.results.filter(
      (r) => r.mutant.source === "rule" && r.status !== "CompileError",
    );
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules)
      expect(mutantCalls(provider)[0]?.user).toContain(
        `- line ${String(r.mutant.location.start.line)}: \``,
      );

    const ai = report.results.filter((r) => r.mutant.source === "ai");
    const ran = ai.filter((r) => r.status !== "CompileError");
    expect(ran.map((r) => `${r.mutant.mutatorName} ${r.status}`).sort()).toEqual([
      "ai:good-killed Killed",
      "ai:good-survives Survived",
    ]);
    expect(ai.filter((r) => r.status === "CompileError").map((r) => r.mutant.mutatorName)).toEqual([
      "ai:does-not-compile",
    ]);
    expect(report.ai).toMatchObject({
      enabled: true,
      provider: "fake",
      model: "fake-model",
      promptVersion: "mutants-v3",
      units: 1,
      calls: 1,
      proposed: 11,
      invalid: { "not-json": 0, "wrong-shape": 1, "bad-lines": 1, "over-cap": 0 },
      rejected: {
        "outside-changed-lines": 1,
        "touches-skipped-line": 1,
        "too-large": 0,
        "does-not-parse": 0,
        "equivalent-normalized": 1,
        "equivalent-minified": 0,
        duplicate: 1,
        "no-witness-difference": 1,
        "bad-witness": 1,
      },
      compileErrors: 1,
      unwitnessed: 0,
      badWitnesses: [{ witness: "process.exit(1)", why: "refused by the witness rules" }],
      ran: 2,
    });
    expect(report.typecheck).toBe("on");
    const gap = report.gaps.find((g) => g.changes.includes("Math.round"));
    expect(gap).toBeDefined();
    expect(terminalSummary(report)).toContain(
      "AI mutants (fake/fake-model): 1 function sent, 1 call, 11 proposed, 2 discarded as malformed, 6 rejected by checks, 1 do not type-check, 2 ran.",
    );
  }, 180_000);

  it("skips functions that already have a surviving rule mutant", async () => {
    // js-simple: canCheckout (lines 1 to 7) has the `>` to `>=` survivor; line 9, a
    // changed line rule operators cannot mutate, is still sent.
    const repo = fixtureRepo("js-simple");
    cleanups.push(repo.dispose);
    const provider = new FakeProvider("fake-model", () => '{"mutants":[]}');
    const config = loadConfig(repo.dir, { base: "main" });
    const { report } = await runPipeline(repo.dir, config, () => undefined, { provider });
    expect(mutantCalls(provider)).toHaveLength(1);
    expect(mutantCalls(provider)[0]?.user).not.toContain("if (total > limit)");
    expect(mutantCalls(provider)[0]?.user).toContain("Lines changed by this pull request: 9");
    expect(report.ai).toMatchObject({ enabled: true, units: 1, calls: 1 });
  }, 120_000);

  it("runs rule mutants and says AI was off when there is no provider", async () => {
    const repo = fixtureRepo("js-simple");
    cleanups.push(repo.dispose);
    const config = loadConfig(repo.dir, { base: "main" });
    const { report } = await runPipeline(repo.dir, config, () => undefined, {
      provider: { off: "no ANTHROPIC_API_KEY set (fork pull requests get no secrets)" },
    });
    expect(report.totals.Killed).toBe(2);
    expect(report.ai.enabled).toBe(false);
    expect(terminalSummary(report)).toContain(
      "AI mutants: off, no ANTHROPIC_API_KEY set (fork pull requests get no secrets). Rule mutants ran as usual.",
    );
  }, 120_000);
});
