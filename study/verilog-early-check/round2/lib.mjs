import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
export const ROOT = dirname(fileURLToPath(import.meta.url));
/** Scratch folder for simulations; safe to delete. */
export const WORK = process.env.WORK ?? join(ROOT, "work");
/** Yosys 0.72 or later: 0.33 called a real bug harmless. */
export const YOSYS = process.env.YOSYS ?? "yosys";
// Same as packages/core/src/mutants/types.ts, copied so this folder runs on its own.
export const mutantId = (file, start, end, replacement) =>
  createHash("sha1")
    .update(`${relative(WORK, file)}\0${start}\0${end}\0${replacement}`)
    .digest("hex")
    .slice(0, 12);
export function applyMutant(code, m) {
  if (code.slice(m.start, m.end) !== m.original)
    throw new Error(`mutant does not match the source at ${m.start}`);
  return code.slice(0, m.start) + m.replacement + code.slice(m.end);
}
const req = createRequire(join(ROOT, "package.json"));
const { Parser, Language } = await import(req.resolve("web-tree-sitter"));
await Parser.init();
const parser = new Parser();
parser.setLanguage(
  await Language.load(req.resolve("tree-sitter-systemverilog/tree-sitter-systemverilog.wasm")),
);
export function sh(cmd, args, { cwd, timeout = 60000 } = {}) {
  return new Promise((res) => {
    const t0 = performance.now();
    let out = "",
      timedOut = false;
    const p = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    const k = setTimeout(() => {
      timedOut = true;
      p.kill("SIGKILL");
    }, timeout);
    const cap = (d) => {
      if (out.length < 3e6) out += d;
      else {
        timedOut = true;
        p.kill("SIGKILL");
      }
    };
    p.stdout.on("data", cap);
    p.stderr.on("data", cap);
    p.on("close", (code) => {
      clearTimeout(k);
      res({ code, out, timedOut, ms: performance.now() - t0 });
    });
  });
}
// ---- mutants
const SWAP = {
  "&&": ["LogicalSwap", "||"],
  "||": ["LogicalSwap", "&&"],
  "==": ["NegateConditional", "!="],
  "!=": ["NegateConditional", "=="],
  "+": ["ArithmeticSwap", "-"],
  "-": ["ArithmeticSwap", "+"],
  "&": ["BitwiseSwap", "|"],
  "|": ["BitwiseSwap", "&"],
  "^": ["BitwiseSwap", "&"],
  "<": ["ConditionalBoundary", "<="],
  ">": ["ConditionalBoundary", ">="],
  ">=": ["ConditionalBoundary", ">"],
  posedge: ["EdgeSwap", "negedge"],
  negedge: ["EdgeSwap", "posedge"],
  "!": ["DropNot", ""],
  "~": ["DropNot", ""],
};
const PRINTS = /^\$(display|write|strobe|monitor|fdisplay|fwrite|fstrobe|fmonitor|error|warning|info|fatal|dump\w*)[bho]?\b/;
/** Bugs that can be planted. With `lines`, only those that touch one of these line ranges, [[first, last], ...]. */
export function mutantsOf(file, code, lines) {
  const tree = parser.parse(code);
  const ms = [];
  const add = (n, name, rep) =>
    ms.push({
      id: mutantId(file, n.startIndex, n.endIndex, rep),
      file,
      start: n.startIndex,
      end: n.endIndex,
      original: code.slice(n.startIndex, n.endIndex),
      replacement: rep,
      mutatorName: name,
      source: "rule",
      location: {
        start: { line: n.startPosition.row + 1, column: n.startPosition.column },
        end: { line: n.endPosition.row + 1, column: n.endPosition.column },
      },
    });
  let on = 0;
  (function w(n) {
    if (/system_tf_call|subroutine_call/.test(n.type) && PRINTS.test(n.text)) return;
    const enter = n.type === "always_construct" || n.type === "continuous_assign";
    if (enter) on++;
    if (on) {
      if (n.childCount === 0 && Object.hasOwn(SWAP, n.type)) add(n, ...SWAP[n.type]);
      if (n.type === "nonblocking_assignment" || n.type === "blocking_assignment") add(n, "DropAssign", "");
      if (n.type === "decimal_number" && n.childCount <= 1 && /^\d+$/.test(n.text) && n.text.length < 6)
        add(n, "NumericOffByOne", String(Number(n.text) + 1));
    }
    n.children.forEach(w);
    if (enter) on--;
  })(tree.rootNode);
  const kept = lines ? ms.filter((m) => m.mutatorName !== "EdgeSwap" && lines.some(([a, b]) => m.location.start.line <= b && a <= m.location.end.line)) : ms;
  return { ms: kept, hasError: tree.rootNode.hasError };
}
export const sample = (ms, n) =>
  [...ms]
    .sort((a, b) =>
      createHash("sha1")
        .update("seed7" + a.id)
        .digest("hex")
        .localeCompare(
          createHash("sha1")
            .update("seed7" + b.id)
            .digest("hex"),
        ),
    )
    .slice(0, n)
    .sort((a, b) => a.file.localeCompare(b.file) || a.start - b.start);
// ---- verdict on a project's own testbench output
import { verdict as compare } from "./verdict.mjs";
const NAMES = {
  hung: "Timeout",
  caught: "Caught",
  missed: "Missed",
  "missed-output-changed": "SeenNotChecked",
};
export const verdict = (base, run) => NAMES[compare(base, run)];
// ---- structure: ports, clock, reset, straight from the netlist
export async function info(dir, files, inc, mod, params, sv = "-sv", memories = false) {
  const j = join(dir, `info-${mod}.json`);
  const set = Object.entries(params)
    .map(([k, v]) => `-chparam ${k} ${v}`)
    .join(" ");
  const r = await sh(
    YOSYS,
    [
      "-q",
      "-p",
      `read_verilog ${sv} ${inc.map((i) => "-I" + i).join(" ")} ${files.join(" ")}; hierarchy -top ${mod} ${set}; proc; flatten; opt; ${memories ? "memory_map; opt; " : ""}opt_dff; opt; write_json ${j}`,
    ],
    { cwd: dir },
  );
  if (r.code !== 0) throw new Error("yosys info: " + r.out.slice(-400));
  const all = JSON.parse(readFileSync(j, "utf8")).modules;
  const m = all[mod] ?? Object.values(all).find((x) => x.attributes?.top);
  const ports = Object.entries(m.ports).map(([name, p]) => ({
    name,
    dir: p.direction,
    w: p.bits.length,
    bits: p.bits,
  }));
  const own = (bit) => ports.find((p) => p.dir === "input" && p.w === 1 && p.bits[0] === bit)?.name;
  const clk = {},
    arst = {},
    srst = {};
  let ffs = 0;
  for (const c of Object.values(m.cells))
    if (/^\$(a|s)?l?dff/.test(c.type) || /^\$sdff/.test(c.type)) {
      ffs++;
      const pol = (k) => parseInt(c.parameters[k] ?? "1", 2);
      const add = (o, sig, p) => {
        const n = own(c.connections[sig]?.[0]);
        if (n) {
          const k = `${n}:${p}`;
          o[k] = (o[k] ?? 0) + 1;
        } else if (sig === "CLK") o["(internal)"] = 1;
      };
      add(clk, "CLK", pol("CLK_POLARITY"));
      if (c.connections.ARST) add(arst, "ARST", pol("ARST_POLARITY"));
      if (c.connections.SRST) add(srst, "SRST", pol("SRST_POLARITY"));
    }
  const top = (o) =>
    Object.entries(o)
      .sort((a, b) => b[1] - a[1])[0]?.[0]
      ?.split(":");
  const s = Object.fromEntries(Object.entries(srst).filter(([k]) => /rst|reset/i.test(k)));
  const rs = [...new Set([top(arst), top(s)].filter(Boolean).map((x) => x.join(":")))].map((x) => {
    const [n, p] = x.split(":");
    return { name: n, active: Number(p) };
  });
  return {
    ports: ports.map(({ bits, ...p }) => p),
    clocks: Object.keys(clk),
    clk: top(clk)?.[0],
    clkPol: Number(top(clk)?.[1] ?? 1),
    resets: rs,
    ffs,
  };
}
export { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, join, basename };

// ---- how far an output is from a bug
const ASSIGNS = /^(nonblocking_assignment|blocking_assignment|net_assignment|variable_assignment|net_decl_assignment|variable_decl_assignment)$/;
function names(n, out = new Set()) {
  if (n.type === "simple_identifier") out.add(n.text);
  n.children.forEach((c) => names(c, out));
  return out;
}
const written = (a) => names(a.children[0].type === "operator_assignment" ? a.children[0].children[0] : a.children[0]);
/**
 * For every signal of a module, how many assignments lie between the edited code and it. Read from the source text of
 * one module; an instance counts as one step between everything wired to it. A guide for picking a check, nothing more.
 */
export function distances(code, start, end, bug) {
  const edges = new Map();
  const edge = (a, b) => (edges.get(a) ?? edges.set(a, new Set()).get(a)).add(b);
  const from = new Set();
  const inside = (n) => n.startIndex <= bug.start && bug.end <= n.endIndex;
  (function w(n, conditions) {
    if (n.endIndex <= start || n.startIndex >= end) return;
    if (ASSIGNS.test(n.type)) {
      const to = written(n);
      if (inside(n)) to.forEach((x) => from.add(x));
      const by = names(n);
      for (const c of conditions) names(c, by);
      for (const a of by) for (const b of to) edge(a, b);
      if (conditions.some(inside)) to.forEach((x) => from.add(x));
      return;
    }
    if (n.type === "hierarchical_instance") {
      const all = [...n.children.flatMap((c) => (c.type === "list_of_port_connections" ? [...names(c)] : []))];
      for (const a of all) for (const b of all) edge(a, b);
      return;
    }
    const own = /^(conditional_statement|case_statement)$/.test(n.type) ? n.children.filter((c) => /^(cond_predicate|case_expression)$/.test(c.type)) : [];
    for (const c of n.children) w(c, [...conditions, ...own]);
  })(parser.parse(code).rootNode, []);
  const far = new Map([...from].map((x) => [x, 0]));
  for (const x of far.keys()) for (const y of edges.get(x) ?? []) if (!far.has(y)) far.set(y, far.get(x) + 1);
  return far;
}
