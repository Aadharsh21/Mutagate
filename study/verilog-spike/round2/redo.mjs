// node redo.mjs <set> <bug id…>   settles single bugs again and prints the answer, without saving it
import { mkdirSync, readFileSync } from "node:fs"; import { join } from "node:path";
import { DESIGNS, WORK } from "../scripts/lib.mjs"; import { settle } from "./engine.mjs";
const [set, ...ids] = process.argv.slice(2);
const work = join(WORK, `round2-${set}`), designs = JSON.parse(readFileSync(set === "tuning" ? "../designs.json" : `${set}.json`));
const rows = readFileSync(join(work, "results.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => ids.includes(r.id));
await Promise.all(rows.map(async (r) => {
  const raw = designs.find((d) => (d.name ?? d.repo) === r.design), root = join(DESIGNS, raw.dir ?? raw.repo), dir = join(work, r.design.replace(/\W+/g, "_"));
  const M = JSON.parse(readFileSync(join(dir, "structure.json"))).find((m) => m.file === join(root, r.file) && m.mod === r.module), w = join(dir, "bugs", `redo-${r.id}`);
  if (M.info.ports.some((p) => p.dir === "inout")) M.seen = []; // recorded before two-way ports were supported
  mkdirSync(w, { recursive: true });
  const p = (l) => l.map((f) => join(root, f));
  const x = await settle({ d: { std: raw.std ?? "2012", rtl: p(raw.rtl), inc: p(raw.inc) }, M, bug: r, w, seqDir: join(dir, "seq") });
  console.log(r.design, r.line, r.operator, "|", r.outcome, r.lines, "->", x.outcome, x.lines, x.cycles, x.how, Math.round(x.ms / 1000) + "s", JSON.stringify(x.notes).slice(0, 700)); if (process.env.SHOW) console.log(x.test);
}));
