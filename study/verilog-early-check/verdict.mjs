// Did the project's own testbench notice? Decided by comparing its output with the output on untouched code.
const BAD = /(?:^|[^a-z])(?:fail(?:s|ed|ure)?|errors?|fatal|mismatch|incorrect)(?:[^a-z]|$)/i;
const GOOD = /(?:^|[^a-z])(?:success|pass(?:ed|es)?)(?:[^a-z]|$)/i;

/** Drops lines the simulator adds, which change with file paths and dump settings. */
const lines = (out) => out.split("\n").filter((l) => !/\$finish called|VCD (info|warning)|sorry:/.test(l));

function count(list) {
  const out = new Map();
  for (const l of list) out.set(l, (out.get(l) ?? 0) + 1);
  return out;
}

export function verdict(base, run) {
  if (run.timedOut) return "hung";
  if (run.code !== 0) return "caught"; // $fatal, or a crash in the simulator
  const before = lines(base.out);
  const after = lines(run.out);
  const b = count(before);
  const a = count(after);
  // A complaint that was not there before. "FAILS: 0" in a summary is on both sides, so it does not count.
  if (after.some((l) => BAD.test(l) && a.get(l) > (b.get(l) ?? 0))) return "caught";
  // A success line that disappeared.
  if (before.some((l) => GOOD.test(l) && (a.get(l) ?? 0) < b.get(l))) return "caught";
  return before.join("\n") === after.join("\n") ? "missed" : "missed-output-changed";
}
