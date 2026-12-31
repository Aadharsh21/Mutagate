// Side by side simulation: the original and the bug on one input sequence, inside one simulation.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sh } from "./lib.mjs";

// A bidirectional port counts as both an input and an output to compare. Its input value is driven weakly, the way a
// pull-up resistor does it, so the module's own value wins on every bit that it drives.
export const inputs = (M) => M.info.ports.filter((p) => p.dir !== "output" && p.name !== M.info.clk);
export const outputs = (M) => M.info.ports.filter((p) => p.dir !== "input");
export const PRE = 3; // cycles in reset at the start of every sequence
const range = (p) => (p.w > 1 ? `[${p.w - 1}:0] ` : "");
const overrides = (M, sep = ",") =>
  Object.keys(M.params).length
    ? `#(${Object.entries(M.params)
        .map(([k, v]) => `.${k}(${v})`)
        .join(sep)}) `
    : "";

/** Renames the modules a file defines, where they are defined and where they are used. */
export function rename(code, names, prefix) {
  let out = code;
  for (const n of names)
    out = out
      .replace(new RegExp(`(\\b(?:macro)?module\\s+(?:automatic\\s+)?)${n}\\b`, "g"), `$1${prefix}${n}`)
      .replace(
        new RegExp(`(^|[;\\s])${n}(?=\\s*(?:#\\s*\\(|[A-Za-z_]\\w*\\s*(?:\\[[^\\]]*\\]\\s*)?\\())`, "gm"),
        (all, a, at) => (/module\s*(?:automatic\s+)?$/.test(out.slice(Math.max(0, at - 20), at + a.length)) ? all : `${a}${prefix}${n}`),
      );
  return out;
}

/** A sequence is a list of steps: hold these input values for this many clock cycles. */
export function pack(I, v) {
  if (!I.length) return "0";
  const b = I.map((p) => v[p.name].padStart(p.w, "0")).join("");
  const full = b.padStart(Math.ceil(b.length / 4) * 4, "0");
  let h = "";
  for (let i = 0; i < full.length; i += 4) h += parseInt(full.slice(i, i + 4), 2).toString(16);
  return h;
}
export const text = (M, steps) => {
  const I = inputs(M);
  return steps.map((s) => `${s.n} ${pack(I, s.v)}`).join("\n") + "\n";
};

function harness(M) {
  const I = inputs(M);
  const O = outputs(M);
  const W = Math.max(1, I.reduce((a, p) => a + p.w, 0));
  const E = M.info.clkPol;
  const pins = (pre) =>
    [
      ...(M.info.clk ? [`.\\${M.info.clk} (mg_clk)`] : []),
      ...I.filter((p) => p.dir === "input").map((p) => `.\\${p.name} (\\mg_i_${p.name} )`),
      ...O.map((p) => `.\\${p.name} (\\${pre}${p.name} )`),
    ].join(", ");
  const compare = (phase) =>
    O.map(
      (p) =>
        `      if (!mg_stop && (^\\mg_g_${p.name} ) !== 1'bx && \\mg_g_${p.name} !== \\mg_m_${p.name} ) begin ` +
        `$display("DIFF ${p.name} %0d ${phase} %b", mg_t, \\mg_g_${p.name} ); mg_stop = 1; end`,
    ).join("\n");
  return `\`default_nettype wire
\`timescale 1ns/1ns
module mg_harness;
  reg mg_clk = ${1 - E}; reg [${W - 1}:0] mg_v; integer mg_t, mg_n, mg_k, mg_fd, mg_ok; reg mg_stop = 0;
  reg [8*200:1] mg_file;
${I.map((p) => `  wire ${range(p)}\\mg_i_${p.name} ;`).join("\n")}
  ${I.length ? `assign {${I.map((p) => `\\mg_i_${p.name} `).join(",")}} = mg_v;` : ""}
${O.map((p) => `  wire ${range(p)}\\mg_g_${p.name} , \\mg_m_${p.name} ;`).join("\n")}
${O.filter((p) => p.dir === "inout").map((p) => ["g", "m"].map((x) => `  assign (pull1, pull0) \\mg_${x}_${p.name} = \\mg_i_${p.name} ;`).join("\n")).join("\n")}
  gold_${M.mod} ${overrides(M)}mg_a(${pins("mg_g_")});
  gate_${M.mod} ${overrides(M)}mg_b(${pins("mg_m_")});
  initial begin
    mg_ok = $value$plusargs("f=%s", mg_file); mg_fd = $fopen(mg_file, "r"); mg_t = 0;
    while (!mg_stop && $fscanf(mg_fd, "%d %h", mg_n, mg_v) == 2)
      for (mg_k = 0; mg_k < mg_n && !mg_stop; mg_k = mg_k + 1) begin
        #3;
${compare(0)}
        #1 mg_clk = ${E}; #1;
${compare(1)}
        #4 mg_clk = ${1 - E}; #1 mg_t = mg_t + 1;
      end
    if (!mg_stop) $display("SAME %0d", mg_t);
    $finish;
  end
endmodule
`;
}

/** Compiles the pair once; run() can then try many sequences. */
export async function pair(w, M, others, inc, std, tag = "h") {
  writeFileSync(join(w, `${tag}.v`), harness(M));
  const c = await sh(
    "iverilog",
    [`-g${std}`, ...inc.map((i) => "-I" + i), "-s", "mg_harness", "-o", `${tag}.vvp`, "gold.v", "gate.v", ...others, `${tag}.v`],
    { cwd: w },
  );
  if (c.code !== 0) return { err: c.out.slice(0, 400) };
  let nth = 0;
  return {
    async file(name, timeout = 40000) {
      const r = await sh("vvp", ["-n", `${tag}.vvp`, "-none", `+f=${name}`], { cwd: w, timeout });
      if (r.timedOut) return { err: "simulation timeout" };
      const d = r.out.match(/^DIFF (\S+) (\d+) ([01]) ([01]+)\s*$/m);
      if (d) return { port: d[1], t: Number(d[2]), phase: Number(d[3]), want: d[4] };
      const s = r.out.match(/^SAME (\d+)/m);
      return s ? { same: Number(s[1]) } : { err: r.out.slice(0, 300) || "no output" };
    },
    async run(steps, timeout) {
      const f = `${tag}${nth++ % 4}.txt`;
      writeFileSync(join(w, f), text(M, steps));
      return this.file(f, timeout);
    },
  };
}

/** Cuts a sequence just after cycle t. */
export function cut(steps, t) {
  const out = [];
  let at = 0;
  for (const s of steps) {
    if (at + s.n > t) {
      out.push({ n: t - at + 1, v: s.v });
      break;
    }
    out.push(s);
    at += s.n;
  }
  return out;
}
const sameValues = (a, b) => Object.keys(a).every((k) => a[k] === b[k]);
export function merge(steps) {
  const out = [];
  for (const s of steps) {
    if (s.n <= 0) continue;
    const l = out.at(-1);
    if (l && sameValues(l.v, s.v)) l.n += s.n;
    else out.push({ n: s.n, v: s.v });
  }
  return out;
}

/** Fewer steps, then fewer changed inputs, then fewer cycles, with the bug still visible. */
export async function shrink(sim, M, steps, d, budgetMs = 12000) {
  const end = performance.now() + budgetMs;
  const over = () => performance.now() > end; // building a candidate is slow too when there are many steps
  const I = inputs(M);
  const rs = new Map(M.info.resets.map((r) => [r.name, r]));
  const rest = (p) => (rs.has(p.name) ? String(1 - rs.get(p.name).active) : "0".repeat(p.w));
  let best = merge(cut(steps, d.t));
  let diff = d;
  const head = rs.size ? 1 : 0; // the opening reset stays
  const inReset = (s) => [...rs.values()].every((r) => s.v[r.name] === String(r.active));
  const valid = (c) => !rs.size || (c[0] && inReset(c[0]) && c.reduce((a, s) => (a.open && inReset(s) ? { n: a.n + s.n, open: true } : { n: a.n, open: false }), { n: 0, open: true }).n >= PRE);
  const attempt = async (c) => {
    if (performance.now() > end) return false;
    const m = merge(c);
    if (!m.length || !valid(m)) return false;
    const r = await sim.run(m, 10000);
    if (r.t === undefined) return false;
    best = merge(cut(m, r.t));
    diff = r;
    return true;
  };
  // the end of a long sequence is often enough, and short sequences are cheap to try
  for (let n = 16; n < best.length - head; n *= 4) if (await attempt([...best.slice(0, head), ...best.slice(-n)])) break;
  for (let round = 0, before = ""; round < 6 && performance.now() < end; round++) {
    const now = JSON.stringify(best);
    if (now === before) break;
    before = now;
    for (let size = Math.ceil(best.length / 2); size >= 1; size = size === 1 ? 0 : Math.ceil(size / 2))
      for (let at = best.length - size; at >= head && !over(); at -= size) {
        if (at >= best.length) continue;
        if (await attempt([...best.slice(0, at), ...best.slice(at + size)])) continue;
        // a slow design may need the time but not the changes: hold the inputs still for as long
        if (at === 0 || size === 1) continue;
        const n = best.slice(at, at + size).reduce((a, s) => a + s.n, 0);
        const calm = Object.fromEntries(Object.entries(best[at - 1].v).map(([k, v]) => [k, rs.has(k) ? String(1 - rs.get(k).active) : v]));
        if (!(await attempt([...best.slice(0, at), { n, v: calm }, ...best.slice(at + size)]))) await attempt([...best.slice(0, at), { n, v: best[at].v }, ...best.slice(at + size)]);
      }
    for (const p of I) if (!over()) await attempt(best.map((s, i) => (rs.has(p.name) && i < head ? s : { n: s.n, v: { ...s.v, [p.name]: rest(p) } })));
    for (let i = best.length - 1; i > 0 && !over(); i--)
      for (const p of I) {
        if (over() || i >= best.length || best[i].v[p.name] === best[i - 1].v[p.name]) continue;
        const from = best[i].v[p.name];
        // undo one change until the input next changes
        let on = true;
        await attempt(best.map((s, k) => (k < i || !(on &&= s.v[p.name] === from) ? s : { n: s.n, v: { ...s.v, [p.name]: best[i - 1].v[p.name] } })));
      }
    for (let i = 0; i < best.length && !over(); i++) {
      if (best[i].n > 1) await attempt(best.map((s, k) => (k === i ? { ...s, n: i < head ? PRE : 1 } : s)));
      for (let g = 0; g < 6 && i < best.length && best[i].n > (i < head ? PRE : 1); g++)
        if (!(await attempt(best.map((s, k) => (k === i ? { ...s, n: Math.max(i < head ? PRE : 1, s.n >> 1) } : s))))) break;
      for (const p of I)
        if (i < best.length && p.w > 1 && best[i].v[p.name] !== rest(p)) await attempt(best.map((s, k) => (k === i ? { ...s, v: { ...s.v, [p.name]: rest(p) } } : s)));
    }
  }
  return { steps: best, d: diff };
}

const literal = (p, b) =>
  p.w === 1 ? b : p.w <= 4 ? `${p.w}'d${parseInt(b, 2)}` : `${p.w}'h${BigInt("0b" + b).toString(16)}`;

/** The test a person would read: one line per step, one check at the end. */
export function writeTest(M, steps, d, line) {
  const I = inputs(M);
  const O = outputs(M);
  const E = M.info.clkPol;
  const out = O.find((o) => o.name === d.port);
  const want = literal(out, d.want);
  const taken = new Set([M.info.clk, M.mod, ...I.map((p) => p.name), ...O.map((p) => p.name)]);
  const free = (n) => { while (taken.has(n)) n += "_"; return n; };
  const [tick, dut] = [free("tick"), free("dut")];
  const pins = new Map(O.filter((p) => p.dir === "inout").map((p) => [p.name, free(`${p.name}_in`)]));
  const pin = (p) => pins.get(p.name) ?? p.name;
  const body = [];
  let prev = {};
  steps.forEach((s, i) => {
    const last = i === steps.length - 1;
    const set = I.filter((p) => prev[p.name] !== s.v[p.name]).map((p) => `${pin(p)} = ${literal(p, s.v[p.name])};`);
    const n = last ? s.n - 1 : s.n;
    body.push(`    ${[...set, ...(n ? [`${tick}(${n});`] : [])].join(" ")}`);
    prev = s.v;
  });
  const when = d.phase && M.info.clk ? `, just after the next ${E ? "rising" : "falling"} clock edge` : "";
  const name = `${M.mod}_line${line}_tb`;
  return `// Generated test. Pins what the code does today: after this input sequence${when}, ${d.port} is ${want}.
\`timescale 1ns/1ns
module ${name};
${M.info.clk ? `  reg ${M.info.clk} = ${1 - E};\n` : ""}${I.map((p) => `  reg ${range(p)}${pin(p)};`).join("\n")}
${O.map((p) => (p.dir === "inout" ? `  wire ${range(p)}${p.name};\n  assign (pull1, pull0) ${p.name} = ${pins.get(p.name)}; // weak, so the module wins when it drives` : `  wire ${range(p)}${p.name};`)).join("\n")}
  ${M.mod} ${overrides(M, ", ")}${dut}(${[...(M.info.clk ? [M.info.clk] : []), ...[...I.filter((p) => p.dir === "input"), ...O].map((p) => p.name)].map((n) => `.${n}(${n})`).join(", ")});
  task ${tick}(input integer n);
    ${M.info.clk ? `repeat (n) begin #4 ${M.info.clk} = ${E}; #5 ${M.info.clk} = ${1 - E}; #1; end` : "#(10 * n);"}
  endtask
  initial begin
${body.filter((l) => l.trim()).join("\n")}
    ${d.phase && M.info.clk ? `#4 ${M.info.clk} = ${E}; #1;` : "#3;"}
    if (${d.port} !== ${want}) begin $display("FAIL: ${d.port} = %b, expected ${d.want}", ${d.port}); $fatal(1); end
    $display("PASS"); $finish;
  end
endmodule
`;
}

/** 3 of 3 passes on the original, then an assertion failure on the bug. Same rule as the first trial. */
export async function prove(w, file, others, inc, std, tb, code, mut) {
  writeFileSync(join(w, "kill_tb.v"), tb);
  const sim = async (src) => {
    writeFileSync(join(w, "dut.v"), src);
    const c = await sh(
      "iverilog",
      ["-g2012", ...inc.map((i) => "-I" + i), "-s", tb.match(/^module (\w+);/m)[1], "-o", "k.vvp", "dut.v", ...others, "kill_tb.v"].map((a) => (a === "-g2012" ? `-g${std}` : a)),
      { cwd: w },
    );
    if (c.code !== 0) return { is: "compile", out: c.out.slice(0, 300) };
    const r = await sh("vvp", ["-n", "k.vvp", "-none"], { cwd: w, timeout: 40000 });
    if (r.timedOut) return { is: "timeout" };
    return { is: r.code === 0 && /^PASS$/m.test(r.out) ? "pass" : r.code === 1 && /^FAIL: /m.test(r.out) ? "assert" : "other", out: r.out.slice(0, 200) };
  };
  const original = [await sim(code), await sim(code), await sim(code)];
  const bug = await sim(mut);
  return { ok: original.every((x) => x.is === "pass") && bug.is === "assert", original, bug };
}
export { readFileSync };
