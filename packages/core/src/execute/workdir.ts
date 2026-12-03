/**
 * A work directory is a plain copy of the repository (plan Phase 1: copies first), with
 * every node_modules folder linked back to the original instead of copied. Mutants are
 * applied to pristine text and the file is restored in a finally block, then checked
 * byte for byte before the directory is used again: one leaked mutant would poison
 * every later result.
 */
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const SKIP = new Set([".git", "node_modules"]);

function linkNodeModules(src: string, dst: string, dir = ""): void {
  for (const entry of readdirSync(join(src, dir), { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const rel = join(dir, entry.name);
    if (entry.name === "node_modules" && (entry.isDirectory() || entry.isSymbolicLink()))
      symlinkSync(join(src, rel), join(dst, rel), "junction"); // "junction" needs no admin rights on Windows; ignored elsewhere
    else if (entry.isDirectory()) linkNodeModules(src, dst, rel);
  }
}

export class WorkDir {
  readonly path: string;
  /** Private temp folder for this work dir's test runs (TMPDIR), so parallel runs never share one. */
  readonly tmp: string;
  private readonly base: string;
  private readonly digests = new Map<string, string>();

  private constructor(base: string) {
    this.base = base;
    this.path = join(base, "repo");
    this.tmp = join(base, "tmp");
  }

  static create(repo: string): WorkDir {
    const w = new WorkDir(mkdtempSync(join(tmpdir(), "mutagate-work-")));
    cpSync(repo, w.path, { recursive: true, filter: (s) => s === repo || !SKIP.has(basename(s)) });
    linkNodeModules(repo, w.path);
    mkdirSync(w.tmp);
    return w;
  }

  private digest(file: string): string {
    return createHash("sha256")
      .update(readFileSync(join(this.path, file)))
      .digest("hex");
  }

  /** Write `content` to `file`, run `fn`, then restore the original and verify it. */
  async withFile<T>(
    file: string,
    original: string,
    content: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const abs = join(this.path, file);
    if (!this.digests.has(file))
      this.digests.set(file, createHash("sha256").update(original).digest("hex"));
    writeFileSync(abs, content);
    let result: { ok: true; value: T } | { ok: false; error: unknown };
    try {
      result = { ok: true, value: await fn() };
    } catch (error) {
      result = { ok: false, error };
    } finally {
      writeFileSync(abs, original);
    }
    if (this.digest(file) !== this.digests.get(file))
      throw new Error(`work directory not clean after restoring ${file}`);
    if (!result.ok) throw result.error;
    return result.value;
  }

  dispose(): void {
    rmSync(this.base, { recursive: true, force: true });
  }
}
