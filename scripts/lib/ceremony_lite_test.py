"""Unit tests for lite specs and their score (TASK-CER-004).

Small and pure: the proposal text, the `.openspec.yaml` text and the version
text are passed in. Covers the scenarios of the lite-spec score requirement of
the change adaptive-ceremony; the shipped template is read once as the fixture.
"""
import unittest
from pathlib import Path

from ceremony_lite import (MIN_OPENSPEC_TEXT, PLACEHOLDER, REQUIRED, SECTIONS, TEMPLATE_FILES,
                           findings, is_lite, is_placeholder, parse_version, render, score,
                           sections, task_id, valid_change_name, version_problem)

TEMPLATES = Path(__file__).resolve().parents[2] / "templates/lite"


def proposal(filled=SECTIONS, why="Readers lose the last page.", what="- The last page is counted.",
             placeholders=()):
    """A lite proposal with the named sections filled; the rest hold nothing,
    or the template's placeholder when named in `placeholders`."""
    parts = []
    for name, body in (("Why", why), ("What", what)):
        if body is not None:
            parts.append(f"## {name}\n\n{body}\n")
    for name in SECTIONS:
        body = f"The {name.lower()} of the page counter." if name in filled else ""
        if name in placeholders:
            body = f"{PLACEHOLDER}: say something about {name.lower()}."
        parts.append(f"## {name}\n\n{body}\n")
    return "# fix-page-counter\n\n" + "\n".join(parts)


class ScoreTest(unittest.TestCase):
    def test_every_section_filled_is_eight_points(self):
        self.assertEqual(score(proposal()),
                         {"score": 8, "total": 8, "missing": [], "unfilled": []})

    def test_five_points_are_sent_back(self):
        text = proposal(filled=SECTIONS[:5])
        self.assertEqual(score(text)["score"], 5)
        refusals, notes = findings("fix-page-counter", text, 6)
        self.assertEqual(notes, [])
        self.assertEqual(refusals, [
            "lite spec fix-page-counter: 5 of 8 completeness points, under the minimum of 6 "
            "(ceremony.lite.min_score); missing: affected areas, validation, risks; "
            "fill the sections in and validate again"])

    def test_six_points_pass(self):
        text = proposal(filled=SECTIONS[:6])
        refusals, notes = findings("fix-page-counter", text, 6)
        self.assertEqual(refusals, [])
        self.assertEqual(notes, ["lite spec fix-page-counter: 6 of 8 completeness points "
                                 "(minimum 6); missing: validation, risks"])

    def test_a_full_score_names_nothing_missing(self):
        self.assertEqual(findings("demo", proposal(), 6),
                         ([], ["lite spec demo: 8 of 8 completeness points (minimum 6)"]))

    def test_the_minimum_is_the_configured_one(self):
        text = proposal(filled=SECTIONS[:6])
        self.assertTrue(findings("demo", text, 7)[0])
        self.assertEqual(findings("demo", proposal(filled=SECTIONS[:3]), 3)[0], [])

    def test_placeholders_do_not_count(self):
        result = score(proposal(placeholders=("Risks",)))
        self.assertEqual((result["score"], result["missing"]), (7, ["risks"]))
        for line in (f"{PLACEHOLDER}: what could go wrong.", f"- {PLACEHOLDER}: x", f"  **{PLACEHOLDER}** x",
                     f"_{PLACEHOLDER}: x_", "", "   ", "<!-- a hint for the planner -->"):
            self.assertTrue(is_placeholder(line), line)
        for line in ("A real risk.", "- WHEN the page is the last one", "### Scenario: the last page",
                     f"See the {PLACEHOLDER} note above."):
            self.assertFalse(is_placeholder(line), line)

    def test_a_placeholder_beside_real_text_still_counts(self):
        text = proposal().replace("The risks of the page counter.",
                                  f"{PLACEHOLDER}: what could go wrong.\nThe count may lag.")
        self.assertEqual(score(text)["score"], 8)

    def test_a_missing_why_is_refused(self):
        text = proposal(why=None)
        self.assertEqual(score(text)["unfilled"], ["Why"])
        refusals, notes = findings("demo", text, 6)
        self.assertEqual(refusals, ["lite spec demo: proposal.md needs a `## Why` section "
                                    "with text of its own"])
        self.assertEqual(len(notes), 1, "the score is still reported")

    def test_a_placeholder_why_or_what_is_refused(self):
        text = proposal(why=f"{PLACEHOLDER}: the problem.", what="")
        self.assertEqual(score(text)["unfilled"], list(REQUIRED))
        self.assertEqual(len(findings("demo", text, 6)[0]), 2)

    def test_headings_are_matched_by_level_and_any_case(self):
        text = ("## why\nBecause.\n## WHAT\nThat.\n## goal ##\nDone.\n### Risks\nnot a section\n"
                "```\n## Risks\nin a code block\n```\n# Other\n\n## Non-Goals\n\nNone.\n")
        found = sections(text)
        self.assertEqual(sorted(found), ["goal", "non-goals", "what", "why"])
        result = score(text)
        self.assertEqual((result["score"], result["unfilled"]), (2, []))
        self.assertNotIn("goal", result["missing"])
        self.assertIn("risks", result["missing"])

    def test_empty_text_scores_nothing(self):
        for text in ("", None):
            self.assertEqual(score(text)["score"], 0)


class TemplateTest(unittest.TestCase):
    def read(self, name):
        return (TEMPLATES / name).read_text()

    def test_the_shipped_proposal_scores_nothing_until_filled(self):
        text = render(self.read("proposal.md"), "fix-page-counter", "2026-01-02")
        found = sections(text)
        self.assertEqual([name for name in REQUIRED + SECTIONS if name.lower() not in found], [])
        result = score(text)
        self.assertEqual((result["score"], result["unfilled"]), (0, list(REQUIRED)))
        self.assertEqual(len(result["missing"]), 8)

    def test_the_shipped_yaml_marks_the_change_lite(self):
        text = render(self.read("openspec.yaml"), "fix-page-counter", "2026-01-02")
        self.assertTrue(is_lite(text))
        self.assertEqual(text.splitlines(), ["schema: spec-driven", "created: 2026-01-02",
                                             "skip_specs: true", "x-nogging-ceremony: lite"])

    def test_the_shipped_tasks_file_holds_one_task(self):
        text = render(self.read("tasks.md"), "fix-page-counter", "2026-01-02")
        tasks = [line for line in text.splitlines() if line.startswith("- [ ] ")]
        self.assertEqual(len(tasks), 1)
        self.assertTrue(tasks[0].startswith("- [ ] TASK-FIX-PAGE-COUNTER-001 "))
        self.assertIn("Tests:", text)
        self.assertIn("Check:", text)

    def test_no_field_is_left_unrendered(self):
        for source, _target in TEMPLATE_FILES:
            self.assertNotIn("{{", render(self.read(source), "demo", "2026-01-02"), source)


class RecogniseTest(unittest.TestCase):
    def test_the_key_marks_a_lite_change(self):
        for text in ("x-nogging-ceremony: lite\n", "schema: spec-driven\nx-nogging-ceremony: 'lite'  # lane\n",
                     'skip_specs: true\nx-nogging-ceremony: "lite"'):
            self.assertTrue(is_lite(text), text)

    def test_a_full_change_is_not_lite(self):
        for text in ("", None, "schema: spec-driven\ncreated: 2026-01-02\n", "x-nogging-ceremony: full\n",
                     "# x-nogging-ceremony: lite\n", "  x-nogging-ceremony: lite\n", "x-nogging-ceremony: liter\n"):
            self.assertFalse(is_lite(text), text)

    def test_change_names_are_kebab_case(self):
        for name in ("demo", "fix-page-counter", "v2-api"):
            self.assertTrue(valid_change_name(name), name)
        for name in ("", None, "Demo", "a_b", "-a", "a-", "a--b", "a/b", "../a", "archive", "a b"):
            self.assertFalse(valid_change_name(name), name)
        self.assertEqual(task_id("fix-page-counter"), "TASK-FIX-PAGE-COUNTER-001")


class VersionTest(unittest.TestCase):
    def test_versions_are_parsed(self):
        self.assertEqual(parse_version("1.17.0"), (1, 17, 0))
        self.assertEqual(parse_version("openspec v1.18.2\n"), (1, 18, 2))
        self.assertEqual(parse_version("2.0"), (2, 0, 0))
        for text in ("", None, "unknown"):
            self.assertIsNone(parse_version(text))

    def test_the_verified_version_and_newer_are_supported(self):
        for text in ("1.17.0", "1.17.3", "1.18.0", "2.0.0"):
            self.assertIsNone(version_problem(text), text)

    def test_an_older_version_is_named_with_the_one_needed(self):
        self.assertEqual(version_problem("1.11.2"),
                         f"a lite change needs OpenSpec {MIN_OPENSPEC_TEXT} or newer (installed: 1.11.2)")
        self.assertEqual(MIN_OPENSPEC_TEXT, "1.17.0")

    def test_a_missing_or_unreadable_version_is_a_problem(self):
        self.assertIn("OpenSpec is not installed", version_problem(None))
        self.assertIn("cannot read the version from 'dev build'", version_problem("dev build\n"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
