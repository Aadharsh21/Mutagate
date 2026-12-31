import { describe, expect, it } from "vitest";
import { probeSource } from "../src/detect/unchecked.js";
import {
  findUncollected,
  otherScriptsLine,
  otherSetups,
  parseListing,
  reasonFrom,
  TEST_FILE_NAME,
  uncollectedLine,
  unlistedSetup,
} from "../src/detect/uncollected.js";
import { WorkDir } from "../src/execute/workdir.js";
import { isFileSkip, targetFile, type Target } from "../src/target/targeter.js";
import { fixtureRepo } from "./helpers/fixture-repo.js";

function target(path: string, code: string): Target {
  const t = targetFile(path, code, [{ start: 1, end: code.split("\n").length }]);
  if (isFileSkip(t)) throw new Error(t.reason);
  return t;
}

describe("probeSource", () => {
  const CODE = [
    "const limit = 10;", //                         1 module level: not probed
    "export function f(a) {", //                    2 declaration: not probed
    "  const b = a * 2;", //                        3
    "  if (b > limit) {", //                        4
    "    return 1;", //                             5
    "  } else if (b < 0) {", //                     6 else-if: not a statement in a list
    "    return -1;", //                            7
    "  }", //                                       8
    "  return 0;", //                               9
    "}", //                                         10
  ].join("\n");

  it("probes changed statements inside functions only, and the result still parses", () => {
    const p = probeSource(target("src/f.js", CODE), "/tmp/m.log");
    expect(p?.lines).toEqual([3, 4, 5, 7, 9]);
    expect(p?.code.split("\n")[0]).toBe("const limit = 10;");
    expect(p?.code.split("\n")[5]).toBe("  } else if (b < 0) {");
    expect(p?.code.split("\n")[2]).toBe(
      '  process.getBuiltinModule("node:fs").appendFileSync("/tmp/m.log", "3\\n");const b = a * 2;',
    );
  });

  it("works on TypeScript and returns null when nothing can be probed", () => {
    const ts = "export function g(n: number): number {\n  return n + 1;\n}\n";
    expect(probeSource(target("src/g.ts", ts), "/m")?.lines).toEqual([2]);
    expect(probeSource(target("src/h.js", "export const x = 1 + 2;\n"), "/m")).toBeNull();
  });
});

describe("uncollected helpers", () => {
  it("recognizes test file names, not helpers in test folders", () => {
    expect(TEST_FILE_NAME.test("src/a.test.js")).toBe(true);
    expect(TEST_FILE_NAME.test("src/__tests__/a.ts")).toBe(true);
    expect(TEST_FILE_NAME.test("test/fixtures/data.js")).toBe(false);
  });

  it("parses both runners' listings, and refuses anything else", () => {
    expect(parseListing('[{"file":"/r/src/a.test.ts"}]', "/r")).toEqual(new Set(["src/a.test.ts"]));
    expect(parseListing('["/r/src/a.test.ts"]\n', "/r")).toEqual(new Set(["src/a.test.ts"]));
    expect(parseListing("No test files found", "/r")).toBeNull();
    expect(parseListing('[{"name":1}]', "/r")).toBeNull();
  });

  it("quotes Jest's own pattern lines, as Jest 30 prints them", () => {
    const out = [
      "No tests found, exiting with code 1",
      "  testMatch: **/*.test.ts - 1 match",
      "  testPathIgnorePatterns: /node_modules/ - 4 matches",
      "  testRegex:  - 0 matches",
      "Pattern: src/b.test.js - 0 matches",
    ].join("\n");
    expect(reasonFrom(out, "jest")).toBe(
      "Jest does not collect it. Its patterns are testMatch: **/*.test.ts; testPathIgnorePatterns: /node_modules/.",
    );
    expect(reasonFrom("crashed", "vitest")).toBe(
      "Vitest does not collect it and printed no pattern that explains why.",
    );
  });
});

describe("otherSetups", () => {
  const names = (scripts: Record<string, string>): string[] =>
    otherSetups(scripts, "vitest", []).map((o) => o.script);

  it("skips scripts that use the same setup, and scripts that are not tests", () => {
    expect(
      names({
        test: "vitest run",
        "test:watch": "vitest",
        lint: "eslint src/a.test.ts",
        "test:one": "vitest run src/a.test.ts",
      }),
    ).toEqual([]);
  });

  it("finds another config, another runner and files named in a command", () => {
    const scripts = {
      "test:dom": "vitest run --config dom.config.ts",
      "test:old": "jest",
      "test:node": "node --test './tests/*.test.mjs'",
    };
    expect(names(scripts)).toEqual(Object.keys(scripts));
    const node = otherSetups(scripts, "vitest", [])[2];
    const matches = (f: string): boolean =>
      node !== undefined && "patterns" in node && node.patterns.some((p) => p.test(f));
    expect(matches("tests/a.test.mjs")).toBe(true);
    expect(matches("tests/deep/a.test.mjs")).toBe(false);
  });

  it.each([
    ['node tests/a"b.test.js', 'tests/a"b.test.js', "tests/ab.test.js"],
    [`node --test "tests/it's.test.js"`, "tests/it's.test.js", "tests/its.test.js"],
    ["node --test ../b.test.js", "../b.test.js", ".b.test.js"],
    ["node --test ./b.test.js", "b.test.js", "./b.test.js"],
  ])("reads the file name in %s as written, apart from quotes around it", (command, yes, no) => {
    const [setup] = otherSetups({ "test:unit": command }, "vitest", []);
    if (!setup || !("patterns" in setup)) throw new Error("no file names were read");
    expect(setup.patterns.map((p) => [p.test(yes), p.test(no)])).toEqual([[true, false]]);
  });

  it("takes only whole test file names from a command, and no setup when there are none", () => {
    expect(names({ "test:lint": "eslint src/a.test.d/index.ts", "test:types": "tsc" })).toEqual([]);
  });
});

describe("unlistedSetup", () => {
  it("finds a script whose runner looks up its own test files", () => {
    for (const command of [
      "playwright test --config=e2e/playwright.config.ts",
      "cross-env CI=1 npx cypress run",
      "node --import tsx --test",
      "node --enable-source-maps --test",
      "mocha",
    ])
      expect(unlistedSetup({ test: "vitest run", e2e: command })).toBe("e2e");
  });

  it("ignores scripts that name their files, install a runner or only mention one", () => {
    expect(
      unlistedSetup({
        test: "vitest run",
        node: "node --test tests/*.test.mjs",
        setup: "playwright install",
        lint: "eslint mocha-setup.js",
      }),
    ).toBeUndefined();
  });

  it("is reported as a test that may run, never as one that never runs", () => {
    const line = uncollectedLine({ file: "e2e/a.spec.ts", reason: "r", mayBeRunBy: "test:e2e" });
    expect(line).toContain('The script "test:e2e" starts another test runner that may run it');
    expect(line).not.toContain("never runs");
  });

  it("gives the reason when nothing runs the file", () => {
    expect(uncollectedLine({ file: "a.test.ts", reason: "No pattern matches it." })).toBe(
      "Test file that never runs: a.test.ts. No pattern matches it.",
    );
  });
});

describe("otherScriptsLine", () => {
  it("speaks of one script or several", () => {
    expect(otherScriptsLine(["test:b"])).toContain(
      "tests of: test:b. The test script calls that script too",
    );
    expect(otherScriptsLine(["test:b", "test:c"])).toContain(
      "tests of: test:b, test:c. The test script calls those scripts too",
    );
  });
});

describe("findUncollected on fixtures/other-test-setups (real vitest runs)", () => {
  it("names the script for a single missed test, and lists several in path order", async () => {
    const repo = fixtureRepo("other-test-setups");
    const work = WorkDir.create(repo.dir);
    try {
      const find = async (...files: string[]): Promise<unknown> => {
        const found = await findUncollected(work, "vitest", files);
        return "off" in found ? found : found.map((u) => [u.file, u.runBy]);
      };
      const node = "tests/node/half.test.js";
      expect(await find(node)).toEqual([[node, "test:node"]]);
      expect(await find("tests/orphan.test.js", node)).toEqual([
        [node, "test:node"],
        ["tests/orphan.test.js", undefined],
      ]);
    } finally {
      work.dispose();
      repo.dispose();
    }
  }, 120_000);
});
