"""Unit tests for the pure parts of phase0_run.py. Run: python3 -m unittest discover study/scripts"""

import unittest

from phase0_run import is_test_or_skipped, parse_added_ranges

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


if __name__ == "__main__":
    unittest.main()
