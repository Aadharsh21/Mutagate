import { useEffect, useMemo, useRef, useState } from "react";
import type { Label, Survivor } from "../../scripts/study-data.ts";
import { CopyButton } from "./Hero.tsx";
import { scrollToHash } from "../lib/smooth.ts";

type Filter = "all" | Label;
const FILTERS: { key: Filter; text: string }[] = [
  { key: "all", text: "All" },
  { key: "real-gap", text: "Real gap" },
  { key: "equivalent", text: "Equivalent" },
  { key: "noise", text: "Noise" },
  { key: "arid", text: "Arid" },
];
const CHIP: Record<Label, string> = {
  "real-gap": "warn",
  equivalent: "quiet",
  noise: "quiet",
  arid: "quiet",
};
const LABEL_TEXT: Record<Label, string> = {
  "real-gap": "Real gap",
  equivalent: "Equivalent",
  noise: "Noise",
  arid: "Arid",
};
const PAGE = 80;
const STORE = "mutagate.explorer.v1";

type Saved = { filter: Filter; repo: string; query: string };

function load(): Saved {
  try {
    const raw = window.localStorage.getItem(STORE);
    if (raw) {
      const v = JSON.parse(raw) as Partial<Saved>;
      return { filter: v.filter ?? "real-gap", repo: v.repo ?? "", query: v.query ?? "" };
    }
  } catch {
    // storage can be off or full; the defaults are fine
  }
  return { filter: "real-gap", repo: "", query: "" };
}

/** Where the mutated fragment sits in the recorded line: the occurrence nearest the reported column. */
export function locate(line: string, fragment: string, column: number): number {
  if (!fragment) return -1;
  let best = -1;
  for (let i = line.indexOf(fragment); i !== -1; i = line.indexOf(fragment, i + 1)) {
    if (best === -1 || Math.abs(i - (column - 1)) < Math.abs(best - (column - 1))) best = i;
  }
  return best;
}

function MutatedLine({ s }: { s: Survivor }) {
  const at = locate(s.lineText, s.original, s.column);
  if (!s.lineText || at === -1) {
    return (
      <div className="mut-line mono">
        <div>
          <span className="sign">-</span>
          <mark className="hit-del">{s.original || "(empty)"}</mark>
        </div>
        <div>
          <span className="sign">+</span>
          <mark className="hit-ins">{s.replacement || "(removed)"}</mark>
        </div>
      </div>
    );
  }
  const pre = s.lineText.slice(0, at);
  const post = s.lineText.slice(at + s.original.length);
  return (
    <div className="mut-line mono">
      <div>
        <span className="sign">-</span>
        {pre}
        <mark className="hit-del">{s.original}</mark>
        {post}
      </div>
      <div>
        <span className="sign">+</span>
        {pre}
        <mark className="hit-ins">{s.replacement || " "}</mark>
        {post}
      </div>
    </div>
  );
}

export function Explorer({ survivors }: { survivors: Survivor[] }) {
  const [saved, setSaved] = useState<Saved>(load);
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<string | null>(null);
  const [inView, setInView] = useState(false);
  const root = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const repos = useMemo(() => [...new Set(survivors.map((s) => s.repo))].sort(), [survivors]);
  const shown = useMemo(() => {
    const q = saved.query.trim().toLowerCase();
    return survivors.filter(
      (s) =>
        (saved.filter === "all" || s.label === saved.filter) &&
        (!saved.repo || s.repo === saved.repo) &&
        (!q ||
          `${s.file} ${s.mutator} ${s.original} ${s.replacement} ${s.note}`
            .toLowerCase()
            .includes(q)),
    );
  }, [survivors, saved]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: survivors.length };
    for (const s of survivors) c[s.label] = (c[s.label] ?? 0) + 1;
    return c;
  }, [survivors]);

  const current = shown.find((s) => s.id === selected) ?? shown[0] ?? null;

  useEffect(() => {
    try {
      window.localStorage.setItem(STORE, JSON.stringify(saved));
    } catch {
      // not fatal: filters just will not survive a reload
    }
  }, [saved]);

  // deep link: #s-<id> selects that mutant, clears filters that would hide it, and scrolls here
  useEffect(() => {
    const apply = (): void => {
      const m = /^#s-([a-z0-9]+)$/.exec(window.location.hash);
      const hit = m ? survivors.find((s) => s.id === m[1]) : undefined;
      if (!hit) return;
      setSaved({ filter: "all", repo: "", query: "" });
      setSelected(hit.id);
      const idx = survivors.indexOf(hit);
      setLimit((l) => Math.max(l, idx + 1));
      window.setTimeout(() => {
        scrollToHash("#survivors");
      }, 50);
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => {
      window.removeEventListener("hashchange", apply);
    };
  }, [survivors]);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        setInView(Boolean(e?.isIntersecting));
      },
      { threshold: 0.25 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
    };
  }, []);

  // j / k and arrows move the selection; / focuses search. Only while the explorer is on screen.
  useEffect(() => {
    if (!inView) return;
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA")) {
        if (e.key === "Escape") t.blur();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "/") {
        e.preventDefault();
        search.current?.focus();
        return;
      }
      const dir =
        e.key === "j" || e.key === "ArrowDown" ? 1 : e.key === "k" || e.key === "ArrowUp" ? -1 : 0;
      if (!dir || !current) return;
      e.preventDefault();
      const i = shown.indexOf(current);
      const next = shown[Math.min(shown.length - 1, Math.max(0, i + dir))];
      if (!next) return;
      setSelected(next.id);
      if (shown.indexOf(next) >= limit) setLimit((l) => l + PAGE);
      window.requestAnimationFrame(() => {
        list.current?.querySelector(`[data-id="${next.id}"]`)?.scrollIntoView({ block: "nearest" });
      });
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [inView, shown, current, limit]);

  const update = (patch: Partial<Saved>): void => {
    setSaved((s) => ({ ...s, ...patch }));
    setLimit(PAGE);
  };

  const link = current
    ? `${window.location.origin}${window.location.pathname}#s-${current.id}`
    : "";

  return (
    <section className="section" id="survivors" ref={root} aria-labelledby="survivors-title">
      <div className="wrap">
        <div className="section-head">
          <h2 id="survivors-title">Every mutant the tests missed</h2>
          <p>
            Each row is a planted bug that every test survived, with its label and the reason. Real
            gaps are the ones a person would want a test for.
          </p>
        </div>

        <div className="explorer">
          <div className="ex-tools">
            <div className="seg" role="group" aria-label="Filter by label">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  aria-pressed={saved.filter === f.key}
                  onClick={() => {
                    update({ filter: f.key });
                  }}
                >
                  {f.text}
                  <span className="count">{counts[f.key] ?? 0}</span>
                </button>
              ))}
            </div>
            {repos.length > 1 ? (
              <select
                className="pick"
                aria-label="Filter by repository"
                value={saved.repo}
                onChange={(e) => {
                  update({ repo: e.target.value });
                }}
              >
                <option value="">All repositories</option>
                {repos.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            ) : null}
            <label className="field">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" />
              </svg>
              <input
                ref={search}
                type="search"
                placeholder="Search file, operator or note"
                aria-label="Search survivors"
                value={saved.query}
                onChange={(e) => {
                  update({ query: e.target.value });
                }}
              />
              <kbd aria-hidden="true">/</kbd>
            </label>
          </div>

          {shown.length === 0 ? (
            <div className="empty" style={{ gridColumn: "1 / -1" }}>
              <p>No survivors match these filters.</p>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  update({ filter: "all", repo: "", query: "" });
                }}
              >
                Clear filters
              </button>
            </div>
          ) : (
            <>
              <ul className="ex-list" ref={list} aria-label={`${String(shown.length)} survivors`}>
                {shown.slice(0, limit).map((s) => (
                  <li className="ex-item" key={s.id}>
                    <button
                      type="button"
                      data-id={s.id}
                      aria-current={current?.id === s.id}
                      onClick={() => {
                        setSelected(s.id);
                      }}
                    >
                      <span className="loc mono">
                        {s.file.split("/").pop()}:{s.line}
                      </span>
                      <span className="diff mono">
                        <span className="del">{s.original || "(empty)"}</span>
                        <span className="arrow">→</span>
                        <span className="ins">{s.replacement || "(removed)"}</span>
                      </span>
                      <span className={`chip ${CHIP[s.label]}`}>{LABEL_TEXT[s.label]}</span>
                    </button>
                  </li>
                ))}
                {shown.length > limit ? (
                  <li className="more">
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setLimit((l) => l + PAGE);
                      }}
                    >
                      Show {Math.min(PAGE, shown.length - limit)} more of {shown.length - limit}
                    </button>
                  </li>
                ) : null}
              </ul>

              {current ? (
                <div className="ex-detail" aria-live="polite">
                  <h3 className="mono">
                    {current.file}:{current.line}
                  </h3>
                  <p className="meta">
                    <a
                      href={`https://github.com/${current.repo}/pull/${String(current.pr)}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {current.repo}#{current.pr}
                    </a>{" "}
                    · {current.mutator} · {current.status}
                  </p>
                  <MutatedLine s={current} />
                  <dl className="facts">
                    <dt>Label</dt>
                    <dd>
                      <span className={`chip ${CHIP[current.label]}`}>
                        {LABEL_TEXT[current.label]}
                      </span>
                    </dd>
                    {current.killable ? (
                      <>
                        <dt>Killable</dt>
                        <dd>
                          {current.killable === "yes"
                            ? "Yes, an ordinary test would catch it"
                            : current.killable === "hard"
                              ? "Hard, needs heavy setup or mocking"
                              : current.killable}
                        </dd>
                      </>
                    ) : null}
                    {current.covered ? (
                      <>
                        <dt>Coverage</dt>
                        <dd>{current.covered}</dd>
                      </>
                    ) : null}
                    {current.note ? (
                      <>
                        <dt>Why</dt>
                        <dd>{current.note}</dd>
                      </>
                    ) : null}
                    <dt>Link</dt>
                    <dd style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span
                        className="mono"
                        style={{ fontSize: "0.8125rem", color: "var(--fg-3)" }}
                      >
                        #s-{current.id}
                      </span>
                      <CopyButton text={link} label="Copy link to this survivor" />
                    </dd>
                  </dl>
                  <p className="hint">
                    <kbd>j</kbd> <kbd>k</kbd> to move, <kbd>/</kbd> to search
                  </p>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
