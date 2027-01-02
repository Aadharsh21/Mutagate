import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  detectRunner,
  invocation,
  noRunnerHelp,
  readJsonReport,
  realRootOf,
  runnerCommand,
  scriptHints,
  onlySetup,
  repoScriptHints,
  runInPackage,
  testSetups,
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

  it("limits workers in a parallel run, with the flags each runner version accepts", () => {
    const withVitest = (version: string): string => {
      const dir = mkdtempSync(join(tmpdir(), "mutagate-vv-"));
      dirs.push(dir);
      mkdirSync(join(dir, "node_modules", "vitest"), { recursive: true });
      writeFileSync(
        join(dir, "node_modules", "vitest", "package.json"),
        JSON.stringify({ version, bin: { vitest: "vitest.mjs" } }),
      );
      return dir;
    };
    const workers = (args: string[]): string[] => args.filter((a) => /Workers=/.test(a));
    const v = (version: string, maxWorkers?: number) =>
      workers(
        invocation("vitest", withVitest(version), "o.json", {
          bail: false,
          ...(maxWorkers === undefined ? {} : { maxWorkers }),
        }).args,
      );
    expect(v("4.1.0", 2)).toEqual(["--maxWorkers=2"]);
    expect(v("5.0.0-beta.1", 1)).toEqual(["--maxWorkers=1"]);
    expect(v("3.2.4", 2)).toEqual(["--minWorkers=1", "--maxWorkers=2"]);
    expect(v("1.6.0", 1)).toEqual(["--minWorkers=1", "--maxWorkers=1"]);
    expect(v("12.0.0", 2)).toEqual(["--maxWorkers=2"]); // a two-digit major is read in full
    expect(v("v4.1.0", 2)).toEqual([]); // not a plain version: unknown, so no cap
    expect(v("0.34.6", 2)).toEqual([]); // flag names differ there: run unlimited, as before
    expect(v("not-a-version", 2)).toEqual([]);
    expect(v("4.1.0")).toEqual([]);
    expect(
      workers(invocation("jest", ROOT, "o.json", { bail: false, maxWorkers: 3 }).args),
    ).toEqual(["--maxWorkers=3"]);
  });

  it("runs one Vitest file by its full path, and not in watch mode", () => {
    const { args } = invocation("vitest", ROOT, "out.json", { bail: false, only: "src/a.test.ts" });
    const run = args.indexOf("run");
    expect(run).toBeGreaterThan(-1);
    expect(args[run + 1]).toBe(join(realRootOf(ROOT), "src", "a.test.ts"));
  });

  it("runs the tests related to a file by its full path, and not in watch mode", () => {
    const { args } = invocation("vitest", ROOT, "out.json", { bail: false, related: "src/a.ts" });
    const related = args.indexOf("related");
    expect(related).toBeGreaterThan(-1);
    expect(args[related + 1]).toBe(join(realRootOf(ROOT), "src", "a.ts"));
    expect(args).toContain("--run");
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
    [
      "node --experimental-vm-modules -r dotenv/config node_modules/jest/bin/jest.js -i",
      "jest",
      {
        found: true,
        env: {},
        nodeArgs: ["--experimental-vm-modules", "-r", "dotenv/config"],
        args: [],
        serial: true,
      },
    ],
    [
      "vitest run -r tests/unit --dir=src --project a --project b --watch --config",
      "vitest",
      {
        found: true,
        env: {},
        args: ["--root", "tests/unit", "--dir=src", "--project", "a", "--project", "b"],
      },
    ],
    [
      "jest --selectProjects web node --coverage --env jsdom",
      "jest",
      { found: true, env: {}, args: ["--selectProjects", "web", "node", "--env", "jsdom"] },
    ],
    ["node node_modules/vitest/vitest.mjs run", "jest", { found: false, env: {}, args: [] }],
    ["eslint . && mocha", "jest", { found: false, env: {}, args: [] }],
    [undefined, "vitest", { found: false, env: {}, args: [] }],
  ] as const)("%s", (script, kind, want) => {
    expect(scriptHints(script, kind)).toEqual({ nodeArgs: [], serial: false, ...want });
  });
});

describe("suites that run one test file at a time", () => {
  it.each([
    ["jest --runInBand", true],
    ["jest -i --config a.js", true],
    ["jest --maxWorkers=1", true],
    ["jest --maxWorkers 1", true],
    ["jest -w 1", true],
    ["jest --detectOpenHandles", true],
    ["jest --runInBand=false", false],
    ["jest -w 10", false],
    ["jest --maxWorkers=50%", false],
    ["jest", false],
    ["vitest run --no-file-parallelism", true],
    ["vitest run --fileParallelism=false", true],
    ["vitest run --file-parallelism=false", true],
    ["vitest run --maxWorkers=1", true],
    ["vitest run --poolOptions.forks.singleFork", true],
    ["vitest run --poolOptions.threads.singleThread=true", true],
    ["vitest run --poolOptions.threads.singleThread=false", false],
    ["vitest run --maxWorkers=12", false],
    ["vitest run -i", false],
  ])("%s: %s", (script, serial) => {
    const kind = script.startsWith("jest") ? "jest" : "vitest";
    expect(scriptHints(script, kind).serial).toBe(serial);
  });

  const inRepo = (test: string): string => {
    const dir = mkdtempSync(join(tmpdir(), "mutagate-serial-"));
    dirs.push(dir);
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test } }));
    return dir;
  };

  it("caps the runner at one worker, whatever the run asks for", () => {
    const workers = (test: string, maxWorkers?: number): string[] =>
      invocation("jest", inRepo(test), "o.json", {
        bail: false,
        ...(maxWorkers === undefined ? {} : { maxWorkers }),
      }).args.filter((a) => a.includes("Workers"));
    expect(workers("jest -i")).toEqual(["--maxWorkers=1"]);
    expect(workers("jest -i", 4)).toEqual(["--maxWorkers=1"]);
    expect(workers("jest", 4)).toEqual(["--maxWorkers=4"]);
    expect(workers("jest")).toEqual([]);
  });

  it("is serial when a second command with the same setup is, and not for another setup", () => {
    const serial = (test: string): boolean => repoScriptHints(inRepo(test), "jest").serial;
    expect(serial("jest unit && jest -i integration")).toBe(true);
    expect(serial("jest && jest -i --config b.js")).toBe(false);
  });
});

describe("scriptHints with shell variables", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("fills them in as the shell does, and never with a secret", () => {
    vi.stubEnv("NODE_OPTIONS", "--no-warnings");
    vi.stubEnv("NPM_TOKEN", "s3cret");
    const env = (script: string): unknown => scriptHints(script, "jest").env;
    expect(env('NODE_OPTIONS="$NODE_OPTIONS --experimental-vm-modules" jest')).toEqual({
      NODE_OPTIONS: "--no-warnings --experimental-vm-modules",
    });
    expect(env("A=${NODE_OPTIONS} B=%NODE_OPTIONS% C=${NOT_SET:-x} D=$NOT_SET jest")).toEqual({
      A: "--no-warnings",
      B: "--no-warnings",
      C: "x",
      D: "",
    });
    expect(env("A=$NPM_TOKEN jest")).toEqual({ A: "" });
  });
});

describe("testSetups", () => {
  const find = (scripts: Record<string, string>, name?: string): string[] =>
    testSetups(scripts, "vitest", name).map((s) => [s.script, ...s.hints.args].join(" "));
  const own = { "test:a": "vitest run --config a.js", "test:b": "vitest run --config b.js" };

  it.each([
    ["npm run lint && npm run test:a", ["test:a --config a.js"]],
    ["pnpm test:a && yarn test:b", ["test:a --config a.js", "test:b --config b.js"]],
    ["npm run -s test:a -- --dir x", ["test:a --config a.js --dir x"]],
    ["run-s lint test:*", ["test:a --config a.js", "test:b --config b.js"]],
    ["npm-run-all --parallel test:b", ["test:b --config b.js"]],
    ["vitest run && npm run test:b", ["test", "test:b --config b.js"]],
    ["npm run test:a -w packages/x", []],
    ["pnpm --filter x test:a", []],
    ["pnpm -r test:a", []],
    ["cd packages/x && npm run test:a", []],
    ["npm test", []],
    [
      "pnpm --reporter=append-only '/^test:(a|b)$/'",
      ["test:a --config a.js", "test:b --config b.js"],
    ],
    ['pnpm run "/b$/"', ["test:b --config b.js"]],
    ["pnpm -r '/^test:/'", []],
    ["pnpm '/(/'", []],
    ["npm run '/^test:/'", []],
    ["npm run missing", []],
  ])("%s", (test, want) => {
    expect(find({ lint: "eslint .", ...own, test })).toEqual(want);
  });

  it("starts from the named script, and stops when scripts call each other in a circle", () => {
    expect(find(own, "test:b")).toEqual(["test:b --config b.js"]);
    expect(find(own)).toEqual([]);
    expect(find({ test: "npm run a", a: "npm run test && npm run test:a", ...own })).toEqual([
      "test:a --config a.js",
    ]);
  });
});

describe("onlySetup", () => {
  it.each([
    [{ test: "node --test", unit: "vitest run -r a", watch: "vitest -r a" }, "unit"],
    [{ unit: "npm run go", go: "vitest run" }, "go"],
    [{ test: "node --test", unit: "vitest run -r a", dom: "vitest run -r b" }, undefined],
    [{ test: "vitest run", unit: "vitest run -r a" }, undefined],
    [{ test: "turbo test", old: "jest" }, undefined],
    [{}, undefined],
  ])("%j: %s", (scripts, want) => {
    expect(onlySetup(scripts, "vitest")).toBe(want);
  });
});

describe("runInPackage", () => {
  it("names the nearest packages with their own test script, and nothing else", () => {
    const dir = mkdtempSync(join(tmpdir(), "mutagate-packages-"));
    dirs.push(dir);
    const pkg = (at: string, test?: string): void => {
      mkdirSync(join(dir, at, "src"), { recursive: true });
      writeFileSync(join(dir, at, "package.json"), JSON.stringify({ scripts: { test } }));
    };
    pkg(".", "vitest run");
    pkg("packages/a", "vitest run");
    pkg("packages/a/tools", "tsc");
    pkg("packages/b", "jest");
    pkg("packages/c");
    const say = (...files: string[]): string => runInPackage(dir, files);
    expect(say("src/x.ts", "packages/c/src/x.ts", "x.ts")).toBe("");
    expect(say("packages/a/src/x.ts", "packages/a/tools/src/y.ts")).toContain(
      "is in packages/a, which has its own test setup: run Mutagate there, with --cwd packages/a ",
    );
    pkg("libs/d");
    writeFileSync(join(dir, "libs/d/jest.config.ts"), "");
    expect(say("libs/d/src/x.ts")).toBe(""); // Jest is not installed
    mkdirSync(join(dir, "node_modules/jest"), { recursive: true });
    writeFileSync(join(dir, "node_modules/jest/package.json"), "{}");
    expect(say("libs/d/src/x.ts")).toContain("--cwd libs/d ");
    expect(say("packages/b/src/x.ts", "packages/a/src/x.ts")).toContain(
      "is in packages/a, packages/b, which have their own",
    );
  });
});

describe("detectRunner and noRunnerHelp", () => {
  it("takes the runner the test script starts over another one in the dependencies", () => {
    const both = {
      devDependencies: { vitest: "5", jest: "30" },
      scripts: { test: "npm run unit", unit: "jest", next: "vitest run" },
    };
    expect(detectRunner(both)).toBe("jest");
    expect(detectRunner(both, undefined, "next")).toBe("vitest");
  });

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
