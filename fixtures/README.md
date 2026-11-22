# Fixtures

Each fixture is a tiny repository with known answers. `base/` is the base commit; `head/`
holds only the files the pull request changes (copied over `base/` to make the head commit).
`packages/core/test/helpers/fixture-repo.ts` builds the git repository and links the
workspace's `node_modules` in, so fixtures need no install of their own.

| Fixture | Known answer |
| --- | --- |
| `js-simple` | The builder's-guide example: 3 rule mutants on lines 2 to 4, `>` to `>=` survives, the other two are killed, line 3 is arid. |
