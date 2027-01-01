import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runTests } from "../src/execute/executor.js";
import { ImportGraph } from "../src/execute/imports.js";
import { testsByImports } from "../src/execute/related.js";
import { WorkDir } from "../src/execute/workdir.js";
import { fixtureRepo } from "./helpers/fixture-repo.js";

let repo: ReturnType<typeof fixtureRepo>;
let work: WorkDir;
const put = (file: string, code: string): void => {
  mkdirSync(dirname(join(work.path, file)), { recursive: true });
  writeFileSync(join(work.path, file), code);
};
const testFile = (imports: string): string =>
  `import { test } from "vitest";\n${imports}\ntest("t", () => {});\n`;

beforeAll(() => {
  repo = fixtureRepo("js-simple");
  work = WorkDir.create(repo.dir);
  put("src/through.js", 'export * from "./cart.js";\n');
  put("src/alone.js", "export const x = 1;\n");
  put("tests/through.test.js", testFile('import "../src/through.js";'));
  put("tests/none.test.js", testFile('import "../src/doc.md";'));
  put("src/doc.md", "# not <<< code\n");
  put("tests/alias.test.js", testFile('import "@/anything";'));
  put("tests/broken.test.js", "this is <<< not JavaScript");
});
afterAll(() => {
  work.dispose();
  repo.dispose();
});

describe("testsByImports", () => {
  it("finds tests through other files, and keeps every test it cannot be sure about", async () => {
    const unsure = ["tests/alias.test.js", "tests/broken.test.js"];
    const found = await testsByImports(work, ["src/cart.js", "src/alone.js"]);
    expect(found?.get("src/cart.js")).toEqual([
      "src/cart.test.js",
      unsure[0],
      unsure[1],
      "tests/through.test.js",
    ]);
    expect(found?.get("src/alone.js")).toEqual(unsure);
  }, 60_000);

  it("says so when a file cannot be parsed, instead of stopping the run", () => {
    expect(new ImportGraph(work.path).closure(["tests/broken.test.js"])).toBeNull();
  });
});

describe("runTests with tests picked by imports", () => {
  const run = (related: string, also?: string[]) =>
    runTests(work, "vitest", 1, { related, bail: false, timeoutMs: 60_000, ...(also && { also }) });

  it("runs only those, adds the ones written since, and starts nothing when there are none", async () => {
    work.relatedTests = new Map([
      ["src/cart.js", ["tests/through.test.js"]],
      ["src/alone.js", []],
    ]);
    try {
      expect((await run("src/cart.js")).outcome.passed).toEqual(["tests/through.test.js > t"]);
      const none = await run("src/alone.js");
      expect(none.outcome).toMatchObject({ reported: true, total: 0 });
      expect(none.run.durationMs).toBe(0);
      put("tests/new.test.js", testFile(""));
      expect((await run("src/alone.js", ["tests/new.test.js"])).outcome.passed).toEqual([
        "tests/new.test.js > t",
      ]);
      const copy = work.copy();
      expect(copy.relatedTests).toBe(work.relatedTests);
      copy.dispose();
    } finally {
      work.relatedTests = undefined;
      rmSync(join(work.path, "tests/new.test.js"), { force: true });
    }
  }, 60_000);
});
