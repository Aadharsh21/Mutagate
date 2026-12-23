# Releasing

A release publishes `mutagate-cli` to npm, creates a GitHub release and moves the `v0` tag that
users pin (`uses: Aadharsh21/Mutagate@v0`). `.github/workflows/release.yml` does all of it
when a version tag is pushed. Only the owner releases.

## Every release

1. Set the version in `packages/cli/package.json`, `packages/core/package.json`, the
   `@mutagate/core` dependency of the CLI, and `TOOL_VERSION` in `packages/core/src/tool.ts`
   (a test keeps the last two in step). Run `npm install --package-lock-only`.
2. In `CHANGELOG.md`, give the section its date: `## [0.1.0] - 2026-12-07`.
3. Set the `version` input default in `action.yml` and `comment/action.yml` to the same version.
4. Merge to `main` with CI green, then tag that commit and push the tag:

   ```sh
   git tag v0.1.0 && git push origin v0.1.0
   ```

The workflow fails before publishing if the tag and the package version differ.

Without a terminal (for example on a phone): on github.com open Releases, "Draft a new
release", type the new tag (`v0.1.2`), target `main`, and publish. That creates the tag, which
starts the same workflow; it keeps your release and replaces its notes with the changelog
section.

## The first release only (done for 0.1.0)

npm trusted publishing (no stored token) only works for a package that already exists, so the
first publish used a token. The workflow no longer reads `NPM_TOKEN`; for a new package, add a
token step back for one release:

1. On npmjs.com, create a granular access token that can publish (any package, short expiry).
2. Add it to this repository as the Actions secret `NPM_TOKEN`.
3. Push the tag as above.
4. After it publishes: on npmjs.com, open `mutagate-cli`, Settings, Trusted Publisher, GitHub
   Actions, and enter user `Aadharsh21`, repository `Mutagate`, workflow `release.yml`.
5. Delete the `NPM_TOKEN` secret and the token. Later releases publish through trusted
   publishing.

## Marketplace

Listing the action is done by hand on the GitHub release page ("Publish this Action to the
GitHub Marketplace"). It needs the repository to be public, which it is since 2026-12-06.
