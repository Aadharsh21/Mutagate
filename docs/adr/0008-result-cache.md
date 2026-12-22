# 0008. Result cache across pushes

Date: 2026-12-22. Status: accepted.

**Context.** Plan Phase 5b D: most pushes to an open pull request change little, yet every run
plants and runs every mutant again. A reused result must never be wrong: the product's value is
that every claim comes from a real run (CLAUDE.md section 3). StrykerJS's incremental mode reuses
a Killed result while the killing test is unchanged, and any other result while no test changed.
Its documentation says it does not see changes to other files or to the environment
(stryker-mutator.io/docs/stryker-js/incremental, read 2026-12-22).

**Options.**

1. Stryker's rules: mutated file and test files only. Simple, but a change to a helper the
   code imports can turn a kill into a survivor without the cache noticing.
2. Hash the whole repository into every key. Always correct, but any change re-runs everything,
   so a second push saves nothing.
3. Per entry, record the files the result depends on and check their hashes on read.

**Decision.** Option 3.

- Key: Mutagate's version, the runner, setup and pass-through variable names, Node's major
  version, the mutated file, its full mutated text and the mutator, plus an environment hash of
  every file that is not code (lockfiles, package.json, snapshots, JSON fixtures) and every
  runner or build config file. Prose (Markdown, text, licence files) is left out.
- A Killed entry depends on the mutated file and its killing test files, and on everything they
  import, followed through relative imports, `require`, `import()` and `vi.mock`/`jest.mock`
  names. Installed packages are covered by the lockfile.
- Every other kept outcome (Survived, NoCoverage, Timeout) depends on all code in the repository,
  because a new or changed test anywhere may now reach the mutant.
- When an import cannot be followed (a path alias, a workspace package, a computed name, a
  missing file), the entry depends on all code.
- A kill by a test that is flaky now is not reused. RuntimeError, CompileError, Ignored and
  Pending are never stored. Entries are checked with a strict schema; a damaged entry is a miss.
- The whole mutated text is in the key, so any edit to a file re-runs all of that file's
  mutants. The plan suggested matching mutants by surrounding context instead; that would reuse
  results across edits to the same file, which can change them. Changed in the plan.
- In the Action, `.mutagate/cache` is saved with `actions/cache`, keyed per pull request, with
  the base branch's cache as a fallback. GitHub lets a pull request restore only its own, its base
  branch's and the default branch's caches, and every entry is checked again on read.

**Consequences.** A second run on an unchanged pull request runs no mutants. A one-line change to
one file re-runs that file's mutants, the survivors, and the kills whose import closure holds the
changed file. Reports differ between a cached and a fresh run only in `cached` flags and timings.
Values of environment variables are not hashed (they may be secrets); a run that depends on one
should use `--no-cache`. A fork pull request can write any entry into its own cache, which only
affects its own results; it could already write its own report. Kill-test proofs are not cached
yet.
