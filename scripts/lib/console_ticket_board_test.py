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


if __name__ == "__main__":
    unittest.main()
