/**
 * Prompt evaluation (plan 7.3): run the AI round with a real provider on a fixed set of
 * fixtures and score the prompt version on valid, compile and survive rates. Not part of
 * the test suite and never run by CI on pull requests: it spends money. Run with
 * `npm run eval:prompt` and ANTHROPIC_API_KEY set, or through the prompt-eval workflow.
 * MUTAGATE_EVAL_DRY=1 uses a fake model that proposes nothing, to check this script for free.
 */
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  AiCache,
  AnthropicProvider,
  FakeProvider,
  runBatched,
  Spend,
  type Provider,
  loadConfig,
  PROMPT_VERSION,
  providerFor,
  runPipeline,
  type Report,
} from "@mutagate/core";
import { fixtureRepo } from "../packages/core/test/helpers/fixture-repo.js";

/**
 * The evaluation set (plan 7.3): small repositories under eval/set, each adding realistic
 * functions with partial tests. Prompts are tuned on "tuning" only; "heldout" is run to
 * report numbers and never used to decide a prompt change.
 */
const SETS: Record<string, string[]> = {
  tuning: ["ts-pricing", "ts-text", "js-collections", "ts-dates"],
  heldout: ["ts-heldout"],
};
const SET_NAME = process.env.MUTAGATE_EVAL_SET ?? "tuning";
const SET =
  SET_NAME === "all" ? [...(SETS.tuning ?? []), ...(SETS.heldout ?? [])] : (SETS[SET_NAME] ?? []);
const SET_ROOT = join(process.cwd(), "eval", "set");

/** Total estimated spend for one evaluation run, across all fixtures (owner's budget: about $5 in all). */
const MAX_USD = Number(process.env.MUTAGATE_EVAL_MAX_USD ?? "1");

type Row = {
  fixture: string;
  units: number;
  calls: number;
  failedCalls: number;
  proposed: number;
  /** Edits beyond the number asked for, cut at the cap (counted apart: not malformed). */
  overCap: number;
  malformed: number;
  rejected: number;
  compileErrors: number;
  ran: number;
  killed: number;
  survived: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  killAttempted: number;
  killAccepted: number;
  killConfirmed: number;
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
    overCap: report.ai.invalid["over-cap"],
    malformed: sum(report.ai.invalid) - report.ai.invalid["over-cap"],
    rejected: sum(report.ai.rejected),
    compileErrors: report.ai.compileErrors,
    ran: report.ai.ran,
    killed: ai.filter((r) => r.status === "Killed" || r.status === "Timeout").length,
    survived: ai.filter((r) => r.status === "Survived" || r.status === "NoCoverage").length,
    inputTokens: report.ai.inputTokens,
    outputTokens: report.ai.outputTokens,
    costUsd: report.budget.aiCostUsd,
    killAttempted: report.killTestStats.attempted,
    killAccepted: report.killTestStats.accepted,
    killConfirmed: report.killTestStats.confirmed,
    ...(report.ai.offReason ? { offReason: report.ai.offReason } : {}),
  };
}

it(
  `prompt ${PROMPT_VERSION} on the evaluation set`,
  async () => {
    const model = process.env.MUTAGATE_EVAL_MODEL ?? loadConfig(process.cwd()).ai.model;
    const dry = process.env.MUTAGATE_EVAL_DRY === "1";
    const batch = !dry && process.env.MUTAGATE_EVAL_BATCH !== "0";
    const withKillTests = process.env.MUTAGATE_EVAL_KILLTESTS === "1";
    const cacheDir = mkdtempSync(join(tmpdir(), "mutagate-eval-cache-"));
    if (SET.length === 0)
      throw new Error(`unknown MUTAGATE_EVAL_SET ${SET_NAME}; use tuning, heldout or all`);
    const repos = SET.map((fixture) => ({ fixture, repo: fixtureRepo(fixture, SET_ROOT) }));
    const configFor = (dir: string) => {
      const config = loadConfig(dir, { base: "main" });
      config.ai.model = model;
      config.ai.maxCostUsd = MAX_USD;
      // Mutant prompt only unless asked; kill tests double the calls.
      config.ai.maxKillTests = withKillTests ? 10 : 0;
      return config;
    };
    const jobs = repos.map(
      ({ repo }) =>
        (provider: Provider) =>
          runPipeline(repo.dir, configFor(repo.dir), () => undefined, {
            provider,
            aiAllFunctions: true,
            cacheDir,
          }),
    );
    let reports: Report[];
    let spentUsd = 0;
    let tokensIn = 0;
    let tokensOut = 0;
    let batchNote = "";
    try {
      const real = dry
        ? new FakeProvider(model, () => '{"mutants":[]}')
        : providerFor(configFor(repos[0]?.repo.dir ?? process.cwd()).ai, process.env);
      if ("off" in real) throw new Error(`AI is off: ${real.off}. Set ANTHROPIC_API_KEY.`);
      if (batch) {
        if (!(real instanceof AnthropicProvider))
          throw new Error("batch mode needs the Anthropic provider");
        const prices = configFor(repos[0]?.repo.dir ?? process.cwd()).ai.prices;
        const spend = new Spend(prices, MAX_USD, 0.5);
        const run = await runBatched(jobs, real, new AiCache(cacheDir), spend, prices, {
          log: (l) => {
            console.log(l);
          },
        });
        reports = run.results.map((r) => r.report);
        spentUsd = spend.usd;
        tokensIn = spend.inputTokens;
        tokensOut = spend.outputTokens;
        batchNote = ` Batch mode: ${String(run.batches)} batches over ${String(run.rounds)} rounds, half price${run.capReached ? ", stopped at the cap" : ""}.`;
      } else {
        // Real-time calls: one shared cap across fixtures, enforced by each run's meter.
        reports = [];
        for (const job of jobs) {
          const { report } = await job(real);
          reports.push(report);
          spentUsd += report.budget.aiCostUsd;
          tokensIn += report.ai.inputTokens;
          tokensOut += report.ai.outputTokens;
        }
      }
    } finally {
      for (const { repo } of repos) repo.dispose();
      rmSync(cacheDir, { recursive: true, force: true });
    }
    const rows: Row[] = reports.map((report, i) => row(repos[i]?.fixture ?? "?", report));
    // Why kill tests were rejected, by reason (every attempt), and one sample per reason.
    const killReasons = new Map<string, number>();
    const killSamples = new Map<string, string>();
    for (const report of reports)
      for (const kt of report.killTests)
        for (const reason of kt.attempts) {
          killReasons.set(reason, (killReasons.get(reason) ?? 0) + 1);
          if (!killSamples.has(reason))
            killSamples.set(reason, `${kt.testFile || "(no file)"}: ${kt.code.slice(0, 600)}`);
        }
    // Witness verdicts (prompt v2) summed over fixtures.
    const witness = reports.reduce(
      (a, r) => ({
        nothing: a.nothing + (r.ai.rejected?.["no-witness-difference"] ?? 0),
        bad: a.bad + (r.ai.rejected?.["bad-witness"] ?? 0),
        unwitnessed: a.unwitnessed + r.ai.unwitnessed,
      }),
      { nothing: 0, bad: 0, unwitnessed: 0 },
    );
    const badWitnesses = reports.flatMap((r) => r.ai.badWitnesses ?? []).slice(0, 8);
    const sum = (pick: (r: (typeof reports)[number]) => Record<string, number> | undefined) => {
      const out: Record<string, number> = {};
      for (const r of reports)
        for (const [k, v] of Object.entries(pick(r) ?? {})) out[k] = (out[k] ?? 0) + v;
      return Object.entries(out)
        .filter(([, v]) => v > 0)
        .map(([k, v]) => `${k} ${String(v)}`)
        .join(", ");
    };
    const invalidSamples = reports.flatMap((r) => r.ai.invalidSamples ?? []).slice(0, 8);
    const examples: string[] = [];
    for (const [i, report] of reports.entries())
      for (const r of report.results.filter((x) => x.mutant.source === "ai"))
        examples.push(
          `| ${repos[i]?.fixture ?? "?"} | ${r.mutant.file}:${String(r.mutant.location.start.line)} | ${r.mutant.mutatorName} | \`${r.mutant.replacement.trim().replace(/\|/g, "\\|")}\` | ${r.status} |`,
        );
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
        overCap: 0,
        malformed: 0,
        rejected: 0,
        compileErrors: 0,
        ran: 0,
        killed: 0,
        survived: 0,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        killAttempted: 0,
        killAccepted: 0,
        killConfirmed: 0,
      },
    );
    const cost = spentUsd;
    const rates = {
      // Valid (plan 7.3): of the edits asked for, those that passed every pre-run check, type
      // check included. Edits beyond the number asked for are cut and counted apart.
      valid: pct(
        t.proposed - t.overCap - t.malformed - t.rejected - t.compileErrors,
        t.proposed - t.overCap,
      ),
      validAll: pct(
        t.proposed - t.overCap - t.malformed - t.rejected - t.compileErrors,
        t.proposed,
      ),
      malformed: pct(t.malformed, t.proposed - t.overCap),
      compile: pct(t.ran, t.ran + t.compileErrors),
      killAccepted: pct(t.killAccepted, t.killAttempted),
      killConfirmed: pct(t.killConfirmed, t.killAccepted),
      survive: pct(t.survived, t.ran),
    };
    const date = new Date().toISOString().slice(0, 10);
    const md = [
      `## Prompt ${PROMPT_VERSION} with ${model}, ${SET_NAME} set (${date})`,
      "",
      `Valid ${rates.valid} of the edits asked for (${rates.validAll} counting ${String(t.overCap)} extra edits cut at the cap), malformed ${rates.malformed}, compile ${rates.compile}, survive ${rates.survive}. ${String(t.calls)} calls (${String(t.failedCalls)} failed), ${String(tokensIn)} input and ${String(tokensOut)} output tokens, about $${cost.toFixed(4)} of a $${MAX_USD.toFixed(2)} cap.${batchNote} Witness check: ${String(witness.nothing)} changed nothing, ${String(witness.bad)} bad witness, ${String(witness.unwitnessed)} unwitnessed.`,
      "",
      `Discarded AI edits by reason: ${sum((r) => r.ai.invalid) || "none"}. Rejected by checks: ${sum((r) => r.ai.rejected) || "none"}.`,
      "",
      ...(invalidSamples.length > 0
        ? [
            "Discarded edits (samples):",
            "",
            ...invalidSamples.map((x) => `- ${x.reason}: ${x.why.replace(/\s+/g, " ")}`),
            "",
          ]
        : []),
      ...(badWitnesses.length > 0
        ? [
            "Bad witnesses (samples):",
            "",
            ...badWitnesses.map(
              (b) => `- \`${b.witness.replace(/`/g, "'")}\`: ${b.why.replace(/\s+/g, " ")}`,
            ),
            "",
          ]
        : []),
      "| Fixture | Functions | Proposed | Over cap | Malformed | Rejected | Do not compile | Ran | Killed | Survived |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      ...rows.map(
        (r) =>
          `| ${r.fixture} | ${String(r.units)} | ${String(r.proposed)} | ${String(r.overCap)} | ${String(r.malformed)} | ${String(r.rejected)} | ${String(r.compileErrors)} | ${String(r.ran)} | ${String(r.killed)} | ${String(r.survived)} |`,
      ),
      ...(withKillTests
        ? [
            "",
            `Rejection reasons over all attempts: ${[...killReasons].map(([r, n]) => `${r} ${String(n)}`).join(", ") || "none"}.`,
            "",
            ...[...killSamples].flatMap(([r, sample]) => [
              `Sample for ${r}:`,
              "```",
              sample,
              "```",
              "",
            ]),
            `Kill tests: ${String(t.killAttempted)} attempted, ${String(t.killAccepted)} accepted (${rates.killAccepted}), ${String(t.killConfirmed)} confirmed by re-running (${rates.killConfirmed}).`,
            "",
            "| Fixture | Attempted | Accepted | Confirmed |",
            "| --- | --- | --- | --- |",
            ...rows.map(
              (r) =>
                `| ${r.fixture} | ${String(r.killAttempted)} | ${String(r.killAccepted)} | ${String(r.killConfirmed)} |`,
            ),
          ]
        : []),
      "",
      "| Fixture | Where | Mutator | Replacement | Status |",
      "| --- | --- | --- | --- | --- |",
      ...examples,
      "",
    ].join("\n");
    // A dry run checks this script for free; its numbers are not results, so keep them out of the repo.
    const dir = dry
      ? mkdtempSync(join(tmpdir(), "mutagate-eval-dry-"))
      : join(process.cwd(), "eval", "results");
    mkdirSync(dir, { recursive: true });
    const base = join(
      dir,
      `${date}-${PROMPT_VERSION}-${model}-${SET_NAME}${withKillTests ? "-killtests" : ""}`,
    );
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
