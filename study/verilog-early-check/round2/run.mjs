// Plants bugs on the changed lines of every change and settles what the project's testbenches miss.
// Runs inside sandbox.sh:  ./sandbox.sh work node $PWD/run.mjs     (ONLY=name for one project)
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mutantsOf, sample, sh } from "./lib.mjs";
import { verdict } from "./verdict.mjs";
import { settle, structure } from "./engine.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const WORK = process.env.WORK ?? join(here, "work");
const JOBS = Number(process.env.JOBS ?? 4);
const only = process.argv[2];
const log = join(WORK, "results.jsonl");
const done = new Set(existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).map((r) => `${r.repo} ${r.id}`) : []);
const each = async (list, n, f) => {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) await f(list[i++]); }));
};
const runTb = async (d, w, files, timeout) => {
  const c = await sh("iverilog", [`-g${d.std}`, ...d.inc.map((i) => "-I" + i), "-s", d.tbtop, "-o", "t.vvp", ...files, ...d.tb], { cwd: w });
  return c.code !== 0 ? { broken: c.out } : sh("vvp", ["-n", "t.vvp", "-none"], { cwd: w, timeout });
};

const todo = [];
for (const c of JSON.parse(readFileSync(process.env.CHANGES ?? join(here, "changes.json"), "utf8"))) {
  if (only && !c.repo.includes(only)) continue;
  const dir = join(WORK, c.repo.replace("/", "_"));
  const root = join(dir, "src");
  const tbs = [];
  for (const [i, t] of c.testbenches.entries()) {
    const abs = (l) => l.map((f) => join(root, f));
    const d = { name: c.repo, std: t.std, tbtop: t.tbtop, rtl: abs(t.rtl), tb: abs(t.tb), inc: abs(t.inc), at: i };
    d.w = join(dir, `tb${i}`);
    mkdirSync(join(d.w, "work"), { recursive: true });
    const t0 = performance.now();
    d.base = await runTb(d, d.w, d.rtl, 60000);
    d.ms = performance.now() - t0;
    if (d.base.broken || d.base.timedOut || d.base.code !== 0) throw new Error(`${c.repo} testbench ${t.tbtop} does not run on untouched code`);
    tbs.push(d);
  }
  const pool = sample(Object.entries(c.lines).flatMap(([f, r]) => mutantsOf(join(root, f), readFileSync(join(root, f), "utf8"), r).ms), 40);
  const ids = process.argv[3]?.split(",");
  for (const b of pool) if ((!ids || ids.includes(b.id)) && !done.has(`${c.repo} ${b.id}`)) todo.push({ c, dir, root, tbs, b });
}
console.log(`${todo.length} bugs to do`);

const mods = new Map(); // structure of the design as each testbench uses it
const structureOf = (d) => {
  const key = `${d.name} ${d.at}`;
  if (!mods.has(key)) mods.set(key, (async () => {
    const f = join(d.w, "structure.json");
    if (!existsSync(f)) {
      mkdirSync(join(d.w, "probe"), { recursive: true });
      writeFileSync(f, JSON.stringify(await structure(d, join(d.w, "probe"))));
    }
    return JSON.parse(readFileSync(f, "utf8"));
  })());
  return mods.get(key);
};
let nth = 0;
await each(todo, JOBS, async ({ c, dir, root, tbs, b }) => {
  const w = join(dir, "bugs", b.id);
  mkdirSync(join(w, "work"), { recursive: true });
  const row = { repo: c.repo, id: b.id, file: b.file.slice(root.length + 1), line: b.location.start.line, operator: b.mutatorName, start: b.start, end: b.end, original: b.original, replacement: b.replacement };
  try {
    const code = readFileSync(b.file, "utf8");
    const f = join(w, basename(b.file));
    writeFileSync(f, code.slice(0, b.start) + b.replacement + code.slice(b.end));
    const using = tbs.filter((d) => d.rtl.includes(b.file));
    row.testbenches = {};
    for (const d of using) {
      const r = await runTb(d, w, d.rtl.map((x) => (x === b.file ? f : x)), Math.max(4 * d.ms + 3000, 8000));
      row.testbenches[d.tbtop] = r.broken ? "does-not-compile" : verdict(d.base, r);
    }
    const v = Object.values(row.testbenches);
    row.testbench = v.find((x) => x === "caught") ?? v.find((x) => x === "hung") ?? v.find((x) => x === "does-not-compile") ?? v.find((x) => x === "missed-output-changed") ?? "missed";
    if (/^missed/.test(row.testbench)) {
      const d = using[0];
      const M = (await structureOf(d)).find((m) => m.file === b.file && m.start <= b.start && b.start < m.end);
      row.module = M?.mod;
      row.with = d.tbtop;
      const bug = { start: b.start, end: b.end, replacement: b.replacement, line: row.line };
      Object.assign(row, !M ? { outcome: "undecided", notes: ["no module"] } : M.err ? { outcome: "undecided", notes: [M.err] } : await settle({ d, M, bug, w, seqDir: join(d.w, "seq") }));
    } else row.outcome = row.testbench;
  } catch (e) {
    Object.assign(row, { outcome: "undecided", notes: [...(row.notes ?? []), `crash: ${e.stack?.slice(0, 300)}`] });
  }
  appendFileSync(log, JSON.stringify(row) + "\n");
  console.log(`${++nth}/${todo.length} ${row.repo} ${row.file}:${row.line} ${row.operator} ${row.outcome}${row.lines ? ` ${row.lines} lines by ${row.how}` : ""} ${Math.round((row.ms ?? 0) / 1000)}s ${row.outcome === "undecided" ? JSON.stringify(row.notes) : ""}`);
});
