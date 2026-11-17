"""Tests for the sampler. Run: python3 -m unittest discover study/scripts"""

import csv
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent


@unittest.skipUnless(__import__("importlib").util.find_spec("pyarrow"), "pyarrow not installed")
class Sampler(unittest.TestCase):
    def test_filters_shuffles_and_limits(self) -> None:
        import pyarrow as pa
        import pyarrow.parquet as pq

        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "pr").mkdir()
            rows = []
            for i in range(30):
                rows.append({"id": i, "number": i, "repo_url": f"https://api.github.com/repos/o/r{i % 3}",
                             "repo_id": i % 3, "merged_at": None if i % 5 == 0 else "2026-01-01",
                             "agent": "Claude Code", "html_url": f"https://github.com/o/r{i % 3}/pull/{i}"})
            half = len(rows) // 2  # two shards, like a sharded Hugging Face table
            pq.write_table(pa.Table.from_pylist(rows[:half]), root / "pr" / "a.parquet")
            pq.write_table(pa.Table.from_pylist(rows[half:]), root / "pr" / "b.parquet")
            pq.write_table(pa.Table.from_pylist([
                {"id": 0, "language": "TypeScript"}, {"id": 1, "language": "Java"},
                {"id": 2, "language": "JavaScript"}]), root / "repo.parquet")

            def sample(out: str) -> list[dict[str, str]]:
                subprocess.run([sys.executable, "-I", str(HERE / "phase0_sample.py"), "--pull-request",
                                str(root / "pr"), "--repository", str(root / "repo.parquet"), "--revision",
                                "abc", "--out", str(root / out), "--manifest", str(root / "M.md"),
                                "--limit", "5"], check=True, capture_output=True)
                with (root / out).open() as f:
                    return list(csv.DictReader(f))

            first, second = sample("c1.csv"), sample("c2.csv")
            self.assertEqual(first, second)  # same seed, same order
            self.assertEqual(len(first), 5)  # limit honoured
            self.assertTrue(all(r["language"] in {"TypeScript", "JavaScript"} for r in first))
            self.assertTrue(all(int(r["number"]) % 5 != 0 for r in first))  # unmerged dropped
            manifest = (root / "M.md").read_text()
            self.assertIn("eligible after steps 1-2: 16", manifest)  # 24 merged, 8 in the Java repo
            self.assertIn("a.parquet", manifest)
            self.assertIn("b.parquet", manifest)


if __name__ == "__main__":
    unittest.main()
