"""Unit tests for the pure parts of ai_prs_run.py and sandbox.py."""

import json
import tempfile
import unittest

from ai_prs_run import (HOUSEKEEPING, commit_agent, is_product, is_test_source,
                        own_tests_ran, parse_commits, shuffled, size, test_package)
from sandbox import allowed, clean_env
from pathlib import Path


class Agents(unittest.TestCase):
    def test_names_an_agent_from_author_or_trailer(self):
        self.assertEqual(commit_agent("A <a@x.io> GitHub <noreply@github.com>",
                                      "Claude <noreply@anthropic.com>", False), "claude")
        self.assertEqual(commit_agent("Cursor Agent <cursoragent@cursor.com> A <a@x.io>", "", False),
                         "cursor")

    def test_a_person_named_claude_is_not_an_agent(self):
        self.assertIsNone(commit_agent("Claude Monet <claude@monet.fr> x <x@x>", "", False))

    def test_a_copilot_trailer_counts_only_on_copilots_own_pull_request(self):
        trailer = "Copilot <175728472+Copilot@users.noreply.github.com>"
        self.assertIsNone(commit_agent("A <a@x.io> A <a@x.io>", trailer, False))
        self.assertEqual(commit_agent("A <a@x.io> A <a@x.io>", trailer, True), "copilot")


    def test_a_commit_without_trailers_keeps_both_fields(self):
        self.assertEqual(parse_commits("A <a> A <a>\x1f\x1e\nB <b> B <b>\x1fC <c>\n\x1e\n"),
                         [["A <a> A <a>", ""], ["B <b> B <b>", "C <c>"]])


class Files(unittest.TestCase):
    def test_product_code(self):
        self.assertTrue(is_product("packages/core/src/a.ts"))
        for path in ("scripts/a.ts", "src/a.test.ts", "vite.config.ts", "docs/a.js", "src/a.d.ts",
                     "src/A.stories.tsx", "README.md", ".eslintrc.js", "test/a.ts"):
            self.assertFalse(is_product(path), path)

    def test_test_source(self):
        self.assertTrue(is_test_source("src/a.test.ts"))
        self.assertTrue(is_test_source("test/a.js"))
        for path in ("src/a.ts", "test/data.json", "dist/a.test.js"):
            self.assertFalse(is_test_source(path), path)

    def test_size_counts_both_ends(self):
        self.assertEqual(size([(2, 4), (9, 9)]), 4)

    def test_housekeeping_titles(self):
        for title in ("Backport: fix x", "chore: release v3", "Revert \"a\"", "bump deps"):
            self.assertTrue(HOUSEKEEPING.search(title), title)
        for title in ("fix(sync): lost edits", "fix: let the release job read x", "fix: async loader",
                      "docs: how to release"):
            self.assertFalse(HOUSEKEEPING.search(title), title)


class Packages(unittest.TestCase):
    def test_a_package_that_runs_the_runner_beats_a_root_that_only_installs_it(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for rel, data in ((".", {"scripts": {"test": "pnpm -r test"}, "devDependencies": {"vitest": "4"}}),
                              ("apps/a", {"scripts": {"test": "vitest run"}}), ("apps/b", {})):
                (root / rel / "src").mkdir(parents=True, exist_ok=True)
                (root / rel / "package.json").write_text(json.dumps(data))
            self.assertEqual(test_package(root, "apps/a/src/x.ts"), root / "apps/a")
            self.assertEqual(test_package(root, "apps/b/src/x.ts"), root)

    def test_own_tests_ran(self):
        text = "Test file that never runs: tests/a.test.ts. Vitest does not collect it. x\n"
        self.assertFalse(own_tests_ran(["tests/a.test.ts"], ".", text))
        self.assertTrue(own_tests_ran(["tests/a.test.ts", "tests/b.test.ts"], ".", text))
        self.assertFalse(own_tests_ran(["p/tests/a.test.ts"], "p", text))
        self.assertFalse(own_tests_ran(["other/b.test.ts"], "p", text))


class Order(unittest.TestCase):
    def test_shuffle_is_repeatable_and_leaves_the_input_alone(self):
        items = list(range(20))
        self.assertEqual(shuffled(items, "s:a"), shuffled(items, "s:a"))
        self.assertNotEqual(shuffled(items, "s:a"), shuffled(items, "s:b"))
        self.assertEqual(items, list(range(20)))


class Sandbox(unittest.TestCase):
    def test_only_the_registries_are_reachable(self):
        self.assertTrue(allowed("registry.npmjs.org:443"))
        for target in ("api.github.com:443", "github.com:443", "registry.npmjs.org:80",
                       "registry.npmjs.org.evil.io:443", "", "registry.npmjs.org"):
            self.assertFalse(allowed(target), target)

    def test_the_environment_carries_no_tokens(self):
        env = clean_env(Path("/h"), "/n", {})
        self.assertFalse([k for k in env if "TOKEN" in k or "KEY" in k])


if __name__ == "__main__":
    unittest.main()
