import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { runPipeline } from "../src/pipeline.js";
import { fixtureRepo } from "./helpers/fixture-repo.js";

const cleanups: (() => void)[] = [];
afterAll(() => {
  for (const c of cleanups) c();
});

const byId = (rs: { mutant: { id: string }; status: string }[]): Record<string, string> =>
  Object.fromEntries(rs.map((r) => [r.mutant.id, r.status]));

describe("result cache, end to end (real Vitest runs)", () => {
  it("reuses every result on an unchanged run, and re-runs survivors when a test is added", async () => {
    const repo = fixtureRepo("js-simple");
    cleanups.push(repo.dispose);
    const config = loadConfig(repo.dir, { base: "main" });
    config.ai.enabled = false;
    const run = () => runPipeline(repo.dir, config, () => undefined, { provider: { off: "test" } });

    const first = (await run()).report;
    expect(first.budget.cache).toEqual({
      hits: 0,
      stored: first.results.filter((r) => r.durationMs > 0).length,
    });
    expect(first.totals.Survived).toBeGreaterThan(0);

    const second = (await run()).report;
    const ran = first.results.filter((r) => r.durationMs > 0).length;
    expect(second.budget.cache).toEqual({ hits: ran, stored: 0 });
    expect(byId(second.results)).toEqual(byId(first.results));
    expect(second.results.filter((r) => r.durationMs > 0)).toEqual([]);

    // The survivor (`>` to `>=`) is caught by a test at the limit. A new test file must never
    // leave the old "Survived" in place; the kills by the unchanged test file carry over.
    writeFileSync(
      join(repo.dir, "src", "cart.limit.test.js"),
      'import { expect, test } from "vitest";\nimport { canCheckout } from "./cart.js";\ntest("at the limit", () => expect(canCheckout(100, 100)).toBe(true));\n',
    );
    const third = (await run()).report;
    const survivors = first.results.filter((r) => r.status === "Survived").map((r) => r.mutant.id);
    for (const r of third.results.filter((x) => survivors.includes(x.mutant.id))) {
      expect(r.cached).toBeUndefined();
      expect(r.status).toBe("Killed");
    }
    const kills = first.results.filter((r) => r.status === "Killed").length;
    expect(third.budget.cache?.hits).toBe(kills);

    config.cache = false;
    const off = (await run()).report;
    expect(off.budget.cache).toBeUndefined();
    expect(off.results.some((r) => r.cached)).toBe(false);
  }, 240_000);
});
