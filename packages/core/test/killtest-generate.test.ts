import { uniqueName } from "../src/killtest/loop.js";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  mutantDiff,
  parseKillTest,
  planTest,
  renderKillTestPrompt,
} from "../src/killtest/generate.js";
import { mutantId, type Mutant } from "../src/mutants/types.js";
import { positionOf } from "../src/mutants/rule.js";
import { isFileSkip, targetFile, type Target } from "../src/target/targeter.js";
import { fixtureRepo } from "./helpers/fixture-repo.js";

const cleanups: (() => void)[] = [];
afterAll(() => {
  for (const c of cleanups) c();
});
function repo(name: string): string {
  const r = fixtureRepo(name);
  cleanups.push(r.dispose);
  return r.dir;
}
function target(root: string, path: string): Target {
  const code = readFileSync(join(root, path), "utf8");
  const t = targetFile(path, code, [{ start: 1, end: code.split("\n").length }]);
  if (isFileSkip(t)) throw new Error(t.reason);
  return t;
}
function mutant(t: Target, needle: string, replacement: string): Mutant {
  const start = t.code.indexOf(needle);
  const end = start + needle.length;
  return {
    id: mutantId(t.path, start, end, replacement),
    file: t.path,
    start,
    end,
    location: { start: positionOf(t.code, start), end: positionOf(t.code, end) },
    original: needle,
    replacement,
    source: "rule",
    mutatorName: "ConditionalBoundary",
  };
}

describe("planTest", () => {
  it("copies the folder, suffix and import of an existing test that imports the file", () => {
    const root = repo("js-simple");
    const plan = planTest(root, target(root, "src/cart.js"), "vitest", ["canCheckout"]);
    expect(plan).toMatchObject({
      dir: "src",
      suffix: ".test.js",
      specifier: "./cart.js",
      importLine: 'import { canCheckout } from "./cart.js";',
      example: { path: "src/cart.test.js" },
    });
  });

  it("puts a test beside an untested TypeScript file with a NodeNext-style .js import", () => {
    const root = repo("ai-mutants");
    const plan = planTest(root, target(root, "src/discount.ts"), "vitest", ["discount"], []);
    // ai-mutants has src/discount.test.ts, which imports "./discount.js": that one wins.
    expect(plan).toMatchObject({ dir: "src", suffix: ".test.ts", specifier: "./discount.js" });
    const bare = repo("no-tests");
    const p2 = planTest(bare, target(bare, "src/math.js"), "vitest", ["add"]);
    expect(p2).toEqual({
      framework: "vitest",
      dir: "src",
      suffix: ".test.js",
      specifier: "./math.js",
      importLine: 'import { add } from "./math.js";',
      exports: ["add"],
    });
  });
});

describe("planTest in a monorepo package", () => {
  it("finds the package's own test folder (packages/a/test for packages/a/src)", () => {
    const root = mkdtempSync(join(tmpdir(), "mutagate-mono-"));
    cleanups.push(() => {
      rmSync(root, { recursive: true, force: true });
    });
    mkdirSync(join(root, "packages", "a", "src"), { recursive: true });
    mkdirSync(join(root, "packages", "a", "test"), { recursive: true });
    writeFileSync(
      join(root, "packages", "a", "src", "x.ts"),
      "export const x = (n: number) => n + 1;\n",
    );
    writeFileSync(
      join(root, "packages", "a", "test", "x.test.ts"),
      'import { x } from "../src/x.js";\ntest("x", () => expect(x(1)).toBe(2));\n',
    );
    const plan = planTest(root, target(root, "packages/a/src/x.ts"), "vitest", ["x"]);
    expect(plan).toMatchObject({
      dir: "packages/a/test",
      specifier: "../src/x.js",
      example: { path: "packages/a/test/x.test.ts" },
    });
  });
});

describe("planTest when the tests import a barrel file, not the source", () => {
  // Mutagate's own layout: packages/core/test/*.test.ts import "../src/index.js". Before
  // the fix the new test went beside the source, where the runner never looks.
  function barrelRepo(ext: ".js" | ""): string {
    const root = repo("js-simple");
    mkdirSync(join(root, "packages", "a", "src", "report"), { recursive: true });
    mkdirSync(join(root, "packages", "a", "test"), { recursive: true });
    writeFileSync(
      join(root, "packages", "a", "src", "report", "md.ts"),
      "export const md = (n: number) => n > 1;\n",
    );
    writeFileSync(
      join(root, "packages", "a", "src", "index.ts"),
      'export * from "./report/md.js";\n',
    );
    writeFileSync(
      join(root, "packages", "a", "test", "md.test.ts"),
      `import { md } from "../src/index${ext}";\ntest("md", () => expect(md(2)).toBe(true));\n`,
    );
    return root;
  }

  it("puts the test beside the tests that killed its siblings, importing the source", () => {
    const root = barrelRepo(".js");
    const plan = planTest(
      root,
      target(root, "packages/a/src/report/md.ts"),
      "vitest",
      ["md"],
      ["packages/a/test/md.test.ts"],
    );
    expect(plan).toMatchObject({
      dir: "packages/a/test",
      suffix: ".test.ts",
      specifier: "../src/report/md.js",
      importLine: 'import { md } from "../src/report/md.js";',
      example: { path: "packages/a/test/md.test.ts" },
    });
  });

  it("writes an ESM import when the nearby test mixes import and require", () => {
    const root = barrelRepo(".js");
    writeFileSync(
      join(root, "packages", "a", "test", "md.test.ts"),
      'import { md } from "../src/index.js";\nconst fs = require("node:fs");\ntest("md", () => expect(md(2)).toBe(true));\n',
    );
    const plan = planTest(root, target(root, "packages/a/src/report/md.ts"), "vitest", ["md"]);
    expect(plan.importLine).toBe('import { md } from "../src/report/md.js";');
  });

  it("writes a require when the nearby test only requires", () => {
    const root = barrelRepo(".js");
    writeFileSync(
      join(root, "packages", "a", "test", "md.test.ts"),
      'const { md } = require("../src/index.js");\ntest("md", () => expect(md(2)).toBe(true));\n',
    );
    const plan = planTest(root, target(root, "packages/a/src/report/md.ts"), "vitest", ["md"]);
    expect(plan.importLine).toBe('const { md } = require("../src/report/md.js");');
  });

  it("finds the package's test folder without killers, and copies an extensionless style", () => {
    const root = barrelRepo("");
    const plan = planTest(root, target(root, "packages/a/src/report/md.ts"), "vitest", ["md"]);
    expect(plan).toMatchObject({ dir: "packages/a/test", specifier: "../src/report/md" });
  });
});

describe("parseKillTest", () => {
  const root = repo("js-simple");
  const plan = planTest(root, target(root, "src/cart.js"), "vitest", ["canCheckout"]);
  const reply = (
    fileName: string,
    code = "test code",
    pins = "a total at the limit can check out",
  ) => JSON.stringify({ fileName, code, pins });

  it("accepts a new file with the repository's suffix in the chosen folder", () => {
    expect(parseKillTest(reply("cart.limit.test.js"), plan, root)).toEqual({
      file: "src/cart.limit.test.js",
      code: "test code",
      pins: "a total at the limit can check out",
    });
  });

  it.each([
    ["not json", "malformed-reply"],
    [JSON.stringify({ fileName: "a.test.js", code: "x" }), "malformed-reply"],
    [reply("cart.test.js"), "edits-existing-file"],
    [reply("src/cart.test.js"), "edits-existing-file"],
    [reply("src/cart.js"), "edits-existing-file"],
  ])("rejects %s as %s", (text, reason) => {
    expect(parseKillTest(text, plan, root)).toBe(reason);
  });

  it.each([
    ["src/cart.limit.test.js", "src/cart.limit.test.js"],
    ["../../evil.test.js", "src/evil.test.js"],
    ["cart limit.test.js", "src/cart-limit.test.js"],
    ["cart.limit.spec.ts", "src/cart.limit.test.js"],
    ["tests/cart-boundary.js", "src/cart-boundary.test.js"],
    ["...", "src/mutagate.test.js"],
  ])("keeps the test in Mutagate's folder: %s becomes %s", (name, file) => {
    expect(parseKillTest(reply(name), plan, root)).toMatchObject({ file });
  });
});

describe("prompt", () => {
  it("shows the mutant as a diff and fills every placeholder", () => {
    const root = repo("js-simple");
    const t = target(root, "src/cart.js");
    const m = mutant(t, ">", ">=");
    expect(mutantDiff(t.code, m)).toBe(
      "@@ line 2 @@\n-   if (total > limit) {\n+   if (total >= limit) {",
    );
    const plan = planTest(root, t, "vitest", ["canCheckout"]);
    const p = renderKillTestPrompt(t, m, plan);
    expect(p.user).not.toMatch(/\{\{\w+\}\}/);
    expect(p.user).toContain('import { canCheckout } from "./cart.js";');
    expect(p.user).toContain("// src/cart.test.js");
    expect(p.user).not.toContain("PREVIOUS TEST");
    const retry = renderKillTestPrompt(t, m, plan, {
      reason: "it passes on the variant",
      output: "1 passed",
    });
    expect(retry.user).toContain("YOUR PREVIOUS TEST WAS REJECTED: it passes on the variant.");
  });
});

describe("uniqueName", () => {
  it("keeps a free name and numbers a taken one before the suffix", () => {
    const taken = new Set(["src/a.test.ts", "src/a-2.test.ts"]);
    expect(uniqueName("src/b.test.ts", ".test.ts", taken)).toBe("src/b.test.ts");
    expect(uniqueName("src/a.test.ts", ".test.ts", taken)).toBe("src/a-3.test.ts");
  });
});
