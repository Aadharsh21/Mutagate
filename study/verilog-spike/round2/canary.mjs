// A check on the harmless prover: ask it about every bug that already has a proven test.
// Each of those bugs is real, so a single "proved harmless" here would mean the prover is wrong.
//
//   node canary.mjs tuning
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DESIGNS, WORK } from "../scripts/lib.mjs";
import { circuit, decide, decideShared } from "./formal.mjs";
const here = dirname(fileURLToPath(import.meta.url));
const set = process.argv[2];
const work = join(WORK, `round2-${set}`);
const designs = JSON.parse(readFileSync(set === "tuning" ? join(here, "../designs.json") : join(here, `${set}.json`), "utf8"));
const rows = readFileSync(join(work, "results.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.outcome === "proven" && new RegExp(process.env.ONLY ?? "").test(r.design));
const count = { asked: 0, wrong: 0, "no circuit": 0 };
let i = 0;
await Promise.all(
  Array.from({ length: Number(process.env.JOBS ?? 4) }, async () => {
    while (i < rows.length) {
      const r = rows[i++];
      const raw = designs.find((d) => (d.name ?? d.repo) === r.design);
      const root = join(DESIGNS, raw.dir ?? raw.repo);
      const dir = join(work, r.design.replace(/\W+/g, "_"));
      const M = JSON.parse(readFileSync(join(dir, "structure.json"), "utf8")).find((m) => m.file === join(root, r.file) && m.mod === r.module);
      const w = join(dir, "bugs", r.id);
      const others = raw.rtl.map((f) => join(root, f)).filter((f) => f !== M.file);
      const inc = raw.inc.map((f) => join(root, f));
      const std = raw.std ?? "2012";
      const c = await circuit(w, M, others, inc, std, "canary");
      if (c.err && c.err !== "yosys timeout") { count["no circuit"]++; continue; }
      count.asked++;
      const a = await decideShared(w, M, others, inc, std, 10, "canary-s");
      const b = c.err ? {} : await decide(w, M, c, 10);
      if (a.proved || b.proved) { count.wrong++; console.log("WRONG", r.design, r.file, r.line, r.operator, r.id, a.proved ? "shared" : "direct"); }
    }
  }),
);
console.log(`${set}: ${count.asked} bugs with a proven test asked, ${count.wrong} wrongly called harmless, ${count["no circuit"]} could not be turned into a circuit`);
process.exitCode = count.wrong ? 1 : 0;
