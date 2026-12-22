# 0007. Pull request comment, Action and package layout

Date: 2026-12-05. Status: accepted (the owner reviewed and shipped it with Phase 5: v0.1.0 and
v0.1.1 on npm, the Action public at `Aadharsh21/Mutagate@v0`).

**Context.** Plan Phase 5 asks for a sticky comment, a job summary, an optional gate and an
Action that runs as a step in the user's test job without write permission (section 6.8). Fork
pull requests get a read-only token and no secrets. The comment therefore has to be posted by a
second workflow, which reads what the pull request's run produced. A fork controls everything
in that run, including the files it uploads.

**Options.**

1. Post `comment.md` from the artifact as found. This is simple, but a fork could post any text
   with the bot's token, including mentions, HTML and links.
2. Post from the test job with `pull-requests: write`. This breaks section 6.8 and does not work
   for forks.
3. Write a small, versioned `digest.json` contract. The comment step parses it with a strict
   schema (ids, lengths, counts) and renders the comment itself, escaping every string.

**Decision.** Option 3.

- `mutagate run` writes `digest.json`, `comment.md`, `summary.md` and `pr.json`. It also adds the
  summary to `$GITHUB_STEP_SUMMARY`.
- `mutagate comment` re-renders from the digest. It updates only a Bot comment that starts with
  the marker. With `--expect-sha` it posts nothing when the pull request's head is no longer the
  tested commit. That also stops a forged `pr.json` from moving findings to another pull request.
- Two composite actions ship in this repository: `Aadharsh21/Mutagate` (run and upload) and
  `Aadharsh21/Mutagate/comment` (download from `workflow_run.id` and post).
- Both install `mutagate-cli` from npm. The npm package is one esbuild bundle with
  `@mutagate/core` inlined and the prompts beside it. TypeScript and esbuild stay as
  dependencies, because TypeScript reads its lib files from its own folder and esbuild ships a
  native binary.
- Reactions are per comment on GitHub, so the plan's per-finding reaction is per comment in
  v0.1. To give a per-finding signal anyway, the comment lists its gap ids in a hidden line, and
  the next push's comment says how many earlier gaps are no longer reported.

**Consequences.**

- The run and comment steps can be different Mutagate versions, as long as they share
  `digestVersion` 1.
- The actions do not work for anyone until `mutagate-cli` is on npm and the repository (or the
  action) is public. Publishing and visibility are owner decisions.
- The comment workflow fails if the run uploaded no artifact (for example, the baseline failed
  before a digest existed). Posting a short "baseline failed" comment in that case is left for
  later.
