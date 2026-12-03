import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { RESPONSE_SCHEMA } from "../src/ai/mutants.js";
import { FakeProvider, type CompletionRequest } from "../src/ai/provider.js";
import { loadConfig } from "../src/config.js";
import { runPipeline } from "../src/pipeline.js";
import { killTestPatch, terminalSummary } from "../src/report/report.js";
import { fixtureRepo } from "./helpers/fixture-repo.js";

const cleanups: (() => void)[] = [];
afterAll(() => {
  for (const c of cleanups) c();
});

const HEAD = 'import { expect, test } from "vitest";\nimport { canCheckout } from "./cart.js";\n';
const reply = (fileName: string, code: string): string =>
  JSON.stringify({ fileName, code, pins: "a total exactly at the limit can check out" });
const GOOD = reply(
  "cart.limit.test.js",
  `${HEAD}test("at the limit", () => expect(canCheckout(100, 100)).toBe(true));\n`,
);

/** Mutant requests get no mutants; kill-test requests get `kill`. */
function fake(kill: (req: CompletionRequest) => string): FakeProvider {
  return new FakeProvider("fake-model", (req) =>
    req.schema === RESPONSE_SCHEMA ? '{"mutants":[]}' : kill(req),
  );
}
const killCalls = (p: FakeProvider): CompletionRequest[] =>
  p.calls.filter((c) => c.schema !== RESPONSE_SCHEMA);

async function run(fixture: string, provider: FakeProvider | { off: string }) {
  const repo = fixtureRepo(fixture);
  cleanups.push(repo.dispose);
  const config = loadConfig(repo.dir, { base: "main" });
  const { report } = await runPipeline(repo.dir, config, () => undefined, { provider });
  return { report, dir: repo.dir };
}

describe("kill tests, end to end (real Vitest runs, fake provider)", () => {
  it("js-simple: the known survivor gets an accepted test, and re-running with it kills the mutant", async () => {
    const p = fake(() => GOOD);
    const { report, dir } = await run("js-simple", p);
    expect(killCalls(p)).toHaveLength(1);
    expect(report.killTests).toHaveLength(1);
    const kt = report.killTests[0];
    expect(kt).toMatchObject({
      testFile: "src/cart.limit.test.js",
      accepted: true,
      attempts: [],
      confirmedKilled: true,
      proof: { originalRuns: 3, originalPasses: 3, failsOnMutant: true, failureKind: "assertion" },
    });
    expect(report.gaps).toEqual([
      expect.objectContaining({
        kind: "proven",
        testFile: "src/cart.limit.test.js",
        pins: "a total exactly at the limit can check out",
      }),
    ]);
    expect(report.killTestStats).toMatchObject({
      survivors: 1,
      attempted: 1,
      accepted: 1,
      confirmed: 1,
    });
    const out = terminalSummary(report);
    expect(out).toContain(
      "1 proven gap (a new test catches the planted bug; check that the pinned behavior is intended):",
    );
    expect(out).toContain("    pins: a total exactly at the limit can check out");
    // The patch applies to the repository and adds only the new file.
    const patch = join(dir, "kill.patch");
    writeFileSync(patch, killTestPatch(report.killTests));
    execFileSync("git", ["apply", "--check", patch], { cwd: dir });
    execFileSync("git", ["apply", patch], { cwd: dir });
    expect(readFileSync(join(dir, "src/cart.limit.test.js"), "utf8")).toBe(kt?.code);
  }, 180_000);

  it.each([
    [
      "fails on the original",
      reply(
        "cart.a.test.js",
        `${HEAD}test("x", () => expect(canCheckout(100, 100)).toBe(false));\n`,
      ),
      "fails-on-original",
    ],
    [
      "passes on the mutant",
      reply("cart.b.test.js", `${HEAD}test("x", () => expect(canCheckout(50, 100)).toBe(true));\n`),
      "passes-on-mutant",
    ],
    [
      "fails by an import error",
      reply(
        "cart.c.test.js",
        'import { test } from "vitest";\nimport { nope } from "./missing.js";\ntest("x", () => nope());\n',
      ),
      "does-not-load",
    ],
    [
      "edits an existing file",
      reply("cart.test.js", `${HEAD}test("x", () => {});\n`),
      "edits-existing-file",
    ],
  ])(
    "rejects a test that %s, after one retry, with reason %s",
    async (_name, bad, reason) => {
      const p = fake(() => bad);
      const { report } = await run("js-simple", p);
      expect(killCalls(p)).toHaveLength(2);
      expect(killCalls(p)[1]?.user).toContain(`YOUR PREVIOUS TEST WAS REJECTED: ${reason}.`);
      expect(report.killTests[0]).toMatchObject({
        accepted: false,
        rejectReason: reason,
        attempts: [reason, reason],
      });
      expect(report.gaps[0]).toMatchObject({
        kind: "suspected",
        reason: "test-rejected",
        detail: reason,
      });
    },
    180_000,
  );

  it("ui-only: a survivor inside a React component is suspected with needs-ui-render and gets no AI call", async () => {
    const p = fake(() => GOOD);
    const { report } = await run("ui-only", p);
    expect(report.gaps.length).toBeGreaterThan(0);
    for (const g of report.gaps)
      expect(g).toMatchObject({
        kind: "suspected",
        reason: "needs-ui-render",
        detail: "Badge renders UI or calls hooks",
      });
    expect(killCalls(p)).toHaveLength(0);
    expect(report.killTestStats).toMatchObject({ notReachable: report.gaps.length, attempted: 0 });
    expect(terminalSummary(report)).toContain("[needs-ui-render: Badge renders UI or calls hooks]");
    // The tests import Badge but never render it: its changed lines are known unrun from one
    // instrumented run, so those mutants are NoCoverage without a run of their own.
    const unrun = report.results.filter((r) => r.detail === "no test runs this line");
    expect(unrun.length).toBe(report.gaps.length);
    expect(unrun.every((r) => r.status === "NoCoverage" && r.durationMs === 0)).toBe(true);
    expect(terminalSummary(report)).toMatch(
      /src\/Badge\.jsx: \d+ planted bugs? on lines? [\d, ]+; no test runs these lines/,
    );
  }, 180_000);

  it("with AI off, a reachable survivor is suspected and not attempted, and the summary says why", async () => {
    const { report } = await run("js-simple", {
      off: "no ANTHROPIC_API_KEY set (fork pull requests get no secrets)",
    });
    expect(report.killTests).toEqual([]);
    expect(report.gaps[0]).toMatchObject({ kind: "suspected", reason: "not-attempted" });
    expect(terminalSummary(report)).toContain(
      "Kill tests: off, no ANTHROPIC_API_KEY set (fork pull requests get no secrets). 1 of 1 survivors reachable by a unit test.",
    );
  }, 180_000);
});
