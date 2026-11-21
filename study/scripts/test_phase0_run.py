"""Unit tests for the pure parts of phase0_run.py. Run: python3 -m unittest discover study/scripts"""

import unittest

import tempfile
from pathlib import Path

from phase0_run import Outcome, baseline_outcome, error_outcome, package_manager, pnpm_cmd, stryker_add_cmd, find_base, install_root, is_test_or_skipped, parse_added_ranges

DIFF = """\
diff --git a/src/a.ts b/src/a.ts
index 1..2 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -5 +5 @@ export const x = 1;
@@ -10,2 +10,3 @@
@@ -20,3 +22,0 @@
diff --git a/src/old name.js b/src/new name.js
similarity index 90%
rename from src/old name.js
rename to src/new name.js
--- a/src/old name.js
+++ b/src/new name.js
@@ -1,0 +2,2 @@
diff --git a/gone.js b/gone.js
deleted file mode 100644
--- a/gone.js
+++ /dev/null
@@ -1,3 +0,0 @@
diff --git a/img.png b/img.png
Binary files a/img.png and b/img.png differ
"""


class ParseAddedRanges(unittest.TestCase):
    def test_counts_defaults_and_deletions(self) -> None:
        r = parse_added_ranges(DIFF)
        # "+5" without a count is one line; "+22,0" is a pure deletion and is dropped.
        self.assertEqual(r["src/a.ts"], [(5, 5), (10, 12)])

    def test_rename_with_spaces_uses_new_path(self) -> None:
        self.assertEqual(parse_added_ranges(DIFF)["src/new name.js"], [(2, 3)])

    def test_deleted_and_binary_files_are_absent(self) -> None:
        r = parse_added_ranges(DIFF)
        self.assertNotIn("gone.js", r)
        self.assertNotIn("img.png", r)
        self.assertEqual(set(r), {"src/a.ts", "src/new name.js"})


class TestFileDetection(unittest.TestCase):
    def test_tests_and_generated_are_skipped(self) -> None:
        for p in ["src/a.test.ts", "src/__tests__/a.ts", "test/x.js", "pkg/spec/y.ts",
                  "dist/index.js", "types/index.d.ts", "lib/x.min.js", "node_modules/a/b.js"]:
            self.assertTrue(is_test_or_skipped(p), p)

    def test_sources_are_kept(self) -> None:
        for p in ["src/a.ts", "lib/contest.js", "packages/core/src/testing-utils.ts", "index.mjs"]:
            self.assertFalse(is_test_or_skipped(p), p)


class InstallRoot(unittest.TestCase):
    def layout(self, files: list[str]) -> Path:
        root = Path(tempfile.mkdtemp())
        for f in files:
            (root / f).parent.mkdir(parents=True, exist_ok=True)
            (root / f).write_text("{}")
        return root

    def test_nested_app_with_own_lockfile(self) -> None:
        # No package.json at the top; the app lives in front_end/ with its own lockfile.
        r = self.layout(["front_end/package.json", "front_end/bun.lock"])
        self.assertEqual(install_root(r, r / "front_end"), r / "front_end")

    def test_workspace_package_uses_root_lockfile(self) -> None:
        r = self.layout(["package.json", "pnpm-lock.yaml", "packages/core/package.json"])
        self.assertEqual(install_root(r, r / "packages/core"), r)

    def test_nearest_lockfile_wins(self) -> None:
        r = self.layout(["package-lock.json", "apps/web/package.json", "apps/web/yarn.lock"])
        self.assertEqual(install_root(r, r / "apps/web"), r / "apps/web")

    def test_no_lockfile_installs_in_the_package(self) -> None:
        r = self.layout(["package.json", "sub/package.json"])
        self.assertEqual(install_root(r, r / "sub"), r / "sub")

    def test_lockfile_below_the_package_is_ignored(self) -> None:
        r = self.layout(["package.json", "deep/inner/package-lock.json"])
        self.assertEqual(install_root(r, r), r)


if __name__ == "__main__":
    unittest.main()


class BaselineOutcome(unittest.TestCase):
    def test_two_passes_mean_analyze(self) -> None:
        self.assertIsNone(baseline_outcome([{"exit": 0}, {"exit": 0}]))

    def test_two_failures_mean_failing(self) -> None:
        self.assertEqual(baseline_outcome([{"exit": 1}, {"exit": 1}]), "baseline-failing")

    def test_mixed_means_flaky(self) -> None:
        self.assertEqual(baseline_outcome([{"exit": 0}, {"exit": 1}]), "baseline-flaky")

    def test_any_timeout_is_a_timeout_not_a_failure(self) -> None:
        self.assertEqual(baseline_outcome([{"exit": "timeout"}, {"exit": "timeout"}]), "timeout")
        self.assertEqual(baseline_outcome([{"exit": 0}, {"exit": "timeout"}]), "timeout")


class FindBase(unittest.TestCase):
    def git(self, repo: Path, *args: str) -> str:
        import subprocess
        env = {"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t",
               "GIT_COMMITTER_EMAIL": "t@t", "PATH": "/usr/bin:/bin:/usr/local/bin", "HOME": str(repo)}
        return subprocess.run(["git", *args], cwd=repo, env=env, check=True, capture_output=True,
                              text=True).stdout.strip()

    def repo(self, tmp: str) -> tuple[Path, str]:
        repo = Path(tmp)
        self.git(repo, "init", "-q", "-b", "main")
        self.git(repo, "commit", "-q", "--allow-empty", "-m", "root")
        self.git(repo, "checkout", "-q", "-b", "feature")
        self.git(repo, "commit", "-q", "--allow-empty", "-m", "pr work")
        head = self.git(repo, "rev-parse", "HEAD")
        return repo, head

    def point_origin_main(self, repo: Path, sha: str) -> None:
        self.git(repo, "update-ref", "refs/remotes/origin/main", sha)
        self.git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main")

    def test_squash_merged_head_uses_merge_base(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo, head = self.repo(tmp)
            root = self.git(repo, "rev-parse", "main")
            self.git(repo, "checkout", "-q", "main")
            self.git(repo, "commit", "-q", "--allow-empty", "-m", "squashed")
            self.point_origin_main(repo, self.git(repo, "rev-parse", "HEAD"))
            self.assertEqual(find_base(repo, head), (root, "merge-base"))

    def test_rewritten_default_branch_is_base_not_found(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo, head = self.repo(tmp)
            self.git(repo, "checkout", "-q", "--orphan", "fresh")
            self.git(repo, "commit", "-q", "--allow-empty", "-m", "history replaced")
            self.point_origin_main(repo, self.git(repo, "rev-parse", "HEAD"))
            with self.assertRaises(Outcome) as cm:
                find_base(repo, head)
            self.assertEqual(cm.exception.outcome, "base-not-found")


class ErrorOutcome(unittest.TestCase):
    def test_full_disk_is_its_own_outcome(self) -> None:
        import errno
        self.assertEqual(error_outcome(OSError(errno.ENOSPC, "No space left on device")), "disk-full")
        self.assertEqual(error_outcome(RuntimeError("git checkout failed (128): fatal: No space left on device")), "disk-full")

    def test_anything_else_is_a_runner_error(self) -> None:
        self.assertEqual(error_outcome(KeyError("x")), "runner-error")


class PackageManager(unittest.TestCase):
    def write(self, root: Path, files: dict[str, str]) -> Path:
        for name, text in files.items():
            (root / name).write_text(text)
        return root

    def test_pinned_pnpm_is_left_to_corepack(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = self.write(Path(tmp), {"package.json": '{"packageManager": "pnpm@8.6.0"}',
                                          "pnpm-lock.yaml": "lockfileVersion: '6.0'\n"})
            self.assertEqual(pnpm_cmd(root), ["corepack", "pnpm"])

    def test_unpinned_pnpm_follows_the_lockfile_version(self) -> None:
        cases = {"'6.0'": "pnpm@8.15.9", "'9.0'": "pnpm@10.28.0", "5.4": "pnpm@7.33.7", "5.3": "pnpm@6.35.1"}
        for lock, want in cases.items():
            with tempfile.TemporaryDirectory() as tmp:
                root = self.write(Path(tmp), {"package.json": "{}", "pnpm-lock.yaml": f"lockfileVersion: {lock}\n"})
                self.assertEqual(pnpm_cmd(root), ["corepack", want], lock)

    def test_bun_lockfile_installs_with_bun_and_scripts_off(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = self.write(Path(tmp), {"package.json": "{}", "bun.lock": "{}"})
            install, run_prefix = package_manager(root)
            self.assertTrue(install[0].endswith("bun"))
            self.assertIn("--ignore-scripts", install)
            self.assertIn("--frozen-lockfile", install)
            self.assertEqual(run_prefix[1:], ["run"])


class StrykerAddCmd(unittest.TestCase):
    def cmd(self, files: dict[str, str]) -> list[str]:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name, text in files.items():
                (root / name).write_text(text)
            return stryker_add_cmd(root, root, ["@stryker-mutator/core@x"])

    def test_no_package_manager_runs_install_scripts(self) -> None:
        cases = [
            {"package.json": "{}", "yarn.lock": "", ".yarnrc.yml": ""},
            {"package.json": "{}", "yarn.lock": ""},
            {"package.json": "{}", "pnpm-lock.yaml": "lockfileVersion: '9.0'"},
            {"package.json": "{}", "bun.lock": "{}"},
            {"package.json": "{}", "package-lock.json": "{}"},
        ]
        for files in cases:
            cmd = self.cmd(files)
            self.assertTrue("--ignore-scripts" in cmd or "--mode=skip-build" in cmd, cmd)

    def test_yarn_berry_skips_builds(self) -> None:
        self.assertIn("--mode=skip-build", self.cmd({"package.json": "{}", "yarn.lock": "", ".yarnrc.yml": ""}))
