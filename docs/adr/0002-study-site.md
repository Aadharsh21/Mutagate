# 0002: A study and demo site in the workspace

- **Status:** accepted, 2026-11-21
- **Context:** The owner asked for a website that shows, interactively, what Mutagate does and how the Phase 0 study is going. It must not become a second source of truth for study numbers.
- **Decision:** A Vite 8 + React 19 static site in `site/` as an npm workspace. GSAP 3.15 (ScrollTrigger, SplitText, CustomEase) for motion, Lenis 1.3 for smooth scroll on fine pointers only, Geist fonts. Every number comes from `study/data` through pure, unit-tested functions in `site/scripts/study-data.ts`; the generated `site/src/data/study.json` is gitignored and rebuilt on every build. The worked example in the "how it works" story is the builder's-guide example and is labelled as an example, not as tool output.
- **Consequences:** CI generates the site data before lint and type-check and builds the site after the tests. The site adds no runtime dependency to `packages/core`. It can be deleted without touching the product.
