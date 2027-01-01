/**
 * Which test files can reach a source file, for when Vitest cannot say. `vitest related` (seen in 2.1.9,
 * 3.2.7 and 4.0.18) reads every file every test imports, and stops with "Unhandled Error" at the first one Vite
 * cannot parse, even when no test loads it for real (it is mocked, say) and `vitest run` passes. In
 * the study of 2026-12-30 this kind of stop ended the run on real projects before any planted bug ran.
 */
import { collect } from "../detect/uncollected.js";
import { ImportGraph } from "./imports.js";
import { repoScriptHints } from "./runners.js";
import type { WorkDir } from "./workdir.js";

/**
 * For each source file, the collected test files that import it, directly or through others. A test
 * with an import that cannot be followed (a path alias, a workspace package) counts as reaching
 * every file: running one test too many costs time, leaving one out would report a false gap.
 * Null when Vitest cannot list its test files either.
 */
export async function testsByImports(
  work: WorkDir,
  sources: string[],
): Promise<Map<string, string[]> | null> {
  const hints = repoScriptHints(work.path, "vitest", work.testScript);
  const { files } = await collect(work, "vitest", hints);
  if (files === null) return null;
  const graph = new ImportGraph(work.path);
  const reached = [...files].sort().map((test) => ({ test, files: graph.closure([test]) }));
  return new Map(
    sources.map((s) => [
      s,
      reached.filter((r) => r.files === null || r.files.includes(s)).map((r) => r.test),
    ]),
  );
}
