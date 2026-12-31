import { useEffect, useState, type MouseEvent } from "react";
import { scrollToHash } from "../lib/smooth.ts";

const LINKS = [
  { href: "#how", text: "How it works", optional: true },
  { href: "#study", text: "Study", optional: false },
  { href: "#survivors", text: "Survivors", optional: false },
  { href: "#limits", text: "Limits", optional: true },
];

function onAnchor(e: MouseEvent<HTMLAnchorElement>): void {
  const href = e.currentTarget.getAttribute("href");
  if (!href?.startsWith("#")) return;
  e.preventDefault();
  history.replaceState(null, "", href);
  scrollToHash(href);
}

export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="var(--fg)" />
      <path
        d="M9 22V10l7 8 7-8v12"
        fill="none"
        stroke="var(--bg)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Nav() {
  const [scrolled, setScrolled] = useState(false);
  const [here, setHere] = useState("");
  useEffect(() => {
    const onScroll = (): void => {
      setScrolled(window.scrollY > 8);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setHere(`#${e.target.id}`);
      },
      { rootMargin: "-45% 0px -50% 0px" },
    );
    for (const l of LINKS) {
      const el = document.querySelector(l.href);
      if (el) io.observe(el);
    }
    return () => {
      window.removeEventListener("scroll", onScroll);
      io.disconnect();
    };
  }, []);
  return (
    <nav className="nav" data-scrolled={scrolled} aria-label="Main">
      <div className="wrap nav-inner">
        <a className="brand" href="#top" onClick={onAnchor}>
          <Mark />
          mutagate
        </a>
        <div className="nav-links">
          {LINKS.map((l) => (
            <a
              key={l.href}
              href={l.href}
              className={l.optional ? "optional" : undefined}
              aria-current={here === l.href ? "true" : undefined}
              onClick={onAnchor}
            >
              {l.text}
            </a>
          ))}
          <a href="https://github.com/Aadharsh21/mutagate" target="_blank" rel="noreferrer">
            GitHub
          </a>
        </div>
      </div>
    </nav>
  );
}

const LIMITS = [
  [
    "Generated tests pin today's behavior",
    "A kill test asserts what the code does now. If the code is wrong, the test locks the bug in, which is why every test ships with a plain sentence saying what it pins.",
  ],
  [
    "A survivor is not always a gap",
    "Some mutants change nothing a caller can see. Those are labelled equivalent and never counted as gaps.",
  ],
  [
    "The sample is small so far",
    "Phase 0 stops at 20 analyzed pull requests. With that few, the interval around any share stays wide, and the site shows it rather than a single number.",
  ],
  [
    "JavaScript and TypeScript only, for now",
    "Java is planned for Phase 4. The Phase 0 runner could not reach Maven Central from its sandbox, so Java was deferred out of the study.",
  ],
  [
    "Changed lines only",
    "Mutagate never mutates the whole repository. That keeps a run inside a CI budget, and means it says nothing about code the pull request did not touch.",
  ],
  [
    "Advisory by default",
    "It comments and does not block merges until a team chooses to turn the gate on.",
  ],
] as const;

export function Limits() {
  return (
    <section className="section" id="limits" aria-labelledby="limits-title">
      <div className="wrap">
        <div className="section-head">
          <h2 id="limits-title">What this does not prove</h2>
          <p>
            Every claim on this page comes from a test run. These are the edges of what those runs
            can say.
          </p>
        </div>
        <ul className="limits">
          {LIMITS.map(([b, s]) => (
            <li key={b}>
              <b>{b}</b>
              <span>{s}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function Footer({ builtAt }: { builtAt: string }) {
  return (
    <footer>
      <div className="wrap foot">
        <span>
          Mutagate by Aadharsh Arunn. Source available under{" "}
          <a
            href="https://github.com/Aadharsh21/mutagate/blob/main/LICENSE.md"
            target="_blank"
            rel="noreferrer"
          >
            FSL-1.1-ALv2
          </a>
          .
        </span>
        <span>
          Study data from{" "}
          <a href="https://huggingface.co/datasets/hao-li/AIDev" target="_blank" rel="noreferrer">
            AIDev
          </a>{" "}
          (CC-BY-4.0). Snapshot {builtAt}.
        </span>
        <span>
          <a href="./ai-prs.html">What tests missed in AI and human pull requests</a>
        </span>
      </div>
    </footer>
  );
}
