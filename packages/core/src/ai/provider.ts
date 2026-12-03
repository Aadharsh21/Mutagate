/**
 * The model-provider seam (plan Phase 2). Mutagate never trusts what a provider returns:
 * the caller validates every response against a schema and discards what does not fit.
 * Tests use FakeProvider; nothing in the test suite calls a real model (CLAUDE.md section 8).
 */
export type CompletionRequest = {
  system: string;
  user: string;
  /** JSON Schema for the reply. Providers that support structured output send it. */
  schema: Record<string, unknown>;
  maxTokens: number;
  /** The caller's cache key for this request, so a batch can file the reply under it. */
  cacheKey?: string;
};

export type Completion = { text: string; inputTokens: number; outputTokens: number };

export interface Provider {
  readonly name: string;
  readonly model: string;
  /** Whether calls cost money, so the run's cost meter and cap apply. */
  readonly billable: boolean;
  complete(req: CompletionRequest): Promise<Completion>;
}

/**
 * A failed call. `fatal` means later calls will fail the same way (bad key, no credit,
 * unknown model), so AI is turned off for the rest of the run instead of retried.
 */
export class ProviderError extends Error {
  override name = "ProviderError";
  constructor(
    readonly what: string,
    readonly why: string,
    readonly fix: string,
    readonly fatal: boolean,
  ) {
    super(`${what}\n  Why: ${why}\n  Fix: ${fix}`);
  }
}

type Reply = string | Completion | Error;

/** A provider for tests: answers from a function and records every request. */
export class FakeProvider implements Provider {
  readonly name = "fake";
  readonly billable = false;
  readonly calls: CompletionRequest[] = [];
  constructor(
    readonly model: string,
    private readonly reply: (req: CompletionRequest, index: number) => Reply,
  ) {}

  complete(req: CompletionRequest): Promise<Completion> {
    this.calls.push(req);
    const r = this.reply(req, this.calls.length - 1);
    if (r instanceof Error) return Promise.reject(r);
    return Promise.resolve(
      typeof r === "string" ? { text: r, inputTokens: 0, outputTokens: 0 } : r,
    );
  }
}
