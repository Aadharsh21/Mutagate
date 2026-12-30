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
import { parse } from "@babel/parser";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, posix, relative, sep } from "node:path";
import { z } from "zod";
import type { Mutant } from "../mutants/types.js";
import type { MutantResult, MutantStatus } from "./executor.js";
import { checkoutRoot } from "./workdir.js";

const CACHE_VERSION = 1;
const CODE = /\.(?:[cm]?[jt]sx?)$/;
/** Prose that no test is expected to read; changing it keeps the cache. */
const PROSE = /\.(?:md|mdx|markdown|txt|rst|adoc)$|(?:^|\/)(?:LICEN[CS]E|NOTICE|AUTHORS)[^/]*$/i;
/** Code files that configure a runner, a bundler or the compiler: part of the environment. */
const CONFIG =
  /(?:^|\/)[^/]*(?:\.config|rc)\.[cm]?[jt]s$|(?:^|\/)(?:jest|vitest)\.[^/]*\.[cm]?[jt]s$/;
const EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const JS_TO_TS: Record<string, string[]> = {
  ".js": [".ts", ".tsx"],
  ".jsx": [".tsx"],
  ".mjs": [".mts"],
  ".cjs": [".cts"],
};
const BUILTIN = new Set(builtinModules);
/** Stands for an import whose module name is computed at run time, so it cannot be followed. */
export const DYNAMIC = "\0dynamic";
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
  private readonly imports = new Map<string, { deps: string[]; open: boolean }>();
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
    const top = checkoutRoot(root);
    this.outside =
      top === root
        ? []
        : listFiles(top)
            .map((f) => relative(root, join(top, f)).split(sep).join("/"))
            .filter((f) => f.startsWith("../") && !PROSE.test(f));
  }

  /** The cached result for a mutant, or null when there is none or it no longer holds. */
  get(m: Mutant, mutatedSource: string, flaky: ReadonlySet<string>): MutantResult | null {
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
      // A test that is flaky now was a real failure then: its kill no longer counts.
      !(e.killedBy ?? []).some((t) => flaky.has(t));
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
    const closure = r.status === "Killed" ? this.closure([r.mutant.file, ...killers]) : null;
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

  /** Every file the given files import, transitively; null when an import cannot be followed. */
  private closure(start: string[]): string[] | null {
    const seen = new Set<string>();
    const todo = [...start];
    for (let f = todo.pop(); f !== undefined; f = todo.pop()) {
      if (seen.has(f)) continue;
      seen.add(f);
      if (!CODE.test(f)) continue;
      const found = this.importsOf(f);
      if (found.open) return null;
      todo.push(...found.deps);
    }
    return [...seen].sort();
  }

  private importsOf(file: string): { deps: string[]; open: boolean } {
    const known = this.imports.get(file);
    if (known) return known;
    const result = { deps: [] as string[], open: false };
    this.imports.set(file, result);
    let code: string;
    try {
      code = readFileSync(join(this.root, file), "utf8");
    } catch {
      result.open = true;
      return result;
    }
    for (const spec of specifiers(code, file)) {
      const dep = this.resolve(file, spec);
      if (dep === null) {
        result.open = true;
        return result;
      }
      if (dep !== "") result.deps.push(dep);
    }
    return result;
  }

  /**
   * A repository path for an import, "" for one the environment covers (a built-in module or
   * an installed package outside the repository), or null when it cannot be followed.
   */
  private resolve(from: string, spec: string): string | null {
    if (spec === DYNAMIC) return null;
    if (spec.startsWith("node:") || BUILTIN.has(spec)) return "";
    if (spec.startsWith(".")) {
      const base = posix.normalize(posix.join(posix.dirname(from), spec));
      if (base.startsWith("..")) return null;
      const ext = posix.extname(base);
      const tries = [
        base,
        ...EXTENSIONS.map((e) => base + e),
        ...(JS_TO_TS[ext] ?? []).map((e) => base.slice(0, -ext.length) + e),
        ...EXTENSIONS.map((e) => `${base}/index${e}`),
      ];
      return tries.find((t) => this.isFile(t)) ?? null;
    }
    // A package: fine when installed outside the repository's own folders (the lockfile is
    // in the environment); a workspace package or a path alias cannot be followed here.
    const parts = spec.split("/");
    const name = spec.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? spec);
    for (let d = dirname(join(this.root, from)); ; d = dirname(d)) {
      const at = join(d, "node_modules", name);
      if (existsSync(at)) {
        const rel = relative(realpathSync(this.root), realpathSync(at)).split(sep);
        return rel[0] === ".." || rel.includes("node_modules") ? "" : null;
      }
      if (relative(this.root, d) === "" || dirname(d) === d) return null;
    }
  }

  private isFile(path: string): boolean {
    try {
      return statSync(join(this.root, path)).isFile();
    } catch {
      return false;
    }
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

/**
 * Module specifiers a file loads: imports, re-exports, require, import(), and the module
 * names given to vi.mock, jest.mock and their relatives. From the syntax tree, never text.
 */
export function specifiers(code: string, file: string): string[] {
  const plugins: ("typescript" | "jsx" | "decorators-legacy")[] = ["decorators-legacy"];
  if (/\.[cm]?tsx?$/.test(file)) plugins.push("typescript");
  if (!/\.[cm]?ts$/.test(file)) plugins.push("jsx");
  const ast = parse(code, { sourceType: "unambiguous", plugins, errorRecovery: true });
  const out = new Set<string>();
  const walk = (n: unknown): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) {
      for (const c of n) walk(c);
      return;
    }
    const node = n as { type?: string; [k: string]: unknown };
    const src = node.source as { type?: string; value?: unknown } | null | undefined;
    if (
      (node.type === "ImportDeclaration" ||
        node.type === "ExportNamedDeclaration" ||
        node.type === "ExportAllDeclaration") &&
      typeof src?.value === "string"
    )
      out.add(src.value);
    if (node.type === "ImportExpression") {
      // Babel 8 parses import() as its own node (createImportExpressions).
      out.add(src?.type === "StringLiteral" && typeof src.value === "string" ? src.value : DYNAMIC);
    }
    if (node.type === "CallExpression") {
      const callee = node.callee as { type?: string; name?: string; property?: { name?: string } };
      const arg = (node.arguments as { type?: string; value?: unknown }[])[0];
      const loads =
        callee.type === "Import" ||
        callee.name === "require" ||
        (callee.type === "MemberExpression" &&
          /^(?:mock|doMock|unmock|requireActual|importActual|importMock|requireMock|resolve)$/.test(
            callee.property?.name ?? "",
          ));
      if (loads && arg?.type === "StringLiteral" && typeof arg.value === "string")
        out.add(arg.value);
      else if (loads && (callee.type === "Import" || callee.name === "require")) out.add(DYNAMIC);
    }
    for (const [k, v] of Object.entries(node))
      if (k !== "loc" && k !== "start" && k !== "end" && typeof v === "object") walk(v);
  };
  walk(ast.program);
  return [...out];
}
