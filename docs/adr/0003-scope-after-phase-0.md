# 0003: Narrow the kill-test promise after Phase 0

- **Status:** accepted by the owner, 2026-11-21
- **Context:** Phase 0 (`study/findings/phase0.md`) found real test gaps in 10 of 16 agent pull requests, but only 38% of real gaps were killable with a short test, and the owner's blind label check disagreed with the builder on 3 of 8 real-gap calls. The protocol's outcome was "rethink".
- **Decision:** Keep detection as the core. Every gap gets a plain "changes" sentence; proven tests are attempted only where a reachability check (syntax tree and imports, no model) says a short test can reach the code; other gaps are suspected with a reason. Add two model-free detectors (tests that never run, code that runs but is never checked). React component proofs become stretch Phase 3b. Success is measured by reviewer agreement on reported gaps.
- **Consequences:** `Report` gains `gaps`, `uncollectedTests` and `uncheckedFiles`; Phase 1 takes Phase 0's lessons (setup and test commands in config, changed-node-only mutation, structured runner results); Phase 3 gains a reachability step. Recorded in `PROJECT_PLAN.md` v3.
