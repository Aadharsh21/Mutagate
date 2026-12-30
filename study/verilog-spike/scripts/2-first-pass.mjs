import {
  DESIGNS,
  WORK,
  YOSYS,
  sh,
  mutantsOf,
  sample,
  verdict,
  applyMutant,
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  join,
  basename,
} from "./lib.mjs";
const CAP = Number(process.argv[2] ?? 40),
  only = process.argv[3];
const ds = JSON.parse(readFileSync(join(WORK, "structure.json"), "utf8")).filter(
  (d) => !only || d.name.includes(only),
);
const mulberry = (a) => () => {
  a |= 0;
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const rename = (code, mod, to) => code.replace(new RegExp(`(^|\\n)(\\s*module\\s+)${mod}\\b`), `$1$2${to}`);
function harness(M, memfile, N) {
  // gold and gate side by side on one stimulus; reports the first cycle the outputs differ
  const I = M.info.ports.filter((p) => p.dir === "input" && p.name !== M.info.clk),
    O = M.info.ports.filter((p) => p.dir === "output");
  const W = Math.max(
    1,
    I.reduce((a, p) => a + p.w, 0),
  );
  const par = Object.keys(M.params).length
    ? `#(${Object.entries(M.params)
        .map(([k, v]) => `.${k}(${v})`)
        .join(",")}) `
    : "";
  const E = M.info.clkPol;
  return `\`default_nettype wire
module hx; reg mg_clk=${1 - E}; reg [${W - 1}:0] mg_v; reg [${W - 1}:0] mg_mem [0:${N - 1}]; integer mg_t; reg mg_stop=0;
${I.map((p) => `  wire [${p.w - 1}:0] \\${p.name} ;`).join("\n")}
  assign {${I.map((p) => `\\${p.name} `).join(",")}} = mg_v;
${O.map((p) => `  wire [${p.w - 1}:0] \\g_${p.name} , \\m_${p.name} ;`).join("\n")}
  gold_m ${par}a(.${M.info.clk}(mg_clk)${I.map((p) => `,.${p.name}(\\${p.name} )`).join("")}${O.map((p) => `,.${p.name}(\\g_${p.name} )`).join("")});
  gate_m ${par}b(.${M.info.clk}(mg_clk)${I.map((p) => `,.${p.name}(\\${p.name} )`).join("")}${O.map((p) => `,.${p.name}(\\m_${p.name} )`).join("")});
  initial begin $readmemh("${memfile}", mg_mem);
    for (mg_t=0; mg_t<${N} && !mg_stop; mg_t=mg_t+1) begin mg_v = mg_mem[mg_t]; #4;
${O.map((p) => `      if ((^\\g_${p.name} ) !== 1'bx && \\g_${p.name} !== \\m_${p.name} ) begin $display("DIFF ${p.name} %0d %b %b", mg_t, \\g_${p.name} , \\m_${p.name} ); mg_stop=1; end`).join("\n")}
      #1 mg_clk=${E}; #5 mg_clk=${1 - E}; end
    if (!mg_stop) $display("SAME"); $finish; end
endmodule\n`;
}
const pack = (I, vals) => {
  let b = I.map((p) => vals[p.name].padStart(p.w, "0").slice(-p.w)).join("");
  b = b.padStart(Math.ceil(b.length / 4) * 4, "0");
  let h = "";
  for (let i = 0; i < b.length; i += 4) h += parseInt(b.slice(i, i + 4), 2).toString(16);
  return h;
};
const zero = (p) => "0".repeat(p.w),
  rval = (M, on) =>
    Object.fromEntries(M.info.resets.map((r) => [r.name, String(on ? r.active : 1 - r.active)]));
const PRE = 3;
function prologue(M) {
  const I = M.info.ports.filter((p) => p.dir === "input" && p.name !== M.info.clk);
  const z = Object.fromEntries(I.map((p) => [p.name, zero(p)]));
  return M.info.resets.length ? Array.from({ length: PRE }, () => ({ ...z, ...rval(M, true) })) : [];
}
function randomStim(M, seed, N) {
  // episodes of very different speeds, so slow serial ports get exercised too
  const R = mulberry(seed),
    I = M.info.ports.filter((p) => p.dir === "input" && p.name !== M.info.clk),
    rs = new Set(M.info.resets.map((r) => r.name));
  const out = [...prologue(M)];
  const bits = (w, q) => Array.from({ length: w }, () => (R() < q ? "1" : "0")).join("");
  const lens = [64, 256, 1024, 4096, 16384, 65536];
  let e = 0;
  let cur = Object.fromEntries(I.map((p) => [p.name, zero(p)]));
  while (out.length < N) {
    const L = lens[e++ % lens.length];
    if (M.info.resets.length && R() < 0.5) out.push({ ...cur, ...rval(M, true) });
    const hold = Object.fromEntries(
        I.map((p) => [
          p.name,
          [1, 2, 8, 64, 1024, 5000].filter((h) => h <= L)[
            Math.floor(R() * [1, 2, 8, 64, 1024, 5000].filter((h) => h <= L).length)
          ],
        ]),
      ),
      q = Object.fromEntries(I.map((p) => [p.name, p.w > 1 ? 0.5 : [0.1, 0.5, 0.9][Math.floor(R() * 3)]]));
    for (let i = 0; i < L && out.length < N; i++) {
      for (const p of I)
        if (!rs.has(p.name) && R() < 1 / hold[p.name]) cur = { ...cur, [p.name]: bits(p.w, q[p.name]) };
      Object.assign((cur = cur), {});
      out.push({ ...cur, ...rval(M, R() < 0.0005) });
    }
  }
  return out.slice(0, N);
}
async function judge(w, M, others, inc, stim, tag, timeout = 20000) {
  // one simulation
  const I = M.info.ports.filter((p) => p.dir === "input" && p.name !== M.info.clk);
  writeFileSync(join(w, `${tag}.hex`), stim.map((v) => pack(I, v)).join("\n") + "\n");
  writeFileSync(join(w, `${tag}.v`), harness(M, `${tag}.hex`, stim.length));
  const c = await sh(
    "iverilog",
    [
      "-g2012",
      ...inc.map((i) => "-I" + i),
      "-s",
      "hx",
      "-o",
      `${tag}.vvp`,
      "gold.v",
      "gate.v",
      ...others,
      `${tag}.v`,
    ],
    { cwd: w },
  );
  if (c.code !== 0) return { err: c.out.slice(0, 300) };
  const r = await sh("vvp", ["-n", `${tag}.vvp`, "-none"], { cwd: w, timeout });
  if (r.timedOut) return { err: "sim timeout" };
  const d = r.out.match(/^DIFF (\S+) (\d+) ([01xz]+) ([01xz]+)/m);
  return d ? { port: d[1], t: Number(d[2]), want: d[3], got: d[4] } : { same: true };
}
const changes = (M, s) => {
  let n = 0;
  for (let i = 1; i < s.length; i++) for (const k in s[i]) if (s[i][k] !== s[i - 1][k]) n++;
  return n;
};
async function shrink(w, M, others, inc, stim, d, budget = 40) {
  // fewer input changes, same bug still visible
  let s = stim.slice(0, d.t + 1),
    best = d;
  const t0 = performance.now();
  const ok = async (c) => {
    if (budget-- <= 0 || performance.now() - t0 > 25000) return false;
    const r = await judge(w, M, others, inc, c, "shr");
    if (r.t !== undefined) {
      s = c.slice(0, r.t + 1);
      best = r;
      return true;
    }
    return false;
  };
  const pre = prologue(M); // cut the front off, keeping the reset
  for (let cut = Math.floor(s.length / 2); cut >= 16; cut = Math.floor(cut / 2)) {
    while (s.length - pre.length > cut && (await ok([...pre, ...s.slice(pre.length + cut)])));
    if (budget <= 0) break;
  }
  const I = M.info.ports.filter((p) => p.dir === "input" && p.name !== M.info.clk);
  for (const p of I) {
    const c = s.map((v, i) =>
      i < pre.length
        ? v
        : { ...v, [p.name]: M.info.resets.some((r) => r.name === p.name) ? rval(M, false)[p.name] : zero(p) },
    );
    if (s.some((v, i) => v[p.name] !== c[i][p.name])) await ok(c);
  }
  return { s, d: best };
}
function killTb(M, mod, s, d) {
  const I = M.info.ports.filter((p) => p.dir === "input" && p.name !== M.info.clk),
    O = M.info.ports.filter((p) => p.dir === "output"),
    E = M.info.clkPol;
  const par = Object.entries(M.params)
    .map(([k, v]) => `.${k}(${v})`)
    .join(", ");
  let body = "",
    prev = null,
    run = 0;
  const flush = () => {
    if (run) {
      body += `    tick(${run});\n`;
      run = 0;
    }
  };
  s.forEach((v, i) => {
    const ch = I.filter((p) => !prev || prev[p.name] !== v[p.name]);
    if (ch.length) {
      flush();
      body += "    " + ch.map((p) => `${p.name} = ${p.w}'b${v[p.name]};`).join(" ") + "\n";
    }
    prev = v;
    if (i < s.length - 1) run++;
  });
  flush();
  const p = O.find((o) => o.name === d.port);
  return `// Generated test. Before the last clock edge, ${d.port} must be ${d.want}.\n\`default_nettype wire\nmodule kill_tb;\n  reg ${M.info.clk} = ${1 - E};\n${I.map((p) => `  reg ${p.w > 1 ? `[${p.w - 1}:0] ` : ""}${p.name};`).join("\n")}\n${O.map((p) => `  wire ${p.w > 1 ? `[${p.w - 1}:0] ` : ""}${p.name};`).join("\n")}\n  ${mod} ${par ? `#(${par}) ` : ""}dut(.${M.info.clk}(${M.info.clk})${[...I, ...O].map((p) => `, .${p.name}(${p.name})`).join("")});\n  task tick(input integer n); repeat (n) begin #5 ${M.info.clk} = ${E}; #5 ${M.info.clk} = ${1 - E}; end endtask\n  initial begin\n${body}    #4 if (${d.port} !== ${p.w}'b${d.want}) begin $display("FAIL: ${d.port} = %b, expected ${d.want}", ${d.port}); $fatal(1); end\n    $display("PASS"); $finish;\n  end\nendmodule\n`;
}
async function prove(w, M, mod, file, others, inc, tb, code, mut) {
  writeFileSync(join(w, "kill_tb.v"), tb);
  const sim = async (src) => {
    writeFileSync(join(w, "dut.v"), src);
    const c = await sh(
      "iverilog",
      [
        "-g2012",
        ...inc.map((i) => "-I" + i),
        "-s",
        "kill_tb",
        "-o",
        "k.vvp",
        "dut.v",
        ...others,
        "kill_tb.v",
      ],
      { cwd: w },
    );
    if (c.code !== 0) return "compile " + c.out.slice(0, 200);
    const r = await sh("vvp", ["-n", "k.vvp"], { cwd: w, timeout: 20000 });
    return r.code === 0 && /^PASS$/m.test(r.out) ? "pass" : /^FAIL: /m.test(r.out) ? "assert" : "other";
  };
  const o = [await sim(code), await sim(code), await sim(code)],
    g = await sim(mut);
  return { ok: o.every((x) => x === "pass") && g === "assert", o, g };
}
const T0 = performance.now();
const all = [];
for (const d of ds) {
  const root = join(DESIGNS, d.dir),
    rtl = d.rtl.map((f) => join(root, f)),
    tb = d.tb.map((f) => join(root, f)),
    inc = d.inc.map((i) => join(root, i));
  let pool = [];
  for (const M of d.modules) {
    const { ms } = mutantsOf(M.file, readFileSync(M.file, "utf8"));
    pool.push(...ms);
  }
  const picked = sample(pool, CAP);
  const base0 = join(WORK, d.name.replace(/\W+/g, "_"));
  mkdirSync(join(base0, "base", "work"), { recursive: true });
  const simTb = async (w, files) => {
    const c = await sh("iverilog", ["-g2012", ...inc.map((i) => "-I" + i), "-o", "t.vvp", ...files, ...tb], {
      cwd: w,
    });
    if (c.code !== 0) return { compile: c.out };
    return sh("vvp", ["-n", "t.vvp", "-none"], { cwd: w, timeout: globalThis.lim ?? 120000 });
  };
  globalThis.lim = 120000;
  const b1 = await simTb(join(base0, "base"), rtl),
    b2 = await simTb(join(base0, "base"), rtl);
  if (verdict(b1, b2) !== "Missed") throw new Error("unstable baseline " + d.name);
  globalThis.lim = Math.max(4 * b1.ms + 3000, 8000);
  const lim = globalThis.lim;
  const res = [];
  let nx = 0;
  const work = async (id) => {
    const w = join(base0, "w" + id);
    mkdirSync(join(w, "work"), { recursive: true });
    for (let i = nx++; i < picked.length; i = nx++) {
      const m = picked[i],
        M = d.modules.find((x) => x.file === m.file),
        code = readFileSync(m.file, "utf8"),
        mut = applyMutant(code, m),
        R = {
          design: d.name,
          mod: M.mod,
          line: m.location.start.line,
          op: m.mutatorName,
          from: m.original.slice(0, 60),
          to: m.replacement,
          m,
        };
      writeFileSync(join(w, basename(m.file)), mut);
      const t = performance.now();
      const r = await simTb(
        w,
        rtl.map((f) => (f === m.file ? join(w, basename(f)) : f)),
      );
      R.tbMs = Math.round(performance.now() - t);
      R.tb = r.compile ? "CompileError" : verdict(b1, r);
      R.exit = r.code;
      rmSync(join(w, basename(m.file)));
      if (R.tb === "Missed" || R.tb === "SeenNotChecked") {
        const others = rtl.filter((f) => f !== m.file);
        writeFileSync(join(w, "gold.v"), rename(code, M.mod, "gold_m"));
        writeFileSync(join(w, "gate.v"), rename(mut, M.mod, "gate_m"));
        const rd =
          `read_verilog -sv ${inc.map((x) => "-I" + x).join(" ")} gold.v gate.v ${others.join(" ")}; ` +
          Object.entries(M.params)
            .map(([k, v]) => `chparam -set ${k} ${v} gold_m gate_m; `)
            .join("");
        const prep = (top) =>
          `hierarchy -check -top ${top}; proc; flatten; memory_map; opt_clean; async2sync; `;
        const edge = m.mutatorName === "EdgeSwap";
        const t1 = performance.now();
        if (!edge) {
          const y = await sh(
            YOSYS,
            [
              "-p",
              `${rd}proc; design -stash s; design -copy-from s gold_m; design -copy-from s gate_m; design -copy-from s -as dummy_x gold_m; delete dummy_x; `.replace(
                /design -stash s.*/,
                "",
              ) +
                `design -save s; hierarchy -top gold_m; flatten; memory_map; opt_clean; async2sync; design -stash G; design -load s; hierarchy -top gate_m; flatten; memory_map; opt_clean; async2sync; design -stash H; design -copy-from G -as gold_m gold_m; design -copy-from H -as gate_m gate_m; equiv_make gold_m gate_m eq; hierarchy -top eq; equiv_simple -undef; equiv_induct -undef; equiv_status`,
            ],
            { cwd: w, timeout: 20000 },
          );
          R.eqMs = Math.round(y.ms);
          R.eq = /Equivalence successfully proven!/.test(y.out);
          if (!R.eq && /ERROR/.test(y.out) && !/unproven/i.test(y.out))
            R.eqErr = y.out.match(/ERROR.*/)?.[0].slice(0, 160);
        }
        if (!R.eq) {
          if (!edge) {
            const O = M.info.ports.filter((p) => p.dir === "output"),
              I = M.info.ports.filter((p) => p.dir === "input" && p.name !== M.info.clk);
            const rs = M.info.resets.map((r) => `-set-at 1 in_${r.name} ${r.active}`).join(" ");
            const y = await sh(
              YOSYS,
              [
                "-p",
                `${rd}proc; miter -equiv -flatten -make_outputs gold_m gate_m miter; hierarchy -top miter; flatten; memory_map; opt_clean; async2sync; sat -seq 1 -set-init-zero ${rs} -tempinduct-baseonly -tempinduct -maxsteps 24 -prove trigger 0 -show ${I.map((p) => "in_" + p.name).join(",")} miter`,
              ],
              { cwd: w, timeout: 30000 },
            );
            R.satMs = Math.round(y.ms);
            if (/model found for base case: FAIL/i.test(y.out)) {
              const T = {};
              for (const r of y.out.matchAll(/^\s+(\d+)\s+\\in_(\S+)\s+(?:-?\d+|--)\s+\S+\s+([01x]+)\s*$/gm))
                (T[r[1]] ??= {})[r[2]] = r[3].replace(/x/g, "0");
              const st = Object.keys(T)
                .map(Number)
                .sort((a, b) => a - b)
                .map((t) => Object.fromEntries(I.map((p) => [p.name, T[t][p.name] ?? zero(p)])));
              R.sat = "found";
              const j = await judge(w, M, others, inc, [...prologue(M), ...st], "sat");
              if (j.t !== undefined) {
                R.satOk = true;
                R.stim = { s: [...prologue(M), ...st].slice(0, j.t + 1), d: j };
              } else R.satNote = j.err ?? "no difference in simulation";
            } else
              R.sat = y.timedOut
                ? "timeout"
                : /ERROR/.test(y.out) && !/base case/.test(y.out)
                  ? "error " + y.out.match(/ERROR.*/)[0].slice(0, 120)
                  : "none in 24 cycles";
          }
          const t2 = performance.now();
          for (const [seed, N] of [
            [11, 3000],
            [12, 120000],
          ]) {
            const j = await judge(w, M, others, inc, randomStim(M, seed, N), "rnd", 40000);
            if (j.t !== undefined) {
              R.rnd = true;
              if (!R.stim) {
                const st = randomStim(M, seed, N);
                const k = await shrink(w, M, others, inc, st, j);
                R.stim = { s: k.s, d: k.d, from: "random" };
              }
              break;
            }
            if (j.err) R.rndErr = j.err;
          }
          R.rndMs = Math.round(performance.now() - t2);
          if (R.stim) {
            const tbx = killTb(M, M.mod, R.stim.s, R.stim.d);
            const p = await prove(w, M, M.mod, m.file, others, inc, tbx, code, mut);
            R.proven = p.ok;
            R.proof = p;
            R.cycles = R.stim.s.length;
            R.changes = changes(M, R.stim.s);
            R.by = R.stim.from ?? "solver";
            R.testLines = tbx.split("\n").length;
            if (p.ok) R.test = tbx;
            delete R.stim;
          }
          R.verdict = R.proven ? "PROVEN GAP" : "UNDECIDED";
        } else {
          const j = await judge(w, M, others, inc, randomStim(M, 13, 20000), "chk", 40000);
          R.eqCheck = j.t !== undefined ? `DISAGREES ${JSON.stringify(j)}` : (j.err ?? "agrees");
          R.verdict = "HARMLESS";
        }
      } else R.verdict = R.tb;
      res.push(R);
    }
  };
  const td = performance.now();
  await Promise.all([work(0), work(1)]);
  const c = (f) => res.filter(f).length,
    v = {};
  for (const r of res) v[r.verdict] = (v[r.verdict] ?? 0) + 1;
  console.log(
    `${d.name}: ${res.length} bugs, baseline ${Math.round(b1.ms)}ms, ${Math.round((performance.now() - td) / 1000)}s total | ${JSON.stringify(v)} | exit-code-only caught ${c((r) => r.exit !== 0 && r.tb !== "Timeout" && r.tb !== "CompileError")} | seen-not-checked ${c((r) => r.tb === "SeenNotChecked")} | proven by solver ${c((r) => r.proven && r.by === "solver")}, by random ${c((r) => r.proven && r.by === "random")}`,
  );
  all.push(...res);
  writeFileSync(
    join(WORK, `results${only ? "-" + only.replace(/\W+/g, "_") : ""}.json`),
    JSON.stringify(all),
  );
}
console.log("total s", Math.round((performance.now() - T0) / 1000));
