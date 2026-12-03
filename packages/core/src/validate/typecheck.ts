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
  /** One small program per changed file: the file, what it imports, and declaration files. */
  private readonly programs = new Map<string, ts.Program>();
  private readonly inProgram: Set<string>;
  private readonly declarations: string[];

  private constructor(
    private readonly root: string,
    rootNames: string[],
    private readonly options: ts.CompilerOptions,
    private readonly host: ts.CompilerHost,
  ) {
    this.inProgram = new Set(rootNames.map(slash));
    // Declaration files keep project-wide globals (global.d.ts, next-env.d.ts) in view.
    this.declarations = rootNames.filter((f) => DECLARATION.test(f));
  }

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
    // Parse each unchanged file once for the whole run, whichever program asks for it.
    const base = ts.createCompilerHost(options, true);
    const parsedFiles = new Map<string, ts.SourceFile | undefined>();
    const host: ts.CompilerHost = {
      ...base,
      getSourceFile: (name, lang, onError, fresh) => {
        const key = slash(name);
        if (!parsedFiles.has(key))
          parsedFiles.set(key, base.getSourceFile(name, lang, onError, fresh));
        return parsedFiles.get(key);
      },
    };
    return new TypeChecker(root, parsed.fileNames, options, host);
  }

  private abs(file: string): string {
    return slash(resolve(this.root, file));
  }

  /** Whether `file` (repository-relative) is a TypeScript file the tsconfig includes. */
  covers(file: string): boolean {
    if (!TS_FILE.test(file) || DECLARATION.test(file)) return false;
    return this.inProgram.has(this.abs(file));
  }

  /**
   * The program for one changed file. Phase 4: building the whole project's program, then a
   * new one for every mutant, took 30 to 180 s on real repositories. Only diagnostics in the
   * file itself are compared, before and after, so its import closure is enough.
   */
  private programFor(abs: string): ts.Program {
    let p = this.programs.get(abs);
    if (!p) {
      p = ts.createProgram({
        rootNames: [abs, ...this.declarations],
        options: this.options,
        host: this.host,
      });
      this.programs.set(abs, p);
    }
    return p;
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
    const program = this.programFor(abs);
    let before = this.baseline.get(abs);
    if (!before) {
      before = this.counts(program, abs);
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
      rootNames: [abs, ...this.declarations],
      options: this.options,
      host,
      oldProgram: program,
    });
    for (const [key, n] of this.counts(mutated, abs)) {
      if (n > (before.get(key) ?? 0)) return key;
    }
    return null;
  }
}
