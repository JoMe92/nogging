"""Tests for `nogg api discoveries` (TASK-CKP-005). Pure: every Bead and ledger is passed in."""
import importlib.util
import json
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import console_api as api  # noqa: E402
import console_api_discoveries as view  # noqa: E402
import console_api_tickets as tickets  # noqa: E402

spec = importlib.util.spec_from_file_location("console_api_test_helpers", LIB / "console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)

NOW = datetime(2026, 12, 11, 12, tzinfo=timezone.utc)
SCHEMAS = LIB.parents[1] / "schemas/console-api/v1"


def ago(hours):
    return (NOW - timedelta(hours=hours)).isoformat().replace("+00:00", "Z")


def bead(identifier, status="open", labels=("discovery",), hours=5, **extra):
    item = {"id": identifier, "title": f"Title of {identifier}", "status": status, "priority": 2,
            "issue_type": "task", "owner": "owner-person@example.org", "created_by": "Some Person",
            "assignee": "Some Person", "created_at": ago(500), "updated_at": ago(hours), "labels": list(labels)}
    item.update(extra)
    return item


class Facts:
    def __init__(self):
        self.beads = []
        self.acknowledged = set()
        self.fail = None

    def sources(self):
        def beads():
            if self.fail:
                raise self.fail
            return self.beads
        return view.DiscoverySources(beads=beads, acknowledged=lambda: self.acknowledged,
                                     redact=lambda value: value, scrub_secrets=lambda value: value, now=lambda: NOW)

    def read(self):
        return view.discoveries_data(self.sources())


class ListTests(unittest.TestCase):
    def setUp(self):
        self.facts = Facts()

    def test_blocking_discoveries_come_first(self):
        self.facts.beads = [bead("SPEC-c1", "closed", hours=1), bead("SPEC-o1", "open", hours=2),
                            bead("SPEC-b1", "blocked", hours=3), bead("SPEC-c2", "closed", hours=9),
                            bead("SPEC-p1", "in_progress", hours=4), bead("SPEC-b2", "blocked", hours=30),
                            bead("SPEC-c3", "closed", hours=8), bead("SPEC-c4", "closed", hours=7),
                            bead("SPEC-c5", "closed", hours=6)]
        data = self.facts.read()
        self.assertEqual([i["id"] for i in data["items"]][:2], ["SPEC-b2", "SPEC-b1"], "blocked first, oldest first")
        self.assertEqual([i["group"] for i in data["items"]],
                         ["blocked", "blocked", "open", "open", "closed", "closed", "closed", "closed", "closed"])
        self.assertEqual(data["counts"], {"blocked": 2, "open": 2, "closed": 5})
        self.assertEqual(data["total"], 9)

    def test_only_pending_discoveries_are_listed(self):
        self.facts.beads = [bead("SPEC-d1"), bead("SPEC-d2"), bead("SPEC-n1", labels=("other",)),
                            bead("SPEC-n2", labels=()), bead("SPEC-odd", status="pinned")]
        self.facts.acknowledged = {"SPEC-d2"}
        data = self.facts.read()
        self.assertEqual([i["id"] for i in data["items"]], ["SPEC-d1"])
        self.assertEqual(data["total"], 1)

    def test_the_counts_follow_the_groups_of_nogg_discoveries(self):
        # `nogg discoveries` calls a Bead blocking when its status is `blocked` and closed when it is
        # `closed`; a deferred or in-progress one is neither, and counts as open here.
        self.facts.beads = [bead("SPEC-1", "blocked"), bead("SPEC-2", "deferred"), bead("SPEC-3", "closed")]
        self.assertEqual(self.facts.read()["counts"], {"blocked": 1, "open": 1, "closed": 1})

    def test_the_item_has_change_age_and_a_ticket_link(self):
        self.facts.beads = [bead("SPEC-d1", labels=("discovery", "openspec:change:board-filters", "openspec:task:TASK-X-001"),
                                 hours=7, notes="the evidence")]
        item = self.facts.read()["items"][0]
        self.assertEqual(item["change"], "board-filters")
        self.assertEqual(item["since"], ago(7))
        self.assertEqual(item["target"], {"kind": "console", "href": "#/ticket/SPEC-d1"})
        self.assertEqual(item["note"], "the evidence")
        self.assertFalse(item["note_cut"])
        self.facts.beads = [bead("SPEC-d2")]
        self.assertIsNone(self.facts.read()["items"][0]["change"])

    def test_the_note_is_cut_to_600_bytes_at_its_end(self):
        first = "first note " + "a" * 400
        last = "the latest finding " + "é" * 500
        self.facts.beads = [bead("SPEC-d1", notes=f"{first}\n{last}")]
        item = self.facts.read()["items"][0]
        self.assertLessEqual(len(item["note"].encode("utf-8")), 600)
        self.assertTrue(item["note_cut"])
        self.assertTrue(item["note"].endswith("é"), "the latest part is kept")
        self.assertNotIn("first note", item["note"])

    def test_a_short_note_is_whole_and_none_is_none(self):
        self.facts.beads = [bead("SPEC-d1", notes="  \n"), bead("SPEC-d2")]
        for item in self.facts.read()["items"]:
            self.assertIsNone(item["note"])
            self.assertFalse(item["note_cut"])

    def test_no_owner_in_the_answer(self):
        self.facts.beads = [bead("SPEC-d1", title="mail owner-person@example.org",
                                 notes="written by owner-person@example.org", labels=("discovery",))]
        data = self.facts.read()
        raw = json.dumps(data)
        for word in ("owner-person", "Some Person", "owner", "created_by", "assignee"):
            self.assertNotIn(word, raw)
        self.assertEqual(set(data["items"][0]), {"id", "title", "status", "group", "change", "since", "note", "note_cut", "target"})

    def test_text_stays_text(self):
        self.facts.beads = [bead("SPEC-d1", title="<img src=x onerror=alert(1)>\x1b[31m")]
        item = self.facts.read()["items"][0]
        self.assertEqual(item["title"], "<img src=x onerror=alert(1)>[31m")

    def test_the_list_is_capped_with_the_total(self):
        self.facts.beads = [bead(f"SPEC-{n:04d}", hours=n) for n in range(view.LIST_CAP + 5)]
        data = self.facts.read()
        self.assertEqual(len(data["items"]), view.LIST_CAP)
        self.assertEqual(data["total"], view.LIST_CAP + 5)
        self.assertEqual(data["counts"]["open"], view.LIST_CAP + 5)


class DegradeTests(unittest.TestCase):
    def test_unreadable_beads_are_unavailable_not_zero(self):
        facts = Facts()
        facts.fail = tickets.BeadsUnavailable("down")
        data = facts.read()
        self.assertEqual(data["sections"]["discoveries"], {"state": "unavailable", "error": "beads_unavailable"})
        self.assertEqual((data["items"], data["total"]), ([], 0))

    def test_an_unreadable_ledger_is_unavailable(self):
        facts = Facts()
        sources = facts.sources()

        def broken():
            raise RuntimeError("ledger is malformed")

        sources.acknowledged = broken
        data = view.discoveries_data(sources)
        self.assertEqual(data["sections"]["discoveries"], {"state": "unavailable", "error": "source_error"})


class SchemaTests(unittest.TestCase):
    def test_the_document_satisfies_its_schema(self):
        facts = Facts()
        facts.beads = [bead("SPEC-b1", "blocked", notes="n"), bead("SPEC-c1", "closed"), bead("SPEC-o1")]
        document = api.envelope(facts.read(), now=lambda: NOW)
        schema = json.loads((SCHEMAS / "discoveries.schema.json").read_text())
        self.assertTrue(helpers.validate_subset(document, schema, schema))

    def test_an_unavailable_document_satisfies_its_schema(self):
        facts = Facts()
        facts.fail = tickets.BeadsUnavailable("down")
        document = api.envelope(facts.read(), now=lambda: NOW)
        schema = json.loads((SCHEMAS / "discoveries.schema.json").read_text())
        self.assertTrue(helpers.validate_subset(document, schema, schema))

    def test_the_example_satisfies_its_schema(self):
        schema = json.loads((SCHEMAS / "discoveries.schema.json").read_text())
        example = json.loads((SCHEMAS / "examples/discoveries.json").read_text())
        self.assertTrue(helpers.validate_subset(example, schema, schema))


if __name__ == "__main__":
    unittest.main()
