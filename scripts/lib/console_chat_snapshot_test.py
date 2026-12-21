"""Tests for the chat snapshot and resume rules (TASK-AKA-001)."""
from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import ast

import console_api_chat as chat
import console_chat_snapshot as csnap

RECORD = {"name": "sf-lead-1", "role": "lead", "agent": "claude", "claude_session_id": "c1"}
SAME = lambda value: value  # noqa: E731
TEXT = "".join(json.dumps({"type": "assistant", "message": {"role": "assistant", "content": f"m{n}"}}) + "\n"
               for n in range(6))
IDENTITY = {"session": "sf-lead-1", "agent": "claude", "role": "lead", "conversation": "c1"}


def msg(cursor: int, text: str) -> dict:
    return {"cursor": cursor, "sender": "agent", "text": text, "time": None}


WINDOW = [msg(292, "m3"), msg(365, "m4"), msg(438, "m5")]
SNAPSHOT = {"identity": IDENTITY, "first": msg(73, "m0"), "messages": WINDOW, "latest": msg(438, "m5"),
            "cursor": 438, "floor": 292, "older": 219, "truncated": True}


class Transcript:
    def __init__(self, text: str):
        self.dir = tempfile.TemporaryDirectory()
        path = Path(self.dir.name) / "t.jsonl"
        path.write_text(text)
        self.size = len(text.encode())
        self.fd = os.open(path, os.O_RDONLY)

    def close(self):
        os.close(self.fd)
        self.dir.cleanup()


def read(cursor=None, before=None, redact=SAME) -> dict:
    t = Transcript(TEXT)
    try:
        with patch.object(chat, "MAX_SNAPSHOT_MESSAGES", 3):
            return chat._answer(t.fd, t.size, RECORD, "sf-lead-1", cursor, before, chat.claude_message, redact, SAME)
    finally:
        t.close()


class PinnedAnswersTest(unittest.TestCase):
    """Literal answers of the reader, pinned before the move (TASK-AKA-001): byte for byte."""

    def test_snapshot(self):
        self.assertEqual(read(), SNAPSHOT)

    def test_older_page(self):
        self.assertEqual(read(before=96), {"page": True, "identity": IDENTITY, "before": 96, "older": None,
                                           "messages": [msg(73, "m0")]})

    def test_plain_resume(self):
        self.assertEqual(read(cursor=365), {"reset": False, "gap": False, "identity": IDENTITY,
                                            "messages": [msg(438, "m5")], "cursor": 438, "floor": 292})

    def test_resume_redacts_and_drops(self):
        redact = lambda v: "" if v == "m4" else v.upper()  # noqa: E731
        self.assertEqual(read(cursor=292, redact=redact),
                         {"reset": False, "gap": False, "identity": IDENTITY,
                          "messages": [msg(438, "M5")], "cursor": 438, "floor": 292})

    def test_gap_below_older(self):
        self.assertEqual(read(cursor=10), {"reset": False, "gap": True, **SNAPSHOT})

    def test_reset_for_a_cursor_ahead(self):
        self.assertEqual(read(cursor=10 ** 9), {"reset": True, "gap": False, **SNAPSHOT})

    def test_reset_for_a_shrunk_transcript(self):
        self.assertEqual(read(before=10 ** 9), {"reset": True, **SNAPSHOT})

    def test_gap_above_the_byte_bound(self):
        with patch.object(chat, "MAX_GAP_BYTES", 3):
            # The same bound caps the head read, so the snapshot has no first message.
            self.assertEqual(read(cursor=292), {"reset": False, "gap": True, **SNAPSHOT, "first": None})

    def test_the_identity_is_the_records_own(self):
        self.assertEqual(read(cursor=365)["identity"]["conversation"], "c1")


TOOL_ROW = json.dumps({"type": "assistant", "message": {"role": "assistant", "content": [
    {"type": "tool_use", "id": "t", "name": "Bash", "input": {"command": "x" * 200}}]}}) + "\n"
QUIET = TEXT[:219] + TOOL_ROW * (2_400_000 // len(TOOL_ROW))  # m0..m2, then 2.4 MB of tool rows


def read_text(text: str, cursor=None) -> dict:
    t = Transcript(text)
    try:
        return chat._answer(t.fd, t.size, RECORD, "sf-lead-1", cursor, None, chat.claude_message, SAME, SAME)
    finally:
        t.close()


class QuietTailTest(unittest.TestCase):
    """A tail of only tool rows is not a reset (TASK-HS6-003, Decision 3)."""

    def test_snapshot_shows_the_newest_messages(self):
        answer = read_text(QUIET)
        self.assertEqual([m["text"] for m in answer["messages"]], ["m0", "m1", "m2"])
        self.assertEqual(answer["cursor"], 219)

    def test_a_cursor_inside_the_file_is_no_reset(self):
        answer = read_text(QUIET, cursor=219)
        self.assertFalse(answer["reset"])
        self.assertFalse(answer["gap"])
        self.assertEqual(answer["messages"], [])
        self.assertGreaterEqual(answer["cursor"], 219)

    def test_a_new_message_after_the_quiet_stretch(self):
        newest = json.dumps({"type": "assistant", "message": {"role": "assistant", "content": "m9"}}) + "\n"
        answer = read_text(QUIET + newest, cursor=219)
        self.assertFalse(answer["reset"])
        self.assertEqual([m["text"] for m in answer["messages"]], ["m9"])

    def test_a_cursor_past_a_shrunk_file_still_resets(self):
        answer = read_text(QUIET, cursor=10 ** 8)
        self.assertTrue(answer["reset"])


class ModuleTest(unittest.TestCase):
    """The moved rules answer as the reader's wrappers and stay apart from it."""

    def direct(self, cursor=None, before=None) -> dict:
        t = Transcript(TEXT)
        try:
            return csnap.answer(t.fd, t.size, RECORD, "sf-lead-1", cursor, before, chat.claude_message, SAME, SAME,
                                pread=chat._pread, lines=chat._lines, line_start=chat._line_start,
                                asked_before=chat._asked_before, page_before=chat._page_before,
                                snapshot_messages=3, snapshot_bytes=chat.MAX_SNAPSHOT_BYTES,
                                gap_bytes=chat.MAX_GAP_BYTES)
        finally:
            t.close()

    def test_the_module_gives_the_pinned_answers(self):
        self.assertEqual(self.direct(), SNAPSHOT)
        self.assertEqual(self.direct(cursor=10), {"reset": False, "gap": True, **SNAPSHOT})
        self.assertEqual(self.direct(cursor=365)["messages"], [msg(438, "m5")])

    def test_resume_falls_back_past_the_message_bound(self):
        self.assertIsNone(csnap.resume(WINDOW, None, 73, IDENTITY, SAME, SAME,
                                       snapshot_messages=2, gap_bytes=chat.MAX_GAP_BYTES))

    def test_the_module_imports_neither_the_reader_nor_a_view(self):
        tree = ast.parse(Path(csnap.__file__).read_text())
        names = {a.name for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
        names |= {n.module for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)}
        self.assertNotIn("console_api_chat", names)
        self.assertFalse(any("view" in (name or "") for name in names))


if __name__ == "__main__":
    unittest.main()
