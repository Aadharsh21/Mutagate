import { useRef, useState } from "react";
import { SplitText } from "gsap/SplitText";
import { gsap, useGSAP, MOTION_OK } from "../lib/motion.ts";

gsap.registerPlugin(SplitText);

const INSTALL = "npx mutagate run --base main";

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        setCopied(false);
      }, 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button
      type="button"
      className="copy"
      data-copied={copied}
      aria-label={copied ? "Copied" : label}
      onClick={() => void copy()}
    >
      <svg
        className="idle"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="9" y="9" width="12" height="12" rx="2" />
        <path d="M5 15V5a2 2 0 0 1 2-2h10" />
      </svg>
      <svg
        className="done"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
      <span
        className="sr"
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          overflow: "hidden",
          clipPath: "inset(50%)",
        }}
        aria-live="polite"
      >
        {copied ? "Copied to clipboard" : ""}
      </span>
    </button>
  );
}

/** The example comment: the worked example from the builder's guide, labelled as such. */
function ExampleComment() {
  return (
    <figure
      className="comment"
      style={{ margin: 0 }}
      aria-label="Example Mutagate pull request comment"
    >
      <div className="comment-head">
        <span className="avatar" aria-hidden="true">
          <svg
            width="12"
            height="12"
            viewBox="0 0 32 32"
            fill="none"
            stroke="currentColor"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M7 24V8l9 10 9-10v16" />
          </svg>
        </span>
        <b>mutagate</b> commented
        <span className="tag">Example</span>
      </div>
      <div className="comment-body">
        <div className="score">
          <strong>3 of 4</strong>
          <span>planted bugs caught in the lines you changed</span>
        </div>
        <div className="bar" aria-hidden="true">
          <i className="seg" style={{ flex: 3, background: "var(--accent)" }} />
          <i className="seg" style={{ flex: 1, background: "var(--warn)" }} />
        </div>
        <div className="legend">
          <span>
            <i className="dot" style={{ background: "var(--accent)" }} />
            Caught 3
          </span>
          <span>
            <i className="dot" style={{ background: "var(--warn)" }} />
            Proven gap 1
          </span>
        </div>
        <div className="gap">
          <div className="gap-row mono">
            <span className="loc">src/cart.ts:2</span>
            <span>
              <span className="del">&gt;</span>
              <span className="arrow">→</span>
              <span className="ins">&gt;=</span>
            </span>
            <span className="chip warn">Proven gap</span>
          </div>
          <pre className="code">
            <code>
              <span className="f">test</span>(
              <span className="s">"total exactly at limit can check out"</span>, () =&gt;{"\n"}
              {"  "}
              <span className="f">expect</span>(<span className="f">canCheckout</span>(
              <span className="n">100</span>, <span className="n">100</span>)).
              <span className="f">toBe</span>(<span className="k">true</span>));
            </code>
          </pre>
          <div className="pins">
            <b>Pins:</b> a total exactly at the limit can check out. Confirm that is the rule you
            want.
          </div>
        </div>
      </div>
    </figure>
  );
}

export function Hero() {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        const split = SplitText.create(".hero h1", {
          type: "lines",
          mask: "lines",
          linesClass: "line",
        });
        const tl = gsap.timeline({ defaults: { ease: "out" } });
        tl.from(split.lines, { yPercent: 110, duration: 0.9, stagger: 0.09 })
          .from(
            ".hero .lede, .hero .cta, .hero .note",
            { y: 14, opacity: 0, duration: 0.7, stagger: 0.07 },
            "-=0.6",
          )
          .from(".comment", { y: 24, opacity: 0, duration: 0.9 }, "-=0.75")
          .from(
            ".comment .seg",
            { scaleX: 0, duration: 0.7, stagger: 0.12, ease: "inOut" },
            "-=0.45",
          )
          .from(
            ".comment .legend span, .comment .gap",
            { opacity: 0, y: 6, duration: 0.5, stagger: 0.06 },
            "-=0.35",
          );
        return () => {
          split.revert();
        };
      });
    },
    { scope: root },
  );

  return (
    <header className="hero" ref={root}>
      <div className="wrap hero-grid">
        <div>
          <h1>
            Tests pass. <span className="dim">Would they catch a bug?</span>
          </h1>
          <p className="lede">
            Mutagate plants small bugs in the lines a pull request changed, runs your tests, and
            shows which bugs they miss. For each miss it writes a test and proves the test works
            before it says a word.
          </p>
          <div className="cta">
            <span
              className="install mono"
              style={{ paddingRight: 14 }}
              title="Planned command. There is no package to install yet."
            >
              <span>
                <span className="prompt">$ </span>
                {INSTALL}
              </span>
            </span>
            <a className="btn" href="#how">
              See how it works
            </a>
          </div>
          <p className="note">
            Planned command. Nothing is published yet, so do not run it. The study below decides
            whether the tool gets built.
          </p>
        </div>
        <ExampleComment />
      </div>
    </header>
  );
}
