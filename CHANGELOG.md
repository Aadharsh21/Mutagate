# Changelog

All notable user-visible changes. Format follows [Keep a Changelog](https://keepachangelog.com/);
versions follow semantic versioning.

## [Unreleased]

### Added

- Repository skeleton: npm workspaces, strict TypeScript 6.0, ESLint (typescript-eslint strict),
  Prettier, Vitest, GitHub Actions CI on Node 22 and 24.
- `docs/research-log.md` with the prior-art gate and the plan's "verify before relying" checks.
- Phase 0 study protocol (`study/protocol.md`).
- Phase 0 study scripts: sampler, per-PR StrykerJS runner with network isolation, resumable batch
  driver with the protocol's stop rule.
- Licence: FSL-1.1-ALv2 (`LICENSE.md`).
- Study and demo site (`site/`): how Mutagate works, the live Phase 0 board and a survivor explorer.
- Phase 0 study finished (`study/findings/phase0.md`): outcome rethink; plan v3 narrows the kill-test promise (ADR 0003).
