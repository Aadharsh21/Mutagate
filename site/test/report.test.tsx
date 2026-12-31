import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import data from "../../study/ai-prs/report.json";
import { Report } from "../src/report/Report.tsx";

const html = renderToStaticMarkup(<Report />);
const text = html
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x27;/g, "'")
  .replace(/\s+/g, " ");
const percent = (missed: number, caught: number): string =>
  `${String(Math.round((100 * missed) / (missed + caught)))}%`;

describe("report page", () => {
  it("does not claim a difference that the study did not show", () => {
    expect(data.shown).toBe(false);
    expect(html).toMatch(/<h1>The average project&#x27;s tests missed 3 in 10/);
    expect(text).toContain("That is no clear difference");
    expect(text).not.toContain("larger than chance");
    expect(text).toContain(
      "The average difference is 7 points, with a 95% interval from -8 to 23.",
    );
  });

  it("states the totals", () => {
    expect(text).toContain("We planted 1,253 small bugs in 38 merged pull requests from 19 open");
    expect(text).toContain(
      "missed 34% of the bugs in the AI pull request and 27% in the human one",
    );
    expect(text).toContain("69 of 86 held up");
    expect(text).toContain("20% false alarms: 8 of 44 on the AI side, 9 of 42 on the human side");
    expect(text).toContain("1 of 83 were caught");
    expect(text).toContain(" 62 of 87 projects could not be measured");
  });

  it("shows every pull request with its side, counts and share", () => {
    const rows = [...html.matchAll(/<tr><td.*?<\/tr>/g)].map((m) =>
      m[0]
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    );
    expect(rows).toEqual(
      data.rows.map((r) =>
        [
          r.repo,
          `#${String(r.pr)}`,
          r.side === "ai" ? "AI agent" : "Human",
          r.caught,
          r.missed,
          percent(r.missed, r.caught),
        ].join(" "),
      ),
    );
    for (const r of data.rows)
      expect(html).toContain(`href="https://github.com/${r.repo}/pull/${String(r.pr)}"`);
  });

  it("orders the chart by how much worse the AI side did, and places the dots", () => {
    const pairs = [...html.matchAll(/<li class="pair".*?<\/li>/g)].map((m) => {
      const [human = NaN, ai = NaN] = [
        ...m[0].matchAll(/class="pt" style="left:([\d.]+)%;background:var\(--(human|ai)\)/g),
      ].map((d) => Number(d[1]));
      const line = /class="gapline" style="left:([\d.]+)%;width:([\d.]+)%/.exec(m[0]);
      expect(Number(line?.[1])).toBeCloseTo(Math.min(ai, human));
      expect(Number(line?.[2])).toBeCloseTo(Math.abs(ai - human));
      const repo = /class="name">([^<]+)/.exec(m[0])?.[1];
      for (const [side, at] of [
        ["ai", ai],
        ["human", human],
      ] as const) {
        const r = data.rows.find((x) => x.repo === repo && x.side === side);
        if (!r) throw new Error(`${String(repo)} has no ${side} row`);
        expect(at).toBeCloseTo((100 * r.missed) / (r.missed + r.caught));
      }
      return ai - human;
    });
    expect(pairs).toHaveLength(data.projects);
    expect(pairs).toEqual([...pairs].sort((a, b) => b - a));
    expect(text).toContain("Average: AI 34%, human 27%");
    expect(text).toContain("AI: 13 of 24 missed (54%) Human: 15 of 54 missed (28%)");
  });

  it("shows each finding with its change, its test and who wrote the pull request", () => {
    const shown = [...html.matchAll(/<article class="finding">.*?<\/article>/gs)].map((m) => m[0]);
    expect(shown).toHaveLength(data.findings.length);
    data.findings.forEach((f, i) => {
      expect(shown[i]).toContain(f.title);
      expect(shown[i]).toContain(f.side === "ai" ? "Written with an AI agent" : "No sign of AI");
      expect(shown[i]).toContain(`href="https://github.com/${f.repo}/pull/${String(f.pr)}"`);
      expect(shown[i]).toMatch(/class="was">[^<]+<\/span><span class="now">[^<]+/);
      expect(shown[i]).toMatch(/<pre>[^<]+/);
    });
  });
});
