import { describe, expect, it } from "vitest";
import { aiMutants } from "../src/ai/mutants.js";
import type { Completion, CompletionRequest, Provider } from "../src/ai/provider.js";
import { Spend } from "../src/ai/spend.js";
import type { AiUnit } from "../src/ai/units.js";

const PRICES = { "model-a": { input: 2, output: 10 } };
const FILE = "src/f.js";
const CODE = "export function f(a) {\n  return a > 1;\n}\n";
const UNIT: AiUnit = { file: FILE, startLine: 1, endLine: 3, lines: [2] };

/** A provider that bills: each reply reports 100,000 input and 10,000 output tokens ($0.30). */
class Billed implements Provider {
  readonly name = "billed";
  readonly billable = true;
  calls = 0;
  readonly requests: CompletionRequest[] = [];
  constructor(readonly model: string) {}
  complete(req: CompletionRequest): Promise<Completion> {
    this.requests.push(req);
    this.calls++;
    return Promise.resolve({ text: '{"mutants":[]}', inputTokens: 100_000, outputTokens: 10_000 });
  }
}

describe("Spend", () => {
  it("prices tokens per model and applies a batch discount", () => {
    const s = new Spend(PRICES, 1);
    s.add("model-a", { inputTokens: 1_000_000, outputTokens: 100_000 });
    expect(s.usd).toBeCloseTo(3);
    const half = new Spend(PRICES, 1, 0.5);
    half.add("model-a", { inputTokens: 1_000_000, outputTokens: 100_000 });
    expect(half.usd).toBeCloseTo(1.5);
  });

  it("counts an unpriced model as unknown cost and refuses to spend on it", () => {
    const s = new Spend(PRICES, 1);
    expect(s.exhausted("model-b")).toBe(true);
    expect(s.reason("model-b")).toBe(
      "no price for model model-b in ai.prices, so its cost cannot be capped",
    );
  });
});

describe("the cap stops real calls", () => {
  it("makes no further uncached call once the estimate reaches the cap", async () => {
    const p = new Billed("model-a");
    const spend = new Spend(PRICES, 0.5); // two calls cost $0.60
    // Three different prompts, so no reply is shared.
    const units = [UNIT, { ...UNIT, startLine: 2 }, { ...UNIT, endLine: 2 }];
    const r = await aiMutants(units, new Map([[FILE, CODE]]), {
      provider: p,
      spend,
      maxCalls: 10,
      perCall: 4,
      maxMutants: 15,
    });
    expect(p.calls).toBe(2);
    expect(spend.usd).toBeCloseTo(0.6);
    expect(r.stats).toMatchObject({
      calls: 2,
      unitsSkipped: 1,
      offReason: "the run's AI cost cap of $0.50 was reached",
    });
  });

  it("makes no call at all for a billable model without a price", async () => {
    const p = new Billed("model-b");
    const r = await aiMutants([UNIT], new Map([[FILE, CODE]]), {
      provider: p,
      spend: new Spend(PRICES, 5),
      maxCalls: 10,
      perCall: 4,
      maxMutants: 15,
    });
    expect(p.calls).toBe(0);
    expect(r.stats.offReason).toMatch(/no price for model model-b/);
  });
});
