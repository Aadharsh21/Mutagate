import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { AnthropicProvider } from "../src/ai/anthropic.js";
import {
  COLLECTED,
  RecordingProvider,
  runBatched,
  submitBatch,
  worstCaseUsd,
} from "../src/ai/batch.js";
import { AiCache } from "../src/ai/cache.js";
import { aiMutants } from "../src/ai/mutants.js";
import { ProviderError, type CompletionRequest, type Provider } from "../src/ai/provider.js";
import { Spend } from "../src/ai/spend.js";
import type { AiUnit } from "../src/ai/units.js";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const KEY = "sk-test-not-real";
const PRICES = { "claude-haiku-5-5": { input: 0.1, output: 0.5 } };
const FILE = "src/f.js";
const CODE = "export function f(a) {\n  return a > 1;\n}\n";
const UNIT: AiUnit = { file: FILE, startLine: 1, endLine: 3, lines: [2] };
const REPLY = JSON.stringify({
  mutants: [
    {
      startLine: 2,
      endLine: 2,
      replacement: "  return a > 0;",
      category: "wrong-threshold",
      rationale: "r",
      witness: "f(1)",
    },
  ],
});

type Call = { method: string; url: string; body?: unknown; auth?: string };

/** A fake Batches API: create, two status polls, then JSONL results. */
function fakeApi(results: (body: { requests: { custom_id: string }[] }) => string[]) {
  const calls: Call[] = [];
  let polls = 0;
  let created: { requests: { custom_id: string }[] } = { requests: [] };
  const fetchFn = ((url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const auth = (init.headers as Record<string, string> | undefined)?.authorization;
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    calls.push({ method, url, body, ...(auth ? { auth } : {}) });
    const ok = (data: unknown) =>
      Promise.resolve(new Response(JSON.stringify(data), { status: 200 }));
    if (method === "POST" && url.endsWith("/v1/messages/batches")) {
      created = body as typeof created;
      return ok({ id: "msgbatch_1", processing_status: "in_progress", results_url: null });
    }
    if (url.endsWith("/v1/messages/batches/msgbatch_1"))
      return ok(
        ++polls < 2
          ? { id: "msgbatch_1", processing_status: "in_progress", results_url: null }
          : {
              id: "msgbatch_1",
              processing_status: "ended",
              results_url: "https://api.anthropic.com/v1/messages/batches/msgbatch_1/results",
            },
      );
    if (url.endsWith("/results"))
      return Promise.resolve(new Response(results(created).join("\n"), { status: 200 }));
    return Promise.resolve(new Response("not found", { status: 404 }));
  }) as typeof fetch;
  return { calls, fetchFn };
}
const succeeded = (id: string, text: string) =>
  JSON.stringify({
    custom_id: id,
    result: {
      type: "succeeded",
      message: {
        content: [{ type: "text", text }],
        usage: { input_tokens: 1000, output_tokens: 200 },
      },
    },
  });
const provider = (fetchFn: typeof fetch) =>
  new AnthropicProvider({ apiKey: KEY, model: "claude-haiku-5-5", fetch: fetchFn });
const noWait = { pollMs: 0, sleep: () => Promise.resolve() };

describe("RecordingProvider", () => {
  it("answers nothing and records each request under the caller's key", async () => {
    const r = new RecordingProvider({ name: "anthropic", model: "m" });
    const req: CompletionRequest = {
      system: "s",
      user: "u",
      schema: {},
      maxTokens: 10,
      cacheKey: "k1",
    };
    await expect(r.complete(req)).rejects.toThrow(COLLECTED);
    expect([...r.requests.keys()]).toEqual(["k1"]);
    expect(r.billable).toBe(false);
  });
});

describe("submitBatch", () => {
  it("sends one documented batch, polls until it ends, and keeps only succeeded replies", async () => {
    const api = fakeApi((b) => [
      succeeded(b.requests[0]?.custom_id ?? "", "{}"),
      JSON.stringify({
        custom_id: b.requests[1]?.custom_id,
        result: { type: "errored", error: { type: "api_error" } },
      }),
    ]);
    const req: CompletionRequest = {
      system: "s",
      user: "u",
      schema: { type: "object" },
      maxTokens: 64,
    };
    const out = await submitBatch(
      provider(api.fetchFn),
      [
        ["a".repeat(64), req],
        ["b".repeat(64), req],
      ],
      noWait,
    );
    expect([...out.keys()]).toEqual(["a".repeat(64)]);
    expect(out.get("a".repeat(64))).toEqual({ text: "{}", inputTokens: 1000, outputTokens: 200 });
    const create = api.calls[0];
    expect(create).toMatchObject({
      method: "POST",
      url: "https://api.anthropic.com/v1/messages/batches",
      auth: `Bearer ${KEY}`,
    });
    expect((create?.body as { requests: unknown[] }).requests[0]).toEqual({
      custom_id: "a".repeat(64),
      params: {
        model: "claude-haiku-5-5",
        max_tokens: 64,
        system: "s",
        messages: [{ role: "user", content: "u" }],
        output_config: { format: { type: "json_schema", schema: { type: "object" } } },
      },
    });
    expect(api.calls.filter((c) => c.url.endsWith("msgbatch_1"))).toHaveLength(2);
  });
});

describe("runBatched", () => {
  const job = (dir: string) => async (p: Provider) =>
    (
      await aiMutants([UNIT], new Map([[FILE, CODE]]), {
        provider: p,
        cache: new AiCache(dir),
        maxCalls: 5,
        perCall: 4,
        maxMutants: 15,
      })
    ).mutants;

  it("collects, batches at half price, fills the cache, and replays until nothing is pending", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mutagate-batch-"));
    dirs.push(dir);
    const api = fakeApi((b) => b.requests.map((r) => succeeded(r.custom_id, REPLY)));
    const spend = new Spend(PRICES, 1, 0.5);
    const run = await runBatched(
      [job(dir)],
      provider(api.fetchFn),
      new AiCache(dir),
      spend,
      PRICES,
      noWait,
    );
    expect(run).toMatchObject({ rounds: 2, batches: 1, capReached: false });
    expect(run.results[0]?.map((m) => m.replacement)).toEqual(["  return a > 0;"]);
    // 1,000 input and 200 output tokens of Haiku at half price.
    expect(spend.usd).toBeCloseTo(((1000 * 0.1 + 200 * 0.5) / 1e6) * 0.5, 12);
  });

  // Mutagate found this gap on its own pull request: without the await, a refused batch
  // threw an unrelated error instead of saying which step was refused.
  it("says which step the batch API refused, with the status and body", async () => {
    const refuse = (() =>
      Promise.resolve(new Response("bad model", { status: 400 }))) as unknown as typeof fetch;
    const req: CompletionRequest = { system: "s", user: "u", schema: {}, maxTokens: 8 };
    const err = await submitBatch(provider(refuse), [["k".repeat(64), req]], noWait).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ProviderError);
    expect(err).toMatchObject({
      message: expect.stringContaining("refused to create the batch") as unknown,
      fatal: true,
    });
    expect((err as ProviderError).why).toContain("HTTP 400: bad model");
  });

  it("submits nothing when even one request's worst case would pass the cap", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mutagate-batch-"));
    dirs.push(dir);
    const api = fakeApi(() => []);
    const spend = new Spend(PRICES, 0.000_001, 0.5);
    const run = await runBatched(
      [job(dir)],
      provider(api.fetchFn),
      new AiCache(dir),
      spend,
      PRICES,
      noWait,
    );
    expect(run).toMatchObject({ batches: 0, capReached: true });
    expect(api.calls).toHaveLength(0);
  });

  it("bounds a request's cost by its prompt length and max_tokens", () => {
    const req: CompletionRequest = {
      system: "x".repeat(300),
      user: "",
      schema: {},
      maxTokens: 1000,
    };
    expect(worstCaseUsd(req, { input: 1, output: 10 }, 0.5)).toBeCloseTo(
      ((101 * 1 + 1000 * 10) / 1e6) * 0.5,
      12,
    );
  });
});
