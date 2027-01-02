/**
 * Stage 8, KillTestGen (plan 6.7): for each surviving mutant, in report order and within
 * the budget, decide reachability without a model, then propose a test, check it
 * statically, prove it by running it, and retry once with the real failure. An accepted
 * test makes the gap "proven"; every other gap stays "suspected" with a reason.
 *
 * After the loop all accepted tests are added to the work directory together and each
 * proven mutant is run again with its related tests, so the report can say the mutant
 * now dies (plan Phase 3, "closes the loop and catches bookkeeping bugs").
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AiCache } from "../ai/cache.js";
import { ProviderError, type Provider } from "../ai/provider.js";
import type { Spend } from "../ai/spend.js";
import {
  classify,
  runTests,
  unreliableTests,
  type Baseline,
  type MutantResult,
} from "../execute/executor.js";
import type { RunnerKind } from "../execute/runners.js";
import type { WorkDir } from "../execute/workdir.js";
import { applyMutant } from "../mutants/types.js";
import type { SuspectedReason } from "../report/report.js";
import type { Target } from "../target/targeter.js";
import {
  KILLTEST_PROMPT_VERSION,
  KILLTEST_SCHEMA,
  parseKillTest,
  planTest,
  renderKillTestPrompt,
  type ParseFailure,
} from "./generate.js";
import { lintTest, type LintReason } from "./lint.js";
import { prove, type Proof, type ProofFailure } from "./proof.js";
import { reachability } from "./reachability.js";

export type KillTestReject =
  ParseFailure | LintReason | ProofFailure | "provider-failed" | "cost-cap";

export type KillTest = {
  mutantId: string;
  /** Repository-relative path the test would have: always a new file. */
  testFile: string;
  code: string;
  /** One sentence: the behavior this test asserts, for a human to confirm. */
  pins: string;
  proof: Proof;
  accepted: boolean;
  rejectReason?: KillTestReject;
  /** The reason each attempt failed, in order; empty when the first attempt was accepted. */
  attempts: KillTestReject[];
  /** Accepted tests only: the mutant died when the gate ran again with all accepted tests. */
  confirmedKilled?: boolean;
};

export type GapInfo = { reason: SuspectedReason; detail?: string } | { proven: KillTest };

export type KillStats = {
  enabled: boolean;
  offReason?: string;
  promptVersion: string;
  survivors: number;
  notReachable: number;
  attempted: number;
  accepted: number;
  confirmed: number;
  calls: number;
  cachedCalls: number;
  failedCalls: number;
  inputTokens: number;
  outputTokens: number;
};

export type KillOptions = {
  root: string;
  work: WorkDir;
  runner: Exclude<RunnerKind, "command">;
  base: Baseline;
  provider: Provider | { off: string };
  cache?: AiCache;
  /** Survivors that may get a test (plan section 17: 10 by default). */
  maxSurvivors: number;
  sources: Map<string, string>;
  targets: Target[];
  /** All results so far, to find tests that already kill other mutants of a file. */
  results: MutantResult[];
  /** Shared cost meter; no uncached call is made once it reaches its cap. */
  spend?: Spend;
  /** performance.now() after which no new survivor is started (the run's time budget). */
  deadline?: number;
  log?: (line: string) => void;
};

const NO_PROOF: Proof = {
  originalRuns: 0,
  originalPasses: 0,
  failsOnMutant: false,
  failureKind: "none",
};

/** `file`, or `file` with -2, -3 ... before the test suffix when that name is already taken. */
export function uniqueName(file: string, suffix: string, taken: ReadonlySet<string>): string {
  if (!taken.has(file)) return file;
  const stem = file.endsWith(suffix) ? file.slice(0, -suffix.length) : file;
  for (let n = 2; ; n++) {
    const next = `${stem}-${String(n)}${suffix}`;
    if (!taken.has(next)) return next;
  }
}

export async function killTests(
  survivors: MutantResult[],
  opts: KillOptions,
): Promise<{ tests: KillTest[]; gaps: Map<string, GapInfo>; stats: KillStats }> {
  const stats: KillStats = {
    enabled: !("off" in opts.provider),
    ...("off" in opts.provider ? { offReason: opts.provider.off } : {}),
    promptVersion: KILLTEST_PROMPT_VERSION,
    survivors: survivors.length,
    notReachable: 0,
    attempted: 0,
    accepted: 0,
    confirmed: 0,
    calls: 0,
    cachedCalls: 0,
    failedCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
  };
  const gaps = new Map<string, GapInfo>();
  const tests: KillTest[] = [];
  const taken = new Set<string>();
  const byPath = new Map(opts.targets.map((t) => [t.path, t]));
  let providerDown = "off" in opts.provider;

  for (const [i, s] of survivors.entries()) {
    const m = s.mutant;
    const target = byPath.get(m.file);
    const source = opts.sources.get(m.file);
    if (!target || source === undefined) continue;
    const reach = reachability(target, m.start);
    if (!reach.reachable) {
      stats.notReachable++;
      gaps.set(m.id, { reason: reach.reason, detail: reach.detail });
      continue;
    }
    const outOfTime = opts.deadline !== undefined && performance.now() > opts.deadline;
    if (
      providerDown ||
      "off" in opts.provider ||
      stats.attempted >= opts.maxSurvivors ||
      outOfTime
    ) {
      gaps.set(
        m.id,
        outOfTime
          ? { reason: "not-attempted", detail: "time budget reached" }
          : { reason: "not-attempted" },
      );
      continue;
    }
    const provider = opts.provider;
    stats.attempted++;
    const killers = opts.results
      .filter((r) => r.mutant.file === m.file && r.killedBy)
      .flatMap((r) => (r.killedBy ?? []).map((id) => id.split(" > ")[0] ?? ""))
      .filter(Boolean);
    const plan = planTest(opts.root, target, opts.runner, reach.via, [...new Set(killers)].sort());
    const attempts: KillTestReject[] = [];
    let last: { file: string; code: string; pins: string; proof: Proof } | null = null;
    let retry: { reason: string; output: string } | undefined;
    let accepted = false;
    for (let attempt = 0; attempt < 2 && !accepted; attempt++) {
      const prompt = renderKillTestPrompt(target, m, plan, retry);
      const req = { ...prompt, schema: KILLTEST_SCHEMA, maxTokens: 4096 };
      const key = AiCache.key({
        promptVersion: KILLTEST_PROMPT_VERSION,
        provider: provider.name,
        model: provider.model,
        ...req,
      });
      stats.calls++;
      let reply = opts.cache?.get(key) ?? null;
      if (reply) stats.cachedCalls++;
      else {
        if (opts.spend?.exhausted(provider.model)) {
          stats.calls--;
          providerDown = true;
          stats.offReason = opts.spend.reason(provider.model);
          attempts.push("cost-cap");
          break;
        }
        try {
          reply = await provider.complete({ ...req, cacheKey: key });
        } catch (e) {
          stats.failedCalls++;
          attempts.push("provider-failed");
          if (e instanceof ProviderError && e.fatal) {
            providerDown = true;
            stats.offReason = `${e.what} ${e.why}`;
          }
          opts.log?.(
            `Kill test for ${m.file}:${String(m.location.start.line)}: ${(e as Error).message}`,
          );
          break;
        }
        stats.inputTokens += reply.inputTokens;
        stats.outputTokens += reply.outputTokens;
        opts.spend?.add(provider.model, reply);
        opts.cache?.set(key, reply);
      }
      const parsed = parseKillTest(reply.text, plan, opts.work.path);
      if (typeof parsed === "string") {
        attempts.push(parsed);
        retry = { reason: parsed, output: "" };
        continue;
      }
      // Two kill tests in one run may ask for the same name; each must stay its own file.
      parsed.file = uniqueName(parsed.file, plan.suffix, taken);
      last = { ...parsed, proof: NO_PROOF };
      const lint = lintTest(parsed.code, {
        path: parsed.file,
        sourceSpecifier: plan.specifier,
        sourceExports: plan.exports,
      });
      if (lint) {
        attempts.push(lint);
        retry = { reason: lint, output: "" };
        continue;
      }
      const r = await prove(
        opts.work,
        opts.runner,
        opts.base,
        parsed,
        m,
        source,
        100 + i * 2 + attempt,
      );
      last.proof = r.proof;
      if (r.ok) accepted = true;
      else {
        attempts.push(r.reason);
        retry = { reason: r.reason, output: r.output };
      }
    }
    const kt: KillTest = {
      mutantId: m.id,
      testFile: last?.file ?? "",
      code: last?.code ?? "",
      pins: last?.pins ?? "",
      proof: last?.proof ?? NO_PROOF,
      accepted,
      attempts,
      ...(accepted ? {} : { rejectReason: attempts.at(-1) ?? "provider-failed" }),
    };
    tests.push(kt);
    if (accepted) {
      taken.add(kt.testFile);
      stats.accepted++;
      gaps.set(m.id, { proven: kt });
    } else gaps.set(m.id, { reason: "test-rejected", detail: kt.rejectReason ?? "" });
  }

  await confirm(
    tests.filter((t) => t.accepted),
    survivors,
    opts,
  );
  stats.confirmed = tests.filter((t) => t.confirmedKilled).length;
  return { tests, gaps, stats };
}

/** Re-run each proven mutant with every accepted test present: it must now be killed. */
async function confirm(
  accepted: KillTest[],
  survivors: MutantResult[],
  opts: KillOptions,
): Promise<void> {
  if (accepted.length === 0) return;
  const written: string[] = [];
  try {
    for (const t of accepted) {
      const abs = join(opts.work.path, t.testFile);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, t.code);
      written.push(abs);
    }
    for (const [i, t] of accepted.entries()) {
      const m = survivors.find((s) => s.mutant.id === t.mutantId)?.mutant;
      const source = m ? opts.sources.get(m.file) : undefined;
      if (!m || source === undefined) continue;
      const { run, outcome } = await opts.work.withFile(
        m.file,
        source,
        applyMutant(source, m),
        async () =>
          (
            await opts.work.guarded([m.file, ...accepted.map((a) => a.testFile)], () =>
              runTests(opts.work, opts.runner, 5000 + i, {
                related: m.file,
                also: accepted.map((a) => a.testFile),
                bail: false,
                timeoutMs: Math.max(3 * opts.base.durationMs + 5000, 15000),
              }),
            )
          ).value,
      );
      const c = classify(run, outcome, unreliableTests(opts.base));
      t.confirmedKilled =
        c.status === "Killed" && (c.killedBy ?? []).some((id) => id.startsWith(`${t.testFile} > `));
    }
  } finally {
    for (const abs of written) rmSync(abs, { force: true });
  }
}
