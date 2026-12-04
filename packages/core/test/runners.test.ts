import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  detectRunner,
  invocation,
  noRunnerHelp,
  readJsonReport,
  runnerCommand,
  scriptHints,
} from "../src/execute/runners.js";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("runnerCommand", () => {
  it.each(["vitest", "jest"] as const)(
    "starts %s with Node on its bin script, never the .bin link",
    (kind) => {
      const c = runnerCommand(ROOT, kind);
      expect(c.command).toBe(process.execPath);
      expect(c.args).toHaveLength(1);
      expect(c.args[0]).toContain(join("node_modules", kind));
    },
  );

  it("falls back to the .bin link when the package is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "mutagate-run-"));
    dirs.push(dir);
    expect(runnerCommand(dir, "jest")).toEqual({
      command: join(dir, "node_modules", ".bin", "jest"),
      args: [],
    });
  });

  it("never passes --bail to Jest, which then skips writing its JSON report", () => {
    expect(invocation("jest", ROOT, "out.json", { bail: true }).args).not.toContain("--bail");
    expect(invocation("vitest", ROOT, "out.json", { bail: true }).args).toContain("--bail=1");
  });
});

describe("readJsonReport", () => {
  it("names tests by repository path when the root is reached through a symlink", () => {
    const real = mkdtempSync(join(tmpdir(), "mutagate-real-"));
    const parent = mkdtempSync(join(tmpdir(), "mutagate-link-"));
    dirs.push(real, parent);
    mkdirSync(join(real, "src"));
    writeFileSync(join(real, "src", "a.test.js"), "");
    const link = join(parent, "repo");
    symlinkSync(real, link, "junction");
    const out = join(parent, "report.json");
    writeFileSync(
      out,
      JSON.stringify({
        numTotalTests: 1,
        testResults: [
          {
            name: join(real, "src", "a.test.js"),
            status: "failed",
            assertionResults: [{ fullName: "a", status: "failed", failureMessages: ["x"] }],
          },
        ],
      }),
    );
    expect(readJsonReport(out, link).failed).toEqual(["src/a.test.js > a"]);
  });
});

describe("scriptHints", () => {
  it.each([
    [
      "NODE_OPTIONS=--experimental-vm-modules jest --config jest.config.mjs",
      "jest",
      {
        found: true,
        env: { NODE_OPTIONS: "--experimental-vm-modules" },
        args: ["--config", "jest.config.mjs"],
      },
    ],
    [
      "cross-env NODE_OPTIONS='--max-old-space-size=4096' TZ=UTC npx jest --coverage",
      "jest",
      { found: true, env: { NODE_OPTIONS: "--max-old-space-size=4096", TZ: "UTC" }, args: [] },
    ],
    [
      "tsc -b && vitest run --config ./vite.test.ts --watch",
      "vitest",
      { found: true, env: {}, args: ["--config", "./vite.test.ts"] },
    ],
    [
      "node ./node_modules/.bin/jest --config=jest.json",
      "jest",
      { found: true, env: {}, args: ["--config=jest.json"] },
    ],
    ["eslint . && mocha", "jest", { found: false, env: {}, args: [] }],
    [undefined, "vitest", { found: false, env: {}, args: [] }],
  ] as const)("%s", (script, kind, want) => {
    expect(scriptHints(script, kind)).toEqual(want);
  });
});

describe("detectRunner and noRunnerHelp", () => {
  it("takes the runner from dependencies, or from the test script when it is installed at the top", () => {
    expect(detectRunner({ devDependencies: { jest: "30" } })).toBe("jest");
    const hoisted = { scripts: { test: "vitest run" } };
    expect(detectRunner(hoisted)).toBe("command");
    expect(detectRunner(hoisted, (k) => k === "vitest")).toBe("vitest");
    expect(detectRunner(hoisted, (k) => k === "jest")).toBe("command");
  });

  it.each([
    ["turbo run test", true],
    ["pnpm --filter vue-lynx-testing-library run test", true],
    ["npm test -w packages/a", true],
    ["pnpm -r test", true],
    ["cd testing-library && pnpm test", true],
    ["mocha", false],
  ])("%s: points at a package folder = %s", (test, delegates) => {
    const help = noRunnerHelp({ scripts: { test } });
    expect(help.fix.includes("--cwd")).toBe(delegates);
    expect(help.why).toContain(test);
  });

  it("says when there is no test script", () => {
    expect(noRunnerHelp({}).why).toContain("there is no test script");
  });
});
