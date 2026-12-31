// Proves every saved round 2 test again from the published results, without the engine:
// 3 of 3 passes on the original, then a failure with exit code 1 on the bug.
//
//   node verify.mjs tuning heldout-a heldout-b
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
let bad = 0;
for (const set of process.argv.slice(2)) {
  const designs = JSON.parse(readFileSync(set === "tuning" ? join(here, "../designs.json") : join(here, `${set.replace("-after", "")}.json`), "utf8"));
  const bugs = JSON.parse(readFileSync(join(here, "results", `${set}.json`), "utf8")).filter((b) => b.outcome === "proven");
  let proved = 0;
  for (const b of bugs) {
    const d = designs.find((x) => (x.name ?? x.repo) === b.design);
    const root = join(here, "../designs", d.dir ?? d.repo);
    const source = readFileSync(join(root, b.file), "utf8");
    if (source.slice(b.start, b.end) !== b.original) throw new Error(`${b.id}: the source does not match the recorded commit`);
    const dir = mkdtempSync(join(tmpdir(), "verify-"));
    writeFileSync(join(dir, "kill_tb.v"), b.test);
    writeFileSync(join(dir, "bug.v"), source.slice(0, b.start) + b.replacement + source.slice(b.end));
    const run = (planted) => {
      const files = d.rtl.map((f) => (planted && f === b.file ? join(dir, "bug.v") : join(root, f)));
      const c = spawnSync("iverilog", [`-g${d.std ?? "2012"}`, ...d.inc.map((i) => "-I" + join(root, i)), "-s", "kill_tb", "-o", "k.vvp", ...files, "kill_tb.v"], { cwd: dir, encoding: "utf8" });
      if (c.status !== 0) return "does not compile";
      const r = spawnSync("vvp", ["-n", "k.vvp", "-none"], { cwd: dir, encoding: "utf8", timeout: 60000 });
      return r.status === 0 && /^PASS$/m.test(r.stdout) ? "pass" : r.status === 1 && /^FAIL: /m.test(r.stdout) ? "fail" : "other";
    };
    const got = [run(false), run(false), run(false), run(true)].join();
    if (got === "pass,pass,pass,fail") proved++;
    else { bad++; console.log("NOT PROVEN", b.design, b.file, b.line, got); }
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`${set}: ${proved} of ${bugs.length} tests re-proved`);
}
process.exitCode = bad ? 1 : 0;
