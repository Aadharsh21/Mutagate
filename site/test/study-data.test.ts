import { describe, expect, it } from "vitest";
import {
  buildStudy,
  decide,
  parseCsv,
  parseManifest,
  stableId,
  wilson,
  type Survivor,
} from "../scripts/study-data.ts";

describe("parseCsv", () => {
  it("handles quotes, doubled quotes, commas and newlines inside fields", () => {
    const rows = parseCsv('a,b,c\r\n1,"x, ""y""",z\n2,"multi\nline",\n');
    expect(rows).toEqual([
      { a: "1", b: 'x, "y"', c: "z" },
      { a: "2", b: "multi\nline", c: "" },
    ]);
  });

  it("returns no rows for an empty file", () => {
    expect(parseCsv("")).toEqual([]);
  });
});

describe("parseManifest", () => {
  it("reads the counts the sampler writes", () => {
    const md =
      "- Candidates file keeps the first 1000 of 75586 shuffled\n## Filter counts\n- total: 361296\n- eligible after steps 1-2: 75586\n";
    expect(parseManifest(md)).toEqual({ total: 361296, eligible: 75586, kept: 1000 });
  });

  it("gives nulls when the manifest is missing", () => {
    expect(parseManifest("")).toEqual({ total: null, eligible: null, kept: null });
  });
});

describe("wilson", () => {
  it("matches the known 95% interval for 5 of 20", () => {
    const { low, high } = wilson(5, 20);
    expect(low).toBeCloseTo(0.1119, 3);
    expect(high).toBeCloseTo(0.4687, 3);
  });

  it("stays inside 0..1 at the edges", () => {
    expect(wilson(0, 2).low).toBe(0);
    expect(wilson(2, 2).high).toBe(1);
  });
});

describe("stableId", () => {
  it("is deterministic and sensitive to every part", () => {
    expect(stableId(["a", 1])).toBe(stableId(["a", 1]));
    expect(stableId(["a", 1])).not.toBe(stableId(["a", 2]));
  });
});

const s = (repo: string, label: Survivor["label"], killable = ""): Survivor => ({
  id: repo + label + killable,
  repo,
  pr: 1,
  file: "f.ts",
  line: 1,
  column: 1,
  mutator: "M",
  original: "a",
  replacement: "b",
  status: "Survived",
  label,
  killable,
  covered: "",
  note: "",
  lineText: "",
});

describe("decide", () => {
  it("counts PRs with at least one real gap, and the killable share", () => {
    const d = decide([
      s("x/a", "real-gap", "yes"),
      s("x/a", "noise"),
      s("x/b", "equivalent"),
      s("x/c", "real-gap", "hard"),
    ]);
    expect(d.labelledPrs).toBe(3);
    expect(d.prsWithGap).toBe(2);
    expect(d.share).toBeCloseTo(2 / 3);
    expect(d.realGaps).toBe(2);
    expect(d.killableYes).toBe(1);
    expect(d.verdict).toBe("go");
  });

  it("gives rethink when gaps are common but mostly hard to kill, and no-go when rare", () => {
    expect(
      decide([
        s("x/a", "real-gap", "hard"),
        s("x/b", "real-gap", "yes"),
        s("x/c", "real-gap", "hard"),
      ]).verdict,
    ).toBe("rethink");
    expect(
      decide([
        s("x/a", "real-gap", "yes"),
        s("x/b", "noise"),
        s("x/c", "noise"),
        s("x/d", "noise"),
        s("x/e", "noise"),
      ]).verdict,
    ).toBe("no-go");
  });

  it("reports nothing rather than zero when nothing is labelled", () => {
    expect(decide([]).share).toBeNull();
  });
});

describe("buildStudy", () => {
  it("joins attempts, outcomes and survivors, and rejects unknown labels", () => {
    const attempts = parseCsv(
      'repo,pr,agent,outcome,changed_source_lines,totals,score,wall_seconds,detail\nhttps://github.com/x/a,1,Codex,analyzed,4,"{""Killed"": 3, ""Survived"": 1, ""NoCoverage"": 2}",0.5,12.5,\nx/b,2,Copilot,too-large,900,{},,3,\nx/c,3,Cursor,repo-cap,,{},,0,\n',
    );
    const labels = parseCsv(
      "repo,pr,file,line,column,mutator,original,replacement,status,label,killable,covered,note\nx/a,1,f.ts,7,3,M,a,b,Survived,real-gap,yes,,why\n",
    );
    const study = buildStudy({ manifest: "", attempts, labels, lineText: () => "full line" });
    expect(study.attempts[0]).toMatchObject({ repo: "x/a", caught: 3, missed: 3, seconds: 12.5 });
    expect(study.progress).toMatchObject({ attempted: 2, analyzed: 1 });
    expect(study.outcomes[0]).toEqual({ outcome: "analyzed", count: 1 });
    expect(study.survivors[0]).toMatchObject({ label: "real-gap", lineText: "full line" });
    const bad = parseCsv(
      "repo,pr,file,line,column,mutator,original,replacement,status,label\nx/a,1,f,1,1,M,a,b,S,maybe\n",
    );
    expect(() =>
      buildStudy({ manifest: "", attempts: [], labels: bad, lineText: () => "" }),
    ).toThrow(/unknown label/);
  });
});
