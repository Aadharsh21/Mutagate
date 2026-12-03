# 0005: Plan v4, hardening and evidence before reach

- **Status:** accepted by the owner, 2026-12-02
- **Context:** Phases 0 to 3 were built against fixtures in about two weeks. The first real model run worked, two competitors appeared (Tautest, Reapr), and Phase 0 showed most failures come from environments, not from the tool. The owner capped research spend at about $5.
- **Decision:** add a hardening phase before release (prompt targets, witness check, speed, Windows, Jest, self-use, real repositories); run the Action as a step in the user's own test job; get the real-bug number from containerized SWE-rebench V2 tasks before the launch post; move agent integration and React proofs ahead of a second language, chosen from AIDev's language mix; move Java and the dashboard to later; batch research calls and let the evaluation choose between Haiku and Sonnet.
- **Consequences:** v0.1 ships later than "Phases 0 to 4" promised, but with measured quality and a headline number. Java users wait longer.
