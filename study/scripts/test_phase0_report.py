import unittest

from phase0_report import decision, pct, render, review_sample, summarize, wilson


def attempt(repo: str, outcome: str, totals: str = "{}", detail: str = "") -> dict[str, str]:
    return {"repo": repo, "pr": "1", "outcome": outcome, "totals": totals, "detail": detail}


def label(repo: str, lab: str, killable: str = "", note: str = "") -> dict[str, str]:
    return {"repo": repo, "pr": "1", "label": lab, "killable": killable, "note": note}


class Wilson(unittest.TestCase):
    def test_known_interval(self) -> None:
        low, high = wilson(5, 20)
        self.assertAlmostEqual(low, 0.1119, places=3)
        self.assertAlmostEqual(high, 0.4687, places=3)


class Decision(unittest.TestCase):
    def test_three_outcomes_of_section_7(self) -> None:
        self.assertEqual(decision(0.20, 0.9), "no-go")
        self.assertEqual(decision(0.25, 0.49), "rethink")
        self.assertEqual(decision(0.25, 0.5), "go")
        self.assertEqual(decision(None, None), "undecided")


class Summarize(unittest.TestCase):
    def test_counts_prs_gaps_and_environment(self) -> None:
        attempts = [
            attempt("a/x", "analyzed", '{"Killed": 3, "Survived": 1}'),
            attempt("a/y", "analyzed", '{"NoCoverage": 2}'),
            attempt("a/z", "install-failed", detail="environment-caused (spot-checked): blocked host"),
            attempt("a/w", "repo-cap"),
        ]
        labels = [label("a/x", "real-gap", "yes"), label("a/x", "noise", note="outside-pr-change: x"),
                  label("a/y", "real-gap", "hard"), label("a/y", "arid")]
        s = summarize(attempts, labels)
        self.assertEqual(s["attempted"], 3)
        self.assertEqual(s["analyzed"], 2)
        self.assertEqual(s["environment_caused"], 1)
        self.assertEqual(s["prs_with_gap"], 2)
        self.assertEqual(s["outside_pr_change"], 1)
        self.assertEqual(s["kill_share"], 0.5)
        self.assertEqual(s["decision"], "go")
        text = render(s)
        self.assertIn("3 of 6", text)  # mutation score: Killed 3 of 3 + 1 + 2
        self.assertIn("**go**", text)

    def test_analyzed_pr_without_labels_is_listed_not_counted_as_gap(self) -> None:
        s = summarize([attempt("a/x", "analyzed")], [])
        self.assertEqual(s["prs_with_gap"], 0)
        self.assertEqual(s["unlabelled"], [("a/x", "1")])


class Pct(unittest.TestCase):
    def test_rounds_half_up(self) -> None:
        self.assertEqual(pct(10 / 16), "63%")
        self.assertEqual(pct(None), "n/a")


class ReviewSample(unittest.TestCase):
    def test_is_reproducible_and_ignores_row_order(self) -> None:
        rows = [{"repo": "r", "pr": "1", "file": "f", "line": str(i), "column": "1", "mutator": "M",
                 "replacement": "x"} for i in range(30)]
        first = review_sample(rows)
        self.assertEqual(len(first), 5)
        self.assertEqual(first, review_sample(list(reversed(rows))))


if __name__ == "__main__":
    unittest.main()
