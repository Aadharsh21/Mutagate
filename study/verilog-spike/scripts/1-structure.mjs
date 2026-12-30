import {
  DESIGNS,
  ROOT,
  WORK,
  sh,
  mutantsOf,
  info,
  readFileSync,
  writeFileSync,
  mkdirSync,
  join,
  basename,
} from "./lib.mjs";
const ds = JSON.parse(readFileSync(join(ROOT, "designs.json"), "utf8"));
const out = [];
for (const d of ds) {
  const root = join(DESIGNS, d.dir),
    w = join(WORK, d.name.replace(/\W+/g, "_"), "probe");
  mkdirSync(join(w, "work"), { recursive: true });
  const inc = d.inc.map((i) => join(root, i)),
    rtl = d.rtl.map((f) => join(root, f)),
    tb = d.tb.map((f) => join(root, f));
  d.modules = [];
  for (const f of rtl) {
    const code = readFileSync(f, "utf8");
    const mods = [...code.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "").matchAll(/^\s*module\s+(\w+)/gm)].map(
      (x) => x[1],
    );
    const mod = mods[0];
    const names = [
      ...new Set(
        [
          ...code
            .replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "")
            .matchAll(/\bparameter\s+(?:\[[^\]]*\]\s*)?(\w+)\s*=/g),
        ].map((x) => x[1]),
      ),
    ];
    const probe = code.replace(
      /\bendmodule\b/,
      `initial begin ${names.map((n) => `$display("MGP ${n}=%0d", ${n});`).join(" ")} end\nendmodule`,
    );
    writeFileSync(join(w, basename(f)), probe);
    const files = [...rtl.map((x) => (x === f ? join(w, basename(f)) : x))];
    const read = async (args) => {
      const c = await sh("iverilog", ["-g2012", ...inc.map((i) => "-I" + i), "-o", "p.vvp", ...args], {
        cwd: w,
      });
      const r = await sh("vvp", ["-n", "p.vvp", "-none"], { cwd: w, timeout: 20000 });
      return Object.fromEntries([...r.out.matchAll(/MGP (\w+)=(-?\d+)/g)].map((x) => [x[1], x[2]]));
    };
    const used = names.length ? await read([...files, ...tb]) : {},
      def = names.length ? await read(["-s", mod, ...files]) : {};
    const params = Object.fromEntries(Object.entries(used).filter(([k, v]) => def[k] !== v));
    const { ms, hasError } = mutantsOf(f, code);
    const i = await info(w, rtl, inc, mod, params);
    d.modules.push({ file: f, mod, params, info: i });
    console.log(
      `${d.name} | ${mod} | parse ${hasError ? "ERRORS" : "ok"} | ${mods.length} module(s) | ${ms.length} possible bugs | ffs ${i.ffs} | clock ${i.clocks} | reset ${i.resets.map((r) => r.name + (r.active ? " high" : " low")).join(", ") || "none"} | params ${JSON.stringify(params)}`,
    );
  }
  out.push(d);
}
writeFileSync(join(WORK, "structure.json"), JSON.stringify(out, null, 1));
