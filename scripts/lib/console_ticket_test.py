#!/usr/bin/env python3
"""Small tests of `nogg ticket plan` and `nogg ticket link` (TASK-TKT-004): pure, with
the launch, the kickoff, the labels and the note recorded by fakes."""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import sys
import unittest

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import console_ticket as ct  # noqa: E402
import console_ticket_grants as grants  # noqa: E402

NOW = datetime(2026, 12, 11, 9, 30, 0, tzinfo=timezone.utc)


def ticket(identifier="SPEC-ab12", title="Board filters for priority", status="open", labels=()):
    return {"id": identifier, "title": title, "status": status, "labels": list(labels)}


class Recorder:
    """The effects of one call, in order; the launch answers what the test set."""

    def __init__(self, code=0, output="launched sf-planning-ticket-spec-ab12-tmux\n  bead=SPEC-ab12\n", kicked=True):
        self.calls = []
        self.code, self.output, self.kicked = code, output, kicked

    def effects(self):
        def launch(argv):
            self.calls.append(("launch", argv))
            return ct.LaunchResult(self.code, self.output)

        def kickoff(name, message):
            self.calls.append(("kickoff", name, message))
            return self.kicked

        return ct.PlanEffects(launch=launch, kickoff=kickoff, note=lambda text: self.calls.append(("note", text)))

    def kinds(self):
        return [call[0] for call in self.calls]


def facts(bead=None, **extra):
    base = {"ticket": "SPEC-ab12", "bead": ticket() if bead is None else bead, "now": NOW, "via": "grant"}
    base.update(extra)
    return ct.PlanFacts(**base)


class PlanTicket(unittest.TestCase):
    def refused(self, code, call):
        with self.assertRaises(ct.Refused) as caught:
            call()
        self.assertEqual(caught.exception.code, code)
        return caught.exception

    def test_a_ticket_goes_to_a_planner(self):
        rec = Recorder()
        data = ct.plan_ticket(facts(), rec.effects())
        self.assertEqual(rec.kinds(), ["launch", "kickoff", "note"])
        self.assertEqual(rec.calls[0][1], ["session", "launch", "--role", "planning", "--planning-id", "ticket-spec-ab12",
                                           "--description", "board-filters-for-priority", "--bead", "SPEC-ab12"])
        _, name, message = rec.calls[1]
        self.assertEqual(name, "sf-planning-ticket-spec-ab12-tmux")
        self.assertIn("SPEC-ab12", message)
        self.assertIn('"Board filters for priority"', message)
        self.assertIn("bd show SPEC-ab12", message)
        self.assertIn("./scripts/nogg ticket link SPEC-ab12 --change <change>", message)
        self.assertIn("before `plan-end`", message)
        self.assertEqual(rec.calls[2][1], "handed to planner sf-planning-ticket-spec-ab12-tmux from the Console at 2026-12-11T09:30:00Z")
        self.assertEqual(data["outcome"], "launched")
        self.assertEqual(data["launched"], ["sf-planning-ticket-spec-ab12-tmux"])
        self.assertEqual(data["planning_id"], "ticket-spec-ab12")
        self.assertEqual(data["kickoff"], "sent")
        self.assertEqual(data["access"], "default")

    def test_the_operator_is_named_in_the_note(self):
        rec = Recorder()
        ct.plan_ticket(facts(via="operator"), rec.effects())
        self.assertIn("by the operator at", rec.calls[-1][1])

    def test_full_access_only_when_the_setting_says_so(self):
        for config, expected in (({"planning_access": "full-access"}, True), ({"planning_access": "default"}, False),
                                 ({"planning_access": "root"}, False), ({}, False)):
            rec = Recorder()
            data = ct.plan_ticket(facts(console_config=config), rec.effects())
            self.assertEqual("--full-access" in rec.calls[0][1], expected, config)
            self.assertEqual(data["access"], "full-access" if expected else "default")

    def test_an_execution_bead_cannot_be_planned(self):
        for label in ("openspec:task:TASK-X-001", "openspec:followup"):
            rec = Recorder()
            self.refused("not_a_ticket", lambda: ct.plan_ticket(facts(bead=ticket(labels=[label])), rec.effects()))
            self.assertEqual(rec.calls, [])

    def test_a_closed_or_linked_or_unknown_ticket_is_refused(self):
        rec = Recorder()
        self.refused("ticket_closed", lambda: ct.plan_ticket(facts(bead=ticket(status="closed")), rec.effects()))
        error = self.refused("ticket_linked", lambda: ct.plan_ticket(
            facts(bead=ticket(labels=["nogg:change:board-filters"])), rec.effects()))
        self.assertEqual(error.document()["change"], "board-filters")
        self.refused("unknown_ticket", lambda: ct.plan_ticket(ct.PlanFacts(ticket="SPEC-ab12", bead=None), rec.effects()))
        self.refused("unknown_ticket", lambda: ct.plan_ticket(facts(bead=ticket(identifier="SPEC-cd34")), rec.effects()))
        self.assertEqual(rec.calls, [])

    def test_a_held_planning_lock_is_reported(self):
        rec = Recorder()
        error = self.refused("planning_lock_held", lambda: ct.plan_ticket(
            facts(planning_lock={"held": True, "session": "sf-planning-other"}), rec.effects()))
        self.assertEqual(error.document()["owner"], "sf-planning-other")
        self.assertIn("sf-planning-other", error.message)
        self.assertEqual(rec.calls, [])

    def test_a_second_press_starts_no_second_planner(self):
        running = {"name": "sf-planning-ticket-spec-ab12-tmux", "role": "planning", "planning_id": "ticket-spec-ab12",
                   "state": "running", "started_at": "2026-12-11T09:00:00Z"}
        rec = Recorder()
        # The running planner is the answer even while it holds the planning lock itself.
        data = ct.plan_ticket(facts(records=[running], planning_lock={"held": True, "session": running["name"]}),
                              rec.effects())
        self.assertEqual(rec.calls, [])
        self.assertEqual(data["outcome"], "running")
        self.assertEqual(data["session"], running["name"])
        self.assertEqual(data["launched"], [])

    def test_a_retry_counts_the_earlier_planners(self):
        ended = [{"name": "p1", "role": "planning", "planning_id": "ticket-spec-ab12", "state": "stopped",
                  "started_at": "2026-12-10T09:00:00Z"},
                 {"name": "p2", "role": "planning", "planning_id": "ticket-spec-ab12-r2", "state": "failed",
                  "started_at": "2026-12-10T10:00:00Z"},
                 # Another ticket's planner and a Lead do not count.
                 {"name": "x", "role": "planning", "planning_id": "ticket-spec-cd34", "state": "stopped"},
                 {"name": "y", "role": "lead", "bead_id": "SPEC-ab12", "planning_id": "ticket-spec-ab12", "state": "stopped"}]
        rec = Recorder()
        data = ct.plan_ticket(facts(records=ended[:1]), rec.effects())
        self.assertEqual(data["planning_id"], "ticket-spec-ab12-r2")
        rec = Recorder()
        data = ct.plan_ticket(facts(records=ended), rec.effects())
        self.assertEqual(data["planning_id"], "ticket-spec-ab12-r3")
        self.assertIn("ticket-spec-ab12-r3", rec.calls[0][1])

    def test_a_usage_denial_records_nothing(self):
        rec = Recorder(code=75, output="usage gate denied claude launch: 5h window at 97%, resets 2026-12-11T12:00:00Z\n")
        error = self.refused("usage_denied", lambda: ct.plan_ticket(facts(), rec.effects()))
        self.assertEqual(rec.kinds(), ["launch"])
        self.assertEqual(error.document()["reset"], "2026-12-11T12:00:00Z")
        rec = Recorder(code=75, output="usage gate denied claude launch\n")
        self.assertNotIn("reset", self.refused("usage_denied", lambda: ct.plan_ticket(facts(), rec.effects())).document())

    def test_a_failed_launch_records_nothing(self):
        for code, output in ((1, "launch refused: tmux is missing token=abc\n"), (0, "something unexpected\n")):
            rec = Recorder(code=code, output=output)
            error = self.refused("launch_failed", lambda: ct.plan_ticket(
                facts(), rec.effects(), redact=lambda s: s.replace("token=abc", "token=<redacted>")))
            self.assertEqual(rec.kinds(), ["launch"])
            self.assertNotIn("token=abc", error.message)

    def test_a_lost_kickoff_is_reported_and_noted(self):
        rec = Recorder(kicked=False)
        data = ct.plan_ticket(facts(), rec.effects())
        self.assertEqual(data["kickoff"], "failed")
        self.assertIn("nogg session kickoff", rec.calls[-1][1])


class Description(unittest.TestCase):
    def test_a_title_with_symbols(self):
        self.assertEqual(ct.kebab_description("Fix: the board's *filters* (P1) — über!"), "fix-the-board-s-filters-p1-uber")

    def test_a_title_without_letters(self):
        for title in ("1234 !!", "", None, "—", "日本語"):
            self.assertEqual(ct.kebab_description(title), "ticket", title)

    def test_at_most_forty_characters_on_a_word_boundary(self):
        long = ct.kebab_description("Make the roadmap page show archived changes with their archive dates")
        self.assertLessEqual(len(long), 40)
        self.assertEqual(long, "make-the-roadmap-page-show-archived")
        self.assertEqual(ct.kebab_description("x" * 60), "x" * 40)

    def test_every_description_is_kebab_case(self):
        import re
        for title in ("A", "a--b", "-lead", "trail-", "UPPER lower 9"):
            self.assertRegex(ct.kebab_description(title), re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$"))

    def test_the_planning_id_is_kebab_case(self):
        self.assertEqual(ct.planning_id_for("SPEC-ab12", 0), "ticket-spec-ab12")
        self.assertEqual(ct.planning_id_for("SPEC-ab12.3", 0), "ticket-spec-ab12-3")
        self.assertEqual(ct.planning_id_for("SPEC-ab12", 1), "ticket-spec-ab12-r2")


class LinkTicket(unittest.TestCase):
    def run_link(self, bead=None, change="board-filters", exists=("board-filters",), via="planner",
                 session="sf-planning-ticket-spec-ab12-tmux"):
        calls = []
        effects = ct.LinkEffects(labels=lambda remove, add: calls.append(("labels", remove, add)),
                                 note=lambda text: calls.append(("note", text)))
        lf = ct.LinkFacts(ticket="SPEC-ab12", change=change, bead=ticket() if bead is None else bead, via=via,
                          session=session, change_exists=lambda name: name in exists)
        return ct.link_ticket(lf, effects), calls

    def test_the_tickets_planner_links_its_change(self):
        # The gate lets the ticket's own planner through, then the link is written.
        record = {"role": "planning", "planning_id": "ticket-spec-ab12", "name": "sf-planning-ticket-spec-ab12-tmux"}
        self.assertEqual(grants.check_gate("link", "session", ticket="SPEC-ab12", record=record), "planner")
        data, calls = self.run_link()
        self.assertEqual(calls[0], ("labels", [], "nogg:change:board-filters"))
        self.assertEqual(calls[1], ("note", "linked to change board-filters by planner sf-planning-ticket-spec-ab12-tmux"))
        self.assertEqual(data, {"ticket": "SPEC-ab12", "change": "board-filters", "changed": True, "replaced": []})

    def test_another_planner_cannot_link(self):
        record = {"role": "planning", "planning_id": "ticket-spec-cd34", "name": "other"}
        with self.assertRaises(grants.GateRefused) as caught:
            grants.check_gate("link", "session", ticket="SPEC-ab12", record=record)
        self.assertEqual(caught.exception.code, "not_allowed")

    def test_a_lead_cannot_link(self):
        record = {"role": "lead", "bead_id": "SPEC-ab12", "planning_id": "ticket-spec-ab12", "name": "lead"}
        with self.assertRaises(grants.GateRefused) as caught:
            grants.check_gate("link", "session", ticket="SPEC-ab12", record=record)
        self.assertEqual(caught.exception.code, "not_allowed")

    def test_an_earlier_link_is_replaced(self):
        bead = ticket(labels=["nogg:change:old-plan", "area:board", "nogg:change:older"])
        data, calls = self.run_link(bead=bead, via="operator")
        self.assertEqual(calls[0], ("labels", ["nogg:change:old-plan", "nogg:change:older"], "nogg:change:board-filters"))
        self.assertEqual(calls[1], ("note", "linked to change board-filters by the operator"))
        self.assertEqual(data["replaced"], ["old-plan", "older"])

    def test_the_same_link_again_changes_nothing(self):
        data, calls = self.run_link(bead=ticket(labels=["nogg:change:board-filters"]))
        self.assertEqual(calls, [])
        self.assertFalse(data["changed"])

    def test_a_change_name_is_kebab_case_with_a_directory(self):
        for change in ("Board", "../x", "a_b", "", None, "a" * 121):
            with self.assertRaises(ct.Refused) as caught:
                self.run_link(change=change, exists=(change,))
            self.assertEqual(caught.exception.code, "unknown_change", change)
        with self.assertRaises(ct.Refused) as caught:
            self.run_link(change="not-there")
        self.assertEqual(caught.exception.code, "unknown_change")

    def test_an_execution_bead_or_closed_ticket_is_not_linked(self):
        for bead, code in ((ticket(labels=["openspec:task:TASK-X-001"]), "not_a_ticket"),
                           (ticket(status="closed"), "ticket_closed")):
            with self.assertRaises(ct.Refused) as caught:
                self.run_link(bead=bead)
            self.assertEqual(caught.exception.code, code)


if __name__ == "__main__":
    unittest.main(verbosity=0)
