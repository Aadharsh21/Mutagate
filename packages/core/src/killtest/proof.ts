/**
 * Checks d, e and f of the kill-test loop (plan 6.7), by running the test, never by
 * asking a model: the new test passes on the original code 3 times out of 3, then fails
 * on the mutant with a test failure, not a load error or a timeout. The verdict comes from
 * the runner's JSON report (CLAUDE.md section 7). The test file is removed afterwards.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runTests, type Baseline } from "../execute/executor.js";
import type { RunnerKind, TestOutcome } from "../execute/runners.js";
import type { WorkDir } from "../execute/workdir.js";
import { applyMutant, type Mutant } from "../mutants/types.js";
import type { ParsedTest } from "./generate.js";

export type ProofFailure =
  | "does-not-load"
  | "not-collected"
  | "fails-on-original"
  | "flaky-on-original"
  | "timeout-on-original"
  | "passes-on-mutant"
  | "not-a-test-failure";

export type Proof = {
  originalRuns: number;
  originalPasses: number;
  failsOnMutant: boolean;
  failureKind: "assertion" | "error" | "timeout" | "none";
};

export type ProofResult =
  { ok: true; proof: Proof } | { ok: false; reason: ProofFailure; proof: Proof; output: string };

const RUNS = 3;

function output(o: TestOutcome, stderr: string): string {
  const text =
    o.messages.length > 0 ? o.messages.join("\n") : stderr.trim().split("\n").slice(-15).join("\n");
  return text.slice(0, 3000);
}

export async function prove(
  work: WorkDir,
  runner: Exclude<RunnerKind, "command">,
  base: Baseline,
  test: ParsedTest,
  mutant: Mutant,
  source: string,
  runId: number,
): Promise<ProofResult> {
  const abs = join(work.path, test.file);
  if (existsSync(abs)) throw new Error(`refusing to overwrite ${test.file} in the work directory`);
  const timeoutMs = Math.max(3 * base.durationMs + 5000, 15000);
  const proof: Proof = {
    originalRuns: 0,
    originalPasses: 0,
    failsOnMutant: false,
    failureKind: "none",
  };
  const fail = (reason: ProofFailure, out: string): ProofResult => ({
    ok: false,
    reason,
    proof,
    output: out,
  });
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, test.code);
  // A model-written test may write files; undo anything but the test and the mutated file.
  const guard = async <T>(fn: () => Promise<T>): Promise<T> =>
    (await work.guarded([test.file, mutant.file], fn)).value;
  try {
    for (let i = 0; i < RUNS; i++) {
      const { run, outcome } = await guard(() =>
        runTests(work, runner, runId * 10 + i, {
          only: test.file,
          bail: false,
          timeoutMs,
        }),
      );
      proof.originalRuns++;
      if (run.timedOut)
        return fail("timeout-on-original", "the test did not finish on the original code");
      if (!outcome.reported || outcome.suiteErrors > 0)
        return fail("does-not-load", output(outcome, run.stderr));
      if (outcome.total === 0) return fail("not-collected", output(outcome, run.stderr));
      if (outcome.failed.length > 0)
        return fail(
          proof.originalPasses > 0 ? "flaky-on-original" : "fails-on-original",
          output(outcome, run.stderr),
        );
      proof.originalPasses++;
    }
    const { run, outcome } = await work.withFile(
      mutant.file,
      source,
      applyMutant(source, mutant),
      () =>
        guard(() =>
          runTests(work, runner, runId * 10 + RUNS, { only: test.file, bail: false, timeoutMs }),
        ),
    );
    if (run.timedOut) {
      proof.failureKind = "timeout";
      return fail("not-a-test-failure", "the test timed out on the variant");
    }
    if (!outcome.reported || outcome.suiteErrors > 0)
      return fail("not-a-test-failure", output(outcome, run.stderr));
    if (outcome.failed.length === 0) return fail("passes-on-mutant", output(outcome, run.stderr));
    proof.failsOnMutant = true;
    proof.failureKind = outcome.messages.some((m) =>
      /AssertionError|expected|toBe|toEqual/i.test(m),
    )
      ? "assertion"
      : "error";
    return { ok: true, proof };
  } finally {
    rmSync(abs, { force: true });
  }
}
