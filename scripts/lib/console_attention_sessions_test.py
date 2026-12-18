"""Tests for the extracted attention session reader (TASK-AJN-001). Pure: every fact is passed in."""
import importlib.util
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import console_api_attention as view  # noqa: E402
import console_attention_sessions as sessions  # noqa: E402

spec = importlib.util.spec_from_file_location("console_api_attention_test_helpers", LIB / "console_api_attention_test.py")
fixtures = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixtures)
Facts, session, ago, NOW = fixtures.Facts, fixtures.session, fixtures.ago, fixtures.NOW


def read(facts):
    src = facts.sources()
    return sessions.session_items(src.tickets, NOW, view._item)


class SessionReaderTests(unittest.TestCase):
    def setUp(self):
        self.facts = Facts()

    def mixed(self):
        f = self.facts
        f.records = [session("sf-lead-a", bead_id="SPEC-a1"), session("sf-lead-b"), session("sf-lead-c"),
                     session("recent", state="stopped", ended_at=ago(2)),
                     session("old", state="stopped", ended_at=ago(25))]
        f.states["sf-lead-a"] = {"state": "needs_input", "source": "event", "evidence_at": ago(2)}
        f.signals["sf-lead-b"] = {"event": "blocked", "timestamp": ago(6), "excerpt": "need a decision\nmore"}
        f.states["sf-lead-c"] = {"state": "limit", "source": "event", "until": "2026-12-11T15:00:00Z", "at": ago(1)}
        for name in ("recent", "old"):
            f.signals[name] = {"event": "blocked", "timestamp": ago(3)}
            f.states[name] = {"state": "ended", "source": "none"}

    def test_item_parity_with_the_attention_wrapper(self):
        self.mixed()
        moved = read(self.facts)
        self.assertEqual(moved, view.session_items(self.facts.sources()))
        self.assertEqual([(i["kind"], i["ref"]) for i in moved],
                         [("session-needs-input", "sf-lead-a"), ("session-blocked", "sf-lead-b"),
                          ("session-limit", "sf-lead-c"), ("session-blocked", "recent")])
        first = moved[0]
        self.assertEqual(first["target"], {"kind": "console", "href": "#/session/sf-lead-a"})
        self.assertEqual((first["since"], first["instance"]), (ago(2), ago(10)))
        self.assertEqual(first["affected"], [{"label": "SPEC-a1", "href": "#/ticket/SPEC-a1"}])
        self.assertEqual(moved[1]["detail"], "need a decision")
        self.assertEqual(moved[2]["detail"], "Resets at 2026-12-11T15:00:00Z")

    def test_the_24_hour_boundary(self):
        self.facts.records = [session("edge", state="stopped", ended_at=ago(24)),
                              session("past", state="stopped", ended_at=ago(24.01))]
        for name in ("edge", "past"):
            self.facts.signals[name] = {"event": "blocked", "timestamp": ago(30)}
            self.facts.states[name] = {"state": "ended", "source": "none"}
        self.assertEqual([i["ref"] for i in read(self.facts)], ["edge"])
        self.assertIs(view.RECENT, sessions.RECENT)

    def test_a_blocked_signal_wins_over_needs_input(self):
        self.facts.records = [session("sf-lead-d")]
        self.facts.states["sf-lead-d"] = {"state": "needs_input", "source": "event", "evidence_at": ago(8)}
        self.facts.signals["sf-lead-d"] = {"event": "blocked", "timestamp": ago(6)}
        self.assertEqual([i["kind"] for i in read(self.facts)], ["session-blocked"])

    def test_invalid_identifiers_are_dropped(self):
        self.facts.records = [session("bad name;rm", bead_id="SPEC-z1"), session("sf-lead-e", bead_id="not a bead!")]
        for name in ("bad name;rm", "sf-lead-e"):
            self.facts.states[name] = {"state": "needs_input", "source": "event"}
        items = read(self.facts)
        self.assertEqual([i["ref"] for i in items], ["sf-lead-e"])
        self.assertEqual((items[0]["title"], items[0]["affected"]), ("sf-lead-e waits for input", []))

    def test_classifier_and_signal_failures_fall_back(self):
        facts = self.facts
        facts.records = [session("sf-lead-f", state="running")]
        src = facts.sources()

        def boom(_rec):
            raise RuntimeError("down")
        src.tickets.classify = boom
        src.tickets.latest_signal = boom
        self.assertEqual(sessions.session_items(src.tickets, NOW, view._item), [])

    def test_the_blocked_detail_is_redacted(self):
        self.facts.records = [session("sf-lead-g")]
        self.facts.signals["sf-lead-g"] = {"event": "blocked", "timestamp": ago(1), "excerpt": "token SECRET123 leaked"}
        src = self.facts.sources()
        src.tickets.scrub_secrets = lambda value: value.replace("SECRET123", "[redacted]")
        src.tickets.redact = lambda value: value.replace("SECRET123", "[redacted]")
        [item] = sessions.session_items(src.tickets, NOW, view._item)
        self.assertNotIn("SECRET123", item["detail"])
        self.assertNotIn("SECRET123", repr(item))


if __name__ == "__main__":
    unittest.main()
