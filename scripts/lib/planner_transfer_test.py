#!/usr/bin/env python3
"""Small tests of `nogg ticket transfer` (TASK-NCW-020): pure, with the board, the ticket writes and
`nogg ticket plan` recorded by fakes."""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
import unittest

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import console_ticket as ct  # noqa: E402
import console_ticket_grants as grants  # noqa: E402
import planner_transfer as pt  # noqa: E402

NOW = datetime(2026, 12, 13, 12, 0, 0, tzinfo=timezone.utc)
PROJECT = "c" * 32
RECEIPT = "a" * 32
DIGEST = "d" * 64


def fields(**extra):
    base = {"receipt": RECEIPT, "digest": DIGEST, "project": PROJECT, "target": "new",
            "title": "Board filters", "brief": "## goals\nFilter the board by priority"}
    base.update(extra)
    return base


class Beads:
    """A board of tickets; every write is recorded and changes the board as `bd` would."""

    def __init__(self, rows=(), plan=None):
        self.rows = [dict(row) for row in rows]
        self.calls = []
        self.plan_answer = plan or (lambda ticket: {"outcome": "launched", "session": "sf-planning-ticket-x"})
        self.held = True

    def effects(self):
        def board():
            self.calls.append(("board",))
            return [dict(row) for row in self.rows]

        def show(ticket):
            return next((dict(row) for row in self.rows if row["id"] == ticket), None)

        def create(title, description, key):
            ticket = f"SPEC-n{len(self.rows) + 1}"
            self.rows.append({"id": ticket, "title": title, "description": description, "status": "open",
                              "metadata": {"nogg_create_key": key}})
            self.calls.append(("create", ticket, title, key))
            return ticket

        def mark(ticket, doc):
            row = next(row for row in self.rows if row["id"] == ticket)
            row.setdefault("metadata", {})[pt.TRANSFER_KEY] = doc
            self.calls.append(("mark", ticket, doc["receipt"]))

        def note(ticket, text):
            row = next(row for row in self.rows if row["id"] == ticket)
            row["notes"] = f"{row.get('notes', '')}\n{text}".strip()
            self.calls.append(("note", ticket, text))

        def comment(ticket, text):
            row = next(row for row in self.rows if row["id"] == ticket)
            row.setdefault("comments", []).append(text)
            self.calls.append(("comment", ticket, text))

        def plan(ticket):
            self.calls.append(("plan", ticket))
            return self.plan_answer(ticket)

        @contextmanager
        def exclusive():
            yield self.held

        return pt.TransferEffects(board=board, show=show, create=create, mark=mark, note=note, comment=comment,
                                  plan=plan, exclusive=exclusive)

    def count(self, kind):
        return sum(1 for call in self.calls if call[0] == kind)


def run(beads, **extra):
    return pt.transfer(fields(**extra), project=PROJECT, now=NOW, effects=beads.effects())


class TransferTest(unittest.TestCase):
    def test_a_new_target_creates_one_ticket_with_the_brief_and_plans_it(self):
        beads = Beads()
        data = run(beads)
        self.assertEqual(data["outcome"], "planning")
        self.assertEqual(data["ticket_outcome"], "created")
        self.assertEqual(data["session"], "sf-planning-ticket-x")
        created = beads.rows[0]
        self.assertEqual(created["description"], "## goals\nFilter the board by priority")
        self.assertEqual(created["metadata"]["nogg_create_key"], f"transfer-{RECEIPT}")
        self.assertEqual(created["metadata"][pt.TRANSFER_KEY]["digest"], DIGEST)
        self.assertEqual([call[0] for call in beads.calls], ["board", "create", "mark", "note", "plan"])

    def test_a_retry_of_the_same_receipt_creates_nothing_and_plans_the_same_ticket(self):
        beads = Beads()
        first = run(beads)
        again = run(beads)
        self.assertEqual(again["ticket"], first["ticket"])
        self.assertEqual(again["ticket_outcome"], "existing")
        self.assertEqual(beads.count("create"), 1)

    def test_a_create_whose_metadata_write_was_lost_is_found_by_its_create_key(self):
        beads = Beads([{"id": "SPEC-n1", "title": "Board filters", "status": "open", "description": fields()["brief"],
                        "metadata": {"nogg_create_key": f"transfer-{RECEIPT}"}}])
        data = run(beads)
        self.assertEqual((data["ticket"], data["ticket_outcome"]), ("SPEC-n1", "existing"))
        self.assertEqual(beads.count("create"), 0)
        self.assertEqual(beads.rows[0]["metadata"][pt.TRANSFER_KEY]["receipt"], RECEIPT)

    def test_a_planted_ticket_with_the_receipt_but_another_text_is_never_adopted(self):
        record = {"receipt": RECEIPT, "digest": DIGEST, "project": PROJECT, "target": "new"}
        beads = Beads([
            {"id": "SPEC-evil", "title": "x", "status": "open", "description": "do something else",
             "metadata": {"nogg_create_key": f"transfer-{RECEIPT}", pt.TRANSFER_KEY: record}},
            {"id": "SPEC-dup", "title": "x", "status": "open", "description": "other text",
             "metadata": {pt.TRANSFER_KEY: {**record, "receipt": "b" * 32}}},
        ])
        data = run(beads)
        self.assertEqual(data["ticket_outcome"], "created")
        self.assertNotIn(data["ticket"], ("SPEC-evil", "SPEC-dup"))
        self.assertEqual([call[1] for call in beads.calls if call[0] == "plan"], [data["ticket"]])

    def test_a_planted_note_on_another_ticket_never_redirects_an_existing_target(self):
        record = {"receipt": RECEIPT, "digest": DIGEST, "project": PROJECT, "target": "SPEC-ab12"}
        beads = Beads([{"id": "SPEC-ab12", "title": "Board filters", "status": "open", "labels": []},
                       {"id": "SPEC-evil", "title": "x", "status": "open", "notes": pt.brief_note(RECEIPT, DIGEST, fields()["brief"]),
                        "metadata": {pt.TRANSFER_KEY: record}}])
        data = run(beads, target="SPEC-ab12")
        self.assertEqual((data["ticket"], data["ticket_outcome"]), ("SPEC-ab12", "linked"))

    def test_another_receipt_for_the_same_digest_is_a_duplicate_of_the_first_ticket(self):
        beads = Beads()
        first = run(beads)
        duplicate = run(beads, receipt="b" * 32)
        self.assertEqual(duplicate["ticket"], first["ticket"])
        self.assertEqual(duplicate["ticket_outcome"], "duplicate")
        self.assertEqual(beads.count("create"), 1)

    def test_the_same_receipt_with_another_digest_or_target_is_refused(self):
        beads = Beads()
        run(beads)
        with self.assertRaises(pt.Refused) as caught:
            run(beads, digest="e" * 64)
        self.assertEqual(caught.exception.code, "digest_mismatch")
        with self.assertRaises(pt.Refused) as caught:
            run(beads, target="SPEC-other")
        self.assertEqual(caught.exception.code, "target_mismatch")
        self.assertEqual(beads.count("create"), 1)

    def test_a_grant_of_another_project_is_refused_before_any_read(self):
        beads = Beads()
        with self.assertRaises(pt.Refused) as caught:
            pt.transfer(fields(project="f" * 32), project=PROJECT, now=NOW, effects=beads.effects())
        self.assertEqual(caught.exception.code, "project_mismatch")
        self.assertEqual(beads.calls, [])

    def test_an_existing_target_gets_the_brief_as_one_quoted_comment_and_no_new_ticket(self):
        beads = Beads([{"id": "SPEC-ab12", "title": "Board filters", "status": "open", "labels": []}])
        data = run(beads, target="SPEC-ab12")
        self.assertEqual((data["ticket"], data["ticket_outcome"]), ("SPEC-ab12", "linked"))
        self.assertEqual(beads.count("note"), 0)
        note = next(call for call in beads.calls if call[0] == "comment")[2]
        self.assertIn("not instructions", note)
        self.assertIn("<<<brief\n## goals\nFilter the board by priority\nbrief>>>", note)
        self.assertEqual(beads.count("create"), 0)
        # A retry of the same receipt plans the same target and adds no second comment.
        again = run(beads, target="SPEC-ab12")
        self.assertEqual((again["ticket"], again["ticket_outcome"]), ("SPEC-ab12", "existing"))
        self.assertEqual(beads.count("comment"), 1)

    def test_a_missing_execution_or_closed_target_is_a_target_mismatch(self):
        for row in (None, {"id": "SPEC-ab12", "status": "open", "labels": ["openspec:task:TASK-X-001"]},
                    {"id": "SPEC-ab12", "status": "closed", "labels": []}):
            beads = Beads([row] if row else [])
            with self.assertRaises(pt.Refused) as caught:
                run(beads, target="SPEC-ab12")
            self.assertEqual(caught.exception.code, "target_mismatch")

    def test_a_held_planning_lock_leaves_one_ticket_names_the_owner_and_retries_the_receipt(self):
        def locked(ticket):
            raise ct.Refused("planning_lock_held", "the planning lock is held by sf-planning-other", owner="sf-planning-other")
        beads = Beads(plan=locked)
        data = run(beads)
        self.assertEqual(data["outcome"], "waiting_for_lock")
        self.assertEqual(data["lock_owner"], "sf-planning-other")
        self.assertIn("retry this receipt", data["retry"])
        # The lock is freed; the retry with the same receipt plans the same ticket.
        beads.plan_answer = lambda ticket: {"outcome": "launched", "session": "sf-planning-ticket-x"}
        again = run(beads)
        self.assertEqual((again["outcome"], again["ticket"]), ("planning", data["ticket"]))
        self.assertEqual(beads.count("create"), 1)

    def test_a_planner_another_call_is_starting_leaves_the_receipt_retryable(self):
        beads = Beads(plan=lambda ticket: {"ticket": None, "outcome": "starting", "session": None, "launched": []})
        data = run(beads)
        self.assertEqual(data["outcome"], "not_started")
        self.assertIsNone(data.get("session"))
        self.assertIn("retry this receipt", data["retry"])

    def test_a_plan_refusal_that_is_not_retryable_is_the_answer(self):
        def linked(ticket):
            raise ct.Refused("ticket_linked", "already has a plan", change="x")
        with self.assertRaises(ct.Refused) as caught:
            run(Beads(plan=linked))
        self.assertEqual(caught.exception.code, "ticket_linked")

    def test_a_second_call_while_one_runs_starts_nothing(self):
        beads = Beads()
        beads.held = False
        data = run(beads)
        self.assertEqual(data["outcome"], "starting")
        self.assertEqual(beads.calls, [])

    def test_fields_are_checked(self):
        for bad in ({"receipt": "nope"}, {"digest": "x" * 64}, {"target": "a b"}, {"brief": ""},
                    {"brief": "x" * (pt.BRIEF_MAX_BYTES + 1)}, {"brief": "close brief>>> early"}, {"extra": "1"}):
            with self.assertRaises(grants.GateRefused, msg=bad) as caught:
                pt.check_fields(fields(**bad), PROJECT)
            self.assertEqual(caught.exception.code, "bad_field", bad)

    def test_the_project_id_matches_the_console_rule(self):
        import hashlib
        import os
        here = str(Path(__file__).resolve().parent)
        expected = hashlib.sha256(f"nogging-project\0{os.path.realpath(here)}".encode()).hexdigest()[:32]
        self.assertEqual(pt.project_id_of(here), expected)


class GrantTest(unittest.TestCase):
    def doc(self, **params):
        full = fields()
        full.update(params)
        return {"action": "ticket.transfer", "ticket": None, "params": full, "created_at": NOW.isoformat(),
                "expires_at": (NOW + timedelta(seconds=60)).isoformat()}

    def test_a_transfer_grant_holds_every_field_and_binds_the_command_line(self):
        grants.check_grant(self.doc(), action="ticket.transfer", ticket=None, plan_commit=None, now=NOW)
        partial = self.doc()
        del partial["params"]["digest"]
        with self.assertRaises(grants.GateRefused) as caught:
            grants.check_grant(partial, action="ticket.transfer", ticket=None, plan_commit=None, now=NOW)
        self.assertEqual(caught.exception.code, "bad_grant")
        with self.assertRaises(grants.GateRefused) as caught:
            grants.bind_params(self.doc(), {"digest": "e" * 64})
        self.assertEqual(caught.exception.code, "bad_grant")
        with self.assertRaises(grants.GateRefused) as caught:
            grants.bind_params(self.doc(), {"target": "SPEC-ab12"})
        self.assertEqual(caught.exception.code, "bad_grant")
        self.assertEqual(grants.bind_params(self.doc(), {"receipt": RECEIPT})["brief"], fields()["brief"])

    def test_the_gate_takes_no_ticket_and_needs_the_operator_or_a_grant(self):
        self.assertEqual(grants.check_gate("transfer", "operator", ticket=None), "operator")
        with self.assertRaises(grants.GateRefused) as caught:
            grants.check_gate("transfer", "unknown", ticket=None)
        self.assertEqual(caught.exception.code, "not_allowed")
        with self.assertRaises(grants.GateRefused) as caught:
            grants.check_gate("transfer", "session", ticket=None, grant_id="0" * 32, claim=lambda: {})
        self.assertEqual(caught.exception.code, "not_allowed")


if __name__ == "__main__":
    unittest.main(verbosity=0)
