/**
 * Config: `mutagate.config.json` at the repository root, validated with a schema.
 * Phase 0 lesson: the user says how to set up and which runner to use; Mutagate only
 * guesses when they did not, and says what it guessed.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export const CONFIG_FILE = "mutagate.config.json";

export const ConfigSchema = z
  .object({
    base: z.string().min(1).default("main"),
    runner: z.enum(["vitest", "jest"]).optional(),
    /**
     * The package.json script that runs the tests, `test` by default. Mutagate starts the runner
     * itself, with the config, environment and flags this script gives it.
     */
    testScript: z.string().min(1).optional(),
    /** Shell command run once in the work directory before the baseline, e.g. a build. */
    setup: z.string().min(1).optional(),
    /**
     * How many tests may already fail without a planted bug. They are left out, and the report names
     * them. With more, or when no test passes, the run stops (ADR 0012).
     */
    allowFailingTests: z.number().int().nonnegative().default(0),
    maxMutants: z.number().int().positive().default(60),
    timeBudgetSeconds: z.number().positive().default(600),
    /** Mutants run at once, one work directory each. Default: one per core, at most 4. */
    concurrency: z.number().int().min(1).max(32).optional(),
    /** Secret-looking environment variables to pass to setup and tests anyway (plan 6.8). */
    passEnv: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/)).default([]),
    /** Mutants a person chose not to run (`mutagate ignore`), each with the reason given. */
    ignore: z
      .array(
        z
          .object({ id: z.string().regex(/^[0-9a-f]{12}$/), reason: z.string().trim().min(1) })
          .strict(),
      )
      .default([]),
    /** Reuse a mutant's result while every input it depends on is unchanged (ADR 0008). */
    cache: z.boolean().default(true),
    /** Extra paths to skip, as globs (`*`, `**`, `?`). */
    exclude: z.array(z.string()).default([]),
    /** AI-written mutants (plan Phase 2). Off without an API key, and it says so. */
    ai: z
      .object({
        enabled: z.boolean().default(true),
        provider: z.enum(["anthropic"]).default("anthropic"),
        /** The only place a model name is set (plan 7.3). Owner's choice, 2026-11-22. */
        model: z.string().min(1).default("claude-haiku-5-5"),
        /** Mutant prompt version; v2 asks for a witness (plan 7.3). */
        mutantPrompt: z
          .enum(["mutants-v1", "mutants-v2", "mutants-v3", "mutants-v4", "mutants-v5"])
          .default("mutants-v5"),
        maxCalls: z.number().int().nonnegative().default(10),
        mutantsPerCall: z.number().int().positive().max(10).default(4),
        maxMutants: z.number().int().nonnegative().default(15),
        /** Survivors that may get a kill test (plan section 17). Up to two calls each. */
        maxKillTests: z.number().int().nonnegative().default(10),
        /** Hard cap on estimated AI cost per run, in USD. No uncached call is made past it. */
        maxCostUsd: z.number().nonnegative().default(0.5),
        /**
         * USD per million tokens, used for the estimate and the cap. Defaults are the
         * standard prices on platform.claude.com, checked 2026-12-02; update when they change.
         */
        prices: z
          .record(
            z.string(),
            z
              .object({ input: z.number().nonnegative(), output: z.number().nonnegative() })
              .strict(),
          )
          .default({
            "claude-haiku-5-5": { input: 0.1, output: 0.5 },
            "claude-sonnet-5-5": { input: 2, output: 10 },
            "claude-opus-5-5": { input: 4, output: 20 },
          }),
      })
      .strict()
      .prefault({}),
    /**
     * Failure policy (plan Phase 5), off by default: advisory first (CLAUDE.md section 3).
     * failUnder is a percentage. Planted bugs that never ran (time budget or maxMutants) count
     * as missed; a run that plants nothing never fails it.
     */
    gate: z
      .object({
        failUnder: z.number().min(0).max(100).nullable().default(null),
        failOnProvenGaps: z.boolean().default(false),
      })
      .strict()
      .prefault({}),
  })
  .strict();

export type Config = z.infer<typeof ConfigSchema>;

export class ConfigError extends Error {
  override name = "ConfigError";
}

export function loadConfig(
  root: string,
  overrides: Partial<Config> = {},
  file = join(root, CONFIG_FILE),
): Config {
  let raw: unknown = {};
  if (existsSync(file)) {
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
      throw new ConfigError(
        `${file} is not valid JSON: ${(e as Error).message}\n  Fix: correct the JSON syntax.`,
      );
    }
  }
  const merged = {
    ...(raw as object),
    ...Object.fromEntries(Object.entries(overrides).filter(([, v]) => v !== undefined)),
  };
  const parsed = ConfigSchema.safeParse(merged);
  if (!parsed.success) {
    throw new ConfigError(
      `Invalid Mutagate config in ${file}:\n${z.prettifyError(parsed.error)}\n  Fix: correct the fields above (see the README for the options).`,
    );
  }
  return parsed.data;
}

/** Glob to RegExp: `**` any folders, `*` within one folder, `?` one character. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob.charAt(i);
    if (c === "*" && glob.charAt(i + 1) === "*") {
      re += glob.charAt(i + 2) === "/" ? "(?:.*/)?" : ".*";
      i += glob.charAt(i + 2) === "/" ? 2 : 1;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

/**
 * Add `{ id, reason }` to the ignore list in mutagate.config.json, creating the file when
 * there is none. Other settings are kept as they are. Returns the config file path.
 */
export function addIgnore(root: string, id: string, reason: string): string {
  const file = join(root, CONFIG_FILE);
  let raw: Record<string, unknown> = {};
  if (existsSync(file)) {
    try {
      raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    } catch (e) {
      throw new ConfigError(
        `${CONFIG_FILE} is not valid JSON.\n  Why: ${(e as Error).message}\n  Fix: correct the file, then run the command again.`,
      );
    }
  }
  const list = Array.isArray(raw.ignore) ? (raw.ignore as { id?: unknown }[]) : [];
  raw.ignore = [...list.filter((i) => i.id !== id), { id, reason: reason.trim() }];
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success)
    throw new ConfigError(
      `The ignore entry would make ${CONFIG_FILE} invalid.\n  Why: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}\n  Fix: give a 12-character mutant id and a non-empty --reason.`,
    );
  writeFileSync(file, JSON.stringify(raw, null, 2) + "\n");
  return file;
}
