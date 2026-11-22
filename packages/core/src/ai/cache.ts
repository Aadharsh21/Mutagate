/**
 * On-disk cache of model replies. The key covers everything that changes the reply: prompt
 * version, provider, model, the full prompt text and the reply schema (CLAUDE.md section 7).
 * A re-run on the same code therefore gets the same mutants at no cost.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Completion } from "./provider.js";

export class AiCache {
  constructor(private readonly dir: string) {}

  static key(parts: Record<string, unknown>): string {
    return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  }

  /** The cached reply, or null when missing or unreadable (then it is fetched again). */
  get(key: string): Completion | null {
    try {
      const c = JSON.parse(
        readFileSync(join(this.dir, `${key}.json`), "utf8"),
      ) as Partial<Completion>;
      if (typeof c.text !== "string") return null;
      return { text: c.text, inputTokens: c.inputTokens ?? 0, outputTokens: c.outputTokens ?? 0 };
    } catch {
      return null;
    }
  }

  /** Write to a temporary name, then rename, so a killed run never leaves half a file. */
  set(key: string, c: Completion): void {
    mkdirSync(this.dir, { recursive: true });
    const tmp = join(this.dir, `${key}.${String(process.pid)}.tmp`);
    writeFileSync(tmp, JSON.stringify(c));
    renameSync(tmp, join(this.dir, `${key}.json`));
  }
}
