/**
 * Stage 1, DiffReader: turn `git diff --unified=0` output into the line ranges a pull
 * request added or changed, per file (plan section 6.1). Only the + side matters.
 *
 * The parser counts hunk lines from the hunk header instead of matching `---` / `+++`
 * text, so a removed line that starts with `--` (SQL comments) can never be read as a
 * file header. A hunk that ends early is an error, never a guess.
 */

export type LineSpan = { start: number; end: number };

export type ChangedFile = {
  /** Path in the head commit, relative to the repository root. */
  path: string;
  /** Set when the file was renamed. */
  oldPath?: string;
  status: "added" | "modified" | "renamed";
  /** Added or changed lines in the head version, 1-based, sorted, non-overlapping. */
  ranges: LineSpan[];
  /** The hunks with both sides, in diff order, for comparing old and new code. */
  hunks: Hunk[];
};

/** One hunk: `oldCount` lines from `oldStart` became `newCount` lines from `newStart`. */
export type Hunk = { oldStart: number; oldCount: number; newStart: number; newCount: number };

export class DiffParseError extends Error {
  override name = "DiffParseError";
}

const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** Undo git's C-style path quoting: `"a/\303\274.ts"` becomes `a/ü.ts`. */
export function unquoteGitPath(raw: string): string {
  if (!raw.startsWith('"') || !raw.endsWith('"') || raw.length < 2) return raw;
  const body = raw.slice(1, -1);
  const bytes: number[] = [];
  const simple: Record<string, string> = {
    a: "\x07",
    b: "\b",
    t: "\t",
    n: "\n",
    v: "\v",
    f: "\f",
    r: "\r",
    '"': '"',
    "\\": "\\",
  };
  for (let i = 0; i < body.length; i++) {
    const c = body.charAt(i);
    if (c !== "\\") {
      bytes.push(...Buffer.from(c, "utf8"));
      continue;
    }
    const next = body.charAt(i + 1);
    const octal = /^[0-7]{3}/.exec(body.slice(i + 1, i + 4));
    if (octal) {
      bytes.push(parseInt(octal[0], 8));
      i += 3;
    } else if (next in simple) {
      bytes.push(...Buffer.from(simple[next] ?? "", "utf8"));
      i += 1;
    } else {
      throw new DiffParseError(`unknown escape \\${next} in quoted path ${raw}`);
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

/** Path from a `+++ b/...` or `--- a/...` line. Git adds a trailing tab when a path has spaces. */
function headerPath(line: string, prefix: "a/" | "b/"): string | null {
  const raw = line.slice(4).replace(/\t$/, "");
  if (raw === "/dev/null") return null;
  const path = unquoteGitPath(raw);
  if (!path.startsWith(prefix))
    throw new DiffParseError(`expected a path starting with ${prefix}: ${line}`);
  return path.slice(prefix.length);
}

function mergeRanges(spans: LineSpan[]): LineSpan[] {
  const sorted = [...spans].sort((x, y) => x.start - y.start);
  const out: LineSpan[] = [];
  for (const s of sorted) {
    const last = out.at(-1);
    if (last && s.start <= last.end + 1) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

type Draft = {
  oldPath: string | null;
  newPath: string | null;
  renamedFrom?: string;
  ranges: LineSpan[];
  hunks: Hunk[];
};

export function parseUnifiedDiff(text: string): ChangedFile[] {
  const lines = text.split("\n").map((l) => l.replace(/\r$/, ""));
  const drafts: Draft[] = [];
  let cur: Draft | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line.startsWith("diff --git ")) {
      cur = { oldPath: null, newPath: null, ranges: [], hunks: [] };
      drafts.push(cur);
      continue;
    }
    if (!cur) continue;
    if (line.startsWith("rename from "))
      cur.renamedFrom = unquoteGitPath(line.slice("rename from ".length));
    else if (line.startsWith("--- ")) cur.oldPath = headerPath(line, "a/");
    else if (line.startsWith("+++ ")) cur.newPath = headerPath(line, "b/");
    else if (line.startsWith("@@ ")) {
      const m = HUNK.exec(line);
      if (!m) throw new DiffParseError(`malformed hunk header: ${line}`);
      const oldStart = Number(/^@@ -(\d+)/.exec(line)?.[1] ?? 0);
      const oldCount = m[1] === undefined ? 1 : Number(m[1]);
      const start = Number(m[2]);
      const newCount = m[3] === undefined ? 1 : Number(m[3]);
      // Consume exactly the lines the header announces.
      let seenOld = 0;
      let seenNew = 0;
      while (seenOld < oldCount || seenNew < newCount) {
        const body = lines[i + 1];
        if (body === undefined) break;
        if (body.startsWith("\\")) {
          i++;
          continue;
        }
        if (body.startsWith("-") && seenOld < oldCount) seenOld++;
        else if (body.startsWith("+") && seenNew < newCount) seenNew++;
        else break;
        i++;
      }
      if (seenOld !== oldCount || seenNew !== newCount) {
        const where = cur.newPath ?? cur.oldPath ?? "?";
        throw new DiffParseError(
          `hunk "${line}" in ${where}: expected ${String(newCount)} added lines, found ${String(seenNew)}`,
        );
      }
      cur.hunks.push({ oldStart, oldCount, newStart: start, newCount });
      if (newCount > 0) cur.ranges.push({ start, end: start + newCount - 1 });
    }
  }

  const out: ChangedFile[] = [];
  for (const d of drafts) {
    if (d.newPath === null || d.ranges.length === 0) continue; // deleted, binary, mode-only or pure deletions
    const file: ChangedFile = {
      path: d.newPath,
      status: d.oldPath === null ? "added" : d.renamedFrom !== undefined ? "renamed" : "modified",
      ranges: mergeRanges(d.ranges),
      hunks: d.hunks,
    };
    if (d.renamedFrom !== undefined) file.oldPath = d.renamedFrom;
    out.push(file);
  }
  return out.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
}
