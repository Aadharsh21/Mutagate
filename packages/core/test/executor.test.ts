import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readDiff } from "../src/diff/git.js";
import {
  baseline,
  classify,
  errorLines,
  execute,
  runLimits,
  runTests,
  testInvocation,
  TIME_BUDGET_REACHED,
  withoutReport,
  type Baseline,
  type MutantResult,
} from "../src/execute/executor.js";
import { copiesThatFit, WorkDir } from "../src/execute/workdir.js";
import { findUnchecked, lineCoverage, probesFor } from "../src/detect/unchecked.js";
import { ruleMutants } from "../src/mutants/rule.js";
import { isFileSkip, targetFile, type Target } from "../src/target/targeter.js";
import { fixtureRepo } from "./helpers/fixture-repo.js";

describe("runLimits", () => {
  it("gives each parallel run its share of the cores and a timeout scaled to match", () => {
    // Alone: the baseline's own speed, all cores (Phase 4 formula).
    expect(runLimits(80_000, 1, 4)).toEqual({ timeoutMs: 245_000 });
    expect(runLimits(1_000, 1, 4)).toEqual({ timeoutMs: 15_000 });
    // Four at once on four cores: one worker each, so up to four times slower than the
    // baseline, which used every core (seen on PR #20: every mutant timed out at 3x).
    expect(runLimits(80_000, 4, 4)).toEqual({ timeoutMs: 965_000, maxWorkers: 1 });
    expect(runLimits(10_000, 2, 8)).toEqual({ timeoutMs: 65_000, maxWorkers: 4 });
    // More runs than cores: still at least one worker each.
    expect(runLimits(10_000, 4, 2)).toEqual({ timeoutMs: 125_000, maxWorkers: 1 });
  });
});

describe("testInvocation", () => {
  it("passes the worker cap, the related file and bail through to the runner", () => {
    const args = (o: Parameters<typeof testInvocation>[3]) =>
      testInvocation("jest", "/r", "/t/o.json", o).args;
    expect(args({ bail: false, maxWorkers: 2 })).toContain("--maxWorkers=2");
    expect(args({ bail: false }).some((a) => a.startsWith("--maxWorkers"))).toBe(false);
    expect(args({ bail: false, related: "src/a.ts" })).toEqual(
      expect.arrayContaining(["--findRelatedTests", "src/a.ts"]),
    );
    expect(args({ bail: false, only: "src/a.test.ts" })).toEqual(
      expect.arrayContaining(["--runTestsByPath", "src/a.test.ts"]),
    );
  });
});

describe("errorLines", () => {
  it("names the error, not the source dump Vitest prints after it", () => {
    const vitest = [
      "⎯⎯⎯⎯ Unhandled Errors ⎯⎯⎯⎯",
      'Error: Failed to resolve entry for package "@shop/core".',
      " ❯ packageEntryFailure node_modules/vite/dist/node/chunks/dep.js:1:2",
      'Error: Failed to resolve entry for package "@shop/core".',
      "Serialized Error: { code: 'ERR_RESOLVE', pluginCode: 'import { a } from \"a\";",
      "  expect(a).toBe(1);",
      "});",
      "' }",
    ].join("\n");
    expect(errorLines(vitest)).toBe('Error: Failed to resolve entry for package "@shop/core".');
  });

  it("falls back to the end of the output, and cuts very long lines", () => {
    expect(errorLines("a\nb\nc\n\nd\ne\nf\n")).toBe("b\nc\nd\ne\nf");
    expect(errorLines("")).toBe("");
    expect(errorLines(`TypeError: ${"x".repeat(5000)}`).length).toBe(303);
  });

  it("finds indented errors, and quotes at most three different ones", () => {
    expect(errorLines("  Error: a \nError: b\nError: b\nError: c\nError: d")).toBe(
      "Error: a\nError: b\nError: c",
    );
  });

  it("cuts a line only when it is longer than 300 characters", () => {
    const line = `Error: ${"x".repeat(293)}`;
    expect(errorLines(line)).toBe(line);
    expect(errorLines(`${line}y`)).toBe(`${line}...`);
  });
});

describe("classify", () => {
  const ok = { timedOut: false, exitCode: 1 };
  const report = (
    o: Partial<{
      total: number;
      failed: string[];
      passed: string[];
      suiteErrors: number;
      reported: boolean;
    }>,
  ) => ({ reported: true, total: 2, failed: [], passed: [], suiteErrors: 0, ...o });
  it.each([
    ["timeout", { timedOut: true, exitCode: null }, report({}), "Timeout"],
    ["no report", ok, report({ reported: false }), "RuntimeError"],
    ["assertion failure", ok, report({ failed: ["a > t"] }), "Killed"],
    ["suite failed to load", ok, report({ suiteErrors: 1 }), "RuntimeError"],
    ["no tests related", { timedOut: false, exitCode: 0 }, report({ total: 0 }), "NoCoverage"],
    ["all passed", { timedOut: false, exitCode: 0 }, report({ passed: ["a > t"] }), "Survived"],
  ] as const)("%s -> %s", (_name, run, outcome, want) => {
    expect(
      classify(
        run,
        {
          ...outcome,
          failed: [...outcome.failed],
          passed: [...outcome.passed],
          messages: [],
          brokenSuites: [],
        },
        new Set(),
      ).status,
    ).toBe(want);
  });

  it("never counts a flaky test as a killer", () => {
    expect(
      classify(
        { timedOut: false, exitCode: 1 },
        {
          reported: true,
          brokenSuites: [],
          total: 2,
          failed: ["f > flaky"],
          passed: [],
          suiteErrors: 0,
          messages: [],
        },
        new Set(["f > flaky"]),
      ).status,
    ).toBe("Survived");
  });
});

describe("executor on fixtures/js-simple (real vitest runs)", () => {
  let repo: ReturnType<typeof fixtureRepo>;
  let work: WorkDir;
  let results: MutantResult[];
  let base: Baseline;
  let t: Target;

  beforeAll(async () => {
    repo = fixtureRepo("js-simple");
    const [file] = await readDiff(repo.dir, "main");
    if (!file) throw new Error("no diff");
    const code = readFileSync(join(repo.dir, file.path), "utf8");
    const target = targetFile(file.path, code, file.ranges);
    if (isFileSkip(target)) throw new Error(target.reason);
    t = target;
    work = WorkDir.create(repo.dir);
    base = await baseline(work, "vitest");
    results = await execute(work, ruleMutants(t), new Map([[file.path, code]]), base, {
      runner: "vitest",
      timeBudgetMs: 120_000,
    });
  }, 180_000);

  afterAll(() => {
    work.dispose();
    repo.dispose();
  });

  it("kills M2 and M3 and lets M1 (> to >=) survive, as in the builder's guide", () => {
    expect(results.map((r) => `${r.mutant.original}->${r.mutant.replacement} ${r.status}`)).toEqual(
      [">->>= Survived", ">-><= Killed", "false->true Killed"],
    );
  });

  it("names the test that killed each mutant", () => {
    expect(results.find((r) => r.mutant.replacement === "true")?.killedBy).toEqual([
      "src/cart.test.js > over limit",
    ]);
  });

  it("measures which changed lines the related tests run, when the baseline brought none", async () => {
    // Line 3 (the logging call) is arid, so only lines 2 and 4 are probed; both tests run them.
    const cov = await lineCoverage(work, "vitest", base, [t]);
    expect(cov.get(t.path)).toEqual({ probed: [2, 4], hit: [2, 4], tests: 2 });
    expect(await findUnchecked(work, "vitest", base, [{ target: t, survived: 1 }])).toEqual([
      { file: t.path, survived: 1, linesRun: [2, 4] },
    ]);
    // Known coverage is used as given, without another run.
    const known = new Map([[t.path, { probed: [2, 4], hit: [], tests: 2 }]]);
    expect(await findUnchecked(work, "vitest", base, [{ target: t, survived: 1 }], known)).toEqual([
      { file: t.path, survived: 1, linesRun: [] },
    ]);
  }, 120_000);

  it("concludes nothing about a file whose probed run did not pass like the baseline", async () => {
    const extra = join(work.path, "src", "zz-fails.test.js");
    writeFileSync(
      extra,
      'import { expect, test } from "vitest";\nimport { canCheckout } from "./cart.js";\ntest("fails", () => expect(canCheckout(1, 2)).toBe(false));\n',
    );
    try {
      expect((await lineCoverage(work, "vitest", base, [t])).size).toBe(0);
    } finally {
      rmSync(extra);
    }
  }, 120_000);

  it("leaves the work directory and the repository unchanged", () => {
    expect(readFileSync(join(work.path, "src/cart.js"), "utf8")).toBe(
      readFileSync(join(repo.dir, "src/cart.js"), "utf8"),
    );
  });
});

describe("parallel execution on fixtures/twenty-lines (real vitest runs)", () => {
  it("gives the same results, in the same order, with three work directories as with one", async () => {
    const repo = fixtureRepo("twenty-lines");
    const works = [WorkDir.create(repo.dir), WorkDir.create(repo.dir), WorkDir.create(repo.dir)];
    try {
      const [file] = await readDiff(repo.dir, "main");
      if (!file) throw new Error("no diff");
      const code = readFileSync(join(repo.dir, file.path), "utf8");
      const t = targetFile(file.path, code, file.ranges);
      if (isFileSkip(t)) throw new Error(t.reason);
      const mutants = ruleMutants(t);
      const first = works[0] as WorkDir;
      const base = await baseline(first, "vitest");
      const sources = new Map([[file.path, code]]);
      const opts = { runner: "vitest" as const, timeBudgetMs: 300_000 };
      const shape = (rs: MutantResult[]) =>
        rs.map((r) => [r.mutant.id, r.status, r.killedBy ?? []]);
      const one = await execute(first, mutants, sources, base, opts);
      let seen = 0;
      const three = await execute(works, mutants, sources, base, {
        ...opts,
        onProgress: (done) => {
          seen = done;
        },
      });
      expect(mutants.length).toBeGreaterThan(5);
      expect(one.map((r) => r.mutant.id)).toEqual(mutants.map((m) => m.id));
      expect(shape(three)).toEqual(shape(one));
      expect(seen).toBe(mutants.length);
      for (const w of works) expect(readFileSync(join(w.path, file.path), "utf8")).toBe(code);
    } finally {
      for (const w of works) w.dispose();
      repo.dispose();
    }
  }, 600_000);
});

describe("the time budget is a hard limit (real vitest runs)", () => {
  it.each([1, 2])(
    "stops a planted bug that never ends when the budget is spent, with %i work directories",
    async (copies) => {
      const repo = fixtureRepo("js-simple");
      const works: WorkDir[] = [];
      try {
        const [file] = await readDiff(repo.dir, "main");
        if (!file) throw new Error("no diff");
        const code = readFileSync(join(repo.dir, file.path), "utf8");
        const t = targetFile(file.path, code, file.ranges);
        if (isFileSkip(t)) throw new Error(t.reason);
        const [m] = ruleMutants(t);
        if (!m) throw new Error("no mutant");
        const original = "total > limit";
        const start = code.indexOf(original);
        const end = start + original.length;
        const endless = { ...m, original, start, end, replacement: "(() => { for (;;); })()" };
        for (let i = 0; i < copies; i++) works.push(WorkDir.create(repo.dir));
        // One more than can start at once: the last one must not get a budget of its own.
        const planted = Array.from({ length: copies + 1 }, () => endless);
        // A suite of 60 s would let this planted bug run for 3 minutes, or 6 with two at once.
        const base: Baseline = { durationMs: 60_000, tests: 2, flaky: [], failing: [] };
        const t0 = performance.now();
        const results = await execute(works, planted, new Map([[file.path, code]]), base, {
          runner: "vitest",
          timeBudgetMs: 6000,
        });
        const took = performance.now() - t0;
        expect(took).toBeGreaterThan(5500);
        expect(took).toBeLessThan(15_000);
        // Nobody knows if the tests catch it, so it is neither caught nor missed.
        expect(results.map((r) => [r.status, r.detail])).toEqual(
          planted.map(() => ["Ignored", TIME_BUDGET_REACHED]),
        );
      } finally {
        for (const w of works) w.dispose();
        repo.dispose();
      }
    },
    60_000,
  );
});

describe("a file no test imports (real vitest runs)", () => {
  it("starts the runner once, then marks the file's other mutants NoCoverage", async () => {
    const repo = fixtureRepo("js-simple");
    rmSync(join(repo.dir, "src", "cart.test.js"));
    writeFileSync(
      join(repo.dir, "src", "other.test.js"),
      'import { test } from "vitest";\ntest("x", () => {});\n',
    );
    const work = WorkDir.create(repo.dir);
    try {
      const [file] = await readDiff(repo.dir, "main");
      if (!file) throw new Error("no diff");
      const code = readFileSync(join(repo.dir, file.path), "utf8");
      const t = targetFile(file.path, code, file.ranges);
      if (isFileSkip(t)) throw new Error(t.reason);
      const mutants = ruleMutants(t);
      const base = await baseline(work, "vitest");
      const results = await execute(work, mutants, new Map([[file.path, code]]), base, {
        runner: "vitest",
        timeBudgetMs: 300_000,
      });
      expect(results.every((r) => r.status === "NoCoverage")).toBe(true);
      expect(results.filter((r) => r.durationMs > 0)).toHaveLength(1);
      expect(results.slice(1).every((r) => r.detail === "no test file imports this file")).toBe(
        true,
      );
    } finally {
      work.dispose();
      repo.dispose();
    }
  }, 300_000);
});

describe("copiesThatFit", () => {
  it("lets copies use at most half the free disk", () => {
    expect(copiesThatFit(1e9, 10e9, 3)).toBe(3);
    expect(copiesThatFit(1e9, 4e9, 3)).toBe(2);
    expect(copiesThatFit(1e9, 1e9, 3)).toBe(0);
    expect(copiesThatFit(0, 0, 3)).toBe(3);
  });
});

describe("baseline scoped to the changed files (real vitest runs)", () => {
  it("ignores a failing test that no changed file affects, and counts only related tests", async () => {
    const repo = fixtureRepo("js-simple");
    writeFileSync(
      join(repo.dir, "src", "unrelated.test.js"),
      'import { expect, test } from "vitest";\ntest("broken elsewhere", () => expect(1).toBe(2));\n',
    );
    const work = WorkDir.create(repo.dir);
    try {
      // The message quotes the error itself, not only the name of the test.
      await expect(baseline(work, "vitest")).rejects.toThrow(
        /^Tests fail on unchanged code\.[^]*The first one: .*AssertionError: expected 1 to be 2/,
      );
      const b = await baseline(work, "vitest", undefined, ["src/cart.js"]);
      expect(b.tests).toBe(2);
      expect(b.flaky).toEqual([]);
    } finally {
      work.dispose();
      repo.dispose();
    }
  }, 300_000);

  it("finds the related tests when the Vitest config moves its root to a folder", async () => {
    // Vitest reads the file names of `vitest related` from its own root, not from where it starts.
    const repo = fixtureRepo("js-simple");
    writeFileSync(join(repo.dir, "vitest.config.js"), 'export default { root: "src" };\n');
    const work = WorkDir.create(repo.dir);
    try {
      const b = await baseline(work, "vitest", undefined, ["src/cart.js"]);
      expect(b.tests).toBe(2);
      const only = await runTests(work, "vitest", 7, {
        only: "src/cart.test.js",
        bail: false,
        timeoutMs: 60_000,
      });
      expect(only.outcome.total).toBe(2);
    } finally {
      work.dispose();
      repo.dispose();
    }
  }, 300_000);

  it("says which error stopped the runner when it wrote no report", async () => {
    const repo = fixtureRepo("js-simple");
    writeFileSync(join(repo.dir, "vitest.config.js"), 'throw new Error("DB_URL is not set");\n');
    const work = WorkDir.create(repo.dir);
    try {
      const what = baseline(work, "vitest");
      await expect(what).rejects.toThrow(/wrote no report[^]*Error: DB_URL is not set/);
      // No other script here starts a runner, so none is listed.
      await expect(what).rejects.toThrow(/package\.json script that runs them\.$/);
    } finally {
      work.dispose();
      repo.dispose();
    }
  }, 120_000);

  it("finds the error in colored output", () => {
    const red = "\u001b[31m\u001b[1mRollupError\u001b[22m: Parse failure\u001b[39m";
    expect(errorLines(`one\n${red}\n1 | # doc\n2 |\n3 |\n4 |\n5 |`)).toBe(
      "RollupError: Parse failure",
    );
  });

  it("returns zero related tests, not an error, when only other files have tests", async () => {
    const repo = fixtureRepo("untested-file");
    const work = WorkDir.create(repo.dir);
    try {
      const b = await baseline(work, "vitest", undefined, ["src/discount.js"]);
      expect(b.tests).toBe(0);
    } finally {
      work.dispose();
      repo.dispose();
    }
  }, 300_000);
});

describe("withoutReport", () => {
  const none = {
    reported: false,
    total: 0,
    failed: [],
    passed: [],
    suiteErrors: 0,
    brokenSuites: [],
    messages: [],
  };
  it("reads 'No test files found' without a report as zero tests, and anything else as no report", () => {
    const run = (stdout: string, timedOut = false) => ({ stdout, stderr: "", timedOut });
    expect(withoutReport(none, run("\nNo test files found, exiting with code 1\n"))).toMatchObject({
      reported: true,
      total: 0,
    });
    expect(withoutReport(none, run("No tests found, exiting with code 1"))).toMatchObject({
      reported: true,
    });
    expect(withoutReport(none, run("Segmentation fault")).reported).toBe(false);
    expect(withoutReport(none, run("No test files found", true)).reported).toBe(false);
  });
});

describe("WorkDir in a monorepo package", () => {
  it("copies the package, keeps its neighbours reachable and the original unchanged", () => {
    const top = mkdtempSync(join(tmpdir(), "mutagate-mono-"));
    try {
      for (const d of [".git", "node_modules/dep", "packages/a/src", "packages/b"])
        mkdirSync(join(top, d), { recursive: true });
      writeFileSync(join(top, "tsconfig.json"), "{}");
      writeFileSync(join(top, "packages/a/src/a.js"), "a");
      writeFileSync(join(top, "packages/b/b.js"), "b");
      symlinkSync(join(top, "gone"), join(top, "dangling"));
      const first = WorkDir.create(join(top, "packages/a"));
      const second = first.copy();
      for (const w of [first, second]) {
        expect(readFileSync(join(w.path, "../b/b.js"), "utf8")).toBe("b");
        expect(existsSync(join(w.path, "../../node_modules/dep"))).toBe(true);
        expect(existsSync(join(w.path, "../../.git"))).toBe(false);
        expect(readFileSync(join(w.path, "../../tsconfig.json"), "utf8")).toBe("{}");
        writeFileSync(join(w.path, "src/a.js"), "mutant");
        writeFileSync(join(w.path, "../../tsconfig.json"), "changed");
        w.dispose();
      }
      expect(readFileSync(join(top, "packages/a/src/a.js"), "utf8")).toBe("a");
      expect(readFileSync(join(top, "tsconfig.json"), "utf8")).toBe("{}");
      expect(readFileSync(join(top, "packages/b/b.js"), "utf8")).toBe("b");
    } finally {
      rmSync(top, { recursive: true, force: true });
    }
  });
});

describe("WorkDir.guarded", () => {
  it("undoes files added, changed or removed during the run, except the ones kept", async () => {
    const src = mkdtempSync(join(tmpdir(), "mutagate-guard-"));
    writeFileSync(join(src, "a.txt"), "a");
    writeFileSync(join(src, "b.txt"), "b");
    writeFileSync(join(src, "keep.txt"), "k");
    const work = WorkDir.create(src);
    try {
      const { value, undone } = await work.guarded(["keep.txt"], async () => {
        await Promise.resolve();
        writeFileSync(join(work.path, "a.txt"), "changed!");
        rmSync(join(work.path, "b.txt"));
        writeFileSync(join(work.path, "new.json"), "{}");
        writeFileSync(join(work.path, "keep.txt"), "kept change");
        return 7;
      });
      expect(value).toBe(7);
      expect(undone).toEqual(["a.txt", "b.txt", "new.json"]);
      expect(readFileSync(join(work.path, "a.txt"), "utf8")).toBe("a");
      expect(readFileSync(join(work.path, "b.txt"), "utf8")).toBe("b");
      expect(existsSync(join(work.path, "new.json"))).toBe(false);
      expect(readFileSync(join(work.path, "keep.txt"), "utf8")).toBe("kept change");
    } finally {
      work.dispose();
      rmSync(src, { recursive: true, force: true });
    }
  });
});

describe("baseline probes (real vitest runs)", () => {
  it("records which changed lines the tests ran, from the second run", async () => {
    const repo = fixtureRepo("js-simple");
    const work = WorkDir.create(repo.dir);
    try {
      const code = readFileSync(join(repo.dir, "src/cart.js"), "utf8");
      const t = targetFile("src/cart.js", code, [{ start: 1, end: code.split("\n").length }]);
      if (isFileSkip(t)) throw new Error(t.reason);
      const probes = probesFor([t], work.tmp);
      expect(probes).toHaveLength(1);
      const b = await baseline(work, "vitest", undefined, ["src/cart.js"], probes);
      const c = b.coverage?.get("src/cart.js");
      expect(c?.probed.length).toBeGreaterThan(0);
      expect(b.pickedByImports).toBeUndefined();
      expect(c?.hit).toEqual(c?.probed);
      expect(readFileSync(join(work.path, "src/cart.js"), "utf8")).toBe(code);
    } finally {
      work.dispose();
      repo.dispose();
    }
  }, 300_000);

  it("drops coverage and runs again without probes when only the probed run fails", async () => {
    const repo = fixtureRepo("js-simple");
    const work = WorkDir.create(repo.dir);
    try {
      const code = readFileSync(join(repo.dir, "src/cart.js"), "utf8");
      const broken = {
        file: "src/cart.js",
        original: code,
        probed: code.replace("return true;", "throw new Error('probe broke it');"),
        marker: join(work.tmp, "m.log"),
        lines: [2],
      };
      const b = await baseline(work, "vitest", undefined, ["src/cart.js"], [broken]);
      expect(b.coverage).toBeUndefined();
      expect(b.flaky).toEqual([]);
      expect(b.tests).toBe(2);
    } finally {
      work.dispose();
      repo.dispose();
    }
  }, 300_000);
});
