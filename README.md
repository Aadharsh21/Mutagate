# Mutagate

> Coverage tells you which lines ran. Mutagate tells you which lines your tests would actually
> defend, and hands you proven tests for the ones they would not.

Mutagate answers one question about a pull request, especially one written by an AI agent:
**if this change contained a bug, would the tests catch it?** It plants small deliberate bugs
(mutants) in the lines the pull request changed, runs the tests against each one, and for every
bug the tests miss it proposes a test that is _proven_: it passes on your code and fails on the
bug.

## Status

**Pre-alpha. Nothing to install yet.** The project is in Phase 0: a hand study on real agent pull
requests that decides whether the product is worth building. Progress is tracked in
[`PROGRESS.md`](PROGRESS.md); the full design is in [`PROJECT_PLAN.md`](PROJECT_PLAN.md).

## Prior art

Mutation testing is decades old and AI-assisted mutation is active research. Mutagate builds on
StrykerJS, PIT, Google's and Meta's published work, LLMorpheus and others, and overlaps with
tools such as Mutahunter and Reapr. See [plan section 2](PROJECT_PLAN.md#2-prior-art-and-where-this-project-differs)
and [`docs/research-log.md`](docs/research-log.md) for what each does and where Mutagate differs.

## Licence

[Functional Source License 1.1, Apache 2.0 future licence](LICENSE.md) (FSL-1.1-ALv2). You can use,
modify and share the code for any purpose except a competing commercial product; each release
becomes Apache 2.0 two years after it is published.

## Developing

Requires Node.js 22.12 or later.

```sh
npm ci
npm run check   # format, lint, type-check, tests
```

Read [`CLAUDE.md`](CLAUDE.md) before contributing; it is the working guide for humans and agents.
