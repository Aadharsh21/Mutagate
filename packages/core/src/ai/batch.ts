/**
 * Batch mode for research runs (plan section 17): half price, same model, same prompts.
 *
 * A run is played with a RecordingProvider, which answers nothing and records every
 * request it is asked. Requests that the cache cannot answer go to the Message Batches
 * API in one batch; the replies are written into the cache under the caller's own key;
 * the run is played again. Each round unlocks the next layer (AI mutants, then kill tests
 * for the new survivors, then retries), so a few rounds reach a run with nothing pending.
 *
 * Before a batch is submitted its worst case (every reply at max_tokens) is checked
 * against what is left of the cap, and only the requests that fit are sent.
 * Shapes from platform.claude.com/docs (research log Q10).
 */
import { AiCache } from "./cache.js";
import { completionOf, messageParams, type AnthropicProvider } from "./anthropic.js";
import {
  ProviderError,
  type Completion,
  type CompletionRequest,
  type Provider,
} from "./provider.js";
import type { Spend } from "./spend.js";

export const COLLECTED = "Collected for a batch.";

/** Answers nothing; records each request under its cache key. */
export class RecordingProvider implements Provider {
  readonly billable = false;
  readonly name: string;
  readonly model: string;
  readonly requests = new Map<string, CompletionRequest>();

  constructor(inner: { name: string; model: string }) {
    this.name = inner.name;
    this.model = inner.model;
  }

  complete(req: CompletionRequest): Promise<Completion> {
    if (req.cacheKey) this.requests.set(req.cacheKey, req);
    return Promise.reject(
      new ProviderError(COLLECTED, "its reply arrives with the batch", "none needed", false),
    );
  }
}

/** Upper bound on one request's cost: input estimated at 3 characters per token, output at max_tokens. */
export function worstCaseUsd(
  req: CompletionRequest,
  price: { input: number; output: number },
  discount: number,
): number {
  const inputTokens = Math.ceil(
    (req.system.length + req.user.length + JSON.stringify(req.schema).length) / 3,
  );
  return ((inputTokens * price.input + req.maxTokens * price.output) / 1e6) * discount;
}

export type BatchOptions = {
  pollMs?: number;
  maxWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
};

type BatchState = { id: string; processing_status: string; results_url: string | null };

async function json<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new ProviderError(
      `The Anthropic batch API refused to ${what}.`,
      `HTTP ${String(res.status)}: ${body.slice(0, 300)}`,
      "Check the key, credit and model; nothing was charged for requests that were not processed.",
      res.status >= 400 && res.status < 500 && res.status !== 429,
    );
  }
  return (await res.json()) as T;
}

/** Submit one batch, wait for it to end, and return each succeeded reply by key. */
export async function submitBatch(
  provider: AnthropicProvider,
  entries: [string, CompletionRequest][],
  opts: BatchOptions = {},
): Promise<Map<string, Completion>> {
  const doFetch = provider.fetchFn;
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const headers = provider.headers();
  const base = `${provider.baseUrl}/v1/messages/batches`;
  const created = await json<BatchState>(
    await doFetch(base, {
      method: "POST",
      headers,
      body: JSON.stringify({
        requests: entries.map(([key, req]) => ({
          custom_id: key,
          params: messageParams(provider.model, req),
        })),
      }),
    }),
    "create the batch",
  );
  opts.log?.(`Batch ${created.id}: ${String(entries.length)} requests submitted.`);
  let state = created;
  const deadline = Date.now() + (opts.maxWaitMs ?? 2 * 60 * 60 * 1000);
  while (state.processing_status !== "ended") {
    if (Date.now() > deadline)
      throw new ProviderError(
        `Batch ${created.id} did not end in time.`,
        `still ${state.processing_status}`,
        "Re-run later: the batch keeps running and its replies can be fetched for 29 days.",
        false,
      );
    await sleep(opts.pollMs ?? 30_000);
    state = await json<BatchState>(
      await doFetch(`${base}/${created.id}`, { headers }),
      "report the batch status",
    );
  }
  if (!state.results_url)
    throw new ProviderError(
      `Batch ${created.id} ended without results.`,
      "no results_url",
      "Re-run.",
      false,
    );
  const res = await doFetch(state.results_url, { headers });
  if (!res.ok) await json(res, "return the batch results");
  const out = new Map<string, Completion>();
  for (const line of (await res.text()).split("\n")) {
    if (!line.trim()) continue;
    const r = JSON.parse(line) as {
      custom_id?: string;
      result?: { type?: string; message?: unknown };
    };
    if (r.custom_id && r.result?.type === "succeeded")
      out.set(r.custom_id, completionOf(r.result.message));
    else opts.log?.(`Batch ${created.id}: ${r.custom_id ?? "?"} ${r.result?.type ?? "unknown"}.`);
  }
  return out;
}

export type BatchedRun<T> = { results: T[]; rounds: number; batches: number; capReached: boolean };

/**
 * Play every job with a RecordingProvider, batch what the cache lacks, repeat until no job
 * asks anything new (or `maxRounds`). The last round's results are returned.
 */
export async function runBatched<T>(
  jobs: ((provider: Provider) => Promise<T>)[],
  real: AnthropicProvider,
  cache: AiCache,
  spend: Spend,
  prices: Record<string, { input: number; output: number }>,
  opts: BatchOptions & { maxRounds?: number } = {},
): Promise<BatchedRun<T>> {
  const price = prices[real.model];
  if (!price)
    throw new Error(`no price for model ${real.model} in ai.prices, so a batch cannot be capped`);
  const maxRounds = opts.maxRounds ?? 5;
  let batches = 0;
  let capReached = false;
  for (let round = 1; ; round++) {
    const recorder = new RecordingProvider(real);
    const results: T[] = [];
    for (const job of jobs) results.push(await job(recorder));
    const pending = [...recorder.requests].filter(([key]) => cache.get(key) === null);
    if (pending.length === 0 || round >= maxRounds || capReached)
      return { results, rounds: round, batches, capReached };
    let bound = spend.usd;
    const fit: [string, CompletionRequest][] = [];
    for (const entry of pending) {
      const cost = worstCaseUsd(entry[1], price, 0.5);
      if (bound + cost > spend.capUsd) {
        capReached = true;
        break;
      }
      bound += cost;
      fit.push(entry);
    }
    if (fit.length === 0) return { results, rounds: round, batches, capReached };
    const replies = await submitBatch(real, fit, opts);
    batches++;
    for (const [key, c] of replies) {
      cache.set(key, c);
      spend.add(real.model, c);
    }
    opts.log?.(
      `Round ${String(round)}: ${String(replies.size)} of ${String(fit.length)} replies cached, about $${spend.usd.toFixed(4)} spent.`,
    );
  }
}
