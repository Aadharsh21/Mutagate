import { useRef, useState } from "react";
import type { Study as StudyData } from "../../scripts/study-data.ts";
import { gsap, useGSAP, MOTION_OK } from "../lib/motion.ts";
import { dur, n, OUTCOME_TEXT, pct } from "../lib/format.ts";

const OUTCOME_COLOR: Record<string, string> = {
  analyzed: "var(--accent)",
  "baseline-failing": "var(--warn)",
  "baseline-flaky": "var(--warn)",
  "install-failed": "var(--bad)",
  "runner-error": "var(--bad)",
  "runner-crashed": "var(--bad)",
};

const LABEL_COLOR = {
  "real-gap": "var(--warn)",
  equivalent: "var(--muted-seg)",
  arid: "var(--fg-3)",
  noise: "var(--noise-seg)",
} as const;
const LABEL_TEXT = {
  "real-gap": "Real gap",
  equivalent: "Equivalent",
  arid: "Arid",
  noise: "Noise",
} as const;

function Funnel({ data }: { data: StudyData }) {
  const rows = [
    { lbl: "AIDev-pop PRs", v: data.frame.total },
    { lbl: "Merged, JS or TS", v: data.frame.eligible },
    { lbl: "Shuffled candidates", v: data.frame.kept },
    { lbl: "Attempted", v: data.progress.attempted },
    { lbl: "Analyzed", v: data.progress.analyzed },
  ];
  const max = Math.log10(Math.max(...rows.map((r) => r.v ?? 0), 10));
  return (
    <div className="funnel">
      {rows.map((r) => {
        const w = r.v && r.v > 0 ? Math.max(0.02, Math.log10(r.v + 1) / max) : 0;
        return (
          <div className="f-row" key={r.lbl}>
            <span className="lbl">{r.lbl}</span>
            <span className="f-track">
              <span className="f-fill" style={{ display: "block", width: `${String(w * 100)}%` }} />
            </span>
            <span className="val">{r.v === null ? "n/a" : n(r.v)}</span>
          </div>
        );
      })}
    </div>
  );
}

function Decision({ data }: { data: StudyData }) {
  const d = data.decision;
  const stopped =
    data.progress.analyzed >= data.progress.target ||
    data.progress.attempted >= data.progress.maxAttempts;
  const VERDICT = { go: "Go", rethink: "Rethink", "no-go": "No go" } as const;
  const killShare = d.realGaps ? d.killableYes / d.realGaps : null;
  const x = (v: number): string => `${String(v * 100)}%`;
  return (
    <div className="decision">
      <span className="verdict">
        {stopped && d.verdict
          ? `${VERDICT[d.verdict]}, by the rule fixed in advance`
          : "No decision yet"}
      </span>
      {stopped ? (
        <p>
          The batch stopped on the protocol&apos;s stop rule after {data.progress.attempted}{" "}
          attempts, with {data.progress.analyzed} pull requests analyzed. Labels are a first pass
          waiting for the owner&apos;s check, so this is a draft.
        </p>
      ) : null}
      <p>
        {d.share === null
          ? "No pull request has been labelled yet."
          : `${String(d.prsWithGap)} of ${String(d.labelledPrs)} analyzed pull requests have at least one real gap. The go rule needs at least 25%.`}
      </p>
      {d.share !== null && d.ciLow !== null && d.ciHigh !== null ? (
        <>
          <div
            className="ci"
            role="img"
            aria-label={`Share with a real gap ${pct(d.share)}, 95% interval ${pct(d.ciLow)} to ${pct(d.ciHigh)}, threshold 25%`}
          >
            <span className="axis" />
            <span className="band" style={{ left: x(d.ciLow), width: x(d.ciHigh - d.ciLow) }} />
            <span className="thr" style={{ left: x(d.threshold) }} />
            <span className="pt" style={{ left: x(d.share) }} />
            <span className="ticks">
              <span>0%</span>
              <span>50%</span>
              <span>100%</span>
            </span>
          </div>
          <div className="ci-key">
            <span>
              <i className="dot" style={{ background: "var(--fg)", borderRadius: 99 }} />
              {pct(d.share)} so far
            </span>
            <span>
              <i
                className="dot"
                style={{ background: "color-mix(in oklab, var(--fg-3) 40%, transparent)" }}
              />
              95% interval {pct(d.ciLow)} to {pct(d.ciHigh)}
            </span>
            <span>
              <i className="dot" style={{ background: "var(--warn)", width: 3 }} />
              25% go line
            </span>
          </div>
        </>
      ) : null}
      <p>
        Second condition: at least half of real gaps must look killable by an ordinary test.{" "}
        {killShare === null
          ? "Nothing to count yet."
          : `So far ${String(d.killableYes)} of ${String(d.realGaps)} (${pct(killShare)}) do${killShare < 0.5 ? ", which is below the line" : ""}.`}
      </p>
    </div>
  );
}

const ROWS = 12;

export function Study({ data }: { data: StudyData }) {
  const [allRows, setAllRows] = useState(false);
  const root = useRef<HTMLElement>(null);
  const counts = (["real-gap", "equivalent", "arid", "noise"] as const).map((l) => ({
    l,
    c: data.survivors.filter((s) => s.label === l).length,
  }));

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        const st = { trigger: ".board", start: "top 78%", once: true };
        gsap
          .timeline({ scrollTrigger: st, defaults: { ease: "out" } })
          .from(".f-fill", {
            scaleX: 0,
            duration: 0.9,
            stagger: { each: 0.09, ease: "power1.in" },
            ease: "inOut",
          })
          .from(".meter .fill", { scaleX: 0, duration: 0.8, stagger: 0.1 }, 0.1)
          .from(".ci .band", { scaleX: 0, duration: 0.7, ease: "inOut" }, 0.35)
          .from(".ci .pt", { scale: 0, duration: 0.4 }, 0.85)
          .from(
            ".labels-bar .bar i",
            { scaleX: 0, duration: 0.6, stagger: 0.08, ease: "inOut" },
            0.3,
          );
      });
    },
    { scope: root },
  );

  const a = data.progress;
  const stopped = a.analyzed >= a.target || a.attempted >= a.maxAttempts;
  return (
    <section className="section" id="study" ref={root} aria-labelledby="study-title">
      <div className="wrap">
        <div className="section-head">
          <h2 id="study-title">Is the gap real? The Phase 0 study</h2>
          <p>
            Before any product code, the plan asks a question: in merged pull requests written by
            coding agents, do the tests miss bugs a person would care about? Pull requests are drawn
            from AIDev-pop in a fixed shuffled order, run in a sandbox with no network, and every
            surviving mutant is labelled by hand.
          </p>
        </div>

        <div className="board">
          <div className="tile span-7">
            <h3>From dataset to analyzed pull requests, log scale</h3>
            <Funnel data={data} />
            <p className="axis-note">
              Bar length is log scale so the last two rows stay visible. Seed 20261117, at most two
              pull requests per repository.
            </p>
          </div>

          <div className="tile span-5">
            <h3>Stop rule</h3>
            <div className="meters">
              <div className="meter">
                <div className="top">
                  <span>Analyzed</span>
                  <b>
                    {a.analyzed} / {a.target}
                  </b>
                </div>
                <div className="track">
                  <div
                    className="fill"
                    style={{ width: `${String(Math.min(1, a.analyzed / a.target) * 100)}%` }}
                  />
                </div>
              </div>
              <div className="meter">
                <div className="top">
                  <span>Attempts used</span>
                  <b>
                    {a.attempted} / {a.maxAttempts}
                  </b>
                </div>
                <div className="track">
                  <div
                    className="fill"
                    style={{
                      width: `${String(Math.min(1, a.attempted / a.maxAttempts) * 100)}%`,
                      background: "var(--fg-3)",
                    }}
                  />
                </div>
              </div>
              <span className="live">
                <i aria-hidden="true" style={stopped ? { background: "var(--fg-3)" } : undefined} />
                {stopped
                  ? `Stopped: ${a.attempted >= a.maxAttempts ? `${String(a.maxAttempts)} attempts reached` : `${String(a.target)} analyzed`}`
                  : `Stops at ${String(a.target)} analyzed, ${String(a.maxAttempts)} attempts or 24 hours, whichever comes first`}
              </span>
            </div>
          </div>

          <div className="tile span-7">
            <h3>Go or no go</h3>
            <Decision data={data} />
          </div>

          <div className="tile span-5 labels-bar">
            <h3>{n(data.survivors.length)} surviving mutants, labelled</h3>
            <div className="bar" aria-hidden="true">
              {counts.map(({ l, c }) =>
                c ? <i key={l} style={{ flex: c, background: LABEL_COLOR[l] }} /> : null,
              )}
            </div>
            <div className="legend" style={{ marginBottom: 0 }}>
              {counts.map(({ l, c }) => (
                <span key={l}>
                  <i className="dot" style={{ background: LABEL_COLOR[l] }} />
                  {LABEL_TEXT[l]} {c}
                </span>
              ))}
            </div>
            <p className="axis-note">
              Noise covers UI copy, tuning values, tooling code and parts of a line the pull request
              did not change. Labels are a first pass that the owner reviews before the go decision.
            </p>
          </div>

          <div className="tile span-12">
            <h3>Every attempt, in order</h3>
            {data.attempts.length === 0 ? (
              <p className="empty" style={{ padding: 0, textAlign: "left" }}>
                No attempts recorded yet. The batch runner writes one row per pull request.
              </p>
            ) : (
              <>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Pull request</th>
                        <th>Agent</th>
                        <th>Outcome</th>
                        <th className="num">Changed lines</th>
                        <th className="num">Caught</th>
                        <th className="num">Missed</th>
                        <th className="num">Time</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(allRows ? data.attempts : data.attempts.slice(0, ROWS)).map((t) => (
                        <tr key={`${t.repo}#${String(t.pr)}`}>
                          <td className="mono">
                            <a
                              href={`https://github.com/${t.repo}/pull/${String(t.pr)}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {t.repo}
                              <span className="sub">#{t.pr}</span>
                            </a>
                          </td>
                          <td>{t.agent.replace(/_/g, " ")}</td>
                          <td>
                            <span className="outcome" title={t.detail || t.outcome}>
                              <i
                                className="dot"
                                style={{ background: OUTCOME_COLOR[t.outcome] ?? "var(--fg-3)" }}
                              />
                              {OUTCOME_TEXT[t.outcome] ?? t.outcome}
                            </span>
                          </td>
                          <td className="num mono">{t.changedLines ?? "n/a"}</td>
                          <td className="num mono">{t.outcome === "analyzed" ? t.caught : ""}</td>
                          <td className="num mono">{t.outcome === "analyzed" ? t.missed : ""}</td>
                          <td className="num mono">{dur(t.seconds)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {data.attempts.length > ROWS ? (
                  <div className="more" style={{ marginTop: 28 }}>
                    <button
                      type="button"
                      className="btn"
                      aria-expanded={allRows}
                      onClick={() => {
                        setAllRows((v) => !v);
                      }}
                    >
                      {allRows ? "Show fewer" : `Show all ${String(data.attempts.length)} attempts`}
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
