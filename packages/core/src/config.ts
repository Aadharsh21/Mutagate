/**
 * Config: `mutagate.config.json` at the repository root, validated with a schema.
 * Phase 0 lesson: the user says how to set up and which runner to use; Mutagate only
 * guesses when they did not, and says what it guessed.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export const ConfigSchema = z
  .object({
    base: z.string().min(1).default("main"),
    runner: z.enum(["vitest", "jest"]).optional(),
    /** Shell command run once in the work directory before the baseline, e.g. a build. */
    setup: z.string().min(1).optional(),
    maxMutants: z.number().int().positive().default(60),
    timeBudgetSeconds: z.number().positive().default(600),
    /** Mutants run at once, one work directory each. Default: one per core, at most 4. */
    concurrency: z.number().int().min(1).max(32).optional(),
    /** Secret-looking environment variables to pass to setup and tests anyway (plan 6.8). */
    passEnv: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/)).default([]),
    /** Extra paths to skip, as globs (`*`, `**`, `?`). */
    exclude: z.array(z.string()).default([]),
    /** AI-written mutants (plan Phase 2). Off without an API key, and it says so. */
    ai: z
      .object({
        enabled: z.boolean().default(true),
        provider: z.enum(["anthropic"]).default("anthropic"),
        /** The only place a model name is set (plan 7.3). Owner's choice, 2026-11-22. */
        model: z.string().min(1).default("claude-sonnet-5-5"),
        /** Mutant prompt version; v2 asks for a witness (plan 7.3). */
        mutantPrompt: z.enum(["mutants-v1", "mutants-v2"]).default("mutants-v2"),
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
  })
  .strict();

export type Config = z.infer<typeof ConfigSchema>;

export class ConfigError extends Error {
  override name = "ConfigError";
}

export function loadConfig(
  root: string,
  overrides: Partial<Config> = {},
  file = join(root, "mutagate.config.json"),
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
