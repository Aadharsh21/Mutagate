/**
 * A work directory is a plain copy of the repository (plan Phase 1: copies first), with
 * every node_modules folder linked back to the original instead of copied. When Mutagate runs
 * in one package of a monorepo, only that package is copied; what surrounds it (the root's
 * node_modules, a shared tsconfig, sibling packages) is placed around the copy, because the
 * package's tests may need all of it (`placeSurroundings`). Mutants are
 * applied to pristine text and the file is restored in a finally block, then checked
 * byte for byte before the directory is used again: one leaked mutant would poison
 * every later result.
 */
import { createHash } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, sep } from "node:path";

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

/** The top of the git checkout that holds `dir`, or `dir` itself outside one. */
export function checkoutRoot(dir: string): string {
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(join(d, ".git"))) return d;
    if (dirname(d) === d) return dir;
  }
}

/**
 * Give the copy of a package the same neighbours it has in its monorepo: at each level from the
 * checkout's root down to the package, files are copied and folders are linked to the original.
 */
function placeSurroundings(top: string, inside: string, copyTop: string): void {
  let from = top;
  let to = copyTop;
  mkdirSync(to, { recursive: true });
  for (const next of inside.split(sep)) {
    for (const entry of readdirSync(from)) {
      if (entry === next || entry === ".git") continue;
      const real = realpathOrNull(join(from, entry)); // a dangling link has nothing to offer
      if (real === null) continue;
      if (lstatSync(real).isDirectory()) symlinkSync(real, join(to, entry), "junction");
      else if (lstatSync(real).isFile()) copyFileSync(real, join(to, entry));
    }
    from = join(from, next);
    to = join(to, next);
    mkdirSync(to);
  }
}

function realpathOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

export class WorkDir {
  readonly path: string;
  /** Private temp folder for this work dir's test runs (TMPDIR), so parallel runs never share one. */
  readonly tmp: string;
  /**
   * Test files per changed source file, set when Vitest's own `related` does not work here
   * (related.ts); undefined means the runner picks them.
   */
  relatedTests: ReadonlyMap<string, string[]> | undefined;
  private readonly base: string;
  private readonly digests = new Map<string, string>();
  /** The folder this one was copied from, to undo writes model-written code makes. */
  private source = "";
  /** This copy's stand-in for the checkout's root; the same as `path` outside a monorepo. */
  private readonly top: string;

  private constructor(
    base: string,
    inside: string,
    /** The package.json script whose setup every test run here uses; undefined means `test`. */
    readonly testScript: string | undefined,
  ) {
    this.base = base;
    this.top = join(base, "repo");
    this.path = join(this.top, inside);
    this.tmp = join(base, "tmp");
  }

  /** @param top the root of the checkout `repo` is in. */
  static create(repo: string, top = checkoutRoot(repo), testScript?: string): WorkDir {
    const inside = relative(top, repo);
    const w = new WorkDir(mkdtempSync(join(tmpdir(), "mutagate-work-")), inside, testScript);
    w.source = repo;
    if (inside !== "") placeSurroundings(top, inside, w.top);
    cpSync(repo, w.path, { recursive: true, filter: (s) => s === repo || !SKIP.has(basename(s)) });
    linkNodeModules(repo, w.path);
    mkdirSync(w.tmp);
    return w;
  }

  /** Another work directory like this one, with whatever setup made here. */
  copy(): WorkDir {
    const w = WorkDir.create(this.path, this.top, this.testScript);
    w.relatedTests = this.relatedTests;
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

  /**
   * Run `fn`, then undo any file it added, removed or changed outside node_modules, by
   * comparing size and modification time and copying back from the source folder. For code
   * a model wrote (witnesses, kill tests): Phase 4, a witness called the repository's own
   * `ignore` command, which wrote a config file into the work directory. Returns what was
   * undone, as repository paths.
   */
  async guarded<T>(keep: string[], fn: () => Promise<T>): Promise<{ value: T; undone: string[] }> {
    const before = snapshot(this.path);
    const value = await fn();
    const after = snapshot(this.path);
    const undone: string[] = [];
    for (const [rel, sig] of after) {
      if (keep.includes(rel) || before.get(rel) === sig) continue;
      undone.push(rel);
      if (before.has(rel)) cpSync(join(this.source, rel), join(this.path, rel));
      else rmSync(join(this.path, rel), { force: true });
    }
    for (const rel of before.keys())
      if (!after.has(rel) && !keep.includes(rel)) {
        undone.push(rel);
        cpSync(join(this.source, rel), join(this.path, rel));
      }
    return { value, undone: undone.sort() };
  }

  dispose(): void {
    rmSync(this.base, { recursive: true, force: true });
  }
}

/** Bytes in a folder, not following links (node_modules is a link in a work directory). */
export function dirBytes(path: string): number {
  let total = 0;
  const stack = [path];
  while (stack.length > 0) {
    const dir = stack.pop() as string;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (e.isFile()) total += lstatSync(full).size;
    }
  }
  return total;
}

/**
 * How many copies of a work directory fit: each parallel worker needs one, and a large
 * repository copied four times can fill the disk (Phase 4: one real repository did).
 * Copies may use at most half of the free space.
 */
export function copiesThatFit(bytesPerCopy: number, freeBytes: number, wanted: number): number {
  if (bytesPerCopy <= 0) return wanted;
  return Math.max(0, Math.min(wanted, Math.floor(freeBytes / 2 / bytesPerCopy)));
}

/** Size and modification time of every file, by "/" path, skipping node_modules and .git. */
function snapshot(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const stack = [""];
  while (stack.length > 0) {
    const dir = stack.pop() as string;
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) stack.push(rel);
      else if (e.isFile()) {
        const st = lstatSync(join(root, rel));
        out.set(rel, `${String(st.size)}:${String(st.mtimeMs)}`);
      }
    }
  }
  return out;
}
