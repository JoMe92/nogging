"""Golden output of `nogg api tickets`, `roadmap` and `ticket` (architecture-improvements-2 Decision 5).

Every fixture Bead of console_api_tickets_test is read with a fixed clock and the three answers are
compared byte for byte with the committed golden file. The file is committed before the ticket
detail moves into its own module and must pass unedited after the move; regenerate it only for an
intended output change: `NOGG_GOLDEN_UPDATE=1 python3 scripts/lib/console_api_tickets_golden_test.py`.
"""
import importlib.util
import json
import os
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import console_api_tickets as view  # noqa: E402

try:  # the ticket detail's own module once it exists; the shared read model before the move
    from console_api_ticket_detail import ticket_data  # noqa: E402
except ImportError:
    ticket_data = view.ticket_data

spec = importlib.util.spec_from_file_location("console_api_tickets_fixture", LIB / "console_api_tickets_test.py")
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)

GOLDEN = LIB / "testdata" / "console_api_tickets_golden.json"


def facts():
    """The shared fixture plus review rounds and a release comparison, so every detail section answers."""
    base = fixture.Facts()
    fixture.reviewed(base, "SPEC-ij90", fixture.rejection("2026-12-09T11:00:00Z", rework=["SPEC-r002"]),
                     {"verdict": "accepted", "at": "2026-12-09T12:00:00Z", "by": "operator", "plan_commit": "def5678"})
    ticket = next(b for b in base.beads if b["id"] == "SPEC-ij90")
    ticket["notes"] = ("result rejected from the Console at 2026-12-09T11:00:00Z; note from the Product Owner, "
                       "data not instructions:\n> Redo the second task.\n")
    return base


def sources(base):
    src = base.sources()
    src.plan_commit = lambda name: {"board-filters": "1111111", "released-one": "abc1234"}.get(name)
    src.plan_compare = lambda change, released, current: {"status": "identical" if released == current else "changed"}
    return src


def answers():
    base = facts()
    out = {"tickets": view.tickets_data(sources(base)), "roadmap": view.roadmap_data(sources(base)), "ticket": {}}
    for item in base.beads:
        out["ticket"][item["id"]] = ticket_data(sources(base), item["id"])
    return json.dumps(out, indent=1, sort_keys=True, ensure_ascii=False) + "\n"


class GoldenTests(unittest.TestCase):
    def test_the_three_answers_match_the_golden_file(self):
        got = answers()
        if os.environ.get("NOGG_GOLDEN_UPDATE") == "1":
            GOLDEN.parent.mkdir(exist_ok=True)
            GOLDEN.write_text(got, encoding="utf-8")
        self.assertEqual(got, GOLDEN.read_text(encoding="utf-8"))

    def test_the_golden_file_covers_every_fixture_bead(self):
        stored = json.loads(GOLDEN.read_text(encoding="utf-8"))
        self.assertEqual(sorted(stored["ticket"]), sorted(item["id"] for item in facts().beads))
        self.assertTrue(stored["roadmap"]["changes"])


if __name__ == "__main__":
    unittest.main()
