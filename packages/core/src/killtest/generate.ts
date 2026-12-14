/**
 * Stage 8 inputs and outputs (plan 6.7, prompt 7.2): where a new test goes, how it imports
 * the code under test, the prompt, and the parsed reply. The repository's own tests set
 * the conventions: an existing test that imports the file decides the folder, the suffix
 * and the import specifier. Model output is only ever test code inside a new file whose
 * folder Mutagate chose; the file name is checked before use.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, posix, relative } from "node:path";
import { parse } from "@babel/parser";
import type { Node } from "@babel/types";
import { z } from "zod";
import { TEST_FILE_NAME } from "../detect/uncollected.js";
import { applyMutant, type Mutant } from "../mutants/types.js";
import { plugins, type Target } from "../target/targeter.js";
import { promptUrl } from "../prompts.js";

export const KILLTEST_PROMPT_VERSION = "killtest-v1";
const PROMPT_FILE = promptUrl(KILLTEST_PROMPT_VERSION);

export type TestPlan = {
  framework: "vitest" | "jest";
  /** Repository-relative folder of the new test file. */
  dir: string;
  /** e.g. ".test.ts". */
  suffix: string;
  /** How the test imports the code under test, relative to `dir`. */
  specifier: string;
  importLine: string;
  exports: string[];
  example?: { path: string; code: string };
};

const noExt = (p: string): string => p.replace(/\.[cm]?[jt]sx?$/, "");
const toPosix = (p: string): string => p.split("\\").join("/");

function importSpecifiers(code: string, path: string): string[] {
  try {
    const ast = parse(code, { sourceType: "unambiguous", plugins: plugins(path) });
    const out: string[] = [];
    for (const s of ast.program.body as Node[]) {
      if (s.type === "ImportDeclaration") out.push(s.source.value);
      if (s.type === "VariableDeclaration")
        for (const d of s.declarations) {
          const init = d.init;
          if (
            init?.type === "CallExpression" &&
            init.callee.type === "Identifier" &&
            init.callee.name === "require" &&
            init.arguments[0]?.type === "StringLiteral"
          )
            out.push(init.arguments[0].value);
        }
    }
    return out;
  } catch {
    return [];
  }
}

/** Test files near the source, nearest first: the killers, the source folder, test folders. */
function candidateTests(root: string, source: string, killers: string[]): string[] {
  const out = new Set<string>(killers);
  // Beside the source, then test folders at every level up to the root: a package's own
  // test/ folder in a monorepo (packages/cli/test for packages/cli/src/cli.ts) included.
  const dirs = [dirname(source), join(dirname(source), "__tests__")];
  for (let d = dirname(source); ; d = dirname(d)) {
    const at = d === "." ? "" : d;
    for (const name of ["test", "tests", "__tests__"]) dirs.push(at ? join(at, name) : name);
    if (d === "." || d === "/" || dirname(d) === d) break;
  }
  const visit = (dir: string, depth: number): void => {
    const abs = join(root, dir);
    if (!existsSync(abs) || !statSync(abs).isDirectory()) return;
    for (const name of readdirSync(abs).sort()) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      const rel = toPosix(join(dir, name));
      if (TEST_FILE_NAME.test(rel)) out.add(rel);
      else if (depth > 0 && statSync(join(root, rel)).isDirectory()) visit(rel, depth - 1);
    }
  };
  for (const d of dirs) visit(d, d === dirname(source) ? 0 : 2);
  return [...out];
}

export function planTest(
  root: string,
  target: Target,
  framework: "vitest" | "jest",
  exports: string[],
  killers: string[] = [],
): TestPlan {
  const source = target.path;
  for (const t of candidateTests(root, source, killers)) {
    let code: string;
    try {
      code = readFileSync(join(root, t), "utf8");
    } catch {
      continue;
    }
    const spec = importSpecifiers(code, t).find(
      (s) => s.startsWith(".") && noExt(toPosix(posix.join(posix.dirname(t), s))) === noExt(source),
    );
    if (spec === undefined) continue;
    const suffix = /(\.(?:test|spec)\.[cm]?[jt]sx?)$/.exec(t)?.[1] ?? `.test${extname(t)}`;
    return {
      framework,
      dir: posix.dirname(t),
      suffix,
      specifier: spec,
      importLine: importLine(
        target,
        exports,
        spec,
        /\brequire\(/.test(code) && !/^\s*import\s/m.test(code),
      ),
      exports,
      example: { path: t, code: code.split("\n").slice(0, 80).join("\n") },
    };
  }
  // No test imports this file directly, but nearby tests exist, for instance tests that import
  // a barrel (index) file: the new test goes beside the nearest of them, killers first, and
  // imports the source by a relative path in their style. Beside the source the runner may
  // never look (Mutagate's own packages/*/test layout, research log Q16).
  for (const t of candidateTests(root, source, killers)) {
    let code: string;
    try {
      code = readFileSync(join(root, t), "utf8");
    } catch {
      continue;
    }
    const local = importSpecifiers(code, t).filter((x) => x.startsWith("."));
    if (local.length === 0) continue;
    const withExt = local.some((x) => /\.[cm]?[jt]sx?$/.test(x));
    let spec = posix.relative(posix.dirname(t), toPosix(source));
    spec = withExt ? spec.replace(/\.([cm]?)tsx?$/, ".$1js") : spec.replace(/\.[cm]?[jt]sx?$/, "");
    if (!spec.startsWith(".")) spec = `./${spec}`;
    const suffix = /(\.(?:test|spec)\.[cm]?[jt]sx?)$/.exec(t)?.[1] ?? `.test${extname(t)}`;
    return {
      framework,
      dir: posix.dirname(t),
      suffix,
      specifier: spec,
      importLine: importLine(
        target,
        exports,
        spec,
        /\brequire\(/.test(code) && !/^\s*import\s/m.test(code),
      ),
      exports,
      example: { path: t, code: code.split("\n").slice(0, 80).join("\n") },
    };
  }
  // No test nearby at all: put the new test beside the source, ESM or CommonJS like it.
  const pkgType = (() => {
    try {
      const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { type?: string };
      return pkg.type ?? "commonjs";
    } catch {
      return "commonjs";
    }
  })();
  const ext = extname(source);
  const esm = target.ast.program.sourceType === "module";
  const file = basename(source);
  const spec =
    pkgType === "module" || /\.m[jt]s$/.test(ext)
      ? `./${file.replace(/\.([cm]?)tsx?$/, ".$1js")}`
      : `./${noExt(file)}`;
  return {
    framework,
    dir: toPosix(dirname(source)),
    suffix: `.test${ext}`,
    specifier: spec,
    importLine: importLine(target, exports, spec, !esm),
    exports,
  };
}

function importLine(_t: Target, exports: string[], spec: string, cjs: boolean): string {
  const named = exports.filter((e) => e !== "default");
  const def = exports.includes("default") ? "subject" : null;
  if (cjs) {
    if (def && named.length === 0) return `const subject = require(${JSON.stringify(spec)});`;
    return `const { ${named.join(", ")} } = require(${JSON.stringify(spec)});`;
  }
  const parts = [def, named.length ? `{ ${named.join(", ")} }` : null].filter(Boolean).join(", ");
  return `import ${parts} from ${JSON.stringify(spec)};`;
}

function template(): { system: string; user: string } {
  const text = readFileSync(PROMPT_FILE, "utf8");
  const m = /^=== system ===\n([\s\S]*?)\n=== user ===\n([\s\S]*)$/.exec(text);
  if (!m?.[1] || !m[2]) throw new Error(`prompt file ${PROMPT_FILE.pathname} is malformed`);
  return { system: m[1].trim(), user: m[2].trim() };
}

/** Both sides of the lines a mutant changes, as a small diff. */
export function mutantDiff(code: string, m: Mutant): string {
  const before = code.split("\n");
  const after = applyMutant(code, m).split("\n");
  const first = m.location.start.line;
  const lastBefore = m.location.end.line;
  const lastAfter = lastBefore + (after.length - before.length);
  return [
    `@@ line ${String(first)} @@`,
    ...before.slice(first - 1, lastBefore).map((l) => `- ${l}`),
    ...after.slice(first - 1, lastAfter).map((l) => `+ ${l}`),
  ].join("\n");
}

export function renderKillTestPrompt(
  target: Target,
  m: Mutant,
  plan: TestPlan,
  retry?: { reason: string; output: string },
): { system: string; user: string } {
  const t = template();
  const lines = target.code.split("\n");
  const near = Math.max(1, m.location.start.line - 100);
  const shown =
    lines.length <= 200
      ? lines.map((l, i) => [i + 1, l] as const)
      : lines.slice(near - 1, near + 199).map((l, i) => [near + i, l] as const);
  const width = String(shown.at(-1)?.[0] ?? 1).length;
  const vars: Record<string, string> = {
    framework: plan.framework === "vitest" ? "Vitest" : "Jest",
    test_dir: plan.dir,
    test_suffix: plan.suffix,
    import_line: plan.importLine,
    example: plan.example
      ? `// ${plan.example.path}\n${plan.example.code}`
      : "(none: this file has no tests yet)",
    source_path: target.path,
    numbered_source: shown.map(([n, l]) => `${String(n).padStart(width)} | ${l}`).join("\n"),
    mutant_diff: mutantDiff(target.code, m),
    exports: plan.exports.join(", "),
    retry: retry
      ? `\nYOUR PREVIOUS TEST WAS REJECTED: ${retry.reason}.\nRunner output:\n${retry.output.slice(0, 3000)}\nWrite a corrected test.`
      : "",
  };
  return {
    system: t.system,
    user: t.user.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? ""),
  };
}

export const KILLTEST_SCHEMA = {
  type: "object",
  properties: {
    fileName: { type: "string" },
    code: { type: "string" },
    pins: { type: "string" },
  },
  required: ["fileName", "code", "pins"],
  additionalProperties: false,
} as const;

const Reply = z
  .object({
    fileName: z.string().min(1).max(120),
    code: z.string().min(1).max(20_000),
    pins: z.string().min(1).max(300),
  })
  .strict();

export type ParsedTest = { file: string; code: string; pins: string };
export type ParseFailure = "malformed-reply" | "bad-file-name" | "edits-existing-file";

/**
 * The reply as a new test file in `plan.dir`. The folder is Mutagate's choice, so the model's
 * file name is only a hint: any folder in it is dropped, other characters are replaced, and
 * the repository's test suffix is enforced. A kill test only ever adds a file: a name that
 * already exists (as given, or in the chosen folder) is rejected.
 */
export function safeTestName(requested: string, suffix: string): string {
  const base = basename(requested.trim().replace(/\\/g, "/")).replace(/[^A-Za-z0-9_.-]+/g, "-");
  const stem = base
    .replace(/\.(?:test|spec)\.[cm]?[jt]sx?$/, "")
    .replace(/\.[cm]?[jt]sx?$/, "")
    .replace(/^[-.]+|[-.]+$/g, "");
  return `${stem || "mutagate"}${suffix}`;
}

export function parseKillTest(
  text: string,
  plan: TestPlan,
  root: string,
): ParsedTest | ParseFailure {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return "malformed-reply";
  }
  const r = Reply.safeParse(json);
  if (!r.success) return "malformed-reply";
  const requested = r.data.fileName.trim();
  const file = toPosix(posix.join(plan.dir, safeTestName(requested, plan.suffix)));
  const asGiven = toPosix(posix.normalize(requested.replace(/\\/g, "/")));
  if (
    existsSync(join(root, file)) ||
    (!asGiven.startsWith("../") && asGiven !== ".." && existsSync(join(root, asGiven))) ||
    existsSync(join(root, plan.dir, basename(asGiven)))
  )
    return "edits-existing-file";
  if (relative(root, join(root, file)).startsWith("..")) return "bad-file-name";
  return { file, code: r.data.code, pins: r.data.pins.trim() };
}
