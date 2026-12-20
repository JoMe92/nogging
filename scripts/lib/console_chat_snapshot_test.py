"""Tests for the chat snapshot and resume rules (TASK-AKA-001)."""
from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import console_api_chat as chat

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


if __name__ == "__main__":
    unittest.main()
