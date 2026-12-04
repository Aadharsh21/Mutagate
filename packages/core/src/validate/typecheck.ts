/**
 * Validator step 5 (plan section 6.4): does a mutant still type-check?
 *
 * Runs in-process with Mutagate's own TypeScript 6, whose compiler API is stable
 * (TypeScript 7's npm package exposes only `unstable/*` entry points; ADR 0004). The
 * repository's root tsconfig.json sets the options and files. A mutant is a compile error
 * only if it adds a diagnostic the unmutated file did not already have, so a repository
 * with existing type errors does not turn every mutant into a compile error.
 */
import { dirname, resolve, sep } from "node:path";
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

/** One tsconfig with files: its options and the files it includes. */
type Project = { options: ts.CompilerOptions; files: Set<string>; declarations: string[] };

function parseConfig(configPath: string): ts.ParsedCommandLine | string {
  const read = ts.readConfigFile(configPath, (p) => ts.sys.readFile(p));
  if (read.error) return flatten(read.error.messageText);
  return ts.parseJsonConfigFileContent(
    read.config,
    ts.sys,
    slash(dirname(configPath)),
    undefined,
    configPath,
  );
}

/**
 * The root tsconfig and, for a solution-style one (`"files": []` with `references`, as in
 * every Vite template), each referenced tsconfig that includes files. Phase 4: the owner's
 * Keepers repository and Mutagate itself had type checking off for this reason.
 */
function projectsOf(configPath: string, seen = new Set<string>()): Project[] | string {
  if (seen.has(configPath) || seen.size > 20) return [];
  seen.add(configPath);
  const parsed = parseConfig(configPath);
  if (typeof parsed === "string") return parsed;
  const out: Project[] = [];
  if (parsed.fileNames.length > 0)
    out.push({
      options: { ...parsed.options, noEmit: true, incremental: false, composite: false },
      files: new Set(parsed.fileNames.map(slash)),
      // Declaration files keep project-wide globals (global.d.ts, next-env.d.ts) in view.
      declarations: parsed.fileNames.filter((f) => DECLARATION.test(f)),
    });
  for (const ref of parsed.projectReferences ?? []) {
    const path = slash(ts.resolveProjectReferencePath(ref));
    if (!ts.sys.fileExists(path)) continue;
    const sub = projectsOf(path, seen);
    if (typeof sub !== "string") out.push(...sub);
  }
  return out;
}

export class TypeChecker {
  private readonly baseline = new Map<string, Counts>();
  /** One small program per changed file: the file, what it imports, and declaration files. */
  private readonly programs = new Map<string, ts.Program>();
  private readonly hosts = new Map<Project, ts.CompilerHost>();

  private constructor(
    private readonly root: string,
    private readonly projects: Project[],
  ) {}

  /** A checker for `root`, or the reason none is possible. */
  static create(root: string): TypeChecker | { off: string } {
    // TypeScript works on "/" paths; a Windows "\\" path trips its internal path checks.
    const configPath = slash(resolve(root, "tsconfig.json"));
    if (!ts.sys.fileExists(configPath)) return { off: "no tsconfig.json at the repository root" };
    const projects = projectsOf(configPath);
    if (typeof projects === "string")
      return { off: `tsconfig.json could not be read: ${projects}` };
    if (projects.length === 0)
      return { off: "tsconfig.json and the projects it references include no files" };
    return new TypeChecker(root, projects);
  }

  private abs(file: string): string {
    return slash(resolve(this.root, file));
  }

  private projectOf(abs: string): Project | undefined {
    return this.projects.find((p) => p.files.has(abs));
  }

  /** Whether `file` (repository-relative) is a TypeScript file some tsconfig includes. */
  covers(file: string): boolean {
    if (!TS_FILE.test(file) || DECLARATION.test(file)) return false;
    return this.projectOf(this.abs(file)) !== undefined;
  }

  /** A compiler host per project that parses each unchanged file once for the whole run. */
  private hostFor(project: Project): ts.CompilerHost {
    let host = this.hosts.get(project);
    if (!host) {
      const base = ts.createCompilerHost(project.options, true);
      const parsed = new Map<string, ts.SourceFile | undefined>();
      host = {
        ...base,
        getSourceFile: (name, lang, onError, fresh) => {
          const key = slash(name);
          if (!parsed.has(key)) parsed.set(key, base.getSourceFile(name, lang, onError, fresh));
          return parsed.get(key);
        },
      };
      this.hosts.set(project, host);
    }
    return host;
  }

  /**
   * The program for one changed file. Phase 4: building the whole project's program, then a
   * new one for every mutant, took 30 to 180 s on real repositories. Only diagnostics in the
   * file itself are compared, before and after, so its import closure is enough.
   */
  private programFor(abs: string, project: Project): ts.Program {
    let p = this.programs.get(abs);
    if (!p) {
      p = ts.createProgram({
        rootNames: [abs, ...project.declarations],
        options: project.options,
        host: this.hostFor(project),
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
    const project = this.projectOf(abs);
    if (!project) return null;
    const program = this.programFor(abs, project);
    let before = this.baseline.get(abs);
    if (!before) {
      before = this.counts(program, abs);
      this.baseline.set(abs, before);
    }
    const base = this.hostFor(project);
    const host: ts.CompilerHost = {
      ...base,
      getSourceFile: (name, lang, onError, fresh) =>
        slash(name) === abs
          ? ts.createSourceFile(name, code, lang, true)
          : base.getSourceFile(name, lang, onError, fresh),
      readFile: (name) => (slash(name) === abs ? code : base.readFile(name)),
    };
    const mutated = ts.createProgram({
      rootNames: [abs, ...project.declarations],
      options: project.options,
      host,
      oldProgram: program,
    });
    for (const [key, n] of this.counts(mutated, abs)) {
      if (n > (before.get(key) ?? 0)) return key;
    }
    return null;
  }
}
