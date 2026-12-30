// Runs the round 2 engine on one set of bugs and saves progress after each one.
//
//   node run.mjs tuning                the 130 missed bugs of the first trial, from ../results/bugs.json
//   node run.mjs heldout-a             the projects in heldout-a.json
//   ONLY=siphash JOBS=2 node run.mjs … one project, two at a time
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DESIGNS, WORK, mutantsOf, sample, sh } from "../scripts/lib.mjs";
import { verdict } from "../scripts/verdict.mjs";
import { settle, structure } from "./engine.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const set = process.argv[2];
const tuning = set === "tuning";
const designs = JSON.parse(readFileSync(tuning ? join(here, "../designs.json") : join(here, `${set}.json`), "utf8")).filter((d) => !process.env.ONLY || (d.name ?? d.repo).includes(process.env.ONLY));
const work = join(WORK, `round2-${set}`);
mkdirSync(work, { recursive: true });
const log = join(work, "results.jsonl");
const done = new Set(existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).map((r) => `${r.design} ${r.id}`) : []);
const recorded = tuning ? JSON.parse(readFileSync(join(here, "../results/bugs.json"), "utf8")) : null;

const jobs = [];
for (const raw of designs) {
  const name = raw.name ?? raw.repo;
  const root = join(DESIGNS, raw.dir ?? raw.repo);
  const d = { name, std: raw.std ?? "2012", tbtop: raw.tbtop, rtl: raw.rtl.map((f) => join(root, f)), tb: raw.tb.map((f) => join(root, f)), inc: raw.inc.map((f) => join(root, f)) };
  const dir = join(work, name.replace(/\W+/g, "_"));
  const cached = join(dir, "structure.json");
  mkdirSync(join(dir, "probe"), { recursive: true });
  jobs.push({ d, dir, cached, root });
}
const JOBS = Number(process.env.JOBS ?? 4);
const each = async (list, n, f) => {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) await f(list[i++]); }));
};
await each(jobs, JOBS, async (j) => {
  if (!existsSync(j.cached)) writeFileSync(j.cached, JSON.stringify(await structure(j.d, join(j.dir, "probe"))));
  j.mods = JSON.parse(readFileSync(j.cached, "utf8"));
});

const todo = [];
for (const j of jobs) {
  const pool = tuning
    ? recorded.filter((b) => b.design === j.d.name && ["proven", "harmless", "undecided"].includes(b.outcome)).map((b) => ({ ...b, path: join(j.root, b.file), was: b.outcome }))
    : sample(j.d.rtl.flatMap((f) => mutantsOf(f, readFileSync(f, "utf8")).ms.filter((m) => m.mutatorName !== "EdgeSwap")), 40).map((m) => ({ id: m.id, path: m.file, line: m.location.start.line, operator: m.mutatorName, start: m.start, end: m.end, original: m.original, replacement: m.replacement }));
  for (const b of pool) if (!done.has(`${j.d.name} ${b.id}`)) todo.push({ j, b });
}
console.log(`${jobs.length} projects, ${todo.length} bugs to do`);
if (process.env.LIST) process.exit();

const runTb = async (d, w, files, timeout) => {
  const c = await sh("iverilog", [`-g${d.std}`, ...d.inc.map((i) => "-I" + i), ...(d.tbtop ? ["-s", d.tbtop] : []), "-o", "t.vvp", ...files, ...d.tb], { cwd: w });
  return c.code !== 0 ? { broken: c.out } : sh("vvp", ["-n", "t.vvp", "-none"], { cwd: w, timeout });
};
let nth = 0;
await each(todo, JOBS, async ({ j, b }) => {
  const w = join(j.dir, "bugs", b.id);
  mkdirSync(join(w, "work"), { recursive: true });
  const row = { design: j.d.name, id: b.id, file: b.path.slice(j.root.length + 1), line: b.line, operator: b.operator, start: b.start, end: b.end, original: b.original, replacement: b.replacement, ...(b.was ? { was: b.was } : {}) };
  try {
    if (tuning) row.testbench = b.testbench;
    else {
      j.base ??= (async () => {
        const t = performance.now();
        const run = await runTb(j.d, w, j.d.rtl, 120000);
        return { run, ms: performance.now() - t };
      })();
      const base = await j.base;
      const code = readFileSync(b.path, "utf8");
      const f = join(w, basename(b.path));
      writeFileSync(f, code.slice(0, b.start) + b.replacement + code.slice(b.end));
      const r = await runTb(j.d, w, j.d.rtl.map((x) => (x === b.path ? f : x)), Math.max(4 * base.ms + 3000, 8000));
      row.testbench = r.broken ? "does-not-compile" : verdict(base.run, r);
    }
    if (/^missed/.test(row.testbench)) {
      const M = j.mods.find((m) => m.file === b.path && m.start <= b.start && b.start < m.end);
      row.module = M?.mod;
      Object.assign(row, !M ? { outcome: "undecided", notes: ["no module"] } : M.err ? { outcome: "undecided", notes: [M.err] } : await settle({ d: j.d, M, bug: b, w, seqDir: join(j.dir, "seq") }));
    } else row.outcome = row.testbench;
  } catch (e) {
    Object.assign(row, { outcome: "undecided", notes: [...(row.notes ?? []), `crash: ${e.stack?.slice(0, 300)}`] });
  }
  appendFileSync(log, JSON.stringify(row) + "\n");
  console.log(`${++nth}/${todo.length} ${row.design} ${row.file}:${row.line} ${row.operator} ${row.was ? `was ${row.was}, ` : ""}${row.outcome}${row.lines ? ` ${row.lines} lines by ${row.how}` : ""} ${Math.round((row.ms ?? 0) / 1000)}s ${row.outcome === "undecided" ? JSON.stringify(row.notes) : ""}`);
});
