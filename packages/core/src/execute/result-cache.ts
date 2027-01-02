/**
 * Result cache across pushes (plan Phase 5b D, ADR 0008).
 *
 * A mutant's outcome is reused only while everything that could change it is byte-identical:
 * - the environment: Mutagate's version, the runner, Node's major version, the run options,
 *   every file that is not JavaScript or TypeScript code (lockfiles, package.json, snapshots,
 *   JSON fixtures; prose such as Markdown is left out) and every runner or build config;
 *   when Mutagate runs in one package of a monorepo, also every file outside that package,
 *   because the package's tests can load them;
 * - the mutated file and the mutant itself;
 * - for a Killed mutant: the code its file imports and the code its killing test files
 *   import, followed through relative imports;
 * - for every other outcome: all code in the repository, because a new or changed test
 *   anywhere may now reach the mutant (StrykerJS's incremental mode makes the same call).
 * When an import cannot be followed (a path alias, a workspace package, a missing file) the
 * entry falls back to all code. Entries are checked on read, so a stale entry is never used,
 * only re-run.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { z } from "zod";
import type { Mutant } from "../mutants/types.js";
import type { MutantResult, MutantStatus } from "./executor.js";
import { CODE, ImportGraph } from "./imports.js";
import { checkoutRoot } from "./workdir.js";

const CACHE_VERSION = 1;
/** Prose that no test is expected to read; changing it keeps the cache. */
const PROSE = /\.(?:md|mdx|markdown|txt|rst|adoc)$|(?:^|\/)(?:LICEN[CS]E|NOTICE|AUTHORS)[^/]*$/i;
/** Code files that configure a runner, a bundler or the compiler: part of the environment. */
const CONFIG =
  /(?:^|\/)[^/]*(?:\.config|rc)\.[cm]?[jt]s$|(?:^|\/)(?:jest|vitest)\.[^/]*\.[cm]?[jt]s$/;
/** Statuses worth keeping: every other one says something about this run, not the code. */
const KEEP = new Set<MutantStatus>(["Killed", "Survived", "NoCoverage", "Timeout"]);

const sha = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex");

const EntrySchema = z
  .object({
    v: z.literal(CACHE_VERSION),
    status: z.enum(["Killed", "Survived", "NoCoverage", "Timeout"]),
    killedBy: z.array(z.string()).optional(),
    detail: z.string().optional(),
    /** Repository path to content hash, for every file this entry depends on. */
    deps: z.record(z.string(), z.string()),
    /** Hash of all code in the repository, when the entry depends on all of it. */
    allCode: z.string().optional(),
  })
  .strict();
type Entry = z.infer<typeof EntrySchema>;

export type CacheStats = { hits: number; stored: number };

export class ResultCache {
  private readonly files: string[];
  /** Files of the same checkout outside `root`, as "../" paths. */
  private readonly outside: string[];
  private readonly hashes = new Map<string, string | null>();
  private readonly imports: ImportGraph;
  private envHash: string | undefined;
  private allCodeHash: string | undefined;
  readonly stats: CacheStats = { hits: 0, stored: 0 };

  /**
   * @param root the repository, unchanged (never a work directory with a mutant in it)
   * @param dir where entries live, one JSON file per key
   * @param env everything about the run that is not a file: version, runner, options
   */
  constructor(
    private readonly root: string,
    private readonly dir: string,
    private readonly env: Record<string, unknown>,
  ) {
    this.files = listFiles(root);
    this.imports = new ImportGraph(root);
    const top = checkoutRoot(root);
    this.outside =
      top === root
        ? []
        : listFiles(top)
            .map((f) => relative(root, join(top, f)).split(sep).join("/"))
            .filter((f) => f.startsWith("../") && !PROSE.test(f));
  }

  /** The cached result for a mutant, or null when there is none or it no longer holds. */
  get(m: Mutant, mutatedSource: string, unreliable: ReadonlySet<string>): MutantResult | null {
    let e: Entry;
    try {
      e = EntrySchema.parse(
        JSON.parse(readFileSync(join(this.dir, `${this.key(m, mutatedSource)}.json`), "utf8")),
      );
    } catch {
      return null; // missing, damaged or from another version: run it again
    }
    const holds =
      Object.entries(e.deps).every(([p, h]) => this.hash(p) === h) &&
      (e.allCode === undefined || e.allCode === this.allCode()) &&
      // A test that is flaky or fails anyway now was a real failure then: its kill no longer counts.
      !(e.killedBy ?? []).some((t) => unreliable.has(t));
    if (!holds) return null;
    this.stats.hits++;
    const r: MutantResult = { mutant: m, status: e.status, durationMs: 0, cached: true };
    if (e.killedBy) r.killedBy = e.killedBy;
    if (e.detail) r.detail = e.detail;
    return r;
  }

  /** Store a fresh result. Results that describe this run rather than the code are skipped. */
  set(r: MutantResult, mutatedSource: string): void {
    if (r.cached || !KEEP.has(r.status)) return;
    const entry: Entry = { v: CACHE_VERSION, status: r.status as Entry["status"], deps: {} };
    if (r.killedBy) entry.killedBy = r.killedBy;
    if (r.detail) entry.detail = r.detail;
    const killers = [...new Set((r.killedBy ?? []).map((t) => t.split(" > ")[0] ?? t))];
    const closure =
      r.status === "Killed" ? this.imports.closure([r.mutant.file, ...killers]) : null;
    if (closure) {
      for (const p of closure) {
        const h = this.hash(p);
        if (h === null) return; // a file vanished mid-run: do not guess
        entry.deps[p] = h;
      }
    } else {
      entry.allCode = this.allCode(); // the mutated file's own hash is already in the key
    }
    mkdirSync(this.dir, { recursive: true });
    const name = join(this.dir, `${this.key(r.mutant, mutatedSource)}.json`);
    const tmp = `${name}.${String(process.pid)}.tmp`;
    writeFileSync(tmp, JSON.stringify(entry));
    renameSync(tmp, name); // never half a file, even when the run is killed
    this.stats.stored++;
  }

  private key(m: Mutant, mutatedSource: string): string {
    return sha(
      JSON.stringify({
        v: CACHE_VERSION,
        env: this.environment(),
        file: m.file,
        source: this.hash(m.file),
        mutated: sha(mutatedSource),
        mutator: m.mutatorName,
      }),
    );
  }

  /** Hash of the run options and of every non-code, non-prose file plus every config file. */
  private environment(): string {
    if (this.envHash === undefined) {
      const files = this.files.filter((f) => !PROSE.test(f) && (!CODE.test(f) || CONFIG.test(f)));
      this.envHash = sha(
        JSON.stringify({
          env: this.env,
          node: process.versions.node.split(".")[0],
          files: [...files, ...this.outside].map((f) => [f, this.hash(f)]),
        }),
      );
    }
    return this.envHash;
  }

  private allCode(): string {
    this.allCodeHash ??= sha(
      JSON.stringify(this.files.filter((f) => CODE.test(f)).map((f) => [f, this.hash(f)])),
    );
    return this.allCodeHash;
  }

  /** Content hash of a repository file, or null when it is missing or not a file. */
  private hash(path: string): string | null {
    let h = this.hashes.get(path);
    if (h === undefined) {
      try {
        h = sha(readFileSync(join(this.root, path)));
      } catch {
        h = null;
      }
      this.hashes.set(path, h);
    }
    return h;
  }
}

/**
 * Tracked and untracked, not ignored, files, without Mutagate's own folder and without
 * node_modules: installed packages are covered by the lockfile, and test runners write caches
 * there on every run (Vitest's node_modules/.vite), which git lists when node_modules is not
 * ignored or is a Windows junction.
 */
function listFiles(root: string): string[] {
  const out = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    },
  );
  return [
    ...new Set(
      out
        .split("\0")
        .filter((f) => f && !f.startsWith(".mutagate/") && !/(?:^|\/)node_modules(?:\/|$)/.test(f)),
    ),
  ].sort();
}
