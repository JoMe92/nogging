#!/usr/bin/env python3
"""Tests for TASK-CIM-005: a Planner session started and stopped from the Console.

Small tests decide over console_session_start alone."""
from __future__ import annotations

import importlib.machinery
import importlib.util
import io
import json
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import console_session_start as ss  # noqa: E402

SENTINEL = "SENTINEL-cim005-never-on-argv"
KEY = "5b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d"
NOW = datetime(2026, 12, 20, 12, 0, tzinfo=timezone.utc)


def params_for(text, agent="codex", tier="standard", key=KEY):
    return {"agent": agent, "tier": tier, "length": len(text.encode("utf-8")), "digest": ss.text_digest(text), "key": key}


class SmallTests(unittest.TestCase):
    def test_the_description_is_cleaned_and_cut_to_120_characters(self):
        self.assertEqual(ss.description_of("\n  Prüfe die Übersicht\u200bder Sitzungen!\nzweite Zeile"),
                         "prufe-die-ubersicht-der-sitzungen")
        long = " ".join(["wort"] * 60)
        cut = ss.description_of(long)
        self.assertLessEqual(len(cut), 120)
        self.assertTrue(cut.startswith("wort-wort") and not cut.endswith("-"))
        self.assertEqual(ss.description_of("x" * 300), "x" * 120)
        self.assertEqual(ss.description_of("!!! ???"), ss.DESCRIPTION_FALLBACK)

    def test_launch_arguments_name_agent_and_tier_and_never_full_access(self):
        argv = ss.launch_arguments("console-0a1b2c3d", "topic", "pi", "complex")
        self.assertEqual(argv, ["session", "launch", "--role", "planning", "--planning-id", "console-0a1b2c3d",
                                "--description", "topic", "--agent", "pi", "--tier", "complex"])
        self.assertNotIn("--full-access", argv)

    def test_max_chat_sessions_is_an_integer_from_1_to_3_default_2(self):
        self.assertEqual(ss.max_chat_sessions_of({}), 2)
        self.assertEqual(ss.max_chat_sessions_of({"max_chat_sessions": 3}), 3)
        for bad in (0, 4, "2", True, 1.5, None):
            with self.subTest(bad=bad), self.assertRaises(ss.Refused) as caught:
                ss.max_chat_sessions_of({"max_chat_sessions": bad})
            self.assertEqual(caught.exception.code, "bad_config")

    def test_fields_are_checked_against_the_confirmed_digest(self):
        text = "Plane die Bildfreigabe"
        fields = ss.check_start_fields(params_for(text), text)
        self.assertEqual((fields["agent"], fields["tier"]), ("codex", "standard"))
        cases = ((params_for(text, agent="agy"), text, "bad_field"), (params_for(text, tier="max"), text, "bad_field"),
                 (params_for(text), text + "x", "bad_grant"), ({**params_for(text), "text": text}, text, "bad_grant"),
                 (params_for("/x"), "/x", "command_prefix"), (params_for("a\u202eb"), "a\u202eb", "bad_field"),
                 (params_for(" "), " ", "text_required"))
        for params, given, code in cases:
            with self.subTest(code=code), self.assertRaises(ss.Refused) as caught:
                ss.check_start_fields(params, given)
            self.assertEqual(caught.exception.code, code)

    def test_stop_refuses_without_receipt_changed_instance_and_lock_holder(self):
        record = {"name": "sf-planning-a", "role": "planning", "planning_id": "console-0a1b2c3d",
                  "started_at": "2026-12-20T11:00:00Z"}
        receipt = {"state": "launched", "session": "sf-planning-a", "planning_id": "console-0a1b2c3d"}
        fields = {"session": "sf-planning-a", "instance": "2026-12-20T11:00:00Z"}
        ss.check_stop(fields, receipt, record, {"held": False})
        cases = ((None, record, {}, "not_console_started"),
                 (receipt, dict(record, planning_id="other"), {}, "not_console_started"),
                 (receipt, dict(record, started_at="2026-12-20T11:05:00Z"), {}, "stale"),
                 (receipt, record, {"held": True, "session": "sf-planning-a"}, "planning_lock_held"),
                 (receipt, record, {"held": True, "session": None}, "planning_lock_held"),
                 (receipt, None, {}, "unknown_session"))
        for given_receipt, given_record, lock, code in cases:
            with self.subTest(code=code), self.assertRaises(ss.Refused) as caught:
                ss.check_stop(fields, given_receipt, given_record, lock)
            self.assertEqual(caught.exception.code, code)
        ss.check_stop(fields, receipt, record, {"held": True, "session": "sf-planning-other"})

    def test_started_digest_is_the_receipts_digest_for_that_session_only(self):
        """TASK-HS3-005: match, another session, a pending receipt and an unreadable store."""
        digest = ss.text_digest("Plane X")
        docs = {"a" * 32: {"state": "launched", "session": "sf-planning-a", "planning_id": "console-0a1b2c3d",
                           "digest": digest},
                "b" * 32: {"state": "pending", "planning_id": "chat-y", "digest": ss.text_digest("Y")}}
        with tempfile.TemporaryDirectory() as temp:
            for issue in docs:
                (Path(temp) / f"{issue}.json").write_text("{}")
            read = lambda directory, issue: docs[issue]  # noqa: E731
            self.assertEqual(ss.started_digest(temp, "sf-planning-a", read), digest)
            self.assertIsNone(ss.started_digest(temp, "sf-planning-b", read))
            self.assertIsNone(ss.started_digest(None, "sf-planning-a", read))
            self.assertIsNone(ss.started_digest(Path(temp) / "absent", "sf-planning-a", read))

            def broken(directory, issue):
                raise OSError("unreadable")
            self.assertIsNone(ss.started_digest(temp, "sf-planning-a", broken))
            docs["a" * 32] = dict(docs["a" * 32], first_message="failed")
            self.assertIsNone(ss.started_digest(temp, "sf-planning-a", read), "an undelivered first message")
            docs["a" * 32]["first_message"] = "sent"
            docs["a" * 32] = dict(docs["a" * 32], digest="not-a-digest")
            self.assertIsNone(ss.started_digest(temp, "sf-planning-a", read))


if __name__ == "__main__":
    unittest.main()
