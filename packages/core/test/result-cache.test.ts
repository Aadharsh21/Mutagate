import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MutantResult } from "../src/execute/executor.js";
import { DYNAMIC, specifiers } from "../src/execute/imports.js";
import { ResultCache } from "../src/execute/result-cache.js";
import { applyMutant, type Mutant } from "../src/mutants/types.js";
import { GIT_ENV } from "./helpers/fixture-repo.js";

let root: string;
let dir: string;
const write = (path: string, text: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const CART =
  "import { log } from './util.js';\nexport const over = (t: number, l: number) => t > l;\n";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mutagate-rc-"));
  dir = join(root, ".mutagate", "cache", "results");
  execFileSync("git", ["init", "-q"], { cwd: root, env: GIT_ENV });
  write("package.json", '{"name":"fx"}');
  write("package-lock.json", '{"lockfileVersion":3}');
  write("README.md", "# fx\n");
  write("src/util.ts", "export const log = () => undefined;\n");
  write("src/cart.ts", CART);
  write("src/other.ts", "export const two = 2;\n");
  write(
    "test/cart.test.ts",
    "import { over } from '../src/cart.js';\ntest('x', () => over(2, 1));\n",
  );
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const mutant: Mutant = {
  id: "m1",
  file: "src/cart.ts",
  start: CART.indexOf(">"),
  end: CART.indexOf(">") + 1,
  location: { start: { line: 2, column: 0 }, end: { line: 2, column: 1 } },
  original: ">",
  replacement: ">=",
  source: "rule",
  mutatorName: "EqualityOperator",
};
const ENV = { version: "0.0.0-test", runner: "vitest" };
const fresh = (env: Record<string, unknown> = ENV): ResultCache => new ResultCache(root, dir, env);
const killed: MutantResult = {
  mutant,
  status: "Killed",
  killedBy: ["test/cart.test.ts > x"],
  durationMs: 900,
};
const survived: MutantResult = { mutant, status: "Survived", durationMs: 900 };
const NONE = new Set<string>();
const store = (r: MutantResult): void => {
  fresh().set(r, applyMutant(CART, mutant));
};
const lookup = (flaky: ReadonlySet<string> = NONE, env = ENV) =>
  fresh(env).get(mutant, applyMutant(CART, mutant), flaky);

describe("ResultCache", () => {
  it("returns a stored result, marked as cached, with no run time", () => {
    store(killed);
    expect(lookup()).toEqual({ ...killed, durationMs: 0, cached: true });
  });

  it("keeps a result's detail, and counts hits", () => {
    store({ ...survived, detail: "only flaky tests failed" });
    const c = fresh();
    expect(c.get(mutant, applyMutant(CART, mutant), NONE)?.detail).toBe("only flaky tests failed");
    expect(c.stats).toEqual({ hits: 1, stored: 0 });
  });

  it("depends on all code when a killing test file cannot be read", () => {
    store({ ...killed, killedBy: ["test/gone.test.ts > x"] });
    expect(lookup()?.status).toBe("Killed");
    write("src/other.ts", "export const two = 3;\n");
    expect(lookup()).toBeNull();
  });

  it("misses when a file the mutated file imports changed", () => {
    store(killed);
    write("src/util.ts", "export const log = () => 1;\n");
    expect(lookup()).toBeNull();
  });

  it("misses when the killing test file changed", () => {
    store(killed);
    write(
      "test/cart.test.ts",
      "import { over } from '../src/cart.js';\ntest('x', () => over(1, 1));\n",
    );
    expect(lookup()).toBeNull();
  });

  it("keeps a kill when unrelated code or prose changes, but not a survivor", () => {
    store(killed);
    write("src/other.ts", "export const two = 3;\n");
    write("README.md", "# changed\n");
    expect(lookup()?.status).toBe("Killed");
    store(survived);
    expect(lookup()?.status).toBe("Survived");
    write(
      "test/new.test.ts",
      "import { over } from '../src/cart.js';\ntest('y', () => over(1, 1));\n",
    );
    expect(lookup()).toBeNull(); // a new test anywhere may now catch the survivor
  });

  it("keeps a survivor when only prose changes", () => {
    store(survived);
    write("README.md", "# changed\n");
    write("docs/notes.txt", "notes\n");
    expect(lookup()?.status).toBe("Survived");
  });

  it("misses when the environment changes: lockfile, runner config or run options", () => {
    store(killed);
    write("package-lock.json", '{"lockfileVersion":3,"x":1}');
    expect(lookup()).toBeNull();
    store(killed);
    write("vitest.config.ts", "export default {};\n");
    expect(lookup()).toBeNull();
    store(killed);
    expect(lookup(NONE, { ...ENV, version: "0.0.1" })).toBeNull();
  });

  it("ignores files under node_modules, even when git lists them (a Windows junction)", () => {
    // Vitest rewrites node_modules/.vite/vitest/results.json on every run; on Windows the
    // fixture's node_modules junction made git list it, so no run ever hit (seen on #23).
    write("node_modules/.vite/vitest/results.json", '{"run":1}');
    write("packages/a/node_modules/dep/index.js", "module.exports = 1;\n");
    store(killed);
    write("node_modules/.vite/vitest/results.json", '{"run":2}');
    write("packages/a/node_modules/dep/index.js", "module.exports = 2;\n");
    expect(lookup()?.status).toBe("Killed");
  });

  it("misses when the mutated file itself changed elsewhere", () => {
    store(killed);
    write("src/cart.ts", `${CART}// edited\n`);
    expect(lookup()).toBeNull();
  });

  it("does not count a kill by a test that is flaky now", () => {
    store(killed);
    expect(lookup(new Set(["test/cart.test.ts > x"]))).toBeNull();
  });

  it("falls back to all code when an import cannot be followed", () => {
    write("src/cart.ts", CART.replace("./util.js", "@/util"));
    const m = { ...mutant };
    const code = CART.replace("./util.js", "@/util");
    m.start = code.indexOf(">");
    m.end = m.start + 1;
    const r = { ...killed, mutant: m };
    fresh().set(r, applyMutant(code, m));
    expect(fresh().get(m, applyMutant(code, m), NONE)?.status).toBe("Killed");
    write("src/other.ts", "export const two = 3;\n");
    expect(fresh().get(m, applyMutant(code, m), NONE)).toBeNull();
  });

  it("falls back to all code for an import whose name is computed at run time", () => {
    const code = `const load = (n: string) => import(\`./\${n}.js\`);\n${CART}`;
    write("src/cart.ts", code);
    const m = {
      ...mutant,
      start: code.indexOf(" > "),
      end: code.indexOf(" > ") + 3,
      original: " > ",
      replacement: " >= ",
    };
    fresh().set({ ...killed, mutant: m }, applyMutant(code, m));
    expect(fresh().get(m, applyMutant(code, m), NONE)?.status).toBe("Killed");
    write("src/other.ts", "export const two = 3;\n");
    expect(fresh().get(m, applyMutant(code, m), NONE)).toBeNull();
  });

  it("follows installed packages through the lockfile, not workspace packages", () => {
    write("node_modules/dep/index.js", "module.exports = 1;\n");
    write("packages/ws/index.ts", "export const w = 1;\n");
    mkdirSync(join(root, "node_modules", "@fx"), { recursive: true });
    symlinkSync(join(root, "packages", "ws"), join(root, "node_modules", "@fx", "ws"), "junction");
    write(".gitignore", "node_modules/\n");
    const withDep = `import d from 'dep';\n${CART}`;
    write("src/cart.ts", withDep);
    const m = { ...mutant, start: withDep.indexOf(">"), end: withDep.indexOf(">") + 1 };
    fresh().set({ ...killed, mutant: m }, applyMutant(withDep, m));
    write("src/other.ts", "export const two = 3;\n");
    expect(fresh().get(m, applyMutant(withDep, m), NONE)?.status).toBe("Killed");

    const withWs = `import { w } from '@fx/ws';\n${CART}`;
    write("src/cart.ts", withWs);
    const n = { ...mutant, start: withWs.indexOf(">"), end: withWs.indexOf(">") + 1 };
    fresh().set({ ...killed, mutant: n }, applyMutant(withWs, n));
    write("packages/ws/index.ts", "export const w = 2;\n");
    expect(fresh().get(n, applyMutant(withWs, n), NONE)).toBeNull();
  });

  it("stores no result that describes the run instead of the code", () => {
    const c = fresh();
    for (const status of ["RuntimeError", "Ignored", "CompileError", "Pending"] as const)
      c.set({ mutant, status, durationMs: 1 }, applyMutant(CART, mutant));
    c.set({ ...killed, cached: true }, applyMutant(CART, mutant)); // already stored once
    expect(c.stats.stored).toBe(0);
    expect(lookup()).toBeNull();
  });

  it("misses for another edit and survives a damaged entry", () => {
    store(killed);
    const other = { ...mutant, replacement: "<" };
    expect(fresh().get(other, applyMutant(CART, other), NONE)).toBeNull();
    for (const name of readdirSync(dir)) writeFileSync(join(dir, name), "{not json");
    expect(lookup()).toBeNull();
    for (const bad of [
      { v: 1, status: "Killed", killedBy: "test/cart.test.ts > x", deps: {} },
      { v: 1, status: "RuntimeError", deps: {} },
      { v: 2, status: "Killed", deps: {} },
      { v: 1, status: "Killed", deps: { "src/cart.ts": 5 } },
    ]) {
      for (const name of readdirSync(dir)) writeFileSync(join(dir, name), JSON.stringify(bad));
      expect(lookup()).toBeNull();
    }
  });
});

describe("specifiers", () => {
  it("reads imports, re-exports, require, import() and mock calls from the syntax tree", () => {
    const code = [
      "import a from './a';",
      "import type { B } from './b';",
      "export * from './c';",
      "export { d } from './d';",
      "const e = require('./e');",
      "const f = await import('./f');",
      "vi.mock('./g', () => ({}));",
      "jest.requireActual('./h');",
      "const s = 'import x from \"./not\"';",
      "const t = `require('./nope')`;",
    ].join("\n");
    expect(specifiers(code, "x.ts").sort()).toEqual([
      "./a",
      "./b",
      "./c",
      "./d",
      "./e",
      "./f",
      "./g",
      "./h",
    ]);
  });

  it("marks a module name computed at run time", () => {
    expect(specifiers("const m = require(name);\nimport(`./x/${y}`);\n", "x.js")).toEqual([
      DYNAMIC,
    ]);
  });
});

it("in a monorepo package, a change outside the package drops the result, unless it is prose", () => {
  write("packages/a/package.json", '{"name":"a"}');
  write("packages/a/src/cart.ts", CART);
  write("packages/a/test/cart.test.ts", "import { over } from '../src/cart.js';\n");
  write("packages/a/src/util.ts", "export const log = () => undefined;\n");
  const pkg = (): ResultCache => new ResultCache(join(root, "packages/a"), dir, ENV);
  const mutated = applyMutant(CART, mutant);
  pkg().set(killed, mutated);
  write("docs/notes.md", "one\n");
  pkg().set(killed, mutated);
  write("docs/notes.md", "two\n");
  expect(pkg().get(mutant, mutated, NONE)?.status).toBe("Killed");
  write("src/util.ts", "export const log = () => 1;\n");
  expect(pkg().get(mutant, mutated, NONE)).toBeNull();
});
