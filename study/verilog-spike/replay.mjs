// Replays results/bugs.json, the 240 planted bugs of the trial, against the original projects.
//
//   node replay.mjs               re-prove every saved test: 3 of 3 passes on the original, then a failure on the bug
//   node replay.mjs --testbench   also run each project's own testbench on every bug and compare the outcome
//
// Needs Icarus Verilog (iverilog, vvp) on the PATH and ./fetch-designs.sh run once. No npm packages.
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { verdict } from "./scripts/verdict.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const designs = new Map(JSON.parse(readFileSync(join(here, "designs.json"), "utf8")).map((d) => [d.name, d]));
const bugs = JSON.parse(readFileSync(join(here, "results", "bugs.json"), "utf8"));

/** Compile and run; `top` is the module to start from, when it must be named. */
function simulate(files, include, dir, { top, timeoutMs = 120_000 } = {}) {
  const out = join(dir, "sim.vvp");
  const args = ["-g2012", ...include.map((i) => `-I${i}`), ...(top ? ["-s", top] : []), "-o", out, ...files];
  const build = spawnSync("iverilog", args, { encoding: "utf8", cwd: dir });
  if (build.status !== 0) return { compiled: false, out: build.stderr };
  const run = spawnSync("vvp", ["-n", out, "-none"], { encoding: "utf8", cwd: dir, timeout: Math.round(timeoutMs) });
  return {
    compiled: true,
    timedOut: run.error?.code === "ETIMEDOUT",
    code: run.status,
    out: run.stdout + run.stderr,
  };
}

let bad = 0;
let proved = 0;
const baselines = new Map();
for (const bug of bugs) {
  const d = designs.get(bug.design);
  const root = join(here, "designs", d.dir);
  const include = d.inc.map((i) => join(root, i));
  const original = d.rtl.map((f) => join(root, f));
  const source = readFileSync(join(root, bug.file), "utf8");
  if (source.slice(bug.start, bug.end) !== bug.original)
    throw new Error(`${bug.id}: the source does not match the recorded commit`);
  const dir = mkdtempSync(join(tmpdir(), "replay-"));
  mkdirSync(join(dir, "work"));
  const planted = join(dir, basename(bug.file));
  writeFileSync(planted, source.slice(0, bug.start) + bug.replacement + source.slice(bug.end));
  const withBug = d.rtl.map((f) => (f === bug.file ? planted : join(root, f)));
  const label = `${bug.design} ${bug.module}:${bug.line} ${bug.operator}`;

  if (bug.outcome === "proven") {
    const test = join(here, bug.test);
    const passes = (r) => r.compiled && r.code === 0 && /^PASS$/m.test(r.out);
    const onOriginal = [1, 2, 3].map(() =>
      passes(simulate([...original, test], include, dir, { top: "kill_tb" })),
    );
    const onBug = simulate([...withBug, test], include, dir, { top: "kill_tb" });
    if (onOriginal.every(Boolean) && onBug.code === 1 && /^FAIL: /m.test(onBug.out)) proved++;
    else {
      bad++;
      console.log(`NOT PROVEN  ${label}  original ${onOriginal.join("/")}  bug exit ${onBug.code}`);
    }
  }
  if (process.argv.includes("--testbench")) {
    const tb = d.tb.map((f) => join(root, f));
    if (!baselines.has(bug.design)) {
      const started = performance.now();
      baselines.set(bug.design, {
        run: simulate([...original, ...tb], include, dir),
        ms: performance.now() - started,
      });
    }
    const base = baselines.get(bug.design);
    const r = simulate([...withBug, ...tb], include, dir, { timeoutMs: Math.max(4 * base.ms + 3000, 8000) });
    const got = r.compiled ? verdict(base.run, r) : "does-not-compile";
    if (got !== bug.testbench) {
      bad++;
      console.log(`DIFFERENT  ${label}  recorded ${bug.testbench}, now ${got}`);
    }
  }
  rmSync(dir, { recursive: true, force: true });
}
console.log(
  `${proved} of ${bugs.filter((b) => b.outcome === "proven").length} tests re-proved, ${bad} problems`,
);
process.exitCode = bad ? 1 : 0;
