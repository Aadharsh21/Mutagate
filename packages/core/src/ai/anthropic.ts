/**
 * Anthropic Messages API provider, written against the docs checked in research log Q7:
 * `POST /v1/messages`, `Authorization: Bearer`, `anthropic-version: 2026-10-21` (which
 * has no `temperature`), structured output through `output_config.format`.
 *
 * Retries: transient failures (5xx, 529, a rate limit that sends `retry-after`, network
 * errors, timeouts) are retried twice with backoff, like the official SDKs. A 429 without
 * `retry-after` is a spend cap and does not recover, so it is fatal, as are bad keys,
 * billing, permission and bad requests. The API key never appears in an error message.
 */
import {
  ProviderError,
  type Completion,
  type CompletionRequest,
  type Provider,
} from "./provider.js";

export const ANTHROPIC_VERSION = "2026-10-21";

export type AnthropicOptions = {
  apiKey: string;
  model: string;
  baseUrl?: string;
  workspaceId?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  sleep?: (ms: number) => Promise<void>;
};

type ApiReply = {
  content?: { type?: string; text?: string }[];
  stop_reason?: string;
  usage?: { input_tokens?: number; output_tokens?: number };
};
type ApiError = { error?: { type?: string; message?: string }; request_id?: string };

const FATAL_FIX: Record<number, string> = {
  400: "Check the model name and the ai settings in mutagate.config.json. A spend limit also returns 400.",
  401: "Check ANTHROPIC_API_KEY: it may be mistyped, revoked or expired.",
  402: "Check the billing settings of the Anthropic account.",
  403: "Give the API key access to this model, or set ANTHROPIC_WORKSPACE_ID if the key spans workspaces.",
  404: "Check the model name in mutagate.config.json (ai.model).",
};

export class AnthropicProvider implements Provider {
  readonly name = "anthropic";
  readonly billable = true;
  readonly model: string;
  private readonly url: string;

  constructor(private readonly opts: AnthropicOptions) {
    this.model = opts.model;
    this.url = `${(opts.baseUrl ?? "https://api.anthropic.com").replace(/\/+$/, "")}/v1/messages`;
  }

  async complete(req: CompletionRequest): Promise<Completion> {
    const doFetch = this.opts.fetch ?? fetch;
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    const maxRetries = this.opts.maxRetries ?? 2;
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.opts.apiKey}`,
      "anthropic-version": ANTHROPIC_VERSION,
      "content-type": "application/json",
    };
    if (this.opts.workspaceId) headers["anthropic-workspace-id"] = this.opts.workspaceId;
    const body = JSON.stringify({
      model: this.model,
      max_tokens: req.maxTokens,
      system: req.system,
      messages: [{ role: "user", content: req.user }],
      output_config: { format: { type: "json_schema", schema: req.schema } },
    });

    let last = "";
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (attempt > 0) await sleep(this.backoff(attempt, last));
      let res: Response;
      try {
        res = await doFetch(this.url, {
          method: "POST",
          headers,
          body,
          signal: AbortSignal.timeout(this.opts.timeoutMs ?? 120_000),
        });
      } catch (e) {
        last = `network: ${(e as Error).name === "TimeoutError" ? "the request timed out" : (e as Error).message}`;
        continue;
      }
      if (res.ok) {
        const data = (await res.json()) as ApiReply;
        const text = (data.content ?? []).find((b) => b.type === "text")?.text ?? "";
        return {
          text,
          inputTokens: data.usage?.input_tokens ?? 0,
          outputTokens: data.usage?.output_tokens ?? 0,
        };
      }
      const err = (await res.json().catch(() => ({}))) as ApiError;
      const why = `HTTP ${String(res.status)} ${err.error?.type ?? ""}: ${err.error?.message ?? "no message"}${err.request_id ? ` (request ${err.request_id})` : ""}`;
      const retryAfter = res.headers.get("retry-after");
      if (res.status === 429 && retryAfter === null) {
        throw new ProviderError(
          "The Anthropic API refused the call: a spend cap was reached.",
          why,
          "Raise the account's spend limit or wait until access resumes; Mutagate ran without AI.",
          true,
        );
      }
      const fix = FATAL_FIX[res.status];
      if (fix !== undefined)
        throw new ProviderError("The Anthropic API refused the call.", why, fix, true);
      if (res.status === 413)
        throw new ProviderError(
          "The prompt was too large for the API.",
          why,
          "Nothing to do; this function was skipped.",
          false,
        );
      last = `${why}${retryAfter === null ? "" : `\0${retryAfter}`}`;
    }
    throw new ProviderError(
      `The Anthropic API call failed after ${String(maxRetries + 1)} attempts.`,
      last.split("\0")[0] ?? last,
      "Usually temporary: re-run later. Mutagate skipped this function.",
      false,
    );
  }

  private backoff(attempt: number, last: string): number {
    const header = Number(last.split("\0")[1]);
    if (Number.isFinite(header) && header > 0) return Math.min(header, 60) * 1000;
    return 1000 * 2 ** (attempt - 1);
  }
}
