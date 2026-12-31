// One missed bug in, one answer out: a proven test, a proof that the bug is harmless, or undecided.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { distances, info, sh } from "./lib.mjs";
import { PRE, cost, cut, far, inputs, tidy, merge, pack, pair, prove, rename, shrink, writeTest } from "./sim.mjs";
import { circuit, decide, decideShared, shortest } from "./formal.mjs";

const noComments = (s) => s.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
/** Every module in a file with its place in the text. */
export function modulesIn(code) {
  const c = noComments(code);
  return [...c.matchAll(/^\s*(?:macro)?module\s+(?:automatic\s+)?(\w+)/gm)].map((m) => {
    const stop = c.indexOf("endmodule", m.index);
    return { mod: m[1], start: m.index, end: stop < 0 ? c.length : stop, src: c.slice(m.index, stop) };
  });
}
const insert = (code, at, text) => `${code.slice(0, at)}${text}\n${code.slice(at)}`;
const run = (cmd, args, w, timeout) => sh(cmd, args, { cwd: w, timeout });
const build = (d, files, extra, out, w) =>
  run("iverilog", [`-g${d.std}`, ...d.inc.map((i) => "-I" + i), ...extra, "-o", out, ...files], w, 60000);

/** Ports, clock, reset, the parameter values the testbench uses, and the inputs it sends to the module. */
export async function structure(d, w) {
  mkdirSync(join(w, "work"), { recursive: true });
  const mods = [];
  for (const file of d.rtl) {
    const code = readFileSync(file, "utf8");
    for (const x of modulesIn(code)) {
      const names = [...new Set([...x.src.matchAll(/\bparameter\s+(?:(?:integer|int|signed|unsigned|logic|bit)\s+)*(?:\[[^\]]*\]\s*)?(\w+)\s*=/g), ...x.src.matchAll(/,\s*(?:parameter\s+)?(\w+)\s*=(?!=)[^;]*?(?=[,)])/g)].map((m) => m[1]))].filter((n) => new RegExp(`\\bparameter\\b[^;]*\\b${n}\\s*=`).test(x.src));
      const read = async (extra, files) => {
        const c = await build(d, files, extra, "p.vvp", w);
        if (c.code !== 0) return {};
        const r = await run("vvp", ["-n", "p.vvp", "-none"], w, 30000);
        const out = {};
        for (const m of r.out.matchAll(/MGP (\w+)=(-?\d+)/g)) out[m[1]] ??= m[2];
        return out;
      };
      const probe = join(w, basename(file));
      let params = {};
      if (names.length) {
        writeFileSync(probe, insert(code, x.end, ` initial begin ${names.map((n) => `$display("MGP ${n}=%0d", ${n});`).join(" ")} end`));
        const files = d.rtl.map((f) => (f === file ? probe : f));
        const used = await read(d.tbtop ? ["-s", d.tbtop] : [], [...files, ...d.tb]);
        const def = await read(["-s", x.mod], files);
        params = Object.fromEntries(Object.entries(used).filter(([k, v]) => def[k] !== v));
      }
      try {
        const sv = d.std === "2005" ? "" : "-sv";
        let i = await info(w, d.rtl, d.inc, x.mod, params, sv);
        // a module whose only storage is a memory has its clock on the memory
        if (!i.clk) i = await info(w, d.rtl, d.inc, x.mod, params, sv, true);
        if (!i.clk) Object.assign(i, { clk: null, clkPol: 1, resets: [] });
        const M = { file, mod: x.mod, start: x.start, end: x.end, all: modulesIn(code).map((m) => m.mod), params, info: i };
        M.seen = await capture(d, M, code, w);
        mods.push(M);
      } catch (e) {
        mods.push({ file, mod: x.mod, start: x.start, end: x.end, err: String(e.message).slice(0, 300) });
      }
    }
  }
  return mods;
}

/** Records what the project's own testbench drives into the module, one entry per clock cycle. */
async function capture(d, M, code, w) {
  const I = inputs(M);
  if (!M.info.clk || !I.length) return [];
  const probe = join(w, basename(M.file));
  const list = `{${I.map((p) => `\\${p.name} `).join(",")}}`;
  writeFileSync(
    probe,
    insert(code, M.end, ` integer mg_fd; initial mg_fd = $fopen("seen.txt", "a"); always @(${M.info.clkPol ? "posedge" : "negedge"} \\${M.info.clk} ) $fdisplay(mg_fd, "%m %b", ${list});`),
  );
  writeFileSync(join(w, "seen.txt"), "");
  const c = await build(d, [...d.rtl.map((f) => (f === M.file ? probe : f)), ...d.tb], d.tbtop ? ["-s", d.tbtop] : [], "c.vvp", w);
  if (c.code !== 0) return [];
  await run("vvp", ["-n", "c.vvp", "-none"], w, 60000);
  const lines = readFileSync(join(w, "seen.txt"), "utf8").split("\n").slice(0, 200000);
  const who = lines[0]?.split(" ")[0];
  const steps = lines
    .map((l) => l.split(" "))
    .filter((l) => l[0] === who && l[1])
    .map(([, b]) => {
      let at = 0;
      const bits = b.replace(/[^01]/g, "0");
      return { n: 1, v: Object.fromEntries(I.map((p) => [p.name, bits.slice(at, (at += p.w))])) };
    });
  return merge([...opening(M), ...steps]);
}

const mulberry = (a) => () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const zero = (p) => "0".repeat(p.w);
const resets = (M, on) => Object.fromEntries(M.info.resets.map((r) => [r.name, String(on ? r.active : 1 - r.active)]));
const opening = (M) => (M.info.resets.length ? [{ n: PRE, v: { ...Object.fromEntries(inputs(M).map((p) => [p.name, zero(p)])), ...resets(M, true) } }] : []);

/**
 * Random inputs in episodes of very different speeds. In half of the episodes wide inputs also take values
 * that matter more often than chance: 0, all ones, small numbers, and numbers written in the design.
 */
export function randomSteps(M, seed, N, lens = [64, 256, 1024, 4096, 16384, 65536]) {
  const R = mulberry(seed);
  const I = inputs(M);
  const rs = new Set(M.info.resets.map((r) => r.name));
  const pick = (l) => l[Math.floor(R() * l.length)];
  const words = M.words ?? [];
  const value = (p, q, special) => {
    if (special && p.w > 1 && R() < 0.7) {
      const small = BigInt(Math.floor(R() * 8));
      const n = pick([0n, (1n << BigInt(p.w)) - 1n, small, words.length ? BigInt(pick(words)) : small]);
      return BigInt.asUintN(p.w, n).toString(2).padStart(p.w, "0");
    }
    let s = "";
    for (let i = 0; i < p.w; i++) s += R() < q ? "1" : "0";
    return s;
  };
  const out = [...opening(M)];
  let total = out.length ? PRE : 0;
  let cur = Object.fromEntries(I.map((p) => [p.name, zero(p)]));
  for (let e = 0; total < N; e++) {
    const L = lens[e % lens.length];
    const special = R() < 0.5;
    const rate = pick([0, 0.0005, 0.01]); // some episodes run through without a reset, some hit it often
    if (rs.size && R() < 0.5) out.push({ n: 1, v: { ...cur, ...resets(M, true) } }), total++;
    const holds = [1, 2, 8, 64, 1024, 5000].filter((h) => h <= L);
    const hold = Object.fromEntries(I.map((p) => [p.name, pick(holds)]));
    const q = Object.fromEntries(I.map((p) => [p.name, p.w > 1 ? 0.5 : pick([0.1, 0.5, 0.9])]));
    for (let i = 0; i < L && total < N; i++, total++) {
      let next = cur;
      for (const p of I)
        if (!rs.has(p.name) && R() < 1 / hold[p.name]) {
          if (next === cur) next = { ...cur };
          next[p.name] = value(p, q[p.name], special);
        }
      cur = next;
      const r = rs.size && R() < rate;
      const v = { ...cur, ...resets(M, r) };
      const l = out.at(-1);
      if (l && I.every((p) => l.v[p.name] === v[p.name])) l.n++;
      else out.push({ n: 1, v });
    }
  }
  return out;
}
/** A short run from power-up with every input random during reset too: finds registers that lost their reset. */
function coldSteps(M, seed) {
  const R = mulberry(seed);
  const I = inputs(M);
  return merge(
    Array.from({ length: PRE + 12 }, (_, t) => ({
      n: 1,
      v: { ...Object.fromEntries(I.map((p) => [p.name, Array.from({ length: p.w }, () => (R() < 0.5 ? "1" : "0")).join("")])), ...resets(M, t < PRE) },
    })),
  );
}
/** The testbench's own inputs with a few bits changed. */
function variedSteps(M, seed) {
  const R = mulberry(seed);
  const I = inputs(M).filter((p) => !M.info.resets.some((r) => r.name === p.name));
  if (!I.length) return M.seen;
  return M.seen.map((s, i) => {
    if (i === 0 || R() > 0.03) return R() < 0.05 ? { n: Math.max(1, Math.floor(s.n * R() * 2)), v: s.v } : s;
    const p = I[Math.floor(R() * I.length)];
    const b = s.v[p.name].split("");
    const k = Math.floor(R() * b.length);
    b[k] = b[k] === "1" ? "0" : "1";
    return { n: s.n, v: { ...s.v, [p.name]: b.join("") } };
  });
}

const cache = new Map(); // sequences that do not depend on the bug, kept on disk
function saved(M, dir, name, make) {
  const f = join(dir, `${M.mod}-${name}.seq`);
  if (!cache.has(f)) {
    const steps = make();
    const I = inputs(M);
    cache.set(f, steps);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(f, steps.map((s) => `${s.n} ${pack(I, s.v)}`).join("\n") + "\n");
  }
  return { f, steps: cache.get(f) };
}

export async function settle({ d, M: module, bug, w, seqDir, seconds = 60 }) {
  const M = { ...module };
  const R = { found: [], notes: [] };
  const code = readFileSync(M.file, "utf8");
  M.near = distances(code, M.start, M.end, bug);
  const about = { file: basename(M.file), line: bug.line, source: code.split("\n")[bug.line - 1], original: code.slice(bug.start, bug.end), replacement: bug.replacement };
  const mut = code.slice(0, bug.start) + bug.replacement + code.slice(bug.end);
  const others = d.rtl.filter((f) => f !== M.file);
  M.words ??= [...new Set([...noComments(code).matchAll(/'d(\d{1,9})\b|(?<![\w'.])(\d{1,6})\b(?!')/g)].map((m) => Number(m[1] ?? m[2])).concat([...noComments(code).matchAll(/'h([0-9a-fA-F]{1,8})\b/g)].map((m) => parseInt(m[1], 16))))].slice(0, 64);
  writeFileSync(join(w, "gold.v"), rename(code, M.all, "gold_"));
  writeFileSync(join(w, "gate.v"), rename(mut, M.all, "gate_"));
  const sim = await pair(w, M, others, d.inc, d.std);
  if (sim.err) return { outcome: "undecided", notes: ["side by side build: " + sim.err] };
  const found = [];
  let quiet = false; // a full 120,000 cycles were simulated without a difference
  const t0 = performance.now();
  const seen = async (how, S, steps, file, timeout) => {
    const r = file ? await S.sim.file(file, timeout) : await S.sim.run(steps, timeout);
    if (r.err) R.notes.push(`${how}: ${r.err}`);
    if (r.same >= 120000 && S === plain) quiet = true;
    if (r.t === undefined) return false;
    found.push({ how, S, steps: cut(steps, r.t), d: r });
    return true;
  };
  const plain = { M, sim, tag: "f" };
  const search = async (S, dir, long) => {
    for (let i = 0; i < 12; i++) if (await seen("random", S, coldSteps(S.M, 100 + i))) break;
    const short = saved(S.M, dir, "short", () => randomSteps(S.M, 11, 3000));
    await seen("random", S, short.steps, short.f);
    // the project's own inputs make the most natural test, so they are tried even when random ones worked
    if (S === plain && M.seen.length > 1 && !found.some((f) => f.how === "own inputs")) {
      const own = saved(M, dir, "own", () => M.seen);
      await seen("own inputs", S, own.steps, own.f);
    }
    if (found.length) return;
    const more = saved(S.M, dir, "more", () => randomSteps(S.M, 12, 120000));
    if (await seen("random", S, more.steps, more.f)) return;
    if (long && S === plain && M.seen.length > 1)
      for (let i = 0; i < 4; i++) {
        const v = saved(M, dir, `varied${i}`, () => variedSteps(M, 200 + i));
        if (await seen("own inputs, varied", S, v.steps, v.f)) return;
      }
  };
  await search(plain, seqDir, false);
  R.simMs = Math.round(performance.now() - t0);

  const c = await circuit(w, M, others, d.inc, d.std);
  let huge = false; // the solver was stopped before it could even simplify the circuit
  let unknown = false; // the solver found a sequence that only works from one particular power-up state
  /** The same search, counting only differences a simulator would show too. */
  const solveKnown = async (S, s) => {
    const k = await circuit(w, S.M, others, d.inc, d.std, "k", { known: true });
    if (k.err) return;
    const x = await shortest(w, S.M, k, Math.min(8, s));
    const y = x.steps ? x : s > 8 ? await decide(w, S.M, k, s) : x;
    if (y.steps && !(await seen("solver", S, y.steps))) R.notes.push("solver sequence shows nothing in simulation, known values only");
  };
  const tooBig = c.err === "yosys timeout";
  if (c.err) R.notes.push("circuit: " + c.err);
  else {
    const x = await shortest(w, M, c, 8);
    if (x.steps) {
      unknown = !(await seen("solver", plain, x.steps));
      if (unknown) await solveKnown(plain, found.length ? 8 : 30);
    } else if (x.err) R.notes.push("solver: " + x.err);
  }
  const ask = async (S, circ, dir, s) => {
    const y = await decideShared(dir, S.M, others, d.inc, d.std, s);
    if (/^=+ ABC/.test(y.tail ?? "")) huge = true;
    if (y.proved) return { proved: true, how: `shared${y.loose ? ", loose" : ""}${y.cut ? ", memories apart" : ""}`, ms: Math.round(y.ms) };
    R.notes.push(`shared proof: ${y.err ?? `${y.note} ${y.tail ?? ""}`}`);
    if (circ.err) return {}; // too big as a whole, only the shortened circuits could be tried
    const z = await decide(dir, S.M, circ, s);
    if (z.proved) return { proved: true, how: "direct", ms: Math.round(z.ms) };
    if (z.steps) {
      if (!(await seen("solver", S, z.steps))) {
        R.notes.push("solver sequence shows nothing in simulation");
        if (!unknown) await solveKnown(S, 30);
        unknown = true;
      }
    } else R.notes.push(`direct proof: ${z.err ?? z.note}`);
    return {};
  };
  let proof = null;
  if (!found.length && (!c.err || tooBig) && !unknown) {
    const p = await ask(plain, c, w, seconds);
    if (p.proved) proof = p;
  }
  if (!found.length && !proof) await search(plain, seqDir, true);
  if (!found.length && !proof) {
    // slow designs: shrink the largest number parameter, such as the clock speed, so a slow event takes few cycles
    const src = noComments(code).slice(M.start, M.end);
    const big = [...src.matchAll(/\b(?:parameter\b[^;=]*?|,\s*)(\w+)\s*=\s*([\d_]+)\s*(?=[,;)\n])/g)]
      .map((x) => [x[1], Number(M.params[x[1]] ?? x[2].replace(/_/g, ""))])
      .filter((x) => x[1] >= 1000)
      .sort((a, b) => b[1] - a[1]);
    for (const div of big.length ? [500, 50] : []) {
      if (found.length) break;
      const [k, v] = big[0];
      const fast = { ...M, params: { ...M.params, [k]: String(Math.round(v / div)) } };
      const fs = await pair(w, fast, others, d.inc, d.std, "q");
      if (fs.err) continue;
      const S = { M: fast, sim: fs, tag: "q", fast: `${k}=${fast.params[k]}` };
      await search(S, `${seqDir}-${div}`, false);
      if (!found.length) {
        const cf = await circuit(w, fast, others, d.inc, d.std, "qf");
        if (!cf.err) {
          const z = await decide(w, fast, cf, 20);
          if (z.steps) await seen("solver", S, z.steps);
        }
      }
    }
  }
  if (!found.length && !proof) {
    const long = saved(M, seqDir, "long", () => randomSteps(M, 21, 1200000, [65536, 4096, 524288]));
    await seen("random, long", plain, long.steps, long.f, 120000);
  }
  if (!found.length && !proof && !c.err && !unknown && !huge) {
    const p = await ask(plain, c, w, seconds * 2);
    if (p.proved) proof = p;
  }
  R.searchMs = Math.round(performance.now() - t0);
  R.how = [...new Set(found.map((f) => f.how))];
  if (found.length) {
    // of the tests that pass the proof, the one with the least to read wins
    const LONG = 60;
    const tests = [];
    const lines = (t) => t.trimEnd().split("\n").length;
    const add = async (f, budget) => {
      const short = await shrink(f.S.sim, f.S.M, f.steps, f.d, budget);
      const k = await tidy(f.S.sim, f.S.M, short.steps, short.d);
      const note = f.S.fast ? `// This test sets ${f.S.fast} so that slow events take few cycles.\n` : "";
      tests.push({ how: f.how, k, f, cost: cost(f.S.M, k.steps, k.d), port: k.d.port, distance: far(f.S.M, k.d.port), steps: k.steps.length, cycles: k.steps.reduce((a, s) => a + s.n, 0), test: note + writeTest(f.S.M, k.steps, k.d, about) });
    };
    const shortestSoFar = () => Math.min(...tests.map((t) => lines(t.test)));
    for (const f of found) await add(f);
    if (shortestSoFar() > LONG && !c.err) {
      const n = found.length;
      const z = await decide(w, M, c, 30);
      if (z.steps && (await seen("solver", plain, z.steps))) await add(found[n]);
    }
    if (shortestSoFar() > LONG) {
      const t = [...tests].sort((a, b) => a.cost - b.cost)[0];
      await add({ ...t.f, steps: t.k.steps, d: t.k.d }, 60000);
    }
    tests.sort((a, b) => a.cost - b.cost);
    for (const { k, f, ...t } of tests) {
      const p = await prove(w, M.file, others, d.inc, d.std, t.test, code, mut);
      if (p.ok) return { ...R, outcome: "proven", ...t, lines: lines(t.test), ms: Math.round(performance.now() - t0) };
      R.notes.push(`proof failed (${t.how}): original ${p.original.map((x) => x.is)}, bug ${p.bug.is}: ${p.original[0].out ?? ""}`.slice(0, 300));
    }
    return { ...R, outcome: "undecided", ms: Math.round(performance.now() - t0) };
  }
  if (proof && !quiet) {
    // a big or busy design can be slow to simulate, so the check a proof depends on gets more time
    const more = saved(M, seqDir, "more", () => randomSteps(M, 12, 120000));
    if (await seen("random", plain, more.steps, more.f, 300000)) return { ...R, outcome: "undecided", notes: [...R.notes, "a proof and a simulation disagree"], ms: Math.round(performance.now() - t0) };
  }
  if (proof && !quiet) R.notes.push("proved harmless, but the simulation check did not finish");
  if (proof && quiet) return { ...R, outcome: "harmless", proof, ms: Math.round(performance.now() - t0) };
  if (unknown) R.notes.push("only differs from some power-up states, where the original's own output is unknown");
  return { ...R, outcome: "undecided", ms: Math.round(performance.now() - t0) };
}
