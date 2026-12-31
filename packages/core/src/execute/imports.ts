/**
 * What a file imports, followed through relative imports from the syntax tree. Used to know which
 * results a change can touch (result-cache.ts) and, when Vitest cannot say, which tests reach a
 * file (related.ts). An import that cannot be followed is reported as such, never guessed.
 */
import { parse } from "@babel/parser";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, posix, relative, sep } from "node:path";

export const CODE = /\.(?:[cm]?[jt]sx?)$/;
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

export class ImportGraph {
  private readonly imports = new Map<string, { deps: string[]; open: boolean }>();

  constructor(private readonly root: string) {}

  /** Every file the given files import, transitively; null when an import cannot be followed. */
  closure(start: string[]): string[] | null {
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
    let specs: string[];
    try {
      specs = specifiers(code, file);
    } catch {
      result.open = true; // not JavaScript the parser can read
      return result;
    }
    for (const spec of specs) {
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
