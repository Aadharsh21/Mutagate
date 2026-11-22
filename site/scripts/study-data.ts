/**
 * Pure functions that turn the Phase 0 study files into the JSON the site renders.
 * No I/O here: build-data.ts reads the files and writes the result.
 * Every number on the site comes from these functions, so they are unit-tested.
 */

export type Csv = Record<string, string>[];

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): Csv {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += c;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...body] = rows.filter((r) => !(r.length === 1 && r[0] === ""));
  if (!header) return [];
  return body.map((r) => Object.fromEntries(header.map((h, j) => [h, r[j] ?? ""])));
}

export type Frame = { total: number | null; eligible: number | null; kept: number | null };

/** Reads the counts phase0_sample.py writes into study/data/MANIFEST.md. */
export function parseManifest(md: string): Frame {
  const num = (re: RegExp): number | null => {
    const m = re.exec(md);
    return m?.[1] ? Number(m[1].replace(/,/g, "")) : null;
  };
  return {
    total: num(/^- total: ([\d,]+)/m),
    eligible: num(/^- eligible after steps 1-2: ([\d,]+)/m),
    kept: num(/keeps the first ([\d,]+) of/),
  };
}

/** 95% Wilson score interval for k successes in n trials. */
export function wilson(k: number, n: number): { low: number; high: number } {
  if (n === 0) return { low: 0, high: 1 };
  const z = 1.959964;
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/** FNV-1a, base 36: short stable ids for deep links that survive rebuilds. */
export function stableId(parts: (string | number)[]): string {
  let h = 0x811c9dc5;
  for (const ch of parts.join("|")) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

export type Attempt = {
  repo: string;
  pr: number;
  agent: string;
  outcome: string;
  changedLines: number | null;
  caught: number;
  missed: number;
  seconds: number;
  /** Runner detail or the builder's spot-check note. */
  detail: string;
};

export type Label = "real-gap" | "equivalent" | "arid" | "noise";

export type Survivor = {
  id: string;
  repo: string;
  pr: number;
  file: string;
  line: number;
  column: number;
  mutator: string;
  original: string;
  replacement: string;
  status: string;
  label: Label;
  killable: string;
  covered: string;
  note: string;
  lineText: string;
};

const LABELS: readonly Label[] = ["real-gap", "equivalent", "arid", "noise"];

export function toAttempts(rows: Csv): Attempt[] {
  return rows.map((r) => {
    let totals: Record<string, number>;
    try {
      totals = JSON.parse(r.totals || "{}") as Record<string, number>;
    } catch {
      totals = {};
    }
    return {
      repo: (r.repo ?? "").replace(/^https:\/\/github\.com\//, ""),
      pr: Number(r.pr),
      agent: r.agent ?? "",
      outcome: r.outcome ?? "",
      changedLines: r.changed_source_lines ? Number(r.changed_source_lines) : null,
      caught: (totals.Killed ?? 0) + (totals.Timeout ?? 0),
      missed: (totals.Survived ?? 0) + (totals.NoCoverage ?? 0),
      seconds: Number(r.wall_seconds || 0),
      detail: r.detail ?? "",
    };
  });
}

/** Joins each label row with the full source line it mutated, when a run recorded it. */
export function toSurvivors(
  rows: Csv,
  lineText: (repo: string, pr: number, file: string, line: number) => string,
): Survivor[] {
  return rows.map((r) => {
    const label = r.label as Label;
    if (!LABELS.includes(label))
      throw new Error(`unknown label "${r.label}" for ${r.repo}#${r.pr} ${r.file}:${r.line}`);
    const pr = Number(r.pr);
    const line = Number(r.line);
    return {
      id: stableId([
        r.repo ?? "",
        pr,
        r.file ?? "",
        line,
        r.column ?? "",
        r.mutator ?? "",
        r.replacement ?? "",
      ]),
      repo: r.repo ?? "",
      pr,
      file: r.file ?? "",
      line,
      column: Number(r.column || 0),
      mutator: r.mutator ?? "",
      original: r.original ?? "",
      replacement: r.replacement ?? "",
      status: r.status ?? "",
      label,
      killable: r.killable ?? "",
      covered: r.covered ?? "",
      note: r.note ?? "",
      lineText: lineText(r.repo ?? "", pr, r.file ?? "", line),
    };
  });
}

export type Decision = {
  labelledPrs: number;
  prsWithGap: number;
  share: number | null;
  ciLow: number | null;
  ciHigh: number | null;
  threshold: number;
  realGaps: number;
  killableYes: number;
  /** Protocol section 7, applied to whatever has been labelled so far. */
  verdict: "go" | "rethink" | "no-go" | null;
};

/** Protocol section 7: share of labelled PRs with at least one real gap, and killable share. */
export function decide(survivors: Survivor[]): Decision {
  const byPr = new Map<string, Survivor[]>();
  for (const s of survivors) {
    const key = `${s.repo}#${s.pr}`;
    byPr.set(key, [...(byPr.get(key) ?? []), s]);
  }
  const labelledPrs = byPr.size;
  const prsWithGap = [...byPr.values()].filter((list) =>
    list.some((s) => s.label === "real-gap"),
  ).length;
  const gaps = survivors.filter((s) => s.label === "real-gap");
  const ci = labelledPrs ? wilson(prsWithGap, labelledPrs) : null;
  const share = labelledPrs ? prsWithGap / labelledPrs : null;
  const killShare = gaps.length
    ? gaps.filter((s) => s.killable === "yes").length / gaps.length
    : null;
  const verdict =
    share === null
      ? null
      : share < 0.25
        ? "no-go"
        : killShare === null || killShare < 0.5
          ? "rethink"
          : "go";
  return {
    labelledPrs,
    prsWithGap,
    share,
    ciLow: ci?.low ?? null,
    ciHigh: ci?.high ?? null,
    threshold: 0.25,
    realGaps: gaps.length,
    killableYes: gaps.filter((s) => s.killable === "yes").length,
    verdict,
  };
}

export type Study = {
  frame: Frame;
  progress: { attempted: number; analyzed: number; maxAttempts: number; target: number };
  outcomes: { outcome: string; count: number }[];
  attempts: Attempt[];
  survivors: Survivor[];
  decision: Decision;
};

export function buildStudy(input: {
  manifest: string;
  attempts: Csv;
  labels: Csv;
  lineText: (repo: string, pr: number, file: string, line: number) => string;
}): Study {
  const attempts = toAttempts(input.attempts);
  const survivors = toSurvivors(input.labels, input.lineText);
  const counts = new Map<string, number>();
  for (const a of attempts) counts.set(a.outcome, (counts.get(a.outcome) ?? 0) + 1);
  const outcomes = [...counts.entries()]
    .map(([outcome, count]) => ({ outcome, count }))
    .sort((x, y) => y.count - x.count || x.outcome.localeCompare(y.outcome));
  return {
    frame: parseManifest(input.manifest),
    progress: {
      attempted: attempts.filter((a) => a.outcome !== "repo-cap").length,
      analyzed: attempts.filter((a) => a.outcome === "analyzed").length,
      maxAttempts: 120,
      target: 20,
    },
    outcomes,
    attempts,
    survivors,
    decision: decide(survivors),
  };
}
