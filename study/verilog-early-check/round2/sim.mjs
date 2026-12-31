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

/** How far a port is from the bug; far away when the source does not show a path. */
export const far = (M, port) => M.near?.get(port) ?? 99;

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
    [...O].sort((a, b) => far(M, a.name) - far(M, b.name)).map(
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

/** A value people can read: small, all ones, or a single bit. The lower the plainer. */
export function oddness(b) {
  const ones = b.split("1").length - 1;
  if (!ones || !b.slice(0, -4).includes("1")) return 0;
  return ones === 1 || ones === b.length ? 1 : Math.min(ones, b.length - ones) + 1;
}
/** What a reader has to work through. Lower is better. */
export function cost(M, steps, d) {
  const I = inputs(M);
  let c = 4 * Math.min(far(M, d.port), 10) + 3 * steps.length;
  steps.forEach((s, i) => {
    if (i && M.info.resets.some((r) => s.v[r.name] === String(r.active))) c += 10;
    for (const p of I) if (i ? steps[i - 1].v[p.name] !== s.v[p.name] : s.v[p.name].includes("1")) c += 1 + oddness(s.v[p.name]);
  });
  return c + oddness(d.want);
}

/**
 * Makes a short sequence easier to read, with the bug still visible at an output that is no further away:
 * plainer numbers, one-cycle pulses, and nothing random left that does not matter.
 */
export async function tidy(sim, M, steps, d, budgetMs = 10000) {
  const end = performance.now() + budgetMs;
  const I = inputs(M);
  const rs = new Set(M.info.resets.map((r) => r.name));
  const head = rs.size ? 1 : 0;
  let best = steps;
  let diff = d;
  const attempt = async (c) => {
    if (performance.now() > end) return false;
    const m = merge(c);
    const r = await sim.run(m, 10000);
    if (r.t === undefined || far(M, r.port) > far(M, diff.port)) return false;
    best = merge(cut(m, r.t));
    diff = r;
    return true;
  };
  for (let round = 0, before = ""; round < 4 && before !== JSON.stringify(best) && performance.now() < end; round++) {
    before = JSON.stringify(best);
    // out of reset after the opening, unless the bug only shows in reset
    if (rs.size && best.slice(head).some((s) => M.info.resets.some((r) => s.v[r.name] === String(r.active))))
      await attempt(best.map((s, k) => (k < head ? s : { n: s.n, v: { ...s.v, ...Object.fromEntries(M.info.resets.map((r) => [r.name, String(1 - r.active)])) } })));
    for (const p of I) {
      if (p.w === 1) continue;
      for (let i = head; i < best.length; i++) {
        const now = best[i].v[p.name];
        if (!oddness(now) || (i > head && best[i - 1].v[p.name] === now)) continue;
        // the value stays as long as it did before
        const put = (v) => {
          let on = true;
          return best.map((s, k) => (k < i || !(on &&= s.v[p.name] === now) ? s : { n: s.n, v: { ...s.v, [p.name]: v } }));
        };
        const word = (n) => (BigInt.asUintN(p.w, n)).toString(2).padStart(p.w, "0");
        const plain = [1n, 2n, 3n, 5n, 10n, (1n << BigInt(p.w)) - 1n, 1n << BigInt(p.w - 1)].map(word);
        let done = false;
        for (const v of [...new Set(plain)]) if ((done = await attempt(put(v)))) break;
        if (done) continue;
        for (let b = 0; b < p.w && i < best.length; b++) {
          const v = best[i].v[p.name];
          if (v[b] !== "1") continue;
          let on = true;
          await attempt(best.map((s, k) => (k < i || !(on &&= s.v[p.name] === v) ? s : { n: s.n, v: { ...s.v, [p.name]: v.slice(0, b) + "0" + v.slice(b + 1) } })));
        }
      }
    }
    // the same value everywhere, when an input changes for no reason
    for (const p of I)
      for (let i = head + 1; i < best.length; i++) {
        const v = best[i - 1]?.v[p.name];
        if (!rs.has(p.name) && best[i].v[p.name] !== v) await attempt(best.map((s, k) => (k < i ? s : { n: s.n, v: { ...s.v, [p.name]: v } })));
      }
  }
  // a one-bit input held high for many cycles is usually meant as a one-cycle pulse
  for (let i = head; i < best.length && best.length < 8; i++) {
    const held = I.filter((p) => p.w === 1 && !rs.has(p.name) && best[i].v[p.name] === "1" && best[i - 1]?.v[p.name] !== "1").map((p) => p.name);
    if (best[i].n < 2 || !held.length) continue;
    const low = (list) => [...best.slice(0, i), { n: 1, v: best[i].v }, { n: best[i].n - 1, v: { ...best[i].v, ...Object.fromEntries(list.map((x) => [x, "0"])) } }, ...best.slice(i + 1)];
    if (held.length > 1 && (await attempt(low(held)))) continue;
    for (const x of held) if (i < best.length && best[i].n > 1 && (await attempt(low([x])))) break;
  }
  return { steps: best, d: diff };
}

const wrap = (items, indent, width = 96) => {
  const out = [""];
  for (const [k, x] of items.entries()) {
    const t = x + (k < items.length - 1 ? "," : "");
    if (out.at(-1) && indent.length + out.at(-1).length + t.length + 1 > width) out.push("");
    out[out.length - 1] += (out.at(-1) ? " " : "") + t;
  }
  return out.map((l) => indent + l).join("\n");
};
const oneLine = (s) => s.replace(/\s+/g, " ").trim();

/** The test a person would read. `about` holds the file name, the source line, and the edit the test catches. */
export function writeTest(M, steps, d, about) {
  const I = inputs(M);
  const O = outputs(M);
  const E = M.info.clkPol;
  const clk = M.info.clk;
  const out = O.find((o) => o.name === d.port);
  const want = out.w === 1 ? `1'b${d.want}` : literal(out, d.want);
  const [active, idle] = E ? ["posedge", "negedge"] : ["negedge", "posedge"];
  const taken = new Set([clk, M.mod, ...I.map((p) => p.name), ...O.map((p) => p.name)]);
  const free = (n) => { while (taken.has(n)) n += "_"; return n; };
  const dut = free("dut");
  const pins = new Map(O.filter((p) => p.dir === "inout").map((p) => [p.name, free(`${p.name}_in`)]));
  const pin = (p) => pins.get(p.name) ?? p.name;
  const declare = (kind, list, name) => {
    const by = new Map();
    for (const p of list) by.set(p.w, [...(by.get(p.w) ?? []), name(p)]);
    return [...by].map(([w, l]) => wrap(l, `  ${kind} ${w > 1 ? `[${w - 1}:0] ` : ""}`).split("\n").map((x) => x.replace(/,$/, ";").replace(/;?$/, ";")).join("\n")).join("\n");
  };
  const wait = (n) => (clk ? (n === 1 ? `@(${idle} ${clk});` : `repeat (${n}) @(${idle} ${clk});`) : `#${10 * n};`);
  const body = [];
  let prev = {};
  steps.forEach((s, i) => {
    const n = i === steps.length - 1 ? s.n - 1 : s.n;
    let set = I.filter((p) => prev[p.name] !== s.v[p.name]);
    if (!i) {
      const zero = set.filter((p) => !s.v[p.name].includes("1"));
      if (zero.length > 2) {
        body.push(...wrap(zero.map(pin), "    ").split("\n"));
        body[0] = body[0].replace("    ", "    {");
        body[body.length - 1] += "} = 0;";
        for (let k = 1; k < body.length; k++) body[k] = " " + body[k];
        set = set.filter((p) => s.v[p.name].includes("1"));
      }
    }
    let line = "   ";
    for (const t of [...set.map((p) => `${pin(p)} = ${literal(p, s.v[p.name])};`), ...(n ? [wait(n)] : [])]) {
      if (line.length + t.length > 95) body.push(line), (line = "   ");
      line += " " + t;
    }
    if (line.trim()) body.push(line + (!i && steps.length > 1 && M.info.resets.some((r) => steps[0].v[r.name] === String(r.active)) ? " // reset" : ""));
    prev = s.v;
  });
  const fmt = out.w === 1 ? "%b" : "%h";
  const source = oneLine(about.source);
  const edit = about.replacement ? `\`${oneLine(about.original)}\` becomes \`${oneLine(about.replacement)}\`` : `\`${oneLine(about.original)}\` is removed`;
  return `// Generated test for ${about.file}, line ${about.line}:
//   ${source.length > 100 ? source.slice(0, 97) + "..." : source}
// It fails if ${edit}. It records what the code does today:
// after the inputs below, ${d.port} is ${want}.
\`timescale 1ns/1ns
module ${M.mod}_line${about.line}_tb;
${clk ? `  reg ${clk} = ${1 - E};\n  always #5 ${clk} = ~${clk};\n` : ""}${declare("reg", I, pin)}
${declare("wire", O, (p) => p.name)}
${[...pins].map(([p, q]) => `  assign (pull1, pull0) ${p} = ${q}; // weak, so the module wins when it drives\n`).join("")}
  ${M.mod} ${overrides(M, ", ")}${dut} (
${wrap([...(clk ? [clk] : []), ...[...I.filter((p) => p.dir === "input"), ...O].map((p) => p.name)].map((n) => `.${n}(${n})`), "    ")}
  );

  initial begin
${body.join("\n")}
    ${d.phase && clk ? `@(${active} ${clk}); #1;` : clk ? "#1;" : "#3;"}
    if (${d.port} !== ${want}) begin
      $display("FAIL: ${d.port} is ${fmt}, expected ${fmt}", ${d.port}, ${want});
      $fatal(1);
    end
    $display("PASS");
    $finish;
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
