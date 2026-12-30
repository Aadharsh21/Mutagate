// node summary.mjs <results.jsonl or .json> [more files]   prints the score table
import { readFileSync } from "node:fs";
const PRINT_ONLY = new Set(["nandland/spi-master", "ben-marshall/uart (tx)"]);
const read = (f) => { const t = readFileSync(f, "utf8"); return t.trimStart()[0] === "[" ? JSON.parse(t) : t.split("\n").filter(Boolean).map((l) => JSON.parse(l)); };
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "n/a");
const med = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)] ?? 0;
function line(name, rows) {
  const n = (o) => rows.filter((r) => r.outcome === o).length;
  const [p, h, u] = ["proven", "harmless", "undecided"].map(n);
  const missed = p + h + u;
  const L = rows.filter((r) => r.lines).map((r) => r.lines);
  console.log(`${name.slice(0, 44).padEnd(45)} missed ${String(missed).padStart(3)}  proven ${String(p).padStart(3)}  harmless ${String(h).padStart(3)}  undecided ${String(u).padStart(3)}  proven/missed ${pct(p, missed).padStart(4)}  of real ${pct(p, missed - h).padStart(4)}  settled ${pct(p + h, missed).padStart(4)}${L.length ? `  lines median ${med(L)} max ${Math.max(...L)} over60 ${L.filter((x) => x > 60).length}` : ""}`);
}
for (const f of process.argv.slice(2)) {
  const all = read(f);
  const rows = all.filter((r) => ["proven", "harmless", "undecided"].includes(r.outcome));
  console.log(`\n${f}: ${all.length} bugs in the file, ${rows.length} missed by the project's testbench`);
  for (const d of [...new Set(all.map((r) => r.design))]) line(d, rows.filter((r) => r.design === d));
  line("ALL", rows);
  const edge = rows.filter((r) => r.operator !== "EdgeSwap");
  if (edge.length !== rows.length) line("ALL, no clock edge swaps", edge);
  const strict = rows.filter((r) => !PRINT_ONLY.has(r.design));
  if (strict.length !== rows.length) {
    line("WITHOUT PRINT-ONLY TESTBENCHES", strict);
    line("  and no clock edge swaps", strict.filter((r) => r.operator !== "EdgeSwap"));
  }
}
