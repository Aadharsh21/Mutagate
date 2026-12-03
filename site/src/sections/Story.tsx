import { useRef, useState, type ReactNode } from "react";
import { gsap, ScrollTrigger, useGSAP } from "../lib/motion.ts";
import { scrollToY } from "../lib/smooth.ts";

/**
 * The signature moment: the builder's-guide worked example, one stage per scroll step.
 * Desktop with motion allowed: pinned and scrubbed. Phones and reduced motion: a static
 * walk-through with every stage visible (CSS handles that mode, no timeline is built).
 */

const STEPS = [
  {
    t: "Read the diff",
    d: "Keep the + side of each hunk. This pull request changed lines 2 to 4 of src/cart.ts.",
  },
  {
    t: "Skip arid lines",
    d: "Line 3 is a log call. A bug there teaches nothing, so it is skipped by syntax node, not by regex.",
  },
  {
    t: "Plant bugs",
    d: "Rule operators always run. A model may add more. Every mutant must parse, compile and differ.",
  },
  {
    t: "Run the tests",
    d: "Baseline twice on untouched code first, then each mutant on pristine source, restored in a finally block.",
  },
  {
    t: "Prove the gap",
    d: "For the survivor, a model writes a test. It only counts once it passes on the original and fails on the mutant.",
  },
  {
    t: "Report",
    d: "One sticky comment: the score, the proven gap, the test, and the behavior it pins for a human to check.",
  },
] as const;

const STATUS = [
  "@@ -2,3 +2,3 @@",
  "2 of 3 lines mutable",
  "4 mutants planted",
  "baseline 2/2 green, 3 killed",
  "proof 4 of 4 checks",
  "3 of 4 caught",
];

type Line = { no: number; changed?: boolean; arid?: boolean; body: ReactNode; flag?: ReactNode };

const LINES: Line[] = [
  {
    no: 1,
    body: (
      <>
        <span className="k">export function</span> <span className="f">canCheckout</span>(total:{" "}
        <span className="k">number</span>, limit: <span className="k">number</span>):{" "}
        <span className="k">boolean</span> {"{"}
      </>
    ),
  },
  {
    no: 2,
    changed: true,
    body: (
      <>
        {"  "}
        <span className="k">if</span> (total{" "}
        <span className="swap">
          <span className="gt">&gt;</span>
          <span className="eq">=</span>
        </span>{" "}
        limit) {"{"}
      </>
    ),
    flag: (
      <>
        <span className="chip warn f-m1">M1 survived</span>
      </>
    ),
  },
  {
    no: 3,
    changed: true,
    arid: true,
    body: (
      <>
        {"    "}logger.<span className="f">warn</span>(<span className="s">"order over limit"</span>
        );
      </>
    ),
    flag: <span className="chip quiet">arid, skipped</span>,
  },
  {
    no: 4,
    changed: true,
    body: (
      <>
        {"    "}
        <span className="k">return false</span>;
      </>
    ),
  },
  { no: 5, body: <>{"  }"}</> },
  {
    no: 6,
    body: (
      <>
        {"  "}
        <span className="k">return true</span>;
      </>
    ),
  },
  { no: 7, body: <>{"}"}</> },
];

const MUTANTS = [
  { id: "M1", where: "L2", from: ">", to: ">=", src: "rule", killed: false, by: "no test failed" },
  { id: "M2", where: "L2", from: ">", to: "<=", src: "rule", killed: true, by: "under limit" },
  { id: "M3", where: "L4", from: "false", to: "true", src: "rule", killed: true, by: "over limit" },
  { id: "M4", where: "L2", from: "limit", to: "0", src: "model", killed: true, by: "under limit" },
];

const CHECKS = [
  "Passes on the original, 3 of 3 runs",
  "Fails on M1 with an assertion",
  "Adds one new test file only",
  "No network, clock or randomness",
];

function Check() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

export function Story() {
  const root = useRef<HTMLElement>(null);
  const [active, setActive] = useState(0);
  const trigger = useRef<ReturnType<typeof ScrollTrigger.create> | null>(null);

  useGSAP(
    () => {
      const el = root.current;
      if (!el) return;
      const mm = gsap.matchMedia();
      mm.add("(min-width: 901px) and (prefers-reduced-motion: no-preference)", () => {
        el.dataset.mode = "pinned";
        const q = gsap.utils.selector(el);
        const layers = q(".layer");
        gsap.set(layers, { autoAlpha: 0, y: 10 });
        gsap.set(layers[0] ?? null, { autoAlpha: 1, y: 0 });

        const tl = gsap.timeline({ defaults: { ease: "out", duration: 0.5 } });
        const swapLayer = (from: number, to: number, at: string): void => {
          tl.to(
            layers[from] ?? null,
            { autoAlpha: 0, y: -8, duration: 0.25, ease: "power2.in" },
            at,
          ).to(layers[to] ?? null, { autoAlpha: 1, y: 0, duration: 0.4 }, `${at}+=0.15`);
        };

        // 1. diff: gutters draw down the changed lines, wash fades in
        tl.addLabel("s0")
          .to(q(".ln[data-changed] .g"), { scaleY: 1, stagger: 0.12, duration: 0.45 }, "s0")
          .to(
            q(".ln[data-changed] .wash"),
            { opacity: 1, stagger: 0.12, duration: 0.45 },
            "s0+=0.1",
          )
          .addLabel("s1", "+=0.6");
        // 2. targeting: line 3 dims, its flag appears
        swapLayer(0, 1, "s1");
        tl.to(q(".ln[data-arid] .tx, .ln[data-arid] .no"), { opacity: 0.35, duration: 0.4 }, "s1")
          .to(q(".ln[data-arid] .wash"), { opacity: 0, duration: 0.4 }, "s1")
          .to(q(".ln[data-arid] .flag"), { opacity: 1, x: 0, duration: 0.4 }, "s1+=0.15")
          .addLabel("s2", "+=0.6");
        // 3. mutants: the operator morphs, the list fills in with a non-uniform stagger
        swapLayer(1, 2, "s2");
        tl.to(q(".swap .gt"), { color: "var(--warn)", duration: 0.3 }, "s2+=0.2")
          .fromTo(
            q(".swap .eq"),
            { width: 0, opacity: 0, y: 6, filter: "blur(2px)" },
            { width: "1ch", opacity: 1, y: 0, filter: "blur(0px)", duration: 0.4 },
            "s2+=0.3",
          )
          .from(
            q(".mutant"),
            { opacity: 0, x: -8, duration: 0.35, stagger: { each: 0.08, ease: "power1.in" } },
            "s2+=0.3",
          )
          .addLabel("s3", "+=0.6");
        // 4. run: baseline line, then each result resolves in order
        tl.to(q(".baseline"), { opacity: 1, duration: 0.3 }, "s3");
        q(".mutant").forEach((row, i) => {
          const at = `s3+=${(0.25 + i * 0.18).toFixed(2)}`;
          tl.to(row.querySelector(".pending"), { opacity: 0, duration: 0.15 }, at).fromTo(
            row.querySelector(".chip"),
            { opacity: 0, scale: 0.9 },
            { opacity: 1, scale: 1, duration: 0.3 },
            at,
          );
        });
        tl.addLabel("s4", "+=0.6");
        // 5. proof: the flag lands on line 2, checks draw one by one
        swapLayer(2, 3, "s4");
        tl.fromTo(q(".f-m1"), { opacity: 0, x: 6 }, { opacity: 1, x: 0, duration: 0.35 }, "s4+=0.3")
          .to(
            q(".ln[data-line='2'] .wash"),
            { background: "var(--warn-soft)", duration: 0.35 },
            "s4+=0.3",
          )
          .to(q(".checks path"), { strokeDashoffset: 0, duration: 0.3, stagger: 0.12 }, "s4+=0.45")
          .addLabel("s5", "+=0.7");
        // 6. report
        swapLayer(3, 4, "s5");
        tl.from(
          q(".summary .bar i"),
          { scaleX: 0, duration: 0.45, stagger: 0.1, ease: "inOut" },
          "s5+=0.3",
        ).addLabel("end", "+=0.4");

        const labels = ["s0", "s1", "s2", "s3", "s4", "s5"].map((l) => tl.labels[l] ?? 0);
        const total = tl.duration();
        const st = ScrollTrigger.create({
          trigger: el,
          start: "top top",
          end: () => `+=${String(window.innerHeight * 4.2)}`,
          pin: q(".story-stage")[0] ?? true,
          scrub: 0.6,
          animation: tl,
          onUpdate: (self) => {
            const t = self.progress * total;
            let idx = 0;
            labels.forEach((x, i) => {
              if (t >= x - 0.05) idx = i;
            });
            setActive((prev) => (prev === idx ? prev : idx));
            gsap.set(q(".steps .rail"), { scaleY: self.progress });
          },
        });
        trigger.current = st;
        // fonts change line heights, so pin positions are measured again once they load
        void document.fonts.ready.then(() => {
          ScrollTrigger.refresh();
        });
        return () => {
          trigger.current = null;
          el.dataset.mode = "static";
          setActive(0);
        };
      });
    },
    { scope: root },
  );

  const goTo = (i: number): void => {
    const st = trigger.current;
    if (!st) {
      // static mode: every stage is already on screen, so bring the panel into view
      root.current?.querySelector(".panel")?.scrollIntoView({ block: "start" });
      return;
    }
    const tl = st.animation;
    const label = tl instanceof gsap.core.Timeline ? (tl.labels[`s${String(i)}`] ?? 0) : 0;
    const p = tl ? label / tl.duration() : 0;
    scrollToY(st.start + (st.end - st.start) * p + 2);
  };

  return (
    <section className="story" id="how" ref={root} data-mode="static" aria-labelledby="how-title">
      <div className="story-stage">
        <div className="wrap story-grid">
          <div>
            <div className="section-head" style={{ marginBottom: 28 }}>
              <h2 id="how-title">One pull request, start to finish</h2>
              <p>The example from the builder's guide, run through all six stages.</p>
            </div>
            <div className="steps">
              <span className="rail" aria-hidden="true" />
              <ol className="step-list">
                {STEPS.map((s, i) => (
                  <li
                    key={s.t}
                    className="step"
                    data-state={i < active ? "done" : i === active ? "active" : "todo"}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        goTo(i);
                      }}
                      aria-current={i === active ? "step" : undefined}
                    >
                      <span className="num">{i + 1}</span>
                      <span className="t">{s.t}</span>
                    </button>
                    <p className="d">
                      <span>{s.d}</span>
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          </div>

          <div className="panel" aria-label="src/cart.ts as Mutagate sees it">
            <div className="panel-head mono">
              <span className="file">src/cart.ts</span>
              <span className="status" aria-live="off">
                {STATUS[active]}
              </span>
            </div>
            <div className="lines mono" role="presentation">
              {LINES.map((l) => (
                <div
                  key={l.no}
                  className="ln"
                  data-line={l.no}
                  data-changed={l.changed ? "" : undefined}
                  data-arid={l.arid ? "" : undefined}
                >
                  <span className="wash" />
                  <span className="g" />
                  <span className="no">{l.no}</span>
                  <span className="tx">{l.body}</span>
                  {l.flag ? <span className="flag">{l.flag}</span> : null}
                </div>
              ))}
            </div>

            <div className="under">
              <div
                className="layer mono"
                style={{ fontSize: "0.8125rem", color: "var(--fg-2)", display: "grid", gap: 6 }}
              >
                <span>
                  <span className="c">$</span> git diff --unified=0 main...HEAD
                </span>
                <span>
                  <span className="c">@@</span> -2,3 <span className="ins">+2,3</span>{" "}
                  <span className="c">@@</span> src/cart.ts
                </span>
                <span className="c">
                  three-dot against the base, so only this branch's changes count
                </span>
              </div>

              <div className="layer" style={{ fontSize: "0.9375rem", color: "var(--fg-2)" }}>
                <p style={{ margin: 0 }}>
                  Mutable lines: <b style={{ color: "var(--fg)", fontWeight: 500 }}>2 and 4</b>.
                  Logging, imports, type-only code and generated files are skipped before any bug is
                  planted.
                </p>
              </div>

              <div className="layer">
                <p
                  className="baseline mono"
                  style={{
                    margin: "0 0 10px",
                    fontSize: "0.8125rem",
                    color: "var(--fg-3)",
                    opacity: 0,
                  }}
                >
                  baseline: 2 tests, green on both runs, not flaky
                </p>
                <div className="mutants mono">
                  {MUTANTS.map((m) => (
                    <div className="mutant" key={m.id}>
                      <span className="id">{m.id}</span>
                      <span className="where">
                        {m.where} <span className="src">{m.src}</span>
                      </span>
                      <span className="what">
                        <span className="del">{m.from}</span>
                        <span className="arrow">→</span>
                        <span className="ins">{m.to}</span>
                      </span>
                      <span className="res">
                        <span className="pending src">queued</span>
                        <span
                          className={`chip ${m.killed ? "ok" : "warn"}`}
                          style={{ opacity: 0 }}
                          title={m.killed ? `failed: ${m.by}` : "every test still passed"}
                        >
                          {m.killed ? "killed" : "survived"}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="layer proof">
                <pre className="code mono">
                  <code>
                    <span className="f">test</span>(
                    <span className="s">"total exactly at limit can check out"</span>, () =&gt;
                    {"\n"}
                    {"  "}
                    <span className="f">expect</span>(<span className="f">canCheckout</span>(
                    <span className="n">100</span>, <span className="n">100</span>)).
                    <span className="f">toBe</span>(<span className="k">true</span>));
                  </code>
                </pre>
                <ul className="checks">
                  {CHECKS.map((c) => (
                    <li key={c}>
                      <Check />
                      {c}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="layer summary">
                <span className="big">3 of 4 caught. 1 proven gap.</span>
                <div className="bar" aria-hidden="true">
                  <i style={{ flex: 3, background: "var(--accent)" }} />
                  <i style={{ flex: 1, background: "var(--warn)" }} />
                </div>
                <p>
                  The test pins what the code does today: a total exactly at the limit can check
                  out. If the rule was meant to be exclusive, the code is wrong and a human has to
                  say so. Generated tests prove the suite now notices this change. They do not prove
                  the code is right.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
