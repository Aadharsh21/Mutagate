/**
 * Estimated AI spend for one run, from the token counts each reply reports and the
 * per-model prices in config (USD per million tokens). The owner's budget is small, so
 * every run has a hard cap: once the estimate reaches it, no further uncached call is made.
 * Cached replies cost nothing. Batch requests are billed at half price (research log Q9).
 */
export type Prices = Record<string, { input: number; output: number }>;

export class Spend {
  usd = 0;
  inputTokens = 0;
  outputTokens = 0;
  /** Models seen without a price: their cost is unknown, so the estimate is a lower bound. */
  readonly unpriced = new Set<string>();

  constructor(
    private readonly prices: Prices,
    readonly capUsd: number,
    private readonly discount = 1,
  ) {}

  add(model: string, c: { inputTokens: number; outputTokens: number }): void {
    this.inputTokens += c.inputTokens;
    this.outputTokens += c.outputTokens;
    const p = this.prices[model];
    if (!p) {
      this.unpriced.add(model);
      return;
    }
    this.usd += ((c.inputTokens * p.input + c.outputTokens * p.output) / 1e6) * this.discount;
  }

  /** True once the estimate reaches the cap, or when the model has no price (cost unknown). */
  exhausted(model: string): boolean {
    return this.usd >= this.capUsd || !(model in this.prices);
  }

  reason(model: string): string {
    return model in this.prices
      ? `the run's AI cost cap of $${this.capUsd.toFixed(2)} was reached`
      : `no price for model ${model} in ai.prices, so its cost cannot be capped`;
  }
}
