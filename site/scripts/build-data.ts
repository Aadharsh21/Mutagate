/**
 * Reads study/data (manifest, attempts, labels, per-run mutants) and writes
 * site/src/data/study.json. Missing files give empty sections, never a crash,
 * so the site builds before the study has produced anything.
 *
 * Run: node scripts/build-data.ts   (Node 22 strips the types)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildStudy, parseCsv } from "./study-data.ts";

const here = dirname(fileURLToPath(import.meta.url));
const data = join(here, "../../study/data");
const read = (p: string): string => (existsSync(p) ? readFileSync(p, "utf8") : "");

type MutantLine = { file: string; line: number; original_line?: string };
const lineCache = new Map<string, Map<string, string>>();

function lineText(repo: string, pr: number, file: string, line: number): string {
  const slug = `${repo.replace("/", "__")}__${pr}`;
  let lines = lineCache.get(slug);
  if (!lines) {
    lines = new Map();
    const path = join(data, "runs", slug, "mutants.json");
    if (existsSync(path)) {
      for (const m of JSON.parse(readFileSync(path, "utf8")) as MutantLine[]) {
        if (m.original_line) lines.set(`${m.file}:${m.line}`, m.original_line);
      }
    }
    lineCache.set(slug, lines);
  }
  return lines.get(`${file}:${line}`) ?? "";
}

const study = buildStudy({
  manifest: read(join(data, "MANIFEST.md")),
  attempts: parseCsv(read(join(data, "phase0-attempts.csv"))),
  labels: parseCsv(read(join(data, "phase0-labels.csv"))),
  lineText,
});

const out = join(here, "../src/data/study.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  JSON.stringify({ ...study, builtAt: new Date().toISOString().slice(0, 10) }, null, 2) + "\n",
);
console.log(
  `study.json: ${study.attempts.length} attempts, ${study.progress.analyzed} analyzed, ${study.survivors.length} labelled survivors`,
);
