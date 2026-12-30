import { readFileSync } from "node:fs"; import { join } from "node:path";
import { DESIGNS, WORK } from "../scripts/lib.mjs"; import { circuit, decide, decideShared, shortest } from "./formal.mjs"; import { pair } from "./sim.mjs";
const [set, ...ids] = process.argv.slice(2);
const work = join(WORK, `round2-${set}`), designs = JSON.parse(readFileSync(set === "tuning" ? "../designs.json" : `${set}.json`));
for (const r of readFileSync(join(work, "results.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => ids.includes(r.id))) {
  const raw = designs.find((d) => (d.name ?? d.repo) === r.design), root = join(DESIGNS, raw.dir ?? raw.repo), dir = join(work, r.design.replace(/\W+/g, "_"));
  const M = JSON.parse(readFileSync(join(dir, "structure.json"))).find((m) => m.file === join(root, r.file) && m.mod === r.module), w = join(dir, "bugs", r.id);
  const others = raw.rtl.map((f) => join(root, f)).filter((f) => f !== M.file), inc = raw.inc.map((f) => join(root, f)), std = raw.std ?? "2012";
  console.log(r.design, r.line, r.original, JSON.stringify(M.info.resets), JSON.stringify(M.params));
  console.log(" shared", JSON.stringify(await decideShared(w, M, others, inc, std, 30, "ps")));
  const c = await circuit(w, M, others, inc, std, "pc"); console.log(" circuit", c.err, c.twoPhase, c.free);
  if (!c.err) { const z = await decide(w, M, c, 30); console.log(" direct", z.proved, z.note, z.steps && JSON.stringify(z.steps).slice(0, 600)); if (z.steps) { const s = await pair(w, M, others, inc, std, "pp"); console.log(" sim", JSON.stringify(await s.run(z.steps))); } }
}
