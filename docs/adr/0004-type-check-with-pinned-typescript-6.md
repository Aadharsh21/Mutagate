# 0004: Type-check mutants in-process with a pinned TypeScript 6

- **Status:** accepted, 2026-11-22 (builder decision, easy to change)
- **Context:** Validator step 5 (plan 6.4) must drop mutants that do not type-check. Running the repository's own `tsc --noEmit` per mutant costs seconds each. TypeScript 7.0.2 is `latest` on npm and its package exports only `unstable/*` APIs, so a repository's own TypeScript may have no stable compiler API to call.
- **Decision:** `@mutagate/core` depends on `typescript@^6.0.3` and type-checks in-process with `ts.createProgram`, reusing the unmutated program (`oldProgram`). It reads the repository's root `tsconfig.json`. A mutant is a compile error only when it adds a diagnostic the unmutated file did not have. Only the mutated file is checked.
- **Consequences:** Fast checks and no dependency on the repository's TypeScript version. Misses: errors a mutant causes in other files, options only TypeScript 7 knows, and solution-style configs (the checker turns off and says why). Revisit when TypeScript 7 ships a stable API.
