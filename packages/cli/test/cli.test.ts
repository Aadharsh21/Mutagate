import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ajv } from "ajv";
import { afterAll, describe, expect, it } from "vitest";
import { fixtureRepo } from "../../core/test/helpers/fixture-repo.js";
import { main } from "../src/cli.js";

type Run = {
  code: number;
  out: string;
  err: string;
  dir: string;
  report: () => Record<string, unknown>;
};
const cleanups: (() => void)[] = [];
afterAll(() => {
  for (const c of cleanups) c();
});

const cli = (fixture: string, ...args: string[]): Promise<Run> => cliIn(".", fixture, ...args);

/** Run Mutagate in one folder of the fixture, as a user does in a monorepo's package. */
function cliIn(folder: string, fixture: string, ...args: string[]): Promise<Run> {
  const repo = fixtureRepo(fixture);
  cleanups.push(repo.dispose);
  return runIn(join(repo.dir, folder), ...args);
}

/** Run Mutagate on the fixture with this config, after an optional change to its files. */
function cliWith(
  config: Record<string, unknown>,
  fixture: string,
  change: (dir: string) => void = () => undefined,
): Promise<Run> {
  const repo = fixtureRepo(fixture);
  cleanups.push(repo.dispose);
  writeFileSync(join(repo.dir, "mutagate.config.json"), JSON.stringify(config));
  change(repo.dir);
  return runIn(repo.dir);
}

async function runIn(dir: string, ...args: string[]): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(["run", "--cwd", dir, "--base", "main", ...args], {
    out: (s) => out.push(s),
    err: (s) => err.push(s),
  });
  return {
    code,
    out: out.join("\n"),
    err: err.join("\n"),
    dir,
    report: () =>
      JSON.parse(readFileSync(join(dir, ".mutagate", "mutagate-report.json"), "utf8")) as Record<
        string,
        unknown
      >,
  };
}

type R = {
  mutant: { original: string; replacement: string; location: { start: { line: number } } };
  status: string;
  killedBy?: string[];
};

describe("mutagate run, end to end on fixtures (real vitest runs)", () => {
  it("fixtures/js-simple reports the one known survivor and kills the rest", async () => {
    const r = await cli("js-simple");
    expect(r.code).toBe(0);
    const results = r.report().results as R[];
    expect(
      results.map(
        (x) =>
          `${String(x.mutant.location.start.line)} ${x.mutant.original}->${x.mutant.replacement} ${x.status}`,
      ),
    ).toEqual(["2 >->>= Survived", "2 >-><= Killed", "4 false->true Killed"]);
    expect(r.out).toContain("2 of 3 planted bugs caught");
    expect(r.out).toContain("src/cart.js:2:13  the comparison `>` becomes `>=`");
    expect(r.out).toContain("Changed lines skipped: 1 arid.");
  }, 120_000);

  it("keeps each mutant's result in .mutagate/cache by default, and nothing with --no-cache", async () => {
    const on = await cli("js-simple", "--quiet");
    expect(readdirSync(join(on.dir, ".mutagate", "cache", "results"))).toHaveLength(3);
    const off = await cli("js-simple", "--quiet", "--no-cache");
    expect(off.code).toBe(0);
    expect(existsSync(join(off.dir, ".mutagate", "cache", "results"))).toBe(false);
  }, 180_000);

  it("writes a mutation-testing report that validates against the published schema", async () => {
    const r = await cli("js-simple", "--quiet");
    const schema = JSON.parse(
      readFileSync(
        new URL(
          "../../../node_modules/mutation-testing-report-schema/src/mutation-testing-report-schema.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ) as object;
    const report = JSON.parse(
      readFileSync(join(r.dir, ".mutagate", "mutation-report.json"), "utf8"),
    ) as object;
    const ajv = new Ajv({ strict: false, allErrors: true });
    const ok = ajv.validate(schema, report);
    expect(ajv.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  }, 120_000);

  it("two runs on the same commit produce identical reports apart from timings", async () => {
    const strip = (o: unknown): unknown =>
      JSON.parse(
        JSON.stringify(o, (k, v: unknown) =>
          k === "durationMs" || k === "usedMs" || k === "stagesMs" ? 0 : v,
        ),
      );
    const a = await cli("js-simple", "--quiet");
    const b = await cli("js-simple", "--quiet");
    const ra = strip(a.report()) as { commit: string };
    const rb = strip(b.report()) as { commit: string };
    // Fixture repositories are rebuilt, so commit hashes differ by timestamp; everything else must match.
    ra.commit = rb.commit = "";
    expect(ra).toEqual(rb);
  }, 240_000);

  it("fixtures/flaky-tests lists the flaky test and never counts it as a killer", async () => {
    const r = await cli("flaky-tests", "--quiet");
    const report = r.report() as { flakyTests: string[]; results: R[] };
    expect(report.flakyTests).toEqual(["src/fee.test.js > sometimes fails"]);
    for (const x of report.results)
      expect(x.killedBy ?? []).not.toContain("src/fee.test.js > sometimes fails");
    expect(report.results.some((x) => x.status === "Killed")).toBe(true);
  }, 120_000);

  describe("allowFailingTests", () => {
    const BROKEN = "src/broken.test.js > already broken";
    /** Adds a test of the changed code that fails before any bug is planted. */
    const breakOne = (dir: string): void => {
      writeFileSync(
        join(dir, "src", "broken.test.js"),
        `import { expect, test } from "vitest";
import { canCheckout } from "./cart.js";
test("already broken", () => expect(canCheckout(100, 100)).toBe("yes"));
`,
      );
    };

    it("is off by default, and the message says how to turn it on", async () => {
      const r = await cliWith({}, "js-simple", breakOne);
      expect(r.code).toBe(3);
      expect(r.err).toContain('"allowFailingTests": 1 in mutagate.config.json');
      expect(r.err).toContain(BROKEN);
      // Someone who never set it is not told about "the config".
      expect(r.err).toContain("the suite is already failing");
    }, 120_000);

    it("leaves the tests that already fail out, names them first, and never counts them as killers", async () => {
      const r = await cliWith({ allowFailingTests: 1 }, "js-simple", breakOne);
      const clean = await cliWith({}, "js-simple");
      expect(r.code).toBe(0);
      // Killers may differ: a run with tests left out cannot stop at the first failure.
      const outcomes = (x: Run): string[] =>
        (x.report().results as R[]).map((m) => `${m.mutant.replacement} ${m.status}`);
      expect(outcomes(r)).toEqual(outcomes(clean));
      for (const x of r.report().results as R[]) expect(x.killedBy ?? []).not.toContain(BROKEN);
      expect(outcomes(clean).some((o) => o.includes("Survived"))).toBe(true);
      expect(r.report().failingTests).toEqual([BROKEN]);
      expect(r.report().flakyTests).toEqual([]);
      const said = `1 test already fails without a planted bug and was left out: ${BROKEN}.`;
      expect(r.out.split("\n")[1]).toContain(said);
      const comment = readFileSync(join(r.dir, ".mutagate", "comment.md"), "utf8");
      expect(comment).toContain("1 test already fails without a planted bug");
      expect(comment.indexOf("already fails")).toBeLessThan(comment.indexOf("gap** at"));
      // Without failing tests nothing mentions them: not the output, the log or the comment.
      const cleanComment = readFileSync(join(clean.dir, ".mutagate", "comment.md"), "utf8");
      expect(clean.out + clean.err + cleanComment).not.toContain("already fail");
      const missed = (clean.report().results as (R & { detail?: string })[]).filter(
        (x) => x.status === "Survived",
      );
      expect(missed.map((x) => x.detail)).toEqual([undefined]);
    }, 240_000);

    it("does not reuse a miss from a run with tests left out once those tests pass", async () => {
      const limit = (x: Run): string | undefined =>
        (x.report().results as R[]).find((m) => m.mutant.replacement === ">=")?.status;
      const r = await cliWith({ allowFailingTests: 1 }, "js-simple", (dir) => {
        breakOne(dir);
        const file = join(dir, "src", "broken.test.js");
        const code = readFileSync(file, "utf8");
        writeFileSync(file, code.replace('"yes"', 'process.env.SERVICE_UP ? true : "yes"'));
      });
      expect(limit(r)).toBe("Survived");
      process.env.SERVICE_UP = "1"; // what the test needs is there now, and no file changed
      try {
        const again = await runIn(r.dir);
        expect(again.report().failingTests).toEqual([]);
        expect(limit(again)).toBe("Killed");
      } finally {
        delete process.env.SERVICE_UP;
      }
    }, 240_000);

    it("stops when more tests fail than allowed, or when every test fails", async () => {
      const two = await cliWith({ allowFailingTests: 1 }, "js-simple", (dir) => {
        breakOne(dir);
        const file = join(dir, "src", "broken.test.js");
        writeFileSync(file, `${readFileSync(file, "utf8")}test("two", () => expect(1).toBe(2));\n`);
      });
      expect(two.code).toBe(3);
      expect(two.err).toContain("2 tests fail and the config allows 1");
      const all = await cliWith({ allowFailingTests: 5 }, "js-simple", (dir) => {
        breakOne(dir);
        rmSync(join(dir, "src", "cart.test.js"));
      });
      expect(all.code).toBe(3);
      expect(all.err).toContain("No test passes");
      // A file that does not load holds no failing test: the message must say what is wrong.
      const unloadable = await cliWith({ allowFailingTests: 5 }, "js-simple", (dir) => {
        const file = join(dir, "src", "cart.test.js");
        writeFileSync(file, `import "./missing.js";\n${readFileSync(file, "utf8")}`);
      });
      expect(unloadable.code).toBe(3);
      expect(unloadable.err).toContain("A test file fails to load on unchanged code.");
    }, 240_000);
  });

  it("fixtures/no-tests exits with code 3 and a helpful message", async () => {
    const r = await cli("no-tests", "--quiet");
    expect(r.code).toBe(3);
    expect(r.err).toMatch(/No tests were found\.[\s\S]*Fix:/);
    // The pull request still gets a comment saying why nothing was planted.
    const digest = JSON.parse(readFileSync(join(r.dir, ".mutagate", "digest.json"), "utf8")) as {
      stopped?: { kind: string };
      base: string;
    };
    expect(digest.stopped?.kind).toBe("baseline");
    expect(digest.base).toBe("main");
    expect(readFileSync(join(r.dir, ".mutagate", "comment.md"), "utf8")).toContain(
      "### Mutagate did not run: the tests already fail on this change",
    );
  }, 120_000);

  it("fixtures/arid-lines mutates nothing on logging lines and reports them as skipped", async () => {
    const r = await cli("arid-lines", "--quiet");
    expect(r.code).toBe(0);
    expect((r.report() as { results: R[] }).results).toEqual([]);
    expect(r.out).toContain("nothing mutable changed");
    expect(r.out).toContain("Changed lines skipped: 2 arid.");
  }, 120_000);

  it("fixtures/lint-in-test-script never reports a lint-only failure as Killed", async () => {
    const r = await cli("lint-in-test-script", "--quiet");
    const boundary = (r.report() as { results: R[] }).results.find(
      (x) => x.mutant.replacement === ">=",
    );
    expect(boundary?.status).toBe("Survived");
  }, 120_000);

  it("fixtures/rename-only plants nothing on renamed logic and says why", async () => {
    const r = await cli("rename-only", "--quiet");
    expect(r.code).toBe(0);
    expect((r.report() as { results: R[] }).results).toEqual([]);
    expect(r.out).toContain("nothing mutable changed");
    expect(r.out).toContain("Changed lines skipped: 2 renamed-or-reformatted.");
  }, 120_000);

  it("a 20-line diff on a small repo finishes in under 2 minutes", async () => {
    const t0 = performance.now();
    const r = await cli("twenty-lines", "--quiet");
    const seconds = (performance.now() - t0) / 1000;
    expect(r.code).toBe(0);
    expect((r.report() as { results: R[] }).results.length).toBeGreaterThan(10);
    expect(seconds).toBeLessThan(120);
  }, 180_000);

  it("says AI was off and why, and still runs rule mutants", async () => {
    expect(process.env.ANTHROPIC_API_KEY).toBe("");
    const r = await cli("js-simple", "--quiet");
    expect(r.code).toBe(0);
    expect(r.out).toContain("AI mutants: off, no ANTHROPIC_API_KEY set");
    expect((r.report() as { totals: { Killed: number } }).totals.Killed).toBe(2);
  }, 120_000);

  it("--no-ai turns AI off even with a key, before any call is made", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-not-used";
    try {
      const r = await cli("js-simple", "--quiet", "--no-ai");
      expect(r.out).toContain(
        "AI mutants: off, turned off (ai.enabled is false or --no-ai was given).",
      );
    } finally {
      process.env.ANTHROPIC_API_KEY = "";
    }
  }, 120_000);

  it("fixtures/uncollected-test lists the never-run test file with the runner's reason", async () => {
    const r = await cli("uncollected-test", "--quiet");
    expect(r.code).toBe(0);
    const report = r.report() as {
      uncollectedTests: { file: string; reason: string }[];
      detectors: Record<string, string>;
    };
    expect(report.uncollectedTests).toEqual([
      {
        file: "src/half-negative.test.js",
        reason:
          "Vitest does not collect it. Its patterns are include: src/**/*.test.ts; exclude: **/node_modules/**, **/.git/**.",
      },
    ]);
    expect(report.detectors.uncollectedTests).toBe("on");
    expect(r.out).toContain("Test file that never runs: src/half-negative.test.js.");
  }, 120_000);

  it("fixtures/other-test-setups does not say a test never runs when another script runs it", async () => {
    const r = await cli("other-test-setups", "--quiet");
    expect(r.code).toBe(0);
    const { uncollectedTests } = r.report() as {
      uncollectedTests: { file: string; runBy?: string }[];
    };
    // src/half.test.js changed too, but was run. test:node:spec also names tests/node, but later.
    expect(uncollectedTests.map((u) => [u.file, u.runBy])).toEqual([
      ["tests/dom/half.test.js", "test:dom"],
      ["tests/node/half.test.js", "test:node"],
      ["tests/orphan.test.js", undefined],
    ]);
    expect(r.out).toContain(
      'Test file Mutagate did not run: tests/dom/half.test.js. The script "test:dom" runs it',
    );
    expect(r.out.match(/Test file that never runs: \S+/g)).toEqual([
      "Test file that never runs: tests/orphan.test.js.",
    ]);
  }, 120_000);

  it("fixtures/named-test-scripts follows the test script to the scripts that run the tests", async () => {
    const r = await cli("named-test-scripts");
    expect(r.err).toContain('Tests: the way the script "test:low" runs them.');
    expect(r.code).toBe(0);
    // tests/a never tries a number near the limit, and nothing else ran.
    expect((r.report().results as R[]).map((x) => x.mutant.replacement + x.status)).toContain(
      ">=Survived",
    );
    expect(r.report().otherTestScripts).toEqual(["test:high"]);
    expect(r.out).toContain("Mutagate did not run the tests of: test:high.");
    expect(readFileSync(join(r.dir, ".mutagate", "comment.md"), "utf8")).toContain(
      "Mutagate did not run the tests of: test:high.",
    );
  }, 120_000);

  it('fixtures/named-test-scripts runs the script that "testScript" names', async () => {
    const r = await cliWith({ testScript: "test:high" }, "named-test-scripts");
    expect(r.code).toBe(0);
    const results = r.report().results as R[];
    const boundary = results.find((x) => x.mutant.replacement === ">=");
    expect(boundary?.status).toBe("Killed");
    expect(boundary?.killedBy).toEqual(["tests/b/high.check.js > limit"]);
    expect(r.report().otherTestScripts).toEqual([]);
  }, 120_000);

  it.each([
    [{ testScript: "nope" }, ["not in package.json", "lint, test, test:low, test:high"]],
    [{ testScript: "lint" }, ['The script "lint" does not start vitest', "eslint ."]],
    [{ testScript: "test:low", runner: "jest" }, ["does not start jest", 'change "runner"']],
  ])(
    "stops with the fix when the config is %j",
    async (config, says) => {
      const r = await cliWith(config, "named-test-scripts");
      expect(r.code).toBe(2);
      for (const part of says) expect(r.err).toContain(part);
    },
    60_000,
  );

  it("starts ESM Jest with the Node flags the test script gives it", async () => {
    const r = await cliWith({}, "jest-esm", (dir) => {
      const file = join(dir, "package.json");
      const pkg = JSON.parse(readFileSync(file, "utf8")) as { scripts: Record<string, string> };
      pkg.scripts.test =
        "node --experimental-vm-modules node_modules/jest/bin/jest.js --config jest.config.json";
      writeFileSync(file, JSON.stringify(pkg));
    });
    expect(r.err).not.toContain("fails to load");
    expect(r.code).toBe(0);
    expect((r.report().results as R[]).some((x) => x.status === "Killed")).toBe(true);
  }, 120_000);

  it.each([
    ["js-simple", "vitest run --no-file-parallelism", "src/other.test.js"],
    ["jest-cjs", "jest --runInBand", "src/other.test.js"],
  ])(
    "%s: runs one test file and one planted bug at a time when the script does (%s)",
    async (fixture, test, other) => {
      // Two test files that fail when anything else holds the lock, as with one shared database.
      const shared = mkdtempSync(join(tmpdir(), "mutagate-shared-"));
      cleanups.push(() => {
        rmSync(shared, { recursive: true, force: true });
      });
      const r = await cliWith({}, fixture, (dir) => {
        const file = join(dir, "package.json");
        const pkg = JSON.parse(readFileSync(file, "utf8")) as { scripts?: Record<string, string> };
        pkg.scripts = { ...pkg.scripts, test };
        writeFileSync(file, JSON.stringify(pkg));
        const own = readdirSync(join(dir, "src")).find((f) => f.includes(".test."));
        if (own === undefined) throw new Error("the fixture has no test");
        const lock = JSON.stringify(join(shared, "lock"));
        const code = `${readFileSync(join(dir, "src", own), "utf8")}
test("has the shared thing to itself", async () => {
  const { mkdirSync, rmdirSync } = process.getBuiltinModule("node:fs");
  mkdirSync(${lock});
  await new Promise((done) => setTimeout(done, 1000));
  rmdirSync(${lock});
});
`;
        writeFileSync(join(dir, "src", own), code);
        writeFileSync(join(dir, other), code);
      });
      expect(r.err).toContain("Running one planted bug at a time");
      expect(r.code).toBe(0);
      const results = r.report().results as R[];
      expect(results.map((x) => x.status).sort()).toEqual(["Killed", "Killed", "Survived"]);
      expect(results.flatMap((x) => x.killedBy).join()).not.toContain("shared thing");
    },
    120_000,
  );

  it("reports the second setup of a script that starts the runner twice", async () => {
    const r = await cliWith({}, "named-test-scripts", (dir) => {
      const file = join(dir, "package.json");
      const pkg = JSON.parse(readFileSync(file, "utf8")) as { scripts: Record<string, string> };
      pkg.scripts.test = `${pkg.scripts["test:low"] ?? ""} && ${pkg.scripts["test:high"] ?? ""}`;
      writeFileSync(file, JSON.stringify(pkg));
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      'Mutagate did not run the tests of: "vitest run --root tests/b" in the script "test".',
    );
  }, 120_000);

  it("picks the tests from the imports when `vitest related` stops", async () => {
    // Vitest 2 to 4.0 do this when any test reaches a file Vite cannot parse. The Vitest used here
    // does not, so the config stops it instead.
    const r = await cliWith({}, "js-simple", (dir) => {
      writeFileSync(
        join(dir, "vitest.config.js"),
        'if (process.argv.includes("related")) throw new Error("Parse failure");\nexport default {};\n',
      );
      // Not related to the change: the run would stop if this were run.
      writeFileSync(
        join(dir, "src/other.test.js"),
        'import { test } from "vitest";\ntest("x", () => { throw new Error("must not run"); });\n',
      );
    });
    expect(r.err).toContain("Mutagate picks them from the imports");
    expect(r.code).toBe(0);
    expect((r.report().results as R[]).map((x) => x.status)).toEqual([
      "Survived",
      "Killed",
      "Killed",
    ]);
  }, 120_000);

  it("names the scripts that could be meant when the tests do not run", async () => {
    // Started as `test` says, the runner finds no test; the ones below are other scripts.
    const r = await cliWith({}, "named-test-scripts", (dir) => {
      const file = join(dir, "package.json");
      const pkg = JSON.parse(readFileSync(file, "utf8")) as { scripts: Record<string, string> };
      pkg.scripts.test = "vitest run --dir src --config vitest.low.config.js";
      writeFileSync(file, JSON.stringify(pkg));
    });
    expect(r.code).toBe(3);
    expect(r.err).toContain("No tests were found.");
    expect(r.err).toContain(
      'Or set "testScript" in mutagate.config.json to the package.json script that runs them (these start Vitest or Jest: test:low, test:high).',
    );
  }, 60_000);

  it("fixtures/browser-tests says which script may run a Playwright test", async () => {
    const r = await cli("browser-tests", "--quiet");
    expect(r.code).toBe(0);
    const { uncollectedTests } = r.report() as {
      uncollectedTests: { file: string; mayBeRunBy?: string }[];
    };
    expect(uncollectedTests.map((u) => [u.file, u.mayBeRunBy])).toEqual([
      ["e2e/half.spec.js", "test:e2e"],
    ]);
    expect(r.out).not.toContain("never runs");
  }, 120_000);

  it("fixtures/monorepo-package runs a package whose runner and imports are outside it", async () => {
    const r = await cliIn("packages/cart", "monorepo-package", "--quiet");
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    const { results } = r.report() as { results: R[] };
    const missed = results.filter((x) => x.status !== "Killed");
    expect(results.length).toBeGreaterThan(2);
    expect(missed.map((x) => [x.status, x.mutant.replacement])).toEqual([["Survived", ">="]]);
  }, 120_000);

  it("tries the only script that starts the runner when the test script starts another one", async () => {
    // As in nexu-io/openmotion: `test` is `node --test`, and Vitest needs the config of another script.
    const r = await cliWith({}, "named-test-scripts", (dir) => {
      const file = join(dir, "package.json");
      const pkg = JSON.parse(readFileSync(file, "utf8")) as { scripts: Record<string, string> };
      pkg.scripts = { test: "node --test", unit: pkg.scripts["test:high"] ?? "" };
      writeFileSync(file, JSON.stringify(pkg));
    });
    expect(r.err).toContain('the way the script "unit" does');
    expect(r.code).toBe(0);
    const results = r.report().results as R[];
    expect(results.find((x) => x.mutant.replacement === ">=")?.killedBy).toEqual([
      "tests/b/high.check.js > limit",
    ]);
  }, 120_000);

  it("lets Vite read packages at their real place, which is outside the work directory", async () => {
    // Vite up to 7 refuses `import x from "pkg/file?raw"` there ("Denied ID"). The Vite used here
    // does not, so the config makes the same check.
    const r = await cliWith({}, "js-simple", (dir) => {
      writeFileSync(
        join(dir, "vitest.config.js"),
        `import { realpathSync } from "node:fs";
let allow;
export default {
  plugins: [{
    name: "check",
    configureServer(server) { allow = server.config.server.fs.allow; },
    transform(code, id) {
      const real = realpathSync("node_modules/vite/package.json").replaceAll("\\\\", "/");
      if (id.includes("cart") && !allow.some((a) => real.startsWith(a + "/")))
        throw new Error("Denied ID " + real);
    },
  }],
};
`,
      );
    });
    expect(r.err).not.toContain("Denied ID");
    expect(r.code).toBe(0);
  }, 60_000);

  it("says which package to run in when it cannot run from the top of a monorepo", async () => {
    const r = await cliWith({}, "monorepo-package", (dir) => {
      // As in vercel/ai: the tests read files relative to their own package.
      writeFileSync(
        join(dir, "packages/cart/src/where.test.js"),
        `import { expect, test } from "vitest";
import "./cart.js";
test("runs in its package", () =>
  expect(process.getBuiltinModule("node:fs").existsSync("src/where.test.js")).toBe(true));
`,
      );
    });
    expect(r.code).toBe(3);
    expect(r.err).toContain("run Mutagate there, with --cwd packages/cart ");
  }, 60_000);

  it("runs in a package that has a runner config and no test script, as in an Nx workspace", async () => {
    const repo = fixtureRepo("monorepo-package");
    cleanups.push(repo.dispose);
    const pkg = join(repo.dir, "packages/cart");
    writeFileSync(join(pkg, "package.json"), '{ "name": "@fixture/cart", "type": "module" }');
    writeFileSync(join(pkg, "vitest.config.js"), "export default {};");
    const r = await runIn(pkg);
    expect(r.err).not.toContain("No supported test runner");
    expect(r.code).toBe(0);
  }, 60_000);

  it("fixtures/asserts-a-copy lists the file whose tests run it but check nothing", async () => {
    const r = await cli("asserts-a-copy", "--quiet");
    expect(r.code).toBe(0);
    const report = r.report() as {
      uncheckedFiles: { file: string; survived: number; linesRun: number[] }[];
      totals: { Killed: number; Survived: number };
    };
    expect(report.totals.Killed).toBe(0);
    expect(report.uncheckedFiles).toEqual([
      { file: "src/header.js", survived: report.totals.Survived, linesRun: [2, 3, 4] },
    ]);
    expect(r.out).toContain(
      "Tests run src/header.js (changed lines 2, 3, 4 ran) but catch none of its",
    );
  }, 120_000);

  it("fixtures/untested-file: one summary line for a file no test imports", async () => {
    const r = await cli("untested-file", "--quiet");
    expect(r.code).toBe(0);
    const report = r.report() as { results: { status: string; durationMs: number }[] };
    expect(report.results.length).toBeGreaterThan(3);
    expect(report.results.every((x) => x.status === "NoCoverage")).toBe(true);
    // The baseline found no related test at all, so no mutant starts the runner.
    expect(report.results.filter((x) => x.durationMs > 0)).toHaveLength(0);
    expect(r.out).toMatch(
      /src\/discount\.js: \d+ planted bugs on lines 2, 3; no test file imports this file/,
    );
    expect(r.out).not.toContain("src/discount.js:2:");
  }, 120_000);

  it("neither detector fires on fixtures/js-simple", async () => {
    const r = await cli("js-simple", "--quiet");
    const report = r.report() as { uncollectedTests: unknown[]; uncheckedFiles: unknown[] };
    expect(report.uncollectedTests).toEqual([]);
    expect(report.uncheckedFiles).toEqual([]);
    expect(r.out).not.toContain("never runs");
    expect(r.out).not.toContain("catch none");
  }, 120_000);

  it("explains a missing base with a fix", async () => {
    const r = await cli("js-simple", "--quiet", "--base", "origin/nope");
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/Cannot find the commit "origin\/nope"[\s\S]*Fix:/);
    const comment = readFileSync(join(r.dir, ".mutagate", "comment.md"), "utf8");
    expect(comment).toContain("### Mutagate did not run: it could not set up for this repository");
    expect(comment).toContain('Cannot find the commit "origin/nope"');
    expect(comment).toContain("against <code>origin/nope</code>");
  }, 60_000);

  it("records the base from mutagate.config.json when the run stops", async () => {
    const repo = fixtureRepo("js-simple");
    cleanups.push(repo.dispose);
    writeFileSync(join(repo.dir, "mutagate.config.json"), JSON.stringify({ base: "origin/nope" }));
    const code = await main(["run", "--cwd", repo.dir, "--quiet"], {
      out: () => undefined,
      err: () => undefined,
    });
    expect(code).toBe(2);
    const digest = JSON.parse(readFileSync(join(repo.dir, ".mutagate", "digest.json"), "utf8")) as {
      base: string;
      stopped?: { kind: string };
    };
    expect(digest).toMatchObject({ base: "origin/nope", stopped: { kind: "config" } });
  }, 60_000);

  it("still comments, with the first line only, after an internal error", async () => {
    const repo = fixtureRepo("js-simple");
    cleanups.push(repo.dispose);
    // A folder where the report file goes makes writing it fail after the run.
    mkdirSync(join(repo.dir, ".mutagate", "mutagate-report.json"), { recursive: true });
    const err: string[] = [];
    const code = await main(["run", "--cwd", repo.dir, "--base", "main", "--quiet"], {
      out: () => undefined,
      err: (s) => {
        err.push(s);
      },
    });
    expect(code).toBe(4);
    expect(err.join("\n")).toContain("Internal error:");
    const comment = readFileSync(join(repo.dir, ".mutagate", "comment.md"), "utf8");
    expect(comment).toContain("### Mutagate did not run: it hit an internal error");
    expect(comment).toContain("EISDIR");
    expect(comment).not.toMatch(/\n\s+at /); // no stack trace
  }, 120_000);

  it("names the failing tests in the comment when the suite already fails", async () => {
    const repo = fixtureRepo("js-simple");
    cleanups.push(repo.dispose);
    // In the changed file's own test file: the baseline runs only the related tests.
    const testFile = join(repo.dir, "src", "cart.test.js");
    writeFileSync(
      testFile,
      readFileSync(testFile, "utf8") +
        'test("is broken before any mutant", () => expect(1).toBe(2));\n',
    );
    const err: string[] = [];
    const code = await main(["run", "--cwd", repo.dir, "--base", "main", "--quiet"], {
      out: () => undefined,
      err: (s) => {
        err.push(s);
      },
    });
    expect(code).toBe(3);
    const comment = readFileSync(join(repo.dir, ".mutagate", "comment.md"), "utf8");
    expect(comment).toContain("### Mutagate did not run: the tests already fail on this change");
    expect(comment).toMatch(/- `[^`]*is broken before any mutant`/);
  }, 120_000);
});

describe("pull request outputs and the gate (real vitest runs)", () => {
  async function runIn(
    dir: string,
    env: Record<string, string>,
  ): Promise<{ code: number; out: string }> {
    const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    Object.assign(process.env, env);
    const out: string[] = [];
    try {
      const code = await main(["run", "--cwd", dir, "--base", "main", "--quiet"], {
        out: (s) => out.push(s),
        err: () => undefined,
      });
      return { code, out: out.join("\n") };
    } finally {
      for (const [k, v] of Object.entries(saved))
        if (v === undefined) Reflect.deleteProperty(process.env, k);
        else process.env[k] = v;
    }
  }

  it("writes digest, comment and summary, adds the summary to the job and records the pull request", async () => {
    const repo = fixtureRepo("js-simple");
    cleanups.push(repo.dispose);
    const tmp = mkdtempSync(join(tmpdir(), "mutagate-gh-"));
    cleanups.push(() => {
      rmSync(tmp, { recursive: true, force: true });
    });
    const event = join(tmp, "event.json");
    writeFileSync(
      event,
      JSON.stringify({ pull_request: { number: 7, head: { sha: "a".repeat(40) } } }),
    );
    const summaryFile = join(tmp, "summary");
    writeFileSync(summaryFile, "earlier step\n");
    const r = await runIn(repo.dir, { GITHUB_EVENT_PATH: event, GITHUB_STEP_SUMMARY: summaryFile });
    expect(r.code).toBe(0);
    const out = join(repo.dir, ".mutagate");
    const comment = readFileSync(join(out, "comment.md"), "utf8");
    expect(comment).toMatch(/^<!-- mutagate:sticky -->/);
    expect(comment).toContain("2 of 3 planted bugs caught");
    expect(comment).toContain("`src/cart.js:2`");
    expect(JSON.parse(readFileSync(join(out, "pr.json"), "utf8"))).toEqual({
      number: 7,
      headSha: "a".repeat(40),
    });
    const summary = readFileSync(summaryFile, "utf8");
    expect(readFileSync(join(out, "summary.md"), "utf8")).toBe(
      summary.slice("earlier step\n".length),
    );
    expect(summary.startsWith("earlier step\n## Mutagate: 2 of 3")).toBe(true);
    expect(JSON.parse(readFileSync(join(out, "digest.json"), "utf8"))).toMatchObject({
      digestVersion: 1,
      caught: 2,
      scored: 3,
    });
  }, 120_000);

  it("exits 1 with the reason when the configured gate fails, and 0 when it is met", async () => {
    const repo = fixtureRepo("js-simple");
    cleanups.push(repo.dispose);
    writeFileSync(
      join(repo.dir, "mutagate.config.json"),
      JSON.stringify({ gate: { failUnder: 70 } }),
    );
    const failed = await runIn(repo.dir, {});
    expect(failed.code).toBe(1);
    expect(failed.out).toContain(
      "Gate failed: mutation score 66.6% is under the 70% set in gate.failUnder.",
    );
    expect(readFileSync(join(repo.dir, ".mutagate", "comment.md"), "utf8")).toContain(
      "**Gate failed:**",
    );
    writeFileSync(
      join(repo.dir, "mutagate.config.json"),
      JSON.stringify({ gate: { failUnder: 66 } }),
    );
    expect((await runIn(repo.dir, {})).code).toBe(0);
  }, 180_000);

  it("exits 1 when the time budget ran out before the gate's bar could be shown to be met", async () => {
    const repo = fixtureRepo("js-simple");
    cleanups.push(repo.dispose);
    writeFileSync(
      join(repo.dir, "mutagate.config.json"),
      JSON.stringify({ timeBudgetSeconds: 0.001, gate: { failUnder: 1 } }),
    );
    const r = await runIn(repo.dir, {});
    expect(r.out).toContain("Gate failed: 3 of 3 planted bugs never ran");
    expect(r.code).toBe(1);
  }, 180_000);
});

describe("mutagate explain and ignore (real vitest runs)", () => {
  it("explains the survivor, ignores it by prefix, and the next run reports it as Ignored with the reason", async () => {
    const r = await cli("js-simple", "--quiet");
    const results = r.report().results as (R & { mutant: { id: string } })[];
    const survivor = results.find((x) => x.status === "Survived");
    if (!survivor) throw new Error("no survivor");
    const id = survivor.mutant.id;
    const run = async (...args: string[]) => {
      const out: string[] = [];
      const err: string[] = [];
      const code = await main([...args, "--cwd", r.dir], {
        out: (s) => out.push(s),
        err: (s) => err.push(s),
      });
      return { code, out: out.join("\n"), err: err.join("\n") };
    };

    const ex = await run("explain", id.slice(0, 6));
    expect(ex.code).toBe(0);
    expect(ex.out).toContain(`Mutant ${id} at src/cart.js:2:13`);
    expect(ex.out).toContain("Change:     >  ->  >=");
    expect(ex.out).toContain("Result:     Survived");
    expect(ex.out).toContain("Gap:        suspected");

    expect((await run("explain", "ffffffff")).code).toBe(2);
    expect((await run("explain", "nothex")).err).toContain("is not a mutant id");
    const noReason = await run("ignore", id);
    expect(noReason.code).toBe(2);
    expect(noReason.err).toContain("ignore needs a reason");

    const ig = await run("ignore", id.slice(0, 6), "--reason", "limit is inclusive by design");
    expect(ig.code).toBe(0);
    expect(ig.out).toBe(
      `Ignored ${id}: limit is inclusive by design\nRecorded in mutagate.config.json. Commit it so CI ignores it too.`,
    );
    const config = JSON.parse(readFileSync(join(r.dir, "mutagate.config.json"), "utf8")) as {
      ignore: { id: string; reason: string }[];
    };
    expect(config.ignore).toEqual([{ id, reason: "limit is inclusive by design" }]);

    const out: string[] = [];
    const code = await main(["run", "--cwd", r.dir, "--base", "main", "--quiet"], {
      out: (s) => out.push(s),
      err: () => undefined,
    });
    expect(code).toBe(0);
    const again = JSON.parse(
      readFileSync(join(r.dir, ".mutagate", "mutagate-report.json"), "utf8"),
    ) as { results: (R & { mutant: { id: string }; detail?: string })[]; gaps: unknown[] };
    expect(again.results.find((x) => x.mutant.id === id)).toMatchObject({
      status: "Ignored",
      detail: "ignored in config: limit is inclusive by design",
    });
    expect(again.results.filter((x) => x.status === "Killed")).toHaveLength(2);
    expect(again.gaps).toEqual([]);
  }, 240_000);
});

describe("mutagate argument handling", () => {
  const io = () => {
    const out: string[] = [];
    const err: string[] = [];
    return { io: { out: (s: string) => out.push(s), err: (s: string) => err.push(s) }, out, err };
  };
  it("prints help and exits 2 without a command", async () => {
    const { io: x, out } = io();
    expect(await main([], x)).toBe(2);
    expect(out.join("")).toContain("Usage:");
  });
  it("rejects unknown commands and bad numbers with exit code 2", async () => {
    expect(await main(["explode"], io().io)).toBe(2);
    expect(await main(["run", "--max-mutants", "0"], io().io)).toBe(2);
  });

  // The next three close gaps Mutagate found in this code on its own pull request (run
  // 47076165010): an unchecked error message, its exit code, and the 12-character boundary.
  const emptyDir = (report?: object) => {
    const dir = mkdtempSync(join(tmpdir(), "mutagate-cli-"));
    if (report) {
      mkdirSync(join(dir, ".mutagate"));
      writeFileSync(join(dir, ".mutagate", "mutagate-report.json"), JSON.stringify(report));
    }
    return dir;
  };
  it("explain without a report says which file is missing and how to make it, exit 2", async () => {
    const dir = emptyDir();
    const { io: x, err } = io();
    expect(await main(["explain", "abcdef", "--cwd", dir], x)).toBe(2);
    expect(err.join("")).toContain(
      `No report at ${join(dir, ".mutagate", "mutagate-report.json")}`,
    );
    expect(err.join("")).toContain('run "mutagate run" first');
    rmSync(dir, { recursive: true, force: true });
  });
  it("ignore with an unreadable mutagate.config.json says so on stderr and exits 2", async () => {
    const dir = emptyDir();
    writeFileSync(join(dir, "mutagate.config.json"), "{ not json");
    const { io: x, out, err } = io();
    expect(await main(["ignore", "aaaaaaaaaaaa", "--reason", "x", "--cwd", dir], x)).toBe(2);
    expect(err.join("")).toContain("mutagate.config.json is not valid JSON.");
    expect(out.join("")).toBe("");
    rmSync(dir, { recursive: true, force: true });
  });
  it("ignore takes a full 12-character id the report does not list, but not a short one", async () => {
    const dir = emptyDir({ results: [] });
    const short = io();
    expect(await main(["ignore", "aaaaaaaaaaa", "--reason", "x", "--cwd", dir], short.io)).toBe(2);
    expect(short.err.join("")).toContain("No mutant aaaaaaaaaaa in the last report.");
    expect(existsSync(join(dir, "mutagate.config.json"))).toBe(false);
    expect(await main(["ignore", "aaaaaaaaaaaa", "--reason", "x", "--cwd", dir], io().io)).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "mutagate.config.json"), "utf8"))).toEqual({
      ignore: [{ id: "aaaaaaaaaaaa", reason: "x" }],
    });
    rmSync(dir, { recursive: true, force: true });
  });
});
