/**
 * Validator step 5 (plan section 6.4): does a mutant still type-check?
 *
 * Runs in-process with Mutagate's own TypeScript 6, whose compiler API is stable
 * (TypeScript 7's npm package exposes only `unstable/*` entry points; ADR 0004). The
 * repository's root tsconfig.json sets the options and files. A mutant is a compile error
 * only if it adds a diagnostic the unmutated file did not already have, so a repository
 * with existing type errors does not turn every mutant into a compile error.
 */
import { resolve, sep } from "node:path";
import ts from "typescript";

const TS_FILE = /\.[cm]?tsx?$/;
const DECLARATION = /\.d\.[cm]?ts$/;

type Counts = Map<string, number>;

function slash(p: string): string {
  return p.split(sep).join("/");
}

function flatten(m: string | ts.DiagnosticMessageChain): string {
  return ts.flattenDiagnosticMessageText(m, "\n");
}

export class TypeChecker {
  private readonly baseline = new Map<string, Counts>();

  private constructor(
    private readonly root: string,
    private readonly rootNames: string[],
    private readonly options: ts.CompilerOptions,
    private readonly host: ts.CompilerHost,
    private readonly program: ts.Program,
  ) {}

  /** A checker for `root`, or the reason none is possible. */
  static create(root: string): TypeChecker | { off: string } {
    // TypeScript works on "/" paths; a Windows "\\" path trips its internal path checks.
    const configPath = slash(resolve(root, "tsconfig.json"));
    if (!ts.sys.fileExists(configPath)) return { off: "no tsconfig.json at the repository root" };
    const read = ts.readConfigFile(configPath, (p) => ts.sys.readFile(p));
    if (read.error)
      return { off: `tsconfig.json could not be read: ${flatten(read.error.messageText)}` };
    const parsed = ts.parseJsonConfigFileContent(
      read.config,
      ts.sys,
      slash(root),
      undefined,
      configPath,
    );
    if (parsed.fileNames.length === 0)
      return {
        off: "tsconfig.json includes no files (a solution-style config is not supported yet)",
      };
    const options: ts.CompilerOptions = { ...parsed.options, noEmit: true, incremental: false };
    const host = ts.createCompilerHost(options, true);
    const program = ts.createProgram({ rootNames: parsed.fileNames, options, host });
    return new TypeChecker(root, parsed.fileNames, options, host, program);
  }

  private abs(file: string): string {
    return slash(resolve(this.root, file));
  }

  /** Whether `file` (repository-relative) is a TypeScript file in the program. */
  covers(file: string): boolean {
    if (!TS_FILE.test(file) || DECLARATION.test(file)) return false;
    return this.program.getSourceFile(this.abs(file)) !== undefined;
  }

  private counts(program: ts.Program, abs: string): Counts {
    const sf = program.getSourceFile(abs);
    const out: Counts = new Map();
    if (!sf) return out;
    for (const d of [
      ...program.getSyntacticDiagnostics(sf),
      ...program.getSemanticDiagnostics(sf),
    ]) {
      const key = `TS${String(d.code)}: ${flatten(d.messageText)}`;
      out.set(key, (out.get(key) ?? 0) + 1);
    }
    return out;
  }

  /**
   * The first diagnostic the mutated code adds to `file`, or null when it adds none.
   * Only `file` itself is checked: an edit that breaks a caller in another file passes.
   */
  check(file: string, code: string): string | null {
    const abs = this.abs(file);
    let before = this.baseline.get(abs);
    if (!before) {
      before = this.counts(this.program, abs);
      this.baseline.set(abs, before);
    }
    const base = this.host;
    const host: ts.CompilerHost = {
      ...base,
      getSourceFile: (name, lang, onError, fresh) =>
        slash(name) === abs
          ? ts.createSourceFile(name, code, lang, true)
          : base.getSourceFile(name, lang, onError, fresh),
      readFile: (name) => (slash(name) === abs ? code : base.readFile(name)),
    };
    const mutated = ts.createProgram({
      rootNames: this.rootNames,
      options: this.options,
      host,
      oldProgram: this.program,
    });
    for (const [key, n] of this.counts(mutated, abs)) {
      if (n > (before.get(key) ?? 0)) return key;
    }
    return null;
  }
}
