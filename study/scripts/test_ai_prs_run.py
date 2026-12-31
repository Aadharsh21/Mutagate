"""Unit tests for the pure parts of ai_prs_run.py and sandbox.py."""

import json
import tempfile
import unittest

from ai_prs_run import (install_command, pinned_bun, node_bin, HOUSEKEEPING, ai_sign, checkout, commit_agent, is_product, is_test_source,
                        nearest, other_script, own_tests_ran, p0, parse_commits, real_file, shuffled,
                        size, test_package)
from ai_prs_check import apply, draw, node_options, outcome
from ai_prs_report import interval, pairs, share, sign_flip, summary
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
        text = {"uncollectedTests": [{"file": "tests/a.test.ts"}], "detectors": {"uncollectedTests": "on"}}
        self.assertFalse(own_tests_ran(["tests/a.test.ts"], ".", text))
        self.assertTrue(own_tests_ran(["tests/a.test.ts", "tests/b.test.ts"], ".", text))
        self.assertFalse(own_tests_ran(["p/tests/a.test.ts"], "p", text))
        self.assertFalse(own_tests_ran(["other/b.test.ts"], "p", text))
        off = {"uncollectedTests": [], "detectors": {"uncollectedTests": "off: could not list"}}
        self.assertFalse(own_tests_ran(["tests/a.test.ts"], ".", off))
        caught = off | {"results": [{"killedBy": ["tests/a.test.ts > adds"]}, {}]}
        self.assertTrue(own_tests_ran(["tests/a.test.ts"], ".", caught))
        self.assertFalse(own_tests_ran(["tests/b.test.ts"], ".", caught))
        on = {"uncollectedTests": [], "detectors": {"uncollectedTests": "on"}}
        none = {"status": "NoCoverage", "detail": "no test file imports this file"}
        self.assertFalse(own_tests_ran(["tests/a.test.ts"], ".", on | {"results": [none, {"status": "CompileError"}]}))
        self.assertTrue(own_tests_ran(["tests/a.test.ts"], ".", on | {"results": [none, {"status": "Survived"}]}))


class NodeVersion(unittest.TestCase):
    def test_reads_the_workspace_root_between_the_repository_and_the_package(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            pkg = repo / "app" / "client" / "packages" / "one"
            pkg.mkdir(parents=True)
            self.assertEqual(node_bin(repo, pkg), "/opt/node22/bin")
            (repo / "app" / "client" / "package.json").write_text('{"engines": {"node": "^24.14.1"}}')
            self.assertEqual(node_bin(repo, pkg), "/opt/node24/bin")
            (repo / "app" / "client" / ".nvmrc").write_text("v22\n")
            self.assertEqual(node_bin(repo, pkg), "/opt/node22/bin")
            self.assertEqual(node_bin(repo, repo), "/opt/node22/bin")


class BunProjects(unittest.TestCase):
    def test_uses_the_bun_the_project_pins(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            repo = Path(d)
            (repo / "bun.lock").write_text("{}")
            (repo / "package-lock.json").write_text("{}")
            (repo / "package.json").write_text('{"packageManager": "bun@1.3.14"}')
            self.assertEqual(pinned_bun(repo), "1.3.14")
            self.assertEqual(install_command(repo)[0][0], "bun")
            (repo / "package.json").write_text('{"packageManager": "bun@../../x"}')
            self.assertIsNone(pinned_bun(repo))

    def test_prefers_npm_when_both_lockfiles_exist_and_bun_is_not_pinned(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            repo = Path(d)
            (repo / "package.json").write_text("{}")
            (repo / "bun.lock").write_text("{}")
            self.assertEqual(install_command(repo)[0][0], "bun")
            (repo / "package-lock.json").write_text("{}")
            self.assertEqual(install_command(repo)[0][:2], ["npm", "ci"])


class HumanSide(unittest.TestCase):
    def item(self, title="fix the total", body="", who="ann", kind="User", labels=()):
        return {"title": title, "body": body, "user": {"login": who, "type": kind},
                "labels": [{"name": x} for x in labels]}

    def test_no_sign_of_ai(self):
        for item in (self.item(), self.item(body=None), self.item("move the cursor to the end"),
                     self.item(body="<!-- Say so if you used AI, e.g. Claude -->\nFixes the total.")):
            self.assertIsNone(ai_sign(item, {"bob"}), item)

    def test_signs_of_ai(self):
        for item in (self.item(body="Written with Claude"), self.item("codex: fix"),
                     self.item(body="Made with Cursor"), self.item(body="I used AI for the tests"),
                     self.item(body="AI-assisted"), self.item(labels=["ai-generated"]),
                     self.item(who="renovate[bot]", kind="Bot"), self.item(who="Copilot"),
                     self.item(who="bob")):
            self.assertIsNotNone(ai_sign(item, {"bob"}), item)

    def test_closest_merge_time_first_then_lower_number(self):
        items = [{"number": n, "pull_request": {"merged_at": t}} for n, t in
                 ((9, "2026-08-03T00:00:00Z"), (8, "2026-08-01T00:00:00Z"), (7, "2026-08-02T06:00:00Z"))]
        self.assertEqual([i["number"] for i in nearest(items, "2026-08-02T00:00:00Z")], [7, 8, 9])

    def test_each_side_has_its_own_folder(self):
        self.assertNotEqual(checkout({"repo": "o/r", "side": "human"}), checkout({"repo": "o/r", "side": "ai"}))
        self.assertEqual(checkout({"repo": "o/r"}), checkout({"repo": "o/r", "side": "ai"}))

    def test_the_script_that_runs_most_of_the_pull_requests_own_tests(self):
        report = {"uncollectedTests": [{"file": "a.test.ts", "runBy": "test:dom"}, {"file": "b.test.ts", "runBy": "test:api"},
                                       {"file": "c.test.ts", "runBy": "test:api"}, {"file": "x.test.ts", "runBy": "test:old"},
                                       {"file": "d.test.ts", "mayBeRunBy": "e2e"}]}
        mine = [f"p/{n}.test.ts" for n in "abcd"]
        self.assertEqual(other_script(mine, "p", report), "test:api")
        self.assertEqual(other_script(mine[:2], "p", report), "test:api")
        self.assertIsNone(other_script(["p/d.test.ts"], "p", report))
        self.assertIsNone(other_script(mine, "q", report))

    def test_never_writes_through_a_link(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "repo"
            (root / "real").mkdir(parents=True)
            (root / "link").symlink_to(tmp)
            (root / "f").symlink_to("/etc/hostname")
            self.assertEqual(real_file(root / "real" / "a", root), root / "real" / "a")
            for bad in (root / "link" / "a", root / "f"):
                with self.assertRaises(p0.Outcome):
                    real_file(bad, root)


class Comparison(unittest.TestCase):
    def row(self, side, caught, missed, repo="o/r", pr=1):
        return {"repo": repo, "pr": pr, "side": side, "outcome": "measured",
                "counts": {"Killed": caught, "Survived": missed, "CompileError": 9}}

    def test_share_missed(self):
        counts = {"Killed": 5, "Timeout": 1, "Survived": 3, "NoCoverage": 1, "CompileError": 7, "Ignored": 2}
        self.assertEqual(share({"counts": counts}), 0.4)
        self.assertEqual(share({"counts": counts}, elsewhere=2), 0.2)

    def test_only_projects_with_both_sides_are_compared(self):
        rows = [self.row("ai", 5, 5), self.row("human", 8, 2, pr=2), self.row("ai", 1, 9, repo="o/alone")]
        got = pairs(rows, {("o/r", 1): 1})
        self.assertEqual([r["repo"] for r in got], ["o/r"])
        self.assertAlmostEqual(got[0]["difference"], 0.4 - 0.2)

    def test_the_test_and_the_interval(self):
        self.assertEqual(sign_flip([1.0, 1.0, 1.0]), 0.25)  # 2 of 8 sign patterns are as extreme
        self.assertEqual(sign_flip([0.0, 0.0]), 1.0)
        lo, hi = interval([0.1, 0.2, 0.3, 0.4])
        self.assertTrue(0.1 <= lo < 0.25 < hi <= 0.4)
        self.assertEqual((lo, hi), interval([0.1, 0.2, 0.3, 0.4]))
        same = summary([{"ai": 0.5, "human": h, "difference": 0.5 - h} for h in (0.1, 0.9, 0.5, 0.5)])
        self.assertFalse(same["a_difference_is_shown"])


class Checks(unittest.TestCase):
    def test_runs_the_suite_with_the_node_options_of_the_test_script(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "package.json"
            for script, want in (
                ("NODE_OPTIONS=--experimental-vm-modules jest --coverage", "--experimental-vm-modules"),
                ("cross-env NODE_OPTIONS='--a --b' jest", "--a --b"),
                ("jest", None)):
                f.write_text(json.dumps({"scripts": {"test": script}}))
                self.assertEqual(node_options(Path(d)).get("NODE_OPTIONS"), want)

    def test_apply_counts_utf16_units_and_refuses_the_wrong_text(self):
        m = {"file": "a", "start": 5, "end": 6, "original": ">", "replacement": ">="}
        self.assertEqual(apply("\U0001F600 a > b", m), "\U0001F600 a >= b")
        with self.assertRaises(ValueError):
            apply("other text", m)

    def test_a_file_that_fails_to_load_is_not_a_failed_test(self):
        report = {"testResults": [
            {"name": "a", "status": "failed", "assertionResults": []},
            {"name": "b", "status": "failed", "assertionResults": [
                {"fullName": "t", "status": "failed"}, {"fullName": "u", "status": "passed"}]}]}
        self.assertEqual(outcome(report), ({"b > t"}, {"a"}, 2))

    def test_draw_takes_only_misses_and_repeats(self):
        rows = [{"status": s, "mutant": {"id": f"{s}{i}"}} for i in range(20) for s in ("Killed", "Survived")]
        got = draw(rows, "o/r", 1)
        self.assertEqual(len(got), 3)
        self.assertEqual({r["status"] for r in got}, {"Survived"})
        self.assertEqual(got, draw(list(reversed(rows)), "o/r", 1))
        self.assertNotEqual(got, draw(rows, "o/r", 2))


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
