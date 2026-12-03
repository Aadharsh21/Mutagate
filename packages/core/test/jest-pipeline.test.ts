import { afterAll, describe, expect, it } from "vitest";
import { RESPONSE_SCHEMA } from "../src/ai/mutants.js";
import { FakeProvider } from "../src/ai/provider.js";
import { loadConfig } from "../src/config.js";
import { runPipeline } from "../src/pipeline.js";
import { fixtureRepo } from "./helpers/fixture-repo.js";

const cleanups: (() => void)[] = [];
afterAll(() => {
  for (const c of cleanups) c();
});

const kill = (fileName: string, head: string): string =>
  JSON.stringify({
    fileName,
    code: `${head}\n\ntest("at the limit", () => expect(canCheckout(100, 100)).toBe(true));\n`,
    pins: "a total exactly at the limit can check out",
  });
const CASES = [
  ["jest-cjs", "cart.limit.test.js", 'const { canCheckout } = require("./cart");'],
  [
    "jest-esm",
    "cart.limit.test.js",
    'import { expect, test } from "@jest/globals";\nimport { canCheckout } from "./cart.js";',
  ],
  [
    "jest-ts",
    "cart.limit.test.ts",
    'import { expect, test } from "@jest/globals";\nimport { canCheckout } from "./cart";',
  ],
] as const;

describe("Jest, end to end (real Jest 30 runs)", () => {
  it.each(CASES)(
    "%s: finds the worked example's gap and proves a kill test",
    async (fixture, file, head) => {
      const KILL = kill(file, head);
      const repo = fixtureRepo(fixture);
      cleanups.push(repo.dispose);
      const provider = new FakeProvider("fake-model", (req) =>
        req.schema === RESPONSE_SCHEMA ? '{"mutants":[]}' : KILL,
      );
      const config = loadConfig(repo.dir, { base: "main" });
      const { report } = await runPipeline(repo.dir, config, () => undefined, { provider });

      expect(report.runner).toBe("jest");
      expect(report.flakyTests).toEqual([]);
      const byStatus = report.results.reduce<Record<string, number>>((a, r) => {
        a[r.status] = (a[r.status] ?? 0) + 1;
        return a;
      }, {});
      expect(byStatus).toEqual({ Killed: 2, Survived: 1 });
      expect(report.results.find((r) => r.status === "Survived")?.mutant.replacement).toBe(">=");
      expect(report.killTests[0]).toMatchObject({
        testFile: `src/${file}`,
        accepted: true,
        confirmedKilled: true,
        proof: { originalPasses: 3, failsOnMutant: true, failureKind: "assertion" },
      });
    },
    240_000,
  );
});
