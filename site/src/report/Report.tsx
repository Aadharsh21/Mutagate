import raw from "../../../study/ai-prs/report.json";
import { Mark } from "../sections/Chrome.tsx";
import { n, pct } from "../lib/format.ts";
import type { Finding, ReportData, Row } from "./data.ts";

const data = raw as ReportData;
const REPO = "https://github.com/Aadharsh21/mutagate";
const COLOR = { ai: "var(--ai)", human: "var(--human)" } as const;
const SIDE = { ai: "Written with an AI agent", human: "No sign of AI" } as const;
const share = (r: Row): number => r.missed / (r.missed + r.caught);
const left = (v: number): string => `${String(v * 100)}%`;

function Dots({ ai, human }: { ai: number; human: number }) {
  return (
    <span className="plot" aria-hidden="true">
      <i
        className="gapline"
        style={{ left: left(Math.min(ai, human)), width: left(Math.abs(ai - human)) }}
      />
      <i className="pt" style={{ left: left(human), background: COLOR.human }} />
      <i className="pt" style={{ left: left(ai), background: COLOR.ai }} />
    </span>
  );
}

function Pairs() {
  const repos = [...new Set(data.rows.map((r) => r.repo))]
    .map((repo) => {
      const ai = data.rows.find((r) => r.repo === repo && r.side === "ai");
      const human = data.rows.find((r) => r.repo === repo && r.side === "human");
      if (!ai || !human) throw new Error(`${repo} has only one side`);
      return { repo, ai, human };
    })
    .sort((a, b) => share(b.ai) - share(b.human) - (share(a.ai) - share(a.human)));
  return (
    <div className="tile">
      <h3>Share of planted bugs the tests missed, one project per row</h3>
      <div className="key">
        <span>
          <i style={{ background: COLOR.ai }} /> AI pull request
        </span>
        <span>
          <i style={{ background: COLOR.human }} /> Human pull request
        </span>
      </div>
      <ul className="pairs">
        {repos.map(({ repo, ai, human }) => (
          <li className="pair" key={repo} tabIndex={0}>
            <span className="name">{repo}</span>
            <Dots ai={share(ai)} human={share(human)} />
            <span className="tip">
              AI: {ai.missed} of {ai.missed + ai.caught} missed ({pct(share(ai))})
              <br />
              Human: {human.missed} of {human.missed + human.caught} missed ({pct(share(human))})
            </span>
          </li>
        ))}
        <li className="pair mean">
          <span className="name">
            Average: AI {pct(data.aiMean)}, human {pct(data.humanMean)}
          </span>
          <Dots ai={data.aiMean} human={data.humanMean} />
        </li>
      </ul>
      <div className="scale" aria-hidden="true">
        <span>0%</span>
        <span>50%</span>
        <span>100%</span>
      </div>
    </div>
  );
}

function FindingRow({ f }: { f: Finding }) {
  return (
    <article className="finding">
      <div>
        <h3>{f.title}</h3>
        <p>{f.why}</p>
        <span className="who">
          <i style={{ background: COLOR[f.side] }} />
          {SIDE[f.side]}:
          <a href={`https://github.com/${f.repo}/pull/${String(f.pr)}`}>
            {f.repo} #{f.pr}
          </a>
        </span>
      </div>
      <div className="panel code">
        <div className="panel-head">
          <span className="file mono">
            {f.file}:{f.line}
          </span>
        </div>
        <code className="r-diff">
          <span className="was">{f.before}</span>
          <span className="now">{f.after}</span>
        </code>
        <details>
          <summary>The test that catches it</summary>
          <pre>{f.test}</pre>
        </details>
      </div>
    </article>
  );
}

function Table() {
  return (
    <div className="tile">
      <h3>Every measured pull request</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Pull request</th>
              <th>Written by</th>
              <th className="num">Caught</th>
              <th className="num">Missed</th>
              <th className="num">Share missed</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={`${r.repo}#${String(r.pr)}`}>
                <td className="mono">
                  <a href={`https://github.com/${r.repo}/pull/${String(r.pr)}`} title={r.title}>
                    {r.repo}
                    <span className="sub">#{r.pr}</span>
                  </a>
                </td>
                <td>{r.side === "ai" ? "AI agent" : "Human"}</td>
                <td className="num mono">{r.caught}</td>
                <td className="num mono">{r.missed}</td>
                <td className="num mono">{pct(share(r))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function Report() {
  const drawn = data.ai.drawn + data.human.drawn;
  const wrong = data.ai.falseAlarms + data.human.falseAlarms;
  const planted = data.ai.planted + data.human.planted;
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <nav className="nav" aria-label="Main">
        <div className="wrap nav-inner">
          <a className="brand" href="./index.html">
            <Mark />
            mutagate
          </a>
          <div className="nav-links">
            <a href="#findings">Findings</a>
            <a href="#method" className="optional">
              Method
            </a>
            <a href="#limits">Limits</a>
            <a href={REPO}>GitHub</a>
          </div>
        </div>
      </nav>
      <main id="main">
        <header className="r-head">
          <div className="wrap">
            <h1>
              {data.shown
                ? data.difference < 0
                  ? "AI pull requests had better tests than human ones"
                  : "Tests in AI pull requests miss more bugs"
                : "The average project's tests missed 3 in 10 of the bugs we planted"}
            </h1>
            <p className="lede">
              We planted {n(planted)} small bugs in {data.rows.length} merged pull requests from{" "}
              {data.projects} open source projects, two in each: one written with an AI agent and
              one with no sign of AI. The average project&apos;s tests missed {pct(data.aiMean)} of
              the bugs in the AI pull request and {pct(data.humanMean)} in the human one.{" "}
              {data.shown
                ? "The gap is larger than chance alone would explain."
                : "That is no clear difference: with this few projects, the true gap could be well above or below zero."}
            </p>
            <Pairs />
          </div>
        </header>

        <section className="section" id="check" aria-labelledby="check-title">
          <div className="wrap">
            <div className="section-head">
              <h2 id="check-title">How many of the misses are real?</h2>
              <p>
                A planted bug that no test notices is not always a gap. Some change nothing anyone
                can see. So up to three misses per pull request were drawn at random, and we tried
                to write a test that catches each one.
              </p>
            </div>
            <dl className="r-facts">
              <div>
                <dt>
                  {drawn - wrong} of {drawn}
                </dt>
                <dd>
                  held up. The new test passed three times on the original code and failed three
                  times on the planted bug.
                </dd>
              </div>
              <div>
                <dt>{pct(wrong / drawn)}</dt>
                <dd>
                  false alarms: {data.ai.falseAlarms} of {data.ai.drawn} on the AI side,{" "}
                  {data.human.falseAlarms} of {data.human.drawn} on the human side.
                </dd>
              </div>
              <div>
                <dt>
                  {data.suiteCaught} of {data.suiteChecked}
                </dt>
                <dd>
                  were caught when we ran the project&apos;s whole test suite instead of only the
                  tests related to the change.
                </dd>
              </div>
            </dl>
          </div>
        </section>

        <section className="section" id="findings" aria-labelledby="findings-title">
          <div className="wrap">
            <div className="section-head">
              <h2 id="findings-title">What the tests would miss</h2>
              <p>
                This does not mean the code is broken. Each example is a change someone could make
                tomorrow without a single test failing.
              </p>
            </div>
            {data.findings.map((f) => (
              <FindingRow f={f} key={`${f.file}:${String(f.line)}:${f.after}`} />
            ))}
          </div>
        </section>

        <section className="section" id="method" aria-labelledby="method-title">
          <div className="wrap">
            <div className="section-head">
              <h2 id="method-title">Method</h2>
              <p>
                The rules, and what would count as a difference, were committed before this run. A
                pilot came first, and its AI pull requests are part of the result.
              </p>
            </div>
            <div className="prose">
              <ol>
                <li>
                  <b>Pick AI pull requests.</b> Merged in the last six months, with a bot author, an
                  agent label or an agent co-author line, a real logic change and its own tests. We
                  walked {data.marked} well-known JavaScript and TypeScript projects and{" "}
                  {data.usable} had one that fit.
                </li>
                <li>
                  <b>Match each with a human one.</b> The closest merge date in the same project,
                  same rules, no sign of AI anywhere on it. The target was 20 pairs. The list ran
                  out at {data.projects}.
                </li>
                <li>
                  <b>Plant bugs in the changed lines.</b> Fixed rules flip a comparison, drop a call
                  or change a constant, one at a time. No model picks them.
                </li>
                <li>
                  <b>Run the related tests.</b> In a container with no network and no keys. If a
                  test fails, the bug is caught.
                </li>
                <li>
                  <b>Compare within projects.</b> Each project counts once. The average difference
                  is {Math.round(data.difference * 100)} points, with a 95% interval from{" "}
                  {Math.round(data.low * 100)} to {Math.round(data.high * 100)}.
                </li>
                <li>
                  <b>Judge every miss.</b> Claude read each one without the project or the side
                  shown, then wrote the tests for the random draw.
                </li>
              </ol>
            </div>
          </div>
        </section>

        <section className="section" id="limits" aria-labelledby="limits-title">
          <div className="wrap">
            <div className="section-head">
              <h2 id="limits-title">Limits</h2>
              <p>What these numbers cannot tell you.</p>
            </div>
            <ul className="limits">
              <li>
                <b>&quot;Human&quot; means no visible sign of AI</b>
                <span>
                  People often use an AI tool and do not say so. That would pull the two groups
                  together.
                </span>
              </li>
              <li>
                <b>
                  {data.notMeasured.reduce((sum, r) => sum + r.count, 0)} of {data.usable} projects
                  could not be measured
                </b>
                <span>
                  Many need the network, a browser or a database to run their tests. The ones left
                  are probably easier to test than average.
                </span>
              </li>
              <li>
                <b>Merged pull requests only</b>
                <span>A reviewer has already seen these. Rejected work may look different.</span>
              </li>
              <li>
                <b>Only partly blind judging</b>
                <span>
                  One judge, Claude, labelled every miss, and some code is recognisable. The
                  headline numbers do not depend on those labels.
                </span>
              </li>
              <li>
                <b>Small bugs are not real bugs</b>
                <span>
                  A missed one shows that a behavior is untested. It says nothing about whether the
                  behavior is right.
                </span>
              </li>
              <li>
                <b>JavaScript and TypeScript only</b>
                <span>Other languages may differ.</span>
              </li>
            </ul>
          </div>
        </section>

        <section className="section" id="data" aria-labelledby="data-title">
          <div className="wrap">
            <div className="section-head">
              <h2 id="data-title">Raw data</h2>
              <p>
                The rules, scripts and every skipped pull request are in{" "}
                <a href={`${REPO}/tree/main/study/ai-prs`}>study/ai-prs</a>.
              </p>
            </div>
            <Table />
          </div>
        </section>

        <section className="section" id="try" aria-labelledby="try-title">
          <div className="wrap">
            <div className="section-head">
              <h2 id="try-title">Try it on your own pull request</h2>
              <p>
                From a branch with changes, in a project that uses Vitest or Jest. No key needed:
                with <code style={{ whiteSpace: "nowrap" }}>--no-ai</code> it uses the same fixed
                rules as this study.
              </p>
            </div>
            <span className="install mono" style={{ paddingRight: 14 }}>
              <span className="prompt">$</span>
              npx mutagate-cli run --base origin/main --no-ai
            </span>
          </div>
        </section>
      </main>
      <footer>
        <div className="wrap foot">
          <span>Mutagate by Aadharsh Arunn.</span>
          <span>
            <a href="./index.html">What Mutagate does</a>
          </span>
        </div>
      </footer>
    </>
  );
}
