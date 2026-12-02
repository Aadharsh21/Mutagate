/**
 * Prompt evaluation (plan 7.3): run the AI round with a real provider on a fixed set of
 * fixtures and score the prompt version on valid, compile and survive rates. Not part of
 * the test suite and never run by CI on pull requests: it spends money. Run with
 * `npm run eval:prompt` and ANTHROPIC_API_KEY set, or through the prompt-eval workflow.
 * MUTAGATE_EVAL_DRY=1 uses a fake model that proposes nothing, to check this script for free.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  FakeProvider,
  loadConfig,
  PROMPT_VERSION,
  providerFor,
  runPipeline,
  type Report,
} from "@mutagate/core";
import { fixtureRepo } from "../packages/core/test/helpers/fixture-repo.js";

/** Fixtures whose changed functions are worth mutating. Fixed so prompt versions compare. */
const SET = [
  "js-simple",
  "twenty-lines",
  "ai-mutants",
  "asserts-a-copy",
  "uncollected-test",
  "lint-in-test-script",
];

/** USD per million tokens, from platform.claude.com models overview on 2026-11-22. */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
};

type Row = {
  fixture: string;
  units: number;
  calls: number;
  failedCalls: number;
  proposed: number;
  malformed: number;
  rejected: number;
  compileErrors: number;
  ran: number;
  killed: number;
  survived: number;
  inputTokens: number;
  outputTokens: number;
  offReason?: string;
};

const sum = (r: Record<string, number> | undefined): number =>
  r ? Object.values(r).reduce((a, b) => a + b, 0) : 0;
const pct = (n: number, d: number): string =>
  d === 0 ? "n/a" : `${String(Math.round((100 * n) / d))}%`;

function row(fixture: string, report: Report): Row {
  const ai = report.results.filter((r) => r.mutant.source === "ai");
  return {
    fixture,
    units: report.ai.units,
    calls: report.ai.calls,
    failedCalls: report.ai.failedCalls,
    proposed: report.ai.proposed,
    malformed: sum(report.ai.invalid),
    rejected: sum(report.ai.rejected),
    compileErrors: report.ai.compileErrors,
    ran: report.ai.ran,
    killed: ai.filter((r) => r.status === "Killed" || r.status === "Timeout").length,
    survived: ai.filter((r) => r.status === "Survived" || r.status === "NoCoverage").length,
    inputTokens: report.ai.inputTokens,
    outputTokens: report.ai.outputTokens,
    ...(report.ai.offReason ? { offReason: report.ai.offReason } : {}),
  };
}

it(
  `prompt ${PROMPT_VERSION} on the evaluation set`,
  async () => {
    const model = process.env.MUTAGATE_EVAL_MODEL ?? loadConfig(process.cwd()).ai.model;
    const rows: Row[] = [];
    const examples: string[] = [];
    for (const fixture of SET) {
      const repo = fixtureRepo(fixture);
      try {
        const config = loadConfig(repo.dir, { base: "main" });
        config.ai.model = model;
        // This eval scores the mutant prompt only; kill tests get their own eval.
        config.ai.maxKillTests = 0;
        const provider =
          process.env.MUTAGATE_EVAL_DRY === "1"
            ? new FakeProvider(model, () => '{"mutants":[]}')
            : providerFor(config.ai, process.env);
        if ("off" in provider)
          throw new Error(`AI is off: ${provider.off}. Set ANTHROPIC_API_KEY.`);
        const { report } = await runPipeline(repo.dir, config, () => undefined, {
          provider,
          aiAllFunctions: true,
        });
        rows.push(row(fixture, report));
        for (const r of report.results.filter((x) => x.mutant.source === "ai"))
          examples.push(
            `| ${fixture} | ${r.mutant.file}:${String(r.mutant.location.start.line)} | ${r.mutant.mutatorName} | \`${r.mutant.replacement.trim().replace(/\|/g, "\\|")}\` | ${r.status} |`,
          );
      } finally {
        repo.dispose();
      }
    }
    const t = rows.reduce(
      (a, r) => {
        for (const k of Object.keys(a) as (keyof typeof a)[]) a[k] += r[k];
        return a;
      },
      {
        units: 0,
        calls: 0,
        failedCalls: 0,
        proposed: 0,
        malformed: 0,
        rejected: 0,
        compileErrors: 0,
        ran: 0,
        killed: 0,
        survived: 0,
        inputTokens: 0,
        outputTokens: 0,
      },
    );
    const price = PRICES[model];
    const cost = price ? (t.inputTokens * price.input + t.outputTokens * price.output) / 1e6 : null;
    const rates = {
      // Valid: proposed edits that passed every pre-run check, type check included.
      valid: pct(t.proposed - t.malformed - t.rejected - t.compileErrors, t.proposed),
      compile: pct(t.ran, t.ran + t.compileErrors),
      survive: pct(t.survived, t.ran),
    };
    const date = new Date().toISOString().slice(0, 10);
    const md = [
      `## Prompt ${PROMPT_VERSION} with ${model} (${date})`,
      "",
      `Valid ${rates.valid}, compile ${rates.compile}, survive ${rates.survive}. ${String(t.calls)} calls (${String(t.failedCalls)} failed), ${String(t.inputTokens)} input and ${String(t.outputTokens)} output tokens${cost === null ? "" : `, about $${cost.toFixed(4)}`}.`,
      "",
      "| Fixture | Functions | Proposed | Malformed | Rejected | Do not compile | Ran | Killed | Survived |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      ...rows.map(
        (r) =>
          `| ${r.fixture} | ${String(r.units)} | ${String(r.proposed)} | ${String(r.malformed)} | ${String(r.rejected)} | ${String(r.compileErrors)} | ${String(r.ran)} | ${String(r.killed)} | ${String(r.survived)} |`,
      ),
      "",
      "| Fixture | Where | Mutator | Replacement | Status |",
      "| --- | --- | --- | --- | --- |",
      ...examples,
      "",
    ].join("\n");
    const dir = join(process.cwd(), "eval", "results");
    mkdirSync(dir, { recursive: true });
    const base = join(dir, `${date}-${PROMPT_VERSION}-${model}`);
    writeFileSync(
      `${base}.json`,
      JSON.stringify(
        { promptVersion: PROMPT_VERSION, model, date, rates, totals: t, costUsd: cost, rows },
        null,
        2,
      ) + "\n",
    );
    writeFileSync(`${base}.md`, md);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
    console.log(md);
    expect(t.calls).toBeGreaterThan(0);
  },
  30 * 60_000,
);
