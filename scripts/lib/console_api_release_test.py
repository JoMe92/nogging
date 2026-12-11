"""Tests for `nogg api release` (TASK-CKP-007). Pure: every reader is a fake, `gh` is recorded, time is injected."""
import importlib.util
import json
import shutil
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import console_api_delivery as delivery  # noqa: E402
import console_api_evidence as evidence  # noqa: E402
import console_api_release as view  # noqa: E402

spec = importlib.util.spec_from_file_location("console_api_test_helpers", LIB / "console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)

NOW = datetime(2026, 12, 11, 12, tzinfo=timezone.utc)
SCHEMAS = LIB.parents[1] / "schemas/console-api/v1"

CHANGELOG = """# Changelog

Intro text.

## [Unreleased]

### Added

- The Cockpit has a Release page. It lists
  the checks and decides nothing. (SPEC-f1mg)
- A second entry from someone@example.org.

### Fixed

- A fix <img src=x onerror=alert(1)>.

## [3.9.0] - 2026-12-01

### Added

- An older entry that must not be listed.
"""

SUBJECTS = ["feat(console): a page [SPEC-aaa1]", "fix(api): a thing [SPEC-aaa2]", "fix: another", "docs: words",
            "chore(release): prepare v3.9.0 [SPEC-aaa3]", "Merge branch 'x'", "feat!: a break", "FEAT: shouting"]


class Facts:
    def __init__(self):
        self.folder = tempfile.mkdtemp(prefix="crelease.")
        self.tag = {"tag": "v3.9.0", "date": "2026-12-01T10:00:00+00:00", "subjects": list(SUBJECTS)}
        self.changelog = CHANGELOG
        self.archive = ["board-filters"]
        self.changes = ["board-filters", "console-observability", "roadmap-view"]
        self.acceptance = [
            {"file": "2026-12-05-console-observability.md", "text": "Signed-off-by:\n"},
            {"file": "2026-12-09-console-observability.md", "text": "Signed-off-by: Product Owner\n"},
            {"file": "2026-12-02-board-filters.md", "text": "Signed-off-by:   \n"},
            {"file": "2026-11-01-archived-change.md", "text": "Signed-off-by:\n"},
            {"file": "notes.md", "text": "Signed-off-by:\n"},
        ]
        self.sync = {"ahead": 0, "behind": 0}
        self.runs = [{"status": "completed", "conclusion": "success", "createdAt": NOW.isoformat(), "headSha": "1a2b3c4d5e6f"}]
        self.calls = []
        self.fail = set()

    def close(self):
        shutil.rmtree(self.folder, True)

    def gh(self, name, rows):
        def call(timeout):
            self.calls.append(name)
            if "gh" in self.fail:
                raise RuntimeError("gh is not installed")
            return rows()
        return call

    def reader(self, name, value):
        def read():
            if name in self.fail:
                raise RuntimeError(f"{name} failed")
            return value() if callable(value) else value
        return read

    def sources(self):
        gate = delivery.DeliverySources(
            gh_pulls=self.gh("pr", lambda: []), gh_runs=self.gh("run", lambda: self.runs),
            tests=list, sync=self.reader("sync", lambda: self.sync), clean=lambda text: text.strip(),
            cache=evidence.PrCache(Path(self.folder) / "a" / "b", now=lambda: NOW), now=lambda: NOW)
        return view.ReleaseSources(
            delivery=gate, tag=self.reader("tag", lambda: self.tag), changelog=self.reader("changelog", lambda: self.changelog),
            archive=self.reader("archive", lambda: self.archive), changes=self.reader("changes", lambda: self.changes),
            acceptance=self.reader("acceptance", lambda: self.acceptance), clean=lambda text: " ".join(text.split()))

    def read(self):
        return view.release_data(self.sources())


class FactsCase(unittest.TestCase):
    def setUp(self):
        self.facts = Facts()
        self.addCleanup(self.facts.close)


class TagTests(FactsCase):
    def test_commits_since_the_tag_by_type(self):
        tag = self.facts.read()["sections"]["tag"]
        self.assertEqual((tag["state"], tag["tag"], tag["commits"]), ("ok", "v3.9.0", 8))
        self.assertEqual((tag["feat"], tag["fix"], tag["other"]), (3, 2, 3))
        self.assertEqual(tag["date"], "2026-12-01T10:00:00Z")

    def test_no_tag_is_an_empty_answer(self):
        self.facts.tag = {"tag": None, "date": None, "subjects": []}
        tag = self.facts.read()["sections"]["tag"]
        self.assertEqual((tag["state"], tag["tag"], tag["commits"]), ("ok", None, 0))

    def test_a_tag_that_is_not_a_version_is_refused(self):
        self.facts.tag = {"tag": "v1.0.0 --upload-pack=x", "date": None, "subjects": []}
        self.assertEqual(self.facts.read()["sections"]["tag"], {"state": "unavailable", "error": "source_error"})

    def test_no_subject_leaves(self):
        self.assertNotIn("SPEC-aaa1", json.dumps(self.facts.read()["sections"]["tag"]))


class ChangelogTests(FactsCase):
    def test_only_the_unreleased_section_is_read(self):
        section = self.facts.read()["sections"]["changelog"]
        texts = [item["text"] for item in section["lines"]]
        self.assertNotIn("An older entry that must not be listed.", texts)
        self.assertNotIn("Intro text.", texts)
        self.assertEqual(section["entries"], 3)
        self.assertEqual([item["kind"] for item in section["lines"]], ["heading", "entry", "entry", "heading", "entry"])

    def test_a_wrapped_bullet_is_one_entry(self):
        first = self.facts.read()["sections"]["changelog"]["lines"][1]
        self.assertEqual(first["text"], "The Cockpit has a Release page. It lists the checks and decides nothing. (SPEC-f1mg)")

    def test_an_address_is_replaced_and_markup_stays_text(self):
        raw = json.dumps(self.facts.read()["sections"]["changelog"])
        self.assertNotIn("someone@example.org", raw)
        self.assertIn("[address]", raw)
        self.assertIn("<img src=x onerror=alert(1)>", raw)

    def test_at_most_two_hundred_lines(self):
        self.facts.changelog = "## [Unreleased]\n\n" + "".join(f"- entry {n}\n" for n in range(260))
        section = self.facts.read()["sections"]["changelog"]
        self.assertEqual((len(section["lines"]), section["entries"], section["truncated"]), (200, 260, True))

    def test_an_empty_section_has_no_lines(self):
        self.facts.changelog = "## [Unreleased]\n\n## [3.9.0] - 2026-12-01\n\n- old\n"
        section = self.facts.read()["sections"]["changelog"]
        self.assertEqual((section["entries"], section["lines"], section["truncated"]), (0, [], False))

    def test_no_unreleased_heading_is_empty(self):
        self.facts.changelog = "## [3.9.0] - 2026-12-01\n\n- old\n"
        self.assertEqual(self.facts.read()["sections"]["changelog"]["entries"], 0)


class ArchiveAndAcceptanceTests(FactsCase):
    def test_changes_ready_to_archive(self):
        self.facts.archive = ["zeta", "board-filters", "bad name", "../x"]
        archive = self.facts.read()["sections"]["archive"]
        self.assertEqual((archive["ready"], archive["total"]), (["board-filters", "zeta"], 2))

    def test_the_newest_report_of_each_active_change_decides(self):
        items = {i["change"]: i for i in self.facts.read()["sections"]["acceptance"]["items"]}
        self.assertEqual(items["console-observability"], {"change": "console-observability", "state": "signed",
                                                            "report": "2026-12-09-console-observability.md"})
        self.assertEqual(items["board-filters"]["state"], "unsigned")
        self.assertEqual(items["roadmap-view"], {"change": "roadmap-view", "state": "none", "report": None})
        self.assertNotIn("archived-change", items, "a report of a change that is not active is not listed")

    def test_the_counts(self):
        section = self.facts.read()["sections"]["acceptance"]
        self.assertEqual((section["total"], section["none"], section["unsigned"], section["signed"]), (3, 1, 1, 1))

    def test_a_report_without_a_signature_line_is_unsigned(self):
        self.facts.acceptance = [{"file": "2026-12-05-roadmap-view.md", "text": "# Report\nno line\n"}]
        items = {i["change"]: i for i in self.facts.read()["sections"]["acceptance"]["items"]}
        self.assertEqual(items["roadmap-view"]["state"], "unsigned")


class DevelopTests(FactsCase):
    def test_ci_and_sync_come_from_the_delivery_reader(self):
        sections = self.facts.read()["sections"]
        self.assertEqual((sections["develop_ci"]["ci"], sections["develop_ci"]["commit"]), ("passing", "1a2b3c4"))
        self.assertEqual(sections["sync"], {"state": "ok", "ahead": 0, "behind": 0})

    def test_two_reads_inside_a_minute_make_one_gh_call_each(self):
        self.facts.read()
        self.facts.read()
        self.assertEqual(sorted(self.facts.calls), ["pr", "run"])

    def test_a_missing_gh_only_makes_ci_unavailable(self):
        self.facts.fail.add("gh")
        sections = self.facts.read()["sections"]
        self.assertEqual(sections["develop_ci"], {"state": "unavailable", "error": "gh_unavailable"})
        for name in ("tag", "changelog", "archive", "acceptance", "sync"):
            self.assertEqual(sections[name]["state"], "ok", name)

    def test_a_failing_source_makes_only_its_section_unavailable(self):
        for name in ("tag", "changelog", "archive", "acceptance", "sync"):
            with self.subTest(name):
                self.facts.fail = {name}
                sections = self.facts.read()["sections"]
                self.assertEqual(sections[name], {"state": "unavailable", "error": "source_error"})
                self.assertEqual(sum(1 for s in sections.values() if s["state"] == "ok"), 5)


class ContractTests(FactsCase):
    def test_section_order_and_no_verdict(self):
        data = self.facts.read()
        self.assertEqual(list(data["sections"]), list(view.SECTIONS))
        raw = json.dumps(data).lower()
        for word in ("ready to release", "verdict", "release_ready"):
            self.assertNotIn(word, raw)

    def test_the_verb_is_listed_and_its_example_satisfies_its_schema(self):
        import console_api as api
        self.assertIn("release", api.VERBS)
        schema = json.loads((SCHEMAS / "release.schema.json").read_text())
        example = json.loads((SCHEMAS / "examples/release.json").read_text())
        self.assertTrue(helpers.validate_subset(example, schema, schema))

    def test_a_real_read_satisfies_the_schema(self):
        schema = json.loads((SCHEMAS / "release.schema.json").read_text())
        doc = {"api_version": 1, "generated_at": "2026-12-11T12:00:00Z", "data": self.facts.read()}
        self.assertTrue(helpers.validate_subset(doc, schema, schema))
        self.facts.fail = {"tag", "gh", "sync"}
        doc["data"] = self.facts.read()
        self.assertTrue(helpers.validate_subset(doc, schema, schema))


if __name__ == "__main__":
    unittest.main()
