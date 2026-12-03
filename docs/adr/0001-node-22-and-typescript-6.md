# ADR 0001: Node.js 22.12+ and TypeScript 6.0

Date: 2026-11-17. Status: accepted.

**Context.** The plan (section 8) says TypeScript on Node.js 20+. As of today StrykerJS 10.1.1
declares `node >=22.0.0`, Vitest 5.1.0 declares `^22.12.0 || ^24.0.0 || >=26.0.0`, and Node 20
is past end of life. TypeScript 7.0.2 is the latest release, but typescript-eslint 8.73.0
supports only `typescript >=4.8.4 <6.1.0`.

**Decision.** Require Node.js 22.12 or later (CI matrix: 22 and 24). Pin TypeScript 6.0.3.

**Consequences.** Users on Node 20 cannot run Mutagate; they also could not run StrykerJS 10.
Move to TypeScript 7 when typescript-eslint supports it. Evidence: `docs/research-log.md`,
2026-11-17, Q2.
