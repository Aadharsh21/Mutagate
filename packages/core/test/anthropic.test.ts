import { describe, expect, it } from "vitest";
import { ANTHROPIC_VERSION, AnthropicProvider } from "../src/ai/anthropic.js";
import { ProviderError } from "../src/ai/provider.js";

type Call = { url: string; init: RequestInit };
const KEY = "sk-test-not-a-real-key";
const REQ = { system: "sys", user: "hi", schema: { type: "object" }, maxTokens: 512 };

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}
function provider(replies: (Response | Error)[]) {
  const calls: Call[] = [];
  const waits: number[] = [];
  const p = new AnthropicProvider({
    apiKey: KEY,
    model: "claude-haiku-5-5",
    fetch: ((url: string, init: RequestInit) => {
      calls.push({ url, init });
      const r = replies.shift();
      if (!r) throw new Error("no reply queued");
      return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
    }) as typeof fetch,
    sleep: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
  });
  return { p, calls, waits };
}
const ok = (): Response =>
  json(200, {
    type: "message",
    content: [
      { type: "thinking", thinking: "..." },
      { type: "text", text: '{"mutants":[]}' },
    ],
    stop_reason: "end_turn",
    usage: { input_tokens: 120, output_tokens: 8 },
  });

async function failure(promise: Promise<unknown>): Promise<ProviderError> {
  try {
    await promise;
  } catch (e) {
    if (e instanceof ProviderError) return e;
    throw e;
  }
  throw new Error("expected a ProviderError");
}

describe("AnthropicProvider", () => {
  it("sends the documented request and reads the text block, wherever it is", async () => {
    const { p, calls } = provider([ok()]);
    const c = await p.complete(REQ);
    expect(c).toEqual({ text: '{"mutants":[]}', inputTokens: 120, outputTokens: 8 });
    const call = calls[0];
    expect(call?.url).toBe("https://api.anthropic.com/v1/messages");
    expect(call?.init.method).toBe("POST");
    expect(call?.init.headers).toEqual({
      authorization: `Bearer ${KEY}`,
      "anthropic-version": ANTHROPIC_VERSION,
      "content-type": "application/json",
    });
    expect(JSON.parse(call?.init.body as string)).toEqual({
      model: "claude-haiku-5-5",
      max_tokens: 512,
      system: "sys",
      messages: [{ role: "user", content: "hi" }],
      output_config: { format: { type: "json_schema", schema: { type: "object" } } },
    });
  });

  it("never sends temperature, which API version 2026-10-21 rejects", async () => {
    const { p, calls } = provider([ok()]);
    await p.complete(REQ);
    expect(calls[0]?.init.body as string).not.toMatch(/temperature|top_p|top_k/);
  });

  it("treats a bad key as fatal and keeps the key out of the message", async () => {
    const { p, calls } = provider([
      json(401, {
        type: "error",
        error: { type: "authentication_error", message: "invalid x-api-key" },
        request_id: "req_1",
      }),
    ]);
    const e = await failure(p.complete(REQ));
    expect(e.fatal).toBe(true);
    expect(e.message).toContain("authentication_error");
    expect(e.message).toContain("req_1");
    expect(e.message).toContain("ANTHROPIC_API_KEY");
    expect(e.message).not.toContain(KEY);
    expect(calls).toHaveLength(1);
  });

  it("retries a rate limit that sends retry-after, waiting that long", async () => {
    const { p, calls, waits } = provider([
      json(
        429,
        { error: { type: "rate_limit_error", message: "slow down" } },
        { "retry-after": "3" },
      ),
      ok(),
    ]);
    await p.complete(REQ);
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([3000]);
  });

  it("treats a 429 without retry-after as a spend cap: fatal, no retry", async () => {
    const { p, calls } = provider([
      json(429, { error: { type: "rate_limit_error", message: "cap" } }),
    ]);
    const e = await failure(p.complete(REQ));
    expect(e.fatal).toBe(true);
    expect(e.what).toMatch(/spend cap/);
    expect(calls).toHaveLength(1);
  });

  it("retries overloaded and network errors twice with backoff, then fails without turning AI off", async () => {
    const { p, calls, waits } = provider([
      json(529, { error: { type: "overloaded_error", message: "busy" } }),
      new TypeError("fetch failed"),
      json(500, { error: { type: "api_error", message: "oops" } }),
    ]);
    const e = await failure(p.complete(REQ));
    expect(e.fatal).toBe(false);
    expect(e.why).toContain("api_error");
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([1000, 2000]);
  });

  it("sends the workspace header only when set, and honors a custom base URL", async () => {
    const calls: Call[] = [];
    const p = new AnthropicProvider({
      apiKey: KEY,
      model: "m",
      baseUrl: "https://proxy.example/",
      workspaceId: "wrkspc_1",
      fetch: ((url: string, init: RequestInit) => {
        calls.push({ url, init });
        return Promise.resolve(ok());
      }) as typeof fetch,
    });
    await p.complete(REQ);
    expect(calls[0]?.url).toBe("https://proxy.example/v1/messages");
    expect((calls[0]?.init.headers as Record<string, string>)["anthropic-workspace-id"]).toBe(
      "wrkspc_1",
    );
  });
});
