// Exact answers from Yosys and ABC: the shortest input sequence that shows a bug, or a proof that none exists.
//
// What a proof here means: the original and the bug start from the same power-up state, any value for
// a register with no initial value. Reset is held for the first cycles, and every other input is free from
// the first cycle on. No sequence of any length then makes an output differ, before or after a clock edge.
//
// Usually one step of the circuit is one clock cycle. A bug that swaps a clock edge, or that turns
// combinational code into a latch, needs both halves of the cycle, so those get two steps per cycle:
// one before the active edge, and one after it with the same inputs.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { YOSYS, sh } from "./lib.mjs";
import { PRE, inputs, outputs, merge } from "./sim.mjs";
const ABC = process.env.YOSYS_ABC ?? "yosys-abc";

/**
 * Splits every bidirectional port into an input, the value from outside, and an output, the value on the pin: the
 * module's own value while it drives and the outside value while it does not. The outside value is free on every
 * cycle, so a side that stops driving, or drives something else, shows on the pin for some outside value.
 * Anything other than a plain three-state driver is refused.
 */
const FROM = "mg_x_";
function splitPins(mod, M) {
  const two = M.info.ports.filter((p) => p.dir === "inout");
  if (!two.length) return;
  let next = 2;
  const see = (b) => typeof b === "number" && b >= next && (next = b + 1);
  for (const p of Object.values(mod.ports)) p.bits.forEach(see);
  for (const c of Object.values(mod.cells)) Object.values(c.connections).forEach((x) => x.forEach(see));
  for (const n of Object.values(mod.netnames)) n.bits.forEach(see);
  const cell = (type, connections) => {
    mod.cells[`mg_pin_${next}`] = {
      hide_name: 0, type, parameters: {}, attributes: {},
      port_directions: Object.fromEntries(Object.keys(connections).map((k) => [k, k === "Y" ? "output" : "input"])),
      connections: Object.fromEntries(Object.entries(connections).map(([k, v]) => [k, [v]])),
    };
  };
  const drivers = new Map();
  for (const [k, c] of Object.entries(mod.cells))
    for (const [p, x] of Object.entries(c.connections))
      if (c.port_directions?.[p] === "output") x.forEach((b, i) => drivers.set(b, [...(drivers.get(b) ?? []), { k, c, p, i }]));
  const elsewhere = new Map();
  for (const p of Object.values(mod.ports)) for (const b of p.bits) elsewhere.set(b, (elsewhere.get(b) ?? 0) + 1);
  const port = (name, direction, bits) => {
    mod.ports[name] = { direction, bits };
    mod.netnames[name] = { hide_name: 0, bits, attributes: {} };
  };
  const gone = new Set();
  for (const { name } of two) {
    const from = [];
    const pin = mod.ports[name].bits;
    for (const b of pin) {
      const d = drivers.get(b) ?? [];
      if (typeof b !== "number" || elsewhere.get(b) !== 1 || d.length > 1) throw new Error("bidirectional port with an unusual driver");
      const outside = next++;
      from.push(outside);
      if (!d.length) {
        cell("$_BUF_", { A: outside, Y: b });
        next++;
      } else if (d[0].c.type === "$tribuf") {
        const { k, c, i } = d[0];
        gone.add(k);
        cell("$_MUX_", { A: outside, B: c.connections.A[i], S: c.connections.EN[0], Y: b });
        next++;
      }
    }
    delete mod.ports[name];
    delete mod.netnames[name];
    port(FROM + name, "input", from);
    port(name, "output", pin);
  }
  for (const k of gone) {
    const pins = mod.cells[k].connections.Y;
    if (!pins.every((b) => two.length && Object.values(mod.cells).some((c) => c.type === "$_MUX_" && c.connections.Y[0] === b))) throw new Error("bidirectional port with an unusual driver");
    delete mod.cells[k];
  }
  for (const c of Object.values(mod.cells))
    if (c.type === "$tribuf" || Object.values(c.connections).some((x) => x.includes("z"))) throw new Error("a value of z inside the design");
}

/** Gives every register bit without an initial value an input that sets it at power-up. */
function openPowerUp(mod, order, M, twoPhase) {
  let next = 2;
  const see = (b) => typeof b === "number" && b >= next && (next = b + 1);
  for (const p of Object.values(mod.ports)) p.bits.forEach(see);
  for (const c of Object.values(mod.cells)) Object.values(c.connections).forEach((x) => x.forEach(see));
  for (const n of Object.values(mod.netnames)) n.bits.forEach(see);
  const name = new Map();
  const init = new Map();
  for (const [k, n] of Object.entries(mod.netnames).sort((a, b) => a[1].hide_name - b[1].hide_name || a[0].length - b[0].length || (a[0] < b[0] ? -1 : 1))) {
    const v = n.attributes?.init;
    n.bits.forEach((b, i) => {
      if (!name.has(b)) name.set(b, `${n.hide_name ? "hidden:" : ""}${k}[${i}]`);
      if (typeof v === "string") {
        const c = v.padStart(n.bits.length, v[0] === "x" ? "x" : "0").at(-1 - i);
        if (c === "0" || c === "1") init.set(b, c);
      }
    });
  }
  const need = [];
  const regs = [];
  const clk = M.info.clk ? mod.ports[M.info.clk].bits[0] : null;
  const phase = next++;
  mod.ports.mg_ph = { direction: "input", bits: [phase] };
  mod.netnames.mg_ph = { hide_name: 0, bits: [phase], attributes: {} };
  let latch = false;
  for (const [k, c] of Object.entries(mod.cells)) {
    if (!/^\$(dff|ff)$/.test(c.type)) {
      if (/dff|dlatch|\$sr$|\$mem|_FF_/i.test(c.type)) throw new Error(`register type ${c.type}`);
      if (Object.entries(c.connections).some(([p, x]) => c.port_directions?.[p] !== "output" && x.includes(clk))) throw new Error("the clock is used as data");
      continue;
    }
    if (c.type === "$ff") latch = true;
    else {
      if (c.connections.CLK[0] !== clk) throw new Error("a register on another clock");
      const active = parseInt(c.parameters.CLK_POLARITY, 2) === M.info.clkPol;
      if (!twoPhase && !active) throw new Error("NEEDS_TWO_PHASES");
      if (twoPhase) {
        const now = c.connections.Q.map((q) => q);
        c.held = { now, active };
      }
    }
    c.connections.Q = c.connections.Q.map((q, i) => {
      const reg = { key: name.get(q) ?? `cell:${k}[${i}]`, q, init: init.get(q) ?? "x", cell: c, i };
      regs.push(reg);
      if (init.has(q)) return q;
      const fresh = next++;
      need.push({ key: reg.key, q, fresh });
      return fresh;
    });
  }
  if (latch && !twoPhase) throw new Error("NEEDS_TWO_PHASES");
  for (const [k, c] of Object.entries(mod.cells)) {
    if (!c.held) continue;
    const { now, active } = c.held;
    delete c.held;
    c.connections.D = c.connections.D.map((d, i) => {
      const y = next++;
      mod.cells[`mg_hold_${k}_${i}`] = {
        hide_name: 0, type: "$_MUX_", parameters: {}, attributes: {},
        port_directions: { A: "input", B: "input", S: "input", Y: "output" },
        connections: { A: [active ? d : now[i]], B: [active ? now[i] : d], S: [phase], Y: [y] },
      };
      return y;
    });
  }
  const seen = new Map();
  for (const n of need) {
    const c = seen.get(n.key) ?? 0;
    seen.set(n.key, c + 1);
    if (c) n.key += `#${c}`;
    if (!order.includes(n.key)) order.push(n.key);
  }
  return { mod, need, regs, fresh: () => next++ };
}
function closePowerUp({ mod, need, fresh }, order) {
  // One step of the circuit is one tick of every register, so all of them become plain $ff.
  for (const c of Object.values(mod.cells))
    if (c.type === "$dff") {
      c.type = "$ff";
      c.parameters = { WIDTH: c.parameters.WIDTH };
      delete c.connections.CLK;
      delete c.port_directions.CLK;
    }
  const bits = order.map(() => fresh());
  mod.ports.mg_pu = { direction: "input", bits: bits.length ? bits : [fresh()] };
  mod.netnames.mg_pu = { hide_name: 0, bits: mod.ports.mg_pu.bits, attributes: {} };
  if (!need.length) return;
  const first = fresh();
  mod.netnames.mg_first = { hide_name: 0, bits: [first], attributes: { init: "1" } };
  mod.cells.mg_first_ff = {
    hide_name: 0, type: "$_FF_", parameters: {}, attributes: {},
    port_directions: { D: "input", Q: "output" },
    connections: { D: ["0"], Q: [first] },
  };
  mod.netnames.mg_late = { hide_name: 0, bits: need.map((n) => n.fresh), attributes: { init: "0".repeat(need.length) } };
  need.forEach((n, i) => {
    mod.cells[`mg_mux_${i}`] = {
      hide_name: 0, type: "$_MUX_", parameters: {}, attributes: {},
      port_directions: { A: "input", B: "input", S: "input", Y: "output" },
      connections: { A: [n.fresh], B: [bits[order.indexOf(n.key)]], S: [first], Y: [n.q] },
    };
  });
}

const wordOf = (key) => key.replace(/\[\d+\](#\d+)?$/, "");
/**
 * Registers that both sides have, by name. In the shortened circuit the bug side reads the original's copy of
 * these, and each one gets its own output that is 1 when the two sides would store different values. If no
 * output can ever be 1, then no register and no design output ever differs: at the first cycle where one
 * did, the shortened circuit was still exact and its output would have been 1.
 */
function commonWords(gold, gate) {
  const words = (o) => {
    const out = new Map();
    for (const r of o.regs) {
      const w = wordOf(r.key);
      out.set(w, [...(out.get(w) ?? []), r]);
    }
    return out;
  };
  const a = words(gold);
  const b = words(gate);
  const sig = (l) => l.map((r) => `${r.key}=${r.init}`).sort().join();
  return [...a.keys()].filter((w) => !w.startsWith("cell:") && b.has(w) && sig(a.get(w)) === sig(b.get(w)));
}
function shareRegisters(gold, gate, words, loose) {
  const byKey = new Map(gate.regs.map((r) => [r.key, r]));
  const list = gold.regs.filter((r) => words.includes(wordOf(r.key))).map((g) => ({ g, m: byKey.get(g.key), word: wordOf(g.key) }));
  const port = (o, name, direction, bits) => {
    o.mod.ports[name] = { direction, bits };
    o.mod.netnames[name] = { hide_name: 0, bits, attributes: {} };
  };
  const D = (r) => r.cell.connections.D[r.i];
  // Loose: shared registers of 8 bits or more may hold anything at any time. That allows more than the design can
  // do, so a proof still holds, and slow counters no longer have to be counted through.
  const width = new Map();
  for (const x of list) width.set(x.word, (width.get(x.word) ?? 0) + 1);
  const anything = new Map(list.map((x) => [x.g.q, loose && width.get(x.word) >= 8 ? gold.fresh() : x.g.q]));
  if (loose) {
    const read = (bits) => bits.map((b) => anything.get(b) ?? b);
    for (const c of Object.values(gold.mod.cells))
      for (const p of Object.keys(c.connections)) if (c.port_directions?.[p] !== "output") c.connections[p] = read(c.connections[p]);
    for (const [n, p] of Object.entries(gold.mod.ports)) if (p.direction === "output") p.bits = read(p.bits), (gold.mod.netnames[n].bits = p.bits);
    const free = [...anything].filter(([a, b]) => a !== b).map(([, b]) => b);
    port(gold, "mg_any", "input", free.length ? free : [gold.fresh()]);
  }
  port(gold, "mg_sq", "output", list.map((x) => anything.get(x.g.q)));
  port(gold, "mg_sd", "output", list.map((x) => D(x.g)));
  port(gate, "mg_sd", "output", list.map((x) => D(x.m)));
  // the bug side's own register output goes nowhere; its readers get the original's value
  const moved = new Map(list.map((x) => [x.m.q, gate.fresh()]));
  const swap = (bits) => bits.map((b) => moved.get(b) ?? b);
  for (const c of Object.values(gate.mod.cells))
    for (const p of Object.keys(c.connections)) if (c.port_directions?.[p] !== "output") c.connections[p] = swap(c.connections[p]);
  for (const [n, p] of Object.entries(gate.mod.ports)) if (p.direction === "output") p.bits = swap(p.bits), (gate.mod.netnames[n].bits = p.bits);
  port(gate, "mg_sq", "input", list.map((x) => moved.get(x.m.q)));
  return { words: list.map((x) => x.word), any: loose ? gold.mod.ports.mg_any.bits.length : 0 };
}

/**
 * Takes the memories out of both sides. Every read port becomes an input that both sides share and that may hold
 * anything at any time. In exchange, each memory gets an output that is 1 when the two sides read from different
 * places or write differently. If that can never happen, both memories always hold the same, so equal reads
 * are what the real design has, and a proof still holds. Answers nothing about bugs in the memory itself.
 */
function cutMemories(gold, gate, clk) {
  const find = (mod) => new Map(Object.entries(mod.cells).filter(([, c]) => /^\$mem/.test(c.type)).map(([k, c]) => [c.parameters.MEMID, [k, c]]));
  const count = (mod) => Object.values(mod.cells).filter((c) => /^\$mem/.test(c.type)).length;
  const a = find(gold);
  const b = find(gate);
  if (!a.size) throw new Error("no memories");
  if (a.size !== count(gold) || b.size !== count(gate) || a.size !== b.size) throw new Error("memories do not match");
  const C = clk ? gold.ports[clk].bits[0] : null;
  const C2 = clk ? gate.ports[clk].bits[0] : null;
  const list = [];
  const out = [[], []];
  const read = [[], []];
  for (const [id, [k, g]] of a) {
    const [k2, m] = b.get(id) ?? [];
    if (!m || g.type !== "$mem_v2" || m.type !== "$mem_v2") throw new Error("memories do not match");
    const p = (c) => JSON.stringify(Object.entries(c.parameters).sort());
    if (p(g) !== p(m)) throw new Error("memories do not match");
    if (/1/.test(g.parameters.RD_CLK_ENABLE) || /0/.test(g.parameters.WR_CLK_ENABLE.slice(-parseInt(g.parameters.WR_PORTS, 2) || -1)) && parseInt(g.parameters.WR_PORTS, 2)) throw new Error("memory ports of another kind");
    if (g.connections.WR_CLK.some((x) => x !== C) || m.connections.WR_CLK.some((x) => x !== C2)) throw new Error("a memory on another clock");
    const at = out[0].length;
    const n = (x) => g.connections[x].length;
    [g, m].forEach((c, i) => {
      out[i].push(...c.connections.RD_ADDR, ...c.connections.RD_EN, ...c.connections.WR_EN, ...c.connections.WR_ADDR, ...c.connections.WR_DATA);
      read[i].push(...c.connections.RD_DATA);
    });
    list.push({ id, at, read: n("RD_ADDR") + n("RD_EN"), en: n("WR_EN"), addr: n("WR_ADDR"), ports: parseInt(g.parameters.WR_PORTS, 2) });
    delete gold.cells[k];
    delete gate.cells[k2];
  }
  [gold, gate].forEach((mod, i) => {
    mod.ports.mg_mo = { direction: "output", bits: out[i] };
    mod.ports.mg_mr = { direction: "input", bits: read[i] };
    for (const x of ["mg_mo", "mg_mr"]) mod.netnames[x] = { hide_name: 0, bits: mod.ports[x].bits, attributes: {} };
  });
  return { list, out: out[0].length, read: read[0].length };
}
/** 1 when the two sides use this memory differently. Address and data of a write that is off do not count. */
function differs(m) {
  const all = [];
  if (m.read) all.push(`mg_mg[${m.at} +: ${m.read}] != mg_mm[${m.at} +: ${m.read}]`);
  const en = m.at + m.read;
  if (m.en) {
    const w = m.en / m.ports;
    const aw = m.addr / m.ports;
    all.push(`mg_mg[${en} +: ${m.en}] != mg_mm[${en} +: ${m.en}]`);
    all.push(`((mg_mg[${en + m.en + m.addr} +: ${m.en}] ^ mg_mm[${en + m.en + m.addr} +: ${m.en}]) & mg_mg[${en} +: ${m.en}]) != 0`);
    for (let i = 0; i < m.ports; i++) all.push(`(|mg_mg[${en + i * w} +: ${w}] && mg_mg[${en + m.en + i * aw} +: ${aw}] != mg_mm[${en + m.en + i * aw} +: ${aw}])`);
  }
  return all.join(" || ") || "1'b0";
}

/**
 * A simulator starts a register with no initial value as unknown, and a difference only counts once the
 * original's output is known. Close to that: run both sides from an all 0 and an all 1 power-up. The original's
 * output counts as known when its two runs agree. Good for finding sequences, not used for proofs.
 */
const twice = (M, O, r, pins, n) =>
  `${O.map((p) => `  wire ${r(p)}\\g1_${p.name} , \\m1_${p.name} , \\g0_${p.name} , \\m0_${p.name} ;`).join("\n")}
  gold_${M.mod} a0(${pins("g0", `{${n}{1'b0}}`)});
  gold_${M.mod} a1(${pins("g1", `{${n}{1'b1}}`)});
  gate_${M.mod} b0(${pins("m0", `{${n}{1'b0}}`)});
  gate_${M.mod} b1(${pins("m1", `{${n}{1'b1}}`)});
  assign mg_bad = ${O.map((p) => `(\\g0_${p.name} == \\g1_${p.name} && (\\m0_${p.name} != \\g0_${p.name} || \\m1_${p.name} != \\g0_${p.name} ))`).join(" || ") || "1'b0"};`;

function wrapper(M, n, twoPhase, shared, any, known, mem) {
  const I = inputs(M);
  const O = outputs(M);
  const E = M.info.clkPol;
  const rs = new Map(M.info.resets.map((r) => [r.name, r.active]));
  const words = [...new Set(shared)];
  const outs = words.length + (mem?.list.length ?? 0);
  const S = shared.length;
  const r = (p) => (p.w > 1 ? `[${p.w - 1}:0] ` : "");
  const pins = (x, pu = "mg_pu") =>
    [...(M.info.clk ? [`.\\${M.info.clk} (mg_clk)`] : []), `.mg_pu(${pu})`, `.mg_ph(mg_ph)`, ...I.map((p) => `.\\${p.dir === "inout" ? FROM : ""}${p.name} (\\e_${p.name} )`), ...O.map((p) => `.\\${p.name} (\\${x}_${p.name} )`)].join(", ");
  return `module mg_top(input mg_clk, input [${Math.max(0, n - 1)}:0] mg_pu${any ? `, input [${any - 1}:0] mg_any` : ""}${mem ? `, input [${mem.read - 1}:0] mg_mr` : ""}${I.map((p) => `, input ${r(p)}\\i_${p.name} `).join("")}, output mg_bad${outs ? `, output [${outs - 1}:0] mg_word` : ""});
  reg [2:0] mg_c = 0; reg mg_ph = 0;
  always @($global_clock) begin mg_ph <= ${twoPhase ? "!mg_ph" : "0"}; if (mg_c != ${PRE}${twoPhase ? " && mg_ph" : ""}) mg_c <= mg_c + 1; end
${I.map((p) => {
  const free = rs.has(p.name) ? `mg_c == ${PRE} ? \\i_${p.name} : 1'b${rs.get(p.name)}` : `\\i_${p.name} `;
  return twoPhase
    ? `  reg ${r(p)}\\h_${p.name} = 0; wire ${r(p)}\\e_${p.name} = mg_ph ? \\h_${p.name} : (${free}); always @($global_clock) \\h_${p.name} <= \\e_${p.name} ;`
    : `  wire ${r(p)}\\e_${p.name} = ${free};`;
}).join("\n")}
${O.map((p) => `  wire ${r(p)}\\g_${p.name} , \\m_${p.name} ;`).join("\n")}
${S ? `  wire [${S - 1}:0] mg_q, mg_dg, mg_dm;` : ""}${mem ? `  wire [${mem.out - 1}:0] mg_mg, mg_mm;` : ""}
  gold_${M.mod} a(${pins("g")}${S ? ", .mg_sq(mg_q), .mg_sd(mg_dg)" : ""}${any ? ", .mg_any(mg_any)" : ""}${mem ? ", .mg_mr(mg_mr), .mg_mo(mg_mg)" : ""});
  gate_${M.mod} b(${pins("m")}${S ? ", .mg_sq(mg_q), .mg_sd(mg_dm)" : ""}${mem ? ", .mg_mr(mg_mr), .mg_mo(mg_mm)" : ""});
${words.map((w, k) => `  assign mg_word[${k}] = ${shared.flatMap((x, i) => (x === w ? [`(mg_dg[${i}] != mg_dm[${i}])`] : [])).join(" || ")};`).join("\n")}
${(mem?.list ?? []).map((m, k) => `  assign mg_word[${words.length + k}] = ${differs(m)};`).join("\n")}
${known ? twice(M, O, r, pins, Math.max(1, n)) : `  assign mg_bad = ${O.map((p) => `(\\g_${p.name} != \\m_${p.name} )`).join(" || ") || "1'b0"};`}
endmodule
`;
}

/** Writes the pair as one circuit whose output is 1 when they differ. */
export async function circuit(w, M, others, inc, std, tag = "f", { twoPhase = false, not = null, loose = false, known = false, cut = false } = {}) {
  const files = ["gold.v", "gate.v"];
  const twoWay = M.info.ports.some((p) => p.dir === "inout");
  const params = Object.entries(M.params);
  const load = (file, top) =>
    `design -reset; read_verilog ${std === "2005" ? "" : "-sv"} ${inc.map((i) => "-I" + i).join(" ")} ${file} ${others.join(" ")}; ` +
    params.map(([k, v]) => `chparam -set ${k} ${v} ${top}; `).join("") +
    `hierarchy -check -top ${top}; proc; flatten; delete t:$print t:$check; opt_clean; ${twoWay ? "tribuf; opt_clean; " : ""}${cut ? "memory_collect" : "memory_map"}; opt_clean; async2sync; dffunmap; ` +
    `setundef -undriven -anyseq; opt_clean; check -assert; write_json ${tag}-${top}.json; `;
  const a = await sh(YOSYS, ["-p", load(files[0], `gold_${M.mod}`) + load(files[1], `gate_${M.mod}`)], { cwd: w, timeout: 60000 });
  if (a.code !== 0) return { err: a.timedOut ? "yosys timeout" : (a.out.match(/ERROR.*/)?.[0] ?? "yosys failed").slice(0, 200) };
  const order = [];
  const sides = ["gold_", "gate_"].map((x) => {
    const top = x + M.mod;
    const j = JSON.parse(readFileSync(join(w, `${tag}-${top}.json`), "utf8"));
    return { top, j, open: null };
  });
  let mem = null;
  try {
    for (const s of sides) splitPins(s.j.modules[s.top], M);
    if (cut) mem = cutMemories(...sides.map((s) => s.j.modules[s.top]), M.info.clk);
    for (const s of sides) s.open = openPowerUp(s.j.modules[s.top], order, M, twoPhase);
  } catch (e) {
    if (e.message === "NEEDS_TWO_PHASES") return circuit(w, M, others, inc, std, tag, { twoPhase: true, not, loose, known, cut });
    return { err: e.message };
  }
  const words = not ? commonWords(sides[0].open, sides[1].open).filter((x) => !not.has(x)) : [];
  const { words: shared, any } = words.length ? shareRegisters(sides[0].open, sides[1].open, words, loose) : { words: [], any: 0 };
  for (const s of sides) {
    closePowerUp(s.open, order);
    s.j.modules = { [s.top]: s.j.modules[s.top] };
    writeFileSync(join(w, `${tag}-${s.top}.json`), JSON.stringify(s.j));
  }
  writeFileSync(join(w, `${tag}-top.v`), wrapper(M, order.length, twoPhase, shared, any, known, mem));
  const b = await sh(
    YOSYS,
    ["-p", `${sides.map((s) => `read_json ${tag}-${s.top}.json; `).join("")}read_verilog -sv ${tag}-top.v; hierarchy -check -top mg_top; proc; flatten; opt_clean; techmap; opt -full; dffunmap; simplemap; aigmap; opt_clean; write_aiger -zinit -map ${tag}.aim ${tag}.aig`],
    { cwd: w, timeout: 60000 },
  );
  if (b.code !== 0) return { err: b.timedOut ? "yosys timeout" : (b.out.match(/ERROR.*/)?.[0] ?? "yosys failed").slice(0, 200) };
  const map = readFileSync(join(w, `${tag}.aim`), "utf8")
    .split("\n")
    .map((l) => l.match(/^input (\d+) (\d+) \\?(\S+)/))
    .filter(Boolean)
    .map((m) => ({ i: Number(m[1]), bit: Number(m[2]), name: m[3] }));
  return { map, tag, free: order.length, twoPhase, words: [...new Set(shared), ...(mem?.list ?? []).map((m) => `mem:${m.id}`)] };
}

function readCex(w, file, map, M, twoPhase) {
  const lines = readFileSync(join(w, file), "utf8").split("\n").map((l) => l.trim());
  const at = lines.findIndex((l) => /^b0/.test(l));
  const frames = [];
  for (const l of lines.slice(at + 2)) {
    if (l === "." || !/^[01x]+$/.test(l)) break;
    frames.push(l);
  }
  const I = inputs(M);
  const rs = new Map(M.info.resets.map((r) => [r.name, r.active]));
  return merge(
    (twoPhase ? frames.filter((_, i) => i % 2 === 0) : frames).map((f, t) => {
      const v = Object.fromEntries(I.map((p) => [p.name, Array(p.w).fill("0")]));
      for (const m of map) {
        const n = m.name.startsWith("i_") ? m.name.slice(2) : null;
        if (n && v[n]) v[n][v[n].length - 1 - m.bit] = f[m.i] === "1" ? "1" : "0";
      }
      return { n: 1, v: Object.fromEntries(I.map((p) => [p.name, rs.has(p.name) && t < PRE ? String(rs.get(p.name)) : v[p.name].join("")])) };
    }),
  );
}

async function abc(w, script, M, c, seconds, out) {
  const r = await sh(ABC, ["-c", `read_aiger ${c.tag}.aig; ${script}; print_status; write_cex -a ${out}`], { cwd: w, timeout: (seconds + 10) * 1000 });
  if (/was asserted in frame|asserted in frame/.test(r.out)) {
    try {
      return { steps: readCex(w, out, c.map, M, c.twoPhase), ms: r.ms };
    } catch (e) {
      return { err: e.message };
    }
  }
  return { proved: /Property proved/.test(r.out), ms: r.ms, note: r.out.trim().split("\n").slice(-3).join(" | ").slice(0, 300) };
}
/** Shortest sequence first. */
export const shortest = (w, M, c, seconds = 10, frames = 400) => abc(w, `bmc3 -F ${frames} -T ${seconds}`, M, c, seconds, `${c.tag}-bmc.cex`);
/** Any length: a proof or a sequence. */
export async function decide(w, M, c, seconds = 60) {
  const simplify = "scorr; dc2; scorr -F 2; dc2";
  const r = await abc(w, `${simplify}; pdr -T ${seconds}`, M, c, seconds + 30, `${c.tag}-pdr.cex`);
  if (r.steps || r.proved || r.err) return r;
  // Plain pdr says "undecided" when the simplification alone settled it; with -a it counts those as proved.
  const t = await sh(ABC, ["-c", `read_aiger ${c.tag}.aig; ${simplify}; pdr -a -T 5`], { cwd: w, timeout: 40000 });
  return /Properties:\s+All = 1\. Proved = 1\. Disproved = 0\. Undecided = 0/.test(t.out) ? { proved: true, ms: r.ms + t.ms } : r;
}

/** The same question on the shortened circuit. Answers only "proved" or nothing, never a sequence. */
export async function decideShared(w, M, others, inc, std, seconds = 60, tag = "s") {
  const x = await shortened(w, M, others, inc, std, seconds, tag, true); // without its memories first: far smaller
  return x.proved ? x : shortened(w, M, others, inc, std, seconds, tag, false);
}
async function shortened(w, M, others, inc, std, seconds, tag, cut) {
  const end = performance.now() + seconds * 1000;
  const not = new Set();
  const left = () => Math.floor((end - performance.now()) / 1000);
  const t0 = performance.now();
  for (let round = 0; round < 40 && left() > 1; round++) {
    const c = await circuit(w, M, others, inc, std, tag, { not, cut });
    if (c.err) return { err: c.err };
    if (!c.words.length) return { note: "no shared registers left" };
    const failing = (out) => [...out.matchAll(/Output\s+(\d+)\s+(?:of miter "[^"]*" )?was asserted in frame/gi)].map((m) => Number(m[1]));
    const run = async (script, s) => (await sh(ABC, ["-c", `read_aiger ${tag}.aig; ${script}`], { cwd: w, timeout: (s + 20) * 1000 })).out;
    let out = await run(`bmc3 -a -F 40 -T ${Math.min(4, left())}`, 5);
    let bad = failing(out);
    if (!bad.length) {
      const all = (text, n) => {
        const sum = text.match(/Properties:\s+All = (\d+)\. Proved = (\d+)\. Disproved = (\d+)\. Undecided = (\d+)/);
        return sum && Number(sum[1]) === n + 1 && sum[1] === sum[2];
      };
      const proof = (s) => `scorr; dc2; scorr -F 2; dc2; pdr -a -T ${s}`;
      const l = await circuit(w, M, others, inc, std, tag, { not, loose: true, cut });
      if (!l.err) {
        const s = Math.max(1, Math.min(10, left()));
        out = await run(proof(s), s);
        if (all(out, l.words.length)) return { proved: true, cut, loose: true, ms: performance.now() - t0, apart: [...not], rounds: round + 1 };
        await circuit(w, M, others, inc, std, tag, { not, cut });
      }
      const s = Math.max(1, left());
      out = await run(proof(s), s);
      if (all(out, c.words.length)) return { proved: true, cut, ms: performance.now() - t0, apart: [...not], rounds: round + 1 };
      bad = failing(out);
      if (!bad.length) return { note: "no answer in time", apart: [...not], tail: out.trim().split("\n").at(-1).slice(0, 200) };
    }
    const words = bad.filter((i) => i > 0).map((i) => c.words[i - 1]);
    if (words.some((x) => x.startsWith("mem:"))) return { note: "the memories can be used differently", apart: [...not] };
    if (!words.length) return { note: "a design output can differ", apart: [...not] };
    words.forEach((x) => not.add(x));
  }
  return { note: "no answer in time", apart: [...not] };
}
