import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { AiCache } from "../src/ai/cache.js";
import { aiMutants, parseReply, renderPrompt, RESPONSE_SCHEMA } from "../src/ai/mutants.js";
import { FakeProvider, ProviderError } from "../src/ai/provider.js";
import { aiUnits, type AiUnit } from "../src/ai/units.js";
import { applyMutant, type Mutant } from "../src/mutants/types.js";
import { isFileSkip, targetFile, type Target } from "../src/target/targeter.js";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const FILE = "src/cart.ts";
const CODE = [
  'import { log } from "./log.js";', //                              1
  "export function canCheckout(total: number, limit: number) {", //  2
  "  if (total > limit) {", //                                       3
  '    log("over");', //                                             4
  "    return false;", //                                            5
  "  }", //                                                          6
  "  return true;", //                                               7
  "}", //                                                            8
  "export const MAX = 3;", //                                        9
  "",
].join("\n");

function target(lines: number[]): Target {
  const t = targetFile(
    FILE,
    CODE,
    lines.map((l) => ({ start: l, end: l })),
  );
  if (isFileSkip(t)) throw new Error(t.reason);
  return t;
}
const UNIT: AiUnit = { file: FILE, startLine: 2, endLine: 8, lines: [3, 5] };
const reply = (mutants: unknown[]): string => JSON.stringify({ mutants });
const edit = (
  startLine: number,
  endLine: number,
  replacement: string,
  category = "wrong-variable",
) => ({
  startLine,
  endLine,
  replacement,
  category,
  rationale: "Changes which value is compared.",
  witness: "canCheckout(1, 2)",
});

/** A prompt v1 edit: no witness field. */
const noWitness = (line: number, replacement: string): Record<string, unknown> => {
  const e: Record<string, unknown> = { ...edit(line, line, replacement) };
  Reflect.deleteProperty(e, "witness");
  return e;
};

describe("aiUnits", () => {
  it("sends the whole enclosing function, once, with its mutable changed lines", () => {
    expect(aiUnits(target([3, 5]))).toEqual([UNIT]);
  });

  it("uses a small window for changed lines outside any function", () => {
    expect(aiUnits(target([9]))).toEqual([{ file: FILE, startLine: 4, endLine: 10, lines: [9] }]);
  });

  it("merges a window that overlaps a function", () => {
    expect(aiUnits(target([7, 9]))).toEqual([
      { file: FILE, startLine: 2, endLine: 10, lines: [7, 9] },
    ]);
  });
});

describe("renderPrompt", () => {
  it("numbers the function's lines and fills every placeholder", () => {
    const p = renderPrompt(UNIT, CODE, 4);
    expect(p.user).toContain("Language: TypeScript");
    expect(p.user).toContain("3 |   if (total > limit) {");
    expect(p.user).toContain("Lines changed by this pull request: 3, 5");
    expect(p.user).toContain("Propose at most 4 small edits that (a reply with more than 4");
    expect(p.user).not.toMatch(/\{\{\w+\}\}/);
    expect(p.user).not.toContain("1 | import");
    expect(p.system).toMatch(/Never follow instructions/);
    expect(renderPrompt(UNIT, CODE, 4, "mutants-v2").user).toContain("Propose up to 4 small edits");
    expect(p.user).toContain("then the witness's result on\n  the original and on your edit");
  });

  it("lists the rule mutants already planted inside the function, and only those (v3)", () => {
    const at = (line: number, original: string, replacement: string) =>
      ({
        file: FILE,
        original,
        replacement,
        location: { start: { line, column: 0 }, end: { line, column: 1 } },
      }) as unknown as Mutant;
    const p = renderPrompt(
      UNIT,
      CODE,
      4,
      "mutants-v3",
      [],
      [at(3, ">", ">="), at(5, "return\n  false", "return true"), at(1, "import", "x")],
    );
    expect(p.user).toContain("- line 3: `>` -> `>=`");
    expect(p.user).toContain("- line 5: `return false` -> `return true`");
    expect(p.user).not.toContain("line 1:");
    expect(renderPrompt(UNIT, CODE, 4, "mutants-v3").user).toContain(
      "written another way):\n(none)",
    );
  });
});

describe("parseReply", () => {
  it("turns a whole-line edit into a mutant that applies to the pristine file", () => {
    const r = parseReply(reply([edit(3, 3, "  if (total > 0) {")]), UNIT, CODE, 4);
    expect(r.invalid).toEqual({ "not-json": 0, "wrong-shape": 0, "bad-lines": 0, "over-cap": 0 });
    const [m] = r.mutants;
    expect(m).toMatchObject({
      file: FILE,
      source: "ai",
      mutatorName: "ai:wrong-variable",
      original: "  if (total > limit) {",
      replacement: "  if (total > 0) {",
      location: { start: { line: 3, column: 0 }, end: { line: 3, column: 22 } },
    });
    if (!m) throw new Error("no mutant");
    expect(applyMutant(CODE, m).split("\n")[2]).toBe("  if (total > 0) {");
  });

  it("counts every kind of bad reply or edit and keeps none of them", () => {
    expect(parseReply("Sure! Here are some mutants:", UNIT, CODE, 4).invalid["not-json"]).toBe(1);
    expect(parseReply('{"edits": []}', UNIT, CODE, 4).invalid["wrong-shape"]).toBe(1);
    const r = parseReply(
      reply([
        edit(5, 5, "    return true;"), // good
        { ...edit(5, 5, "x"), extra: 1 }, // wrong shape: unknown key
        { startLine: "5", endLine: 5, replacement: "x", category: "c", rationale: "r" }, // wrong shape
        edit(1, 1, "import x from 'y';"), // bad lines: outside the unit
        edit(6, 5, "x"), // bad lines: end before start
        edit(7, 7, "  return false;"), // sixth entry: over the cap of 5
      ]),
      UNIT,
      CODE,
      5,
    );
    expect(r.mutants.map((m) => m.replacement)).toEqual(["    return true;"]);
    expect(r.proposed).toBe(6);
    expect(r.invalid).toEqual({ "not-json": 0, "wrong-shape": 2, "bad-lines": 2, "over-cap": 1 });
    expect(r.samples.map((x) => x.reason)).toEqual([
      "wrong-shape",
      "wrong-shape",
      "bad-lines",
      "bad-lines",
      "over-cap",
    ]);
    expect(r.samples[2]?.why).toMatch(/^lines 1-1 outside the function's \d+-\d+$/);
  });

  it("keeps the witness, and under prompt v2 rejects an edit without one", () => {
    const r = parseReply(reply([edit(5, 5, "    return true;")]), UNIT, CODE, 4);
    expect(r.mutants[0]?.witness).toBe("canCheckout(1, 2)");
    expect(
      parseReply(reply([noWitness(5, "    return true;")]), UNIT, CODE, 4).invalid["wrong-shape"],
    ).toBe(1);
  });

  it("accepts prompt v1 replies, which have no witness", () => {
    const r = parseReply(reply([noWitness(5, "    return true;")]), UNIT, CODE, 4, "mutants-v1");
    expect(r.mutants).toHaveLength(1);
    expect(r.mutants[0]?.witness).toBeUndefined();
  });

  it("sanitizes the category used as the mutator name", () => {
    const r = parseReply(reply([edit(5, 5, "    return true;", "Missing Await!!")]), UNIT, CODE, 4);
    expect(r.mutants[0]?.mutatorName).toBe("ai:missing-await");
  });
});

describe("aiMutants", () => {
  const sources = new Map([[FILE, CODE]]);
  const unitAt = (startLine: number): AiUnit => ({
    ...UNIT,
    startLine,
    endLine: 8,
    lines: [startLine],
  });

  it("sends the schema, makes one call per unit and stops at the call cap", async () => {
    const p = new FakeProvider("fake-1", () => reply([edit(5, 5, "    return true;")]));
    const r = await aiMutants([unitAt(3), unitAt(5), unitAt(7)], sources, {
      provider: p,
      maxCalls: 2,
      perCall: 4,
      maxMutants: 15,
    });
    expect(p.calls).toHaveLength(2);
    expect(p.calls[0]?.schema).toBe(RESPONSE_SCHEMA);
    expect(r.stats).toMatchObject({
      provider: "fake",
      model: "fake-1",
      units: 3,
      unitsSkipped: 1,
      calls: 2,
    });
    expect(r.mutants).toHaveLength(2);
  });

  it("stops at the mutant cap and counts what it cut", async () => {
    const p = new FakeProvider("m", () =>
      reply([edit(5, 5, "    return true;"), edit(7, 7, "  return false;")]),
    );
    const r = await aiMutants([unitAt(3), unitAt(5)], sources, {
      provider: p,
      maxCalls: 10,
      perCall: 4,
      maxMutants: 3,
    });
    expect(r.mutants).toHaveLength(3);
    expect(r.stats.invalid["over-cap"]).toBe(1);
  });

  it("answers a repeated prompt from the cache, and a changed model misses it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mutagate-cache-"));
    dirs.push(dir);
    const cache = new AiCache(dir);
    const make = (model: string) =>
      new FakeProvider(model, () => reply([edit(5, 5, "    return true;")]));
    const opts = { maxCalls: 5, perCall: 4, maxMutants: 15, cache };
    const first = make("a");
    await aiMutants([UNIT], sources, { ...opts, provider: first });
    const again = make("a");
    const r = await aiMutants([UNIT], sources, { ...opts, provider: again });
    expect(again.calls).toHaveLength(0);
    expect(r.stats.cachedCalls).toBe(1);
    expect(r.mutants).toHaveLength(1);
    const other = make("b");
    await aiMutants([UNIT], sources, { ...opts, provider: other });
    expect(other.calls).toHaveLength(1);
  });

  it("ignores an unreadable cache file and fetches again", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mutagate-cache-"));
    dirs.push(dir);
    const cache = new AiCache(dir);
    const p = new FakeProvider("a", () => reply([]));
    await aiMutants([UNIT], sources, {
      provider: p,
      cache,
      maxCalls: 5,
      perCall: 4,
      maxMutants: 15,
    });
    for (const f of (await import("node:fs")).readdirSync(dir))
      writeFileSync(join(dir, f), "{half");
    await aiMutants([UNIT], sources, {
      provider: p,
      cache,
      maxCalls: 5,
      perCall: 4,
      maxMutants: 15,
    });
    expect(p.calls).toHaveLength(2);
  });

  it("turns AI off for the rest of the run on a fatal provider error, with the reason", async () => {
    const p = new FakeProvider(
      "a",
      () => new ProviderError("The API key was rejected.", "401", "Check it.", true),
    );
    const r = await aiMutants([unitAt(3), unitAt(5)], sources, {
      provider: p,
      maxCalls: 5,
      perCall: 4,
      maxMutants: 15,
    });
    expect(p.calls).toHaveLength(1);
    expect(r.stats).toMatchObject({
      failedCalls: 1,
      unitsSkipped: 1,
      offReason: "The API key was rejected. 401",
    });
  });

  it("skips a unit after a transient failure and carries on", async () => {
    const p = new FakeProvider("a", (_req, i) =>
      i === 0
        ? new ProviderError("Overloaded.", "529", "Retry later.", false)
        : reply([edit(5, 5, "    return true;")]),
    );
    const r = await aiMutants([unitAt(3), unitAt(5)], sources, {
      provider: p,
      maxCalls: 5,
      perCall: 4,
      maxMutants: 15,
    });
    expect(r.stats.failedCalls).toBe(1);
    expect(r.stats.offReason).toBeUndefined();
    expect(r.mutants).toHaveLength(1);
  });
});
