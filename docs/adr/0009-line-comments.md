# 0009. Proven gaps as line comments

Date: 2026-12-22. Status: accepted (off by default; on for this repository's own pull requests).

**Context.** Plan Phase 5b E: one sticky comment hides where each gap is, and its reactions count
for the whole run, not per finding (plan section 1 measures usefulness by reactions).

**Decision.** `mutagate comment --lines` posts each proven gap (up to 5) as a REST review comment
on its changed line (`POST /pulls/{n}/comments`, `side: RIGHT`, at the digest's commit). A hidden
`<!-- mutagate:gap=<id> -->` marker finds it again: a later push edits it when its text changed
and leaves it alone when not. A gap no longer reported gets its text replaced by a short "no longer
reported" note instead of being resolved, because resolving a review thread needs the GraphQL API.
Only Bot comments are edited. A line GitHub refuses (422) is reported and skipped. The text is
rendered from the schema-checked digest with the same escaping as the sticky comment (ADR 0007).

**Consequences.** Reactions can be read per finding. Suspected gaps stay in the sticky comment
only. The comment action gets a `lines` input, off until it has been tried on real pull requests.
