/**
 * Stage 3b, AI-written mutants (plan Phase 2, prompt in section 7.1).
 *
 * The model proposes whole-line edits. Each reply is parsed with a schema; anything that
 * does not fit is discarded and counted, never repaired (CLAUDE.md section 7). The edits
 * that survive become ordinary Mutants and go through the same Validator as rule mutants.
 * Model output only ever becomes replacement text inside a file Mutagate chose: never a
 * path, a command or a config value.
 */
import { readFileSync } from "node:fs";
import { z } from "zod";
import { mutantId, type Mutant } from "../mutants/types.js";
import { positionOf } from "../mutants/rule.js";
import { AiCache } from "./cache.js";
import { ProviderError, type Provider } from "./provider.js";
import type { Spend } from "./spend.js";
import type { AiUnit } from "./units.js";
import { promptUrl } from "../prompts.js";

/** Prompt versions on disk. v2 adds the witness (plan 7.3); v3 lists the rule mutants already planted and tightens the witness wording; v4 also limits witnesses to the exports and says a throw is a result; v5, the default, has the rationale state the witness's result on both versions, worked out before the witness is written (equivalent mutants were the only rejections left with v4: eval run 47326925884, 7 of 79). */
export const PROMPT_VERSIONS = [
  "mutants-v1",
  "mutants-v2",
  "mutants-v3",
  "mutants-v4",
  "mutants-v5",
] as const;
export type MutantPrompt = (typeof PROMPT_VERSIONS)[number];
export const PROMPT_VERSION: MutantPrompt = "mutants-v5";

const promptFile = (v: MutantPrompt): URL => promptUrl(v);

/** Why a reply or one of its edits was discarded before validation. */
export type AiInvalidReason = "not-json" | "wrong-shape" | "bad-lines" | "over-cap";

export type AiStats = {
  enabled: boolean;
  /** Why AI did not run, or stopped early. */
  offReason?: string;
  provider?: string;
  model?: string;
  promptVersion: string;
  /** Functions eligible for AI mutants, and how many the call cap left out. */
  units: number;
  unitsSkipped: number;
  calls: number;
  cachedCalls: number;
  failedCalls: number;
  /** Edits the model proposed, before any check. */
  proposed: number;
  /** `not-json` counts replies; the others count edits. */
  invalid: Record<AiInvalidReason, number>;
  /** Up to five discarded replies or edits with the reason, to fix the prompt from data. */
  invalidSamples?: { reason: AiInvalidReason; why: string }[];
  inputTokens: number;
  outputTokens: number;
};

export function emptyAiStats(offReason?: string): AiStats {
  return {
    enabled: offReason === undefined,
    ...(offReason === undefined ? {} : { offReason }),
    promptVersion: PROMPT_VERSION,
    units: 0,
    unitsSkipped: 0,
    calls: 0,
    cachedCalls: 0,
    failedCalls: 0,
    proposed: 0,
    invalid: { "not-json": 0, "wrong-shape": 0, "bad-lines": 0, "over-cap": 0 },
    inputTokens: 0,
    outputTokens: 0,
  };
}

/** JSON Schema for prompt v1. No min/max keywords: the API rejects them (Q7). */
export const RESPONSE_SCHEMA_V1 = {
  type: "object",
  properties: {
    mutants: {
      type: "array",
      items: {
        type: "object",
        properties: {
          startLine: { type: "integer" },
          endLine: { type: "integer" },
          replacement: { type: "string" },
          category: { type: "string" },
          rationale: { type: "string" },
        },
        required: ["startLine", "endLine", "replacement", "category", "rationale"],
        additionalProperties: false,
      },
    },
  },
  required: ["mutants"],
  additionalProperties: false,
} as const;

/** JSON Schema for prompt v2: every edit also carries a witness call. */
export const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    mutants: {
      type: "array",
      items: {
        type: "object",
        properties: {
          startLine: { type: "integer" },
          endLine: { type: "integer" },
          replacement: { type: "string" },
          category: { type: "string" },
          rationale: { type: "string" },
          witness: { type: "string" },
        },
        required: ["startLine", "endLine", "replacement", "category", "rationale", "witness"],
        additionalProperties: false,
      },
    },
  },
  required: ["mutants"],
  additionalProperties: false,
} as const;

export const schemaFor = (v: MutantPrompt): Record<string, unknown> =>
  v === "mutants-v1" ? RESPONSE_SCHEMA_V1 : RESPONSE_SCHEMA;
// v3 to v5 keep v2's schema: the API does not enforce length or count limits in a schema
// (structured-outputs docs: minLength and maxLength are not supported), so the prompt states
// the count and the parser discards extras.

const Reply = z.object({ mutants: z.array(z.unknown()) }).strict();
const Edit = z
  .object({
    startLine: z.number().int().positive(),
    endLine: z.number().int().positive(),
    replacement: z.string().max(2000),
    category: z.string().min(1).max(60),
    rationale: z.string().max(400),
  })
  .strict();
const EditV2 = Edit.extend({ witness: z.string().min(1).max(400) }).strict();

function template(v: MutantPrompt): { system: string; user: string } {
  const file = promptFile(v);
  const text = readFileSync(file, "utf8");
  const m = /^=== system ===\n([\s\S]*?)\n=== user ===\n([\s\S]*)$/.exec(text);
  if (!m?.[1] || !m[2]) throw new Error(`prompt file ${file.pathname} is malformed`);
  return { system: m[1].trim(), user: m[2].trim() };
}

function ranges(lines: number[]): string {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const start = lines[i] ?? 0;
    let end = start;
    while (lines[i + 1] === end + 1) {
      end++;
      i++;
    }
    out.push(start === end ? String(start) : `${String(start)}-${String(end)}`);
    i++;
  }
  return out.join(", ");
}

export function renderPrompt(
  unit: AiUnit,
  code: string,
  n: number,
  version: MutantPrompt = PROMPT_VERSION,
  exports: string[] = [],
  planted: Mutant[] = [],
): { system: string; user: string } {
  const t = template(version);
  const all = code.split("\n");
  const width = String(unit.endLine).length;
  const numbered = all
    .slice(unit.startLine - 1, unit.endLine)
    .map((l, i) => `${String(unit.startLine + i).padStart(width)} | ${l}`)
    .join("\n");
  const vars: Record<string, string> = {
    language: /\.[cm]?tsx?$/.test(unit.file) ? "TypeScript" : "JavaScript",
    file: unit.file,
    numbered_source: numbered,
    ranges: ranges(unit.lines),
    n: String(n),
    exports: exports.length > 0 ? exports.join(", ") : "(none)",
    planted: plantedList(unit, planted),
  };
  const fill = (s: string): string => s.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? "");
  return { system: t.system, user: fill(t.user) };
}

/** Rule mutants inside the unit, one per line, at most 30 (prompt v3). */
function plantedList(unit: AiUnit, planted: Mutant[]): string {
  const flat = (t: string): string => t.replace(/\s+/g, " ").trim().slice(0, 60);
  const inside = planted
    .filter((m) => m.location.start.line >= unit.startLine && m.location.end.line <= unit.endLine)
    .slice(0, 30)
    .map(
      (m) =>
        `- line ${String(m.location.start.line)}: \`${flat(m.original)}\` -> \`${flat(m.replacement)}\``,
    );
  return inside.length > 0 ? inside.join("\n") : "(none)";
}

/** Offset of the start of each line, plus one past the end. */
function lineStarts(code: string): number[] {
  const out = [0];
  for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) out.push(i + 1);
  out.push(code.length + 1);
  return out;
}

export function parseReply(
  text: string,
  unit: AiUnit,
  code: string,
  n: number,
  version: MutantPrompt = PROMPT_VERSION,
): {
  mutants: Mutant[];
  proposed: number;
  invalid: Record<AiInvalidReason, number>;
  samples: { reason: AiInvalidReason; why: string }[];
} {
  const invalid: Record<AiInvalidReason, number> = {
    "not-json": 0,
    "wrong-shape": 0,
    "bad-lines": 0,
    "over-cap": 0,
  };
  const samples: { reason: AiInvalidReason; why: string }[] = [];
  const note = (reason: AiInvalidReason, why: string): void => {
    invalid[reason]++;
    samples.push({ reason, why: why.slice(0, 300) });
  };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    note("not-json", text);
    return { mutants: [], proposed: 0, invalid, samples };
  }
  const reply = Reply.safeParse(json);
  if (!reply.success) {
    note(
      "wrong-shape",
      reply.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
    );
    return { mutants: [], proposed: 0, invalid, samples };
  }
  const starts = lineStarts(code);
  const mutants: Mutant[] = [];
  reply.data.mutants.forEach((raw, i) => {
    if (i >= n) {
      note(
        "over-cap",
        `edit ${String(i + 1)} of ${String(reply.data.mutants.length)}, asked for ${String(n)}`,
      );
      return;
    }
    const e = (version === "mutants-v1" ? Edit : EditV2).safeParse(raw);
    if (!e.success) {
      note(
        "wrong-shape",
        e.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; "),
      );
      return;
    }
    const { startLine, endLine, replacement, category, rationale } = e.data;
    const witness = "witness" in e.data ? (e.data.witness as string) : undefined;
    if (endLine < startLine || startLine < unit.startLine || endLine > unit.endLine) {
      note(
        "bad-lines",
        `lines ${String(startLine)}-${String(endLine)} outside the function's ${String(unit.startLine)}-${String(unit.endLine)}`,
      );
      return;
    }
    const start = starts[startLine - 1] ?? 0;
    const end = (starts[endLine] ?? code.length + 1) - 1;
    const kind =
      category
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "edit";
    mutants.push({
      id: mutantId(unit.file, start, end, replacement),
      file: unit.file,
      start,
      end,
      location: { start: positionOf(code, start), end: positionOf(code, end) },
      original: code.slice(start, end),
      replacement: replacement.replace(/\r?\n$/, ""),
      source: "ai",
      ...(witness === undefined ? {} : { witness: witness.trim() }),
      mutatorName: `ai:${kind.slice(0, 40)}`,
      rationale,
    });
  });
  return { mutants, proposed: reply.data.mutants.length, invalid, samples };
}

export type AiOptions = {
  provider: Provider;
  cache?: AiCache;
  maxCalls: number;
  perCall: number;
  maxMutants: number;
  maxTokens?: number;
  /** Shared cost meter; no uncached call is made once it reaches its cap. */
  spend?: Spend;
  /** Prompt version; default PROMPT_VERSION. */
  promptVersion?: MutantPrompt;
  /** Names a witness may call, per file (prompt v2). */
  exportsByFile?: Map<string, string[]>;
  /** Rule mutants already planted, per file, so the model does not repeat them (prompt v3). */
  plantedByFile?: Map<string, Mutant[]>;
  log?: (line: string) => void;
};

/** Ask the provider for mutants, one call per unit, within the caps. */
export async function aiMutants(
  units: AiUnit[],
  sources: Map<string, string>,
  opts: AiOptions,
): Promise<{ mutants: Mutant[]; stats: AiStats }> {
  const version = opts.promptVersion ?? PROMPT_VERSION;
  const stats = emptyAiStats();
  stats.promptVersion = version;
  stats.provider = opts.provider.name;
  stats.model = opts.provider.model;
  stats.units = units.length;
  const mutants: Mutant[] = [];
  for (const [i, unit] of units.entries()) {
    if (stats.calls >= opts.maxCalls || mutants.length >= opts.maxMutants) {
      stats.unitsSkipped = units.length - i;
      break;
    }
    const code = sources.get(unit.file);
    if (code === undefined) continue;
    const prompt = renderPrompt(
      unit,
      code,
      opts.perCall,
      version,
      opts.exportsByFile?.get(unit.file) ?? [],
      opts.plantedByFile?.get(unit.file) ?? [],
    );
    // 4096: eval run 47323367945 had Haiku replies cut off at 2048 tokens (not-json 2).
    const req = { ...prompt, schema: schemaFor(version), maxTokens: opts.maxTokens ?? 4096 };
    const key = AiCache.key({
      promptVersion: version,
      provider: opts.provider.name,
      model: opts.provider.model,
      ...req,
    });
    // Cached calls count toward the cap too, so a re-run makes the same choices.
    stats.calls++;
    let reply = opts.cache?.get(key) ?? null;
    if (reply) stats.cachedCalls++;
    else {
      if (opts.spend?.exhausted(opts.provider.model)) {
        stats.calls--;
        stats.offReason = opts.spend.reason(opts.provider.model);
        stats.unitsSkipped = units.length - i;
        break;
      }
      try {
        reply = await opts.provider.complete({ ...req, cacheKey: key });
      } catch (e) {
        stats.failedCalls++;
        if (e instanceof ProviderError && e.fatal) {
          stats.offReason = `${e.what} ${e.why}`;
          opts.log?.(`AI mutants stopped: ${e.message}`);
          stats.unitsSkipped = units.length - i - 1;
          break;
        }
        opts.log?.(
          `AI call for ${unit.file}:${String(unit.startLine)} failed: ${(e as Error).message}`,
        );
        continue;
      }
      stats.inputTokens += reply.inputTokens;
      stats.outputTokens += reply.outputTokens;
      opts.spend?.add(opts.provider.model, reply);
      opts.cache?.set(key, reply);
    }
    const parsed = parseReply(reply.text, unit, code, opts.perCall, version);
    stats.proposed += parsed.proposed;
    for (const k of Object.keys(parsed.invalid) as AiInvalidReason[])
      stats.invalid[k] += parsed.invalid[k];
    for (const x of parsed.samples)
      if ((stats.invalidSamples ??= []).length < 5) stats.invalidSamples.push(x);
    const room = opts.maxMutants - mutants.length;
    stats.invalid["over-cap"] += Math.max(0, parsed.mutants.length - room);
    mutants.push(...parsed.mutants.slice(0, room));
  }
  return { mutants, stats };
}
