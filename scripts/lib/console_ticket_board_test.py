"""Tests for `nogg ticket create` (console-board-actions TASK-BRD-001).

Small: the fields, the key, the clock and a fake `bd` that records every argument vector
are passed in; nothing outside a temporary directory is touched.
"""
import os
import stat
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import console_ticket_board as board  # noqa: E402
import console_ticket_grants as grants  # noqa: E402

NOW = datetime(2026, 12, 11, 9, 30, tzinfo=timezone.utc)
KEY = "0b5c8f4e-1a2b-4c3d-8e9f-0123456789ab"


class FakeBd:
    """Records each argument vector; `bd create` answers a new id, and the body file it is
    handed is inspected while it exists (its mode and its bytes)."""

    def __init__(self, rows=None, fail_note=False):
        self.rows = rows or []
        self.calls = []
        self.bodies = []
        self.fail_note = fail_note

    def read(self, argv):
        self.calls.append(("read", list(argv)))
        return self.rows

    def write(self, argv):
        self.calls.append(("write", list(argv)))
        if argv[0] == "create":
            if "--body-file" in argv:
                path = argv[argv.index("--body-file") + 1]
                self.bodies.append((stat.S_IMODE(os.stat(path).st_mode), Path(path).read_text(encoding="utf-8"), path))
            return "SPEC-new1\n"
        if self.fail_note:
            raise board.Refused("beads_unavailable", "Beads did not answer")
        return ""

    def writes(self):
        return [argv for kind, argv in self.calls if kind == "write"]


def create(fields, bd, *, key=KEY, via="grant"):
    return board.create_ticket(fields, key=key, via=via, now=NOW, read=bd.read, write=bd.write)


class CreateTest(unittest.TestCase):
    def test_a_ticket_is_created_from_the_console(self):
        bd = FakeBd()
        data = create({"title": "Dark mode for the Board", "description": "Both themes.\n\tPlease.",
                       "type": "feature", "priority": 1}, bd)
        self.assertEqual(data, {"outcome": "created", "ticket": "SPEC-new1", "note": "done"})
        made, note = bd.writes()
        body = made[made.index("--body-file") + 1]
        self.assertEqual(made, ["create", "--title=Dark mode for the Board", "--type", "feature", "--priority", "1",
                                "--body-file", body, "--metadata", '{"nogg_create_key":"' + KEY + '"}',
                                "--actor", "nogg-console", "--silent"])
        self.assertNotIn("--labels", made)
        self.assertEqual(bd.bodies[0][:2], (0o600, "Both themes.\n\tPlease."))
        self.assertFalse(os.path.exists(bd.bodies[0][2]), "the body file is deleted afterwards")
        self.assertEqual(note, ["update", "SPEC-new1", "--append-notes",
                                "created from the Console at 2026-12-11T09:30:00Z", "--actor", "nogg-console"])

    def test_the_operator_is_its_own_actor(self):
        bd = FakeBd()
        create({"title": "A chore"}, bd, via="operator")
        made, note = bd.writes()
        self.assertEqual(made[made.index("--actor") + 1], "nogg-operator")
        self.assertNotIn("--body-file", made)
        self.assertIn("created by the operator at 2026-12-11T09:30:00Z", note)
        self.assertEqual((made[3], made[5]), ("task", "2"), "type and priority default to task and 2")

    def test_a_repeated_create_key_returns_the_same_ticket(self):
        bd = FakeBd(rows=[{"id": "SPEC-old1", "metadata": {"nogg_create_key": "other-key-1"}},
                          {"id": "SPEC-old2", "metadata": '{"nogg_create_key": "' + KEY + '"}'}])
        self.assertEqual(create({"title": "Again"}, bd), {"outcome": "existing", "ticket": "SPEC-old2"})
        self.assertEqual(bd.writes(), [])
        self.assertEqual(bd.calls, [("read", ["list", "--status", "all", "--limit", "0"])])

    def test_text_stays_data(self):
        bd = FakeBd()
        title = "--help $(touch /tmp/x) `id`; rm -rf ~"
        create({"title": title}, bd)
        made = bd.writes()[0]
        self.assertIn(f"--title={title}", made)
        self.assertEqual(sum(title in arg for arg in made), 1)

    def test_a_beads_failure_sends_a_fixed_message(self):
        leak = SimpleNamespace(returncode=1, stdout="", stderr="error: title 'Secret plan' at /home/someone/x: denied")
        with self.assertRaises(board.Refused) as caught:
            board.checked_write(lambda argv: leak, ["create", "--title=Secret plan"])
        self.assertEqual(caught.exception.document(), {"code": "beads_unavailable", "message": "Beads refused the write"})

        def timeout(argv):
            raise board.subprocess.TimeoutExpired(argv, 60)
        with self.assertRaises(board.Refused) as caught:
            board.checked_write(timeout, ["create"])
        self.assertEqual(caught.exception.message, "Beads did not answer")
        ok = SimpleNamespace(returncode=0, stdout="SPEC-1\n", stderr="")
        self.assertEqual(board.checked_write(lambda argv: ok, ["create"]), "SPEC-1\n")

    def test_a_failed_note_keeps_the_created_ticket(self):
        bd = FakeBd(fail_note=True)
        self.assertEqual(create({"title": "x"}, bd)["note"], "failed")


class FieldLimitTest(unittest.TestCase):
    def refused(self, fields, field):
        bd = FakeBd()
        with self.assertRaises(board.Refused) as caught:
            create(fields, bd)
        self.assertEqual((caught.exception.code, caught.exception.extra), ("bad_field", {"field": field}))
        self.assertEqual(bd.writes(), [], "nothing is written")

    def test_a_multi_line_title_is_refused(self):
        self.refused({"title": "first\nsecond"}, "title")
        self.refused({"title": "first\u2028second"}, "title")

    def test_title_limits(self):
        self.refused({"title": "   "}, "title")
        self.refused({"title": "x" * 201}, "title")
        self.refused({"title": "bell\x07"}, "title")
        self.refused({"title": "\ud800x"}, "title")
        for invisible in ("\u202e", "\u2066", "\u200b", "\u200d", "\ufeff"):
            self.refused({"title": f"safe{invisible}name"}, "title")
            self.refused({"title": "t", "description": f"text{invisible}more"}, "description")
        self.refused({}, "title")
        self.assertEqual(board.check_title("  " + "x" * 200 + " "), "x" * 200)

    def test_description_limits(self):
        self.refused({"title": "t", "description": "x" * (8 * 1024 + 1)}, "description")
        self.refused({"title": "t", "description": "é" * 4097}, "description")
        self.refused({"title": "t", "description": "carriage\rreturn"}, "description")
        self.refused({"title": "t", "description": "esc\x1b[31m"}, "description")
        self.assertEqual(board.check_description("x" * 8192), "x" * 8192)

    def test_type_and_priority_limits(self):
        self.refused({"title": "t", "type": "story"}, "type")
        for bad in (5, -1, 1.0, True, "high", "12"):
            self.refused({"title": "t", "priority": bad}, "priority")
        self.assertEqual(board.check_priority("3"), 3)

    def test_an_unknown_field_is_refused(self):
        self.refused({"title": "t", "labels": "openspec:change:x"}, "labels")

    def test_a_malformed_key_is_refused(self):
        with self.assertRaises(board.Refused) as caught:
            create({"title": "t"}, FakeBd(), key="--x")
        self.assertEqual(caught.exception.code, "usage")


class CommandLineTest(unittest.TestCase):
    def test_flags_and_description_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "d.md"
            path.write_text("Body\n", encoding="utf-8")
            args = SimpleNamespace(title="T", type="bug", priority="0", description_file=str(path))
            self.assertEqual(board.command_line_fields(args),
                             {"title": "T", "type": "bug", "priority": "0", "description": "Body\n"})
            path.write_bytes(b"\xff\xfe")
            with self.assertRaises(board.Refused):
                board.command_line_fields(args)

    def test_a_description_file_is_read_bounded_and_regular(self):
        with tempfile.TemporaryDirectory() as tmp:
            args = SimpleNamespace(title=None, type=None, priority=None, description_file=tmp)
            with self.assertRaises(board.Refused) as caught:
                board.command_line_fields(args)
            self.assertEqual(caught.exception.extra, {"field": "description"})
            big = Path(tmp) / "big.md"
            big.write_bytes(b"x" * (8 * 1024 + 1))
            with self.assertRaises(board.Refused):
                board.command_line_fields(SimpleNamespace(description_file=str(big)))

    def test_the_create_key_comes_from_the_grant(self):
        make = lambda: "operator-fresh-key"
        params = {"title": "T", "key": KEY}
        self.assertEqual(board.resolve_key({"params": params}, params, None, make), KEY)
        self.assertNotIn("key", params, "the key is not a ticket field")
        for grant_params, given in (({"title": "T"}, None), ({"title": "T", "key": "--x"}, None),
                                    ({"title": "T", "key": KEY}, "other-key-123")):
            with self.assertRaises(grants.GateRefused) as caught:
                board.resolve_key({"params": grant_params}, dict(grant_params), given, make)
            self.assertEqual(caught.exception.code, "bad_grant")
        self.assertEqual(board.resolve_key(None, {}, "my-own-key-1", make), "my-own-key-1")
        self.assertEqual(board.resolve_key(None, {}, None, make), "operator-fresh-key")


def ticket(identifier, status="open", rank=None, priority=2, labels=(), **extra):
    row = {"id": identifier, "status": status, "priority": priority, "labels": list(labels), **extra}
    if rank is not None:
        row["metadata"] = {"nogg_rank": rank}
    return row


class MoveBd:
    """Records each write; the private files a write names are read while they exist."""

    def __init__(self):
        self.calls = []
        self.files = {}

    def write(self, argv):
        self.calls.append(list(argv))
        for flag in ("--reason-file", "--file"):
            if flag in argv:
                path = argv[argv.index(flag) + 1]
                self.files[flag] = (stat.S_IMODE(os.stat(path).st_mode), Path(path).read_text(encoding="utf-8"))
        return ""


def move(fields, bead, stage="none", via="grant"):
    bd = MoveBd()
    answer = board.move_ticket(bead["id"], fields, bead=bead, stage=stage, via=via, now=NOW, write=bd.write)
    return answer, bd


class MoveTest(unittest.TestCase):
    def refused(self, code, fields, bead, stage="none"):
        bd = MoveBd()
        with self.assertRaises(grants.GateRefused) as caught:
            board.move_ticket(bead["id"], fields, bead=bead, stage=stage, via="grant", now=NOW, write=bd.write)
        self.assertEqual(caught.exception.code, code)
        self.assertEqual(bd.calls, [], "a refused move writes nothing")
        return caught.exception

    def test_every_row_of_the_transition_table(self):
        allowed = {("open", "deferred"): ("none", "planner-ended", "plan-review", "review"),
                   ("deferred", "open"): ("none", "planning", "planner-ended", "plan-review", "in-work", "review"),
                   ("open", "closed"): ("none", "planner-ended"), ("deferred", "closed"): ("none", "planner-ended"),
                   ("closed", "open"): ("done",)}
        stages = ("none", "planning", "planner-ended", "plan-review", "in-work", "review", "done")
        for source in ("open", "in_progress", "blocked", "deferred", "closed"):
            for target in board.MOVE_TARGETS:
                if source == target:
                    continue
                # A closed ticket is always at stage `done`, and only a closed one is.
                for stage in [s for s in stages if (s == "done") == (source == "closed")]:
                    fields = {"to": target, **({"reason": "not needed"} if target == "closed" else {})}
                    with self.subTest(source=source, target=target, stage=stage):
                        if stage in allowed.get((source, target), ()):
                            answer, bd = move(fields, ticket("SPEC-ab12", status=source), stage=stage)
                            self.assertEqual((answer["from"], answer["to"]), (source, target))
                        else:
                            self.refused("transition_not_allowed", fields, ticket("SPEC-ab12", status=source), stage)

    def test_a_ticket_is_set_aside_for_later(self):
        answer, bd = move({"to": "deferred"}, ticket("SPEC-ab12"))
        self.assertEqual(answer, {"outcome": "moved", "ticket": "SPEC-ab12", "from": "open", "to": "deferred", "note": "done"})
        self.assertEqual(bd.calls, [["update", "SPEC-ab12", "--status", "deferred", "--append-notes",
                                     "set aside for later from the Console at 2026-12-11T09:30:00Z",
                                     "--actor", "nogg-console"]])

    def test_back_to_open_and_reopen(self):
        answer, bd = move({"to": "open"}, ticket("SPEC-ab12", status="deferred"), stage="in-work", via="operator")
        self.assertEqual(bd.calls[0][:4], ["update", "SPEC-ab12", "--status", "open"])
        self.assertEqual(bd.calls[0][-2:], ["--actor", "nogg-operator"])
        answer, bd = move({"to": "open"}, ticket("SPEC-ab12", status="closed"), stage="done")
        self.assertEqual([call[0] for call in bd.calls], ["reopen", "update"])

    def test_a_ticket_in_work_cannot_be_moved(self):
        self.refused("transition_not_allowed", {"to": "deferred"}, ticket("SPEC-ab12"), stage="in-work")

    def test_a_leads_bead_cannot_be_moved(self):
        lead = ticket("SPEC-e001", labels=["openspec:change:x", "openspec:task:TASK-X-001"])
        self.refused("not_a_ticket", {"to": "deferred"}, lead)
        with self.assertRaises(grants.GateRefused) as caught:
            board.move_ticket("SPEC-zz99", {"to": "deferred"}, bead=None, stage=None, via="grant", now=NOW, write=MoveBd().write)
        self.assertEqual(caught.exception.code, "unknown_ticket")

    def test_dropping_needs_a_reason(self):
        for reason in (None, "", "  \n", "x" * 1025, "bad\x07bell", "hidden\u202e"):
            error = self.refused("bad_field", {"to": "closed", **({"reason": reason} if reason is not None else {})},
                                 ticket("SPEC-ab12"))
            self.assertEqual(error.extra, {"field": "reason"})

    def test_a_drop_writes_its_reason_only_through_private_files(self):
        answer, bd = move({"to": "closed", "reason": "Not needed after all.\nSee the roadmap."}, ticket("SPEC-ab12"))
        self.assertEqual([call[0] for call in bd.calls], ["close", "note"])
        self.assertEqual(bd.files["--reason-file"], (0o600, "Not needed after all.\nSee the roadmap."))
        self.assertEqual(bd.files["--file"][0], 0o600)
        self.assertTrue(bd.files["--file"][1].startswith("dropped from the Console at 2026-12-11T09:30:00Z; reason: Not needed"))
        self.assertFalse(any("Not needed" in arg for call in bd.calls for arg in call), "the reason is in no argument")
        self.assertFalse(any(os.path.exists(arg) for call in bd.calls for arg in call if arg.startswith("/")))

    def test_only_a_drop_takes_a_reason(self):
        self.refused("bad_field", {"to": "deferred", "reason": "why"}, ticket("SPEC-ab12"))
        self.refused("bad_field", {"to": "deferred", "colour": "red"}, ticket("SPEC-ab12"))
        self.refused("bad_field", {"to": "in_progress"}, ticket("SPEC-ab12"))

    def test_an_accepted_ticket_is_not_reopened(self):
        accepted = ticket("SPEC-ab12", status="closed", metadata={"nogg_review": '{"verdict": "accepted", "round": 1}'})
        self.refused("transition_not_allowed", {"to": "open"}, accepted, stage="done")
        linked = ticket("SPEC-ab12", status="closed", labels=["nogg:change:board-filters"])
        self.refused("transition_not_allowed", {"to": "open"}, linked, stage="done")

    def test_a_ticket_that_changes_column_arrives_unranked(self):
        answer, bd = move({"to": "deferred"}, ticket("SPEC-ab12", rank=512))
        self.assertEqual(bd.calls[0][:6], ["update", "SPEC-ab12", "--status", "deferred", "--unset-metadata", "nogg_rank"])
        answer, bd = move({"to": "open"}, ticket("SPEC-ab12", status="closed", rank=512), stage="done")
        self.assertEqual(bd.calls[1][:4], ["update", "SPEC-ab12", "--unset-metadata", "nogg_rank"])
        answer, bd = move({"to": "open"}, ticket("SPEC-ab12", status="deferred"))
        self.assertNotIn("--unset-metadata", bd.calls[0], "an unranked ticket unsets nothing")

    def test_a_reopen_whose_rank_is_not_cleared_fails(self):
        def write(argv):
            if argv[0] == "update":
                raise board.Refused("beads_unavailable", "Beads refused the write")
            return ""
        with self.assertRaises(grants.GateRefused) as caught:
            board.move_ticket("SPEC-ab12", {"to": "open"}, bead=ticket("SPEC-ab12", status="closed", rank=512),
                              stage="done", via="grant", now=NOW, write=write)
        self.assertEqual(caught.exception.code, "beads_unavailable")
        answer = board.move_ticket("SPEC-ab12", {"to": "open"}, bead=ticket("SPEC-ab12", status="closed"),
                                   stage="done", via="grant", now=NOW, write=write)
        self.assertEqual(answer["note"], "failed", "without a rank, only the note is lost")

    def test_moving_to_the_same_column_changes_nothing(self):
        self.refused("unchanged", {"to": "deferred"}, ticket("SPEC-ab12", status="deferred"))

    def test_a_move_grant_cannot_drop_a_ticket(self):
        doc = {"action": "ticket.move", "ticket": "SPEC-ab12", "params": {"to": "deferred"}}
        with self.assertRaises(grants.GateRefused) as caught:
            grants.bind_params(doc, {"to": "closed"})
        self.assertEqual(caught.exception.code, "bad_grant")
        self.assertEqual(grants.bind_params(doc, {"to": "deferred"}), {"to": "deferred"})
        self.assertEqual(grants.bind_params(doc, {}), {"to": "deferred"})


def order(identifier, fields, rows, via="grant"):
    bd = MoveBd()
    bead = next(row for row in rows if row["id"] == identifier)
    answer = board.order_ticket(identifier, fields, bead=bead, rows=rows, via=via, write=bd.write)
    return answer, bd


def ranks_of(bd):
    found = {}
    for call in bd.calls:
        if "--set-metadata" in call:
            found[call[1]] = int(call[call.index("--set-metadata") + 1].split("=", 1)[1])
    return found


BASE = board.RANK_BASE


class OrderTest(unittest.TestCase):
    def column(self):
        return [ticket("SPEC-a1", rank=1024), ticket("SPEC-a2", rank=2048), ticket("SPEC-a3", rank=3072)]

    def test_make_next_puts_a_ticket_on_top(self):
        answer, bd = order("SPEC-a3", {"position": "top"}, self.column())
        self.assertEqual(answer["ranks"], {"SPEC-a3": 512})
        self.assertEqual(bd.calls, [["update", "SPEC-a3", "--set-metadata", "nogg_rank=512",
                                     "--append-notes", "ranked first", "--actor", "nogg-console"]])

    def test_up_moves_before_its_neighbour(self):
        answer, bd = order("SPEC-a2", {"position": "before", "other": "SPEC-a1"}, self.column())
        self.assertEqual(answer["ranks"], {"SPEC-a2": 512})
        answer, bd = order("SPEC-a1", {"position": "after", "other": "SPEC-a2"}, self.column())
        self.assertEqual(answer["ranks"], {"SPEC-a1": 2560})
        self.assertIn("ranked after SPEC-a2", bd.calls[-1])

    def test_a_move_writes_one_bead(self):
        answer, bd = order("SPEC-a3", {"position": "after", "other": "SPEC-a1"}, self.column())
        self.assertEqual(answer["ranks"], {"SPEC-a3": 1536})
        self.assertEqual(len(bd.calls), 1)

    def test_ranking_twice_changes_nothing(self):
        rows = self.column()
        answer, bd = order("SPEC-a3", {"position": "top"}, rows)
        rows[2]["metadata"] = {"nogg_rank": answer["ranks"]["SPEC-a3"]}
        for fields in ({"position": "top"}, {"position": "before", "other": "SPEC-a1"}):
            with self.assertRaises(grants.GateRefused) as caught:
                order("SPEC-a3", fields, rows)
            self.assertEqual(caught.exception.code, "unchanged")
        with self.assertRaises(grants.GateRefused) as caught:
            order("SPEC-a2", {"position": "after", "other": "SPEC-a1"}, rows)
        self.assertEqual(caught.exception.code, "unchanged")

    def test_unranked_tickets_before_the_place_are_ranked_in_their_order(self):
        rows = [ticket("SPEC-u2", priority=1), ticket("SPEC-u1", priority=1), ticket("SPEC-u3", priority=3)]
        answer, bd = order("SPEC-u3", {"position": "after", "other": "SPEC-u1"}, rows)
        self.assertEqual(answer["ranks"], {"SPEC-u1": BASE, "SPEC-u3": BASE + 1024})
        self.assertEqual([call[1] for call in bd.calls], ["SPEC-u1", "SPEC-u3"])
        answer, bd = order("SPEC-u3", {"position": "top"}, rows)
        self.assertEqual(answer["ranks"], {"SPEC-u3": BASE})

    def test_renumbering_when_no_gap_is_left(self):
        rows = [ticket("SPEC-a1", rank=0), ticket("SPEC-a2", rank=1), ticket("SPEC-a3", rank=5)]
        answer, bd = order("SPEC-a3", {"position": "top"}, rows)
        self.assertEqual(answer["ranks"], {"SPEC-a3": BASE, "SPEC-a1": BASE + 1024, "SPEC-a2": BASE + 2048})
        self.assertEqual(bd.calls[-1][1], "SPEC-a3", "the ticket itself is written last, with the note")
        answer, bd = order("SPEC-a3", {"position": "after", "other": "SPEC-a1"}, rows)
        self.assertEqual(answer["ranks"], {"SPEC-a1": BASE, "SPEC-a3": BASE + 1024, "SPEC-a2": BASE + 2048})

    def test_make_next_writes_one_bead_press_after_press(self):
        rows = [ticket(f"SPEC-t{n:02d}") for n in range(30)]
        answer, bd = order("SPEC-t29", {"position": "bottom"}, rows)
        self.assertEqual(len(bd.calls), 30, "the first order ranks the column once")
        for identifier, rank in answer["ranks"].items():
            next(row for row in rows if row["id"] == identifier)["metadata"] = {"nogg_rank": rank}
        for press in range(200):
            last = rows[-1 - press % 29]
            answer, bd = order(last["id"], {"position": "top"}, rows)
            self.assertEqual(len(bd.calls), 1, f"press {press} renumbered")
            last["metadata"] = {"nogg_rank": answer["ranks"][last["id"]]}

    def test_more_than_200_ranked_tickets_are_refused(self):
        rows = [ticket(f"SPEC-r{n:03d}", rank=n) for n in range(201)] + [ticket("SPEC-zz", rank=500)]
        with self.assertRaises(grants.GateRefused) as caught:
            order("SPEC-zz", {"position": "top"}, rows)
        self.assertEqual(caught.exception.code, "too_many")
        rows = rows[:150] + [ticket("SPEC-zz", rank=500)]
        answer, bd = order("SPEC-zz", {"position": "top"}, rows)
        self.assertEqual(len(bd.calls), 151)

    def test_a_position_in_another_column_is_refused(self):
        rows = self.column() + [ticket("SPEC-d1", status="deferred", rank=10),
                                ticket("SPEC-e1", labels=["openspec:task:TASK-X-001"], rank=1)]
        for other in ("SPEC-d1", "SPEC-e1", "SPEC-a1x", "SPEC-a1"):
            fields = {"position": "before", "other": other}
            with self.subTest(other=other):
                with self.assertRaises(grants.GateRefused) as caught:
                    order("SPEC-a1" if other != "SPEC-a1" else "SPEC-a1", fields, rows)
                self.assertEqual(caught.exception.code, "bad_position")
        for fields in ({"position": "middle"}, {"position": "before"}, {"position": "top", "other": "SPEC-a1"}):
            with self.assertRaises(grants.GateRefused) as caught:
                order("SPEC-a1", fields, rows)
            self.assertEqual(caught.exception.code, "bad_position")
        rows.append(ticket("SPEC-p1", status="in_progress"))
        with self.assertRaises(grants.GateRefused) as caught:
            order("SPEC-p1", {"position": "top"}, rows)
        self.assertEqual(caught.exception.code, "bad_position")
        with self.assertRaises(grants.GateRefused) as caught:
            order("SPEC-e1", {"position": "top"}, rows)
        self.assertEqual(caught.exception.code, "not_a_ticket")

    def test_a_priority_change(self):
        answer, bd = order("SPEC-a2", {"priority": 0}, self.column(), via="operator")
        self.assertEqual(answer, {"outcome": "ordered", "ticket": "SPEC-a2", "ranks": {}, "priority": 0})
        self.assertEqual(bd.calls, [["update", "SPEC-a2", "--priority", "0", "--append-notes", "priority set to 0",
                                     "--actor", "nogg-operator"]])
        answer, bd = order("SPEC-a3", {"position": "top", "priority": "1"}, self.column())
        self.assertEqual(bd.calls[0], ["update", "SPEC-a3", "--set-metadata", "nogg_rank=512", "--priority", "1",
                                       "--append-notes", "ranked first; priority set to 1", "--actor", "nogg-console"])
        for fields, code in (({"priority": 2}, "unchanged"), ({"priority": 7}, "bad_field"), ({}, "usage")):
            with self.assertRaises(grants.GateRefused) as caught:
                order("SPEC-a2", fields, self.column())
            self.assertEqual(caught.exception.code, code)

    def test_operator_flags(self):
        self.assertEqual(board.order_command_fields(SimpleNamespace(top=True, bottom=False, before=None, after=None, priority=None)),
                         {"position": "top"})
        self.assertEqual(board.order_command_fields(SimpleNamespace(top=False, bottom=False, before=None, after="SPEC-a1",
                                                                    priority="3")),
                         {"position": "after", "other": "SPEC-a1", "priority": "3"})
        with self.assertRaises(grants.GateRefused):
            board.order_command_fields(SimpleNamespace(top=True, bottom=True, before=None, after=None, priority=None))
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "r.txt"
            path.write_text("Done elsewhere.", encoding="utf-8")
            self.assertEqual(board.move_command_fields(SimpleNamespace(to="closed", reason_file=str(path))),
                             {"to": "closed", "reason": "Done elsewhere."})


class WholeInputTest(unittest.TestCase):
    def test_tokens_refuse_trailing_whitespace(self):
        for pattern, good in ((board.KEY, "abcdefgh-1"), (board.BEAD_ID, "SPEC-ab12")):
            self.assertTrue(pattern.match(good))
            for tail in ("\n", " ", "\t", "\r"):
                self.assertIsNone(pattern.match(good + tail), (pattern.pattern, tail))


if __name__ == "__main__":
    unittest.main()
