"""Tests for the chat snapshot and resume rules (TASK-AKA-001)."""
from __future__ import annotations

import ast
import json
import os
import tempfile
import unittest
from pathlib import Path

import console_api_chat as chat
import console_chat_snapshot as csnap

RECORD = {"name": "sf-lead-1", "role": "lead", "agent": "claude", "claude_session_id": "c1"}
SAME = lambda value: value  # noqa: E731


def say(text: str) -> str:
    return json.dumps({"type": "assistant", "message": {"role": "assistant", "content": text}}) + "\n"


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


def answer(text: str, cursor=None, before=None, *, redact=SAME, messages=chat.MAX_SNAPSHOT_MESSAGES,
           snapshot_bytes=chat.MAX_SNAPSHOT_BYTES, gap_bytes=chat.MAX_GAP_BYTES) -> dict:
    t = Transcript(text)
    try:
        return csnap.answer(t.fd, t.size, RECORD, "sf-lead-1", cursor, before, chat.claude_message, redact, SAME,
                            pread=chat._pread, lines=chat._lines, line_start=chat._line_start,
                            asked_before=chat._asked_before, page_before=chat._page_before,
                            snapshot_messages=messages, snapshot_bytes=snapshot_bytes, gap_bytes=gap_bytes)
    finally:
        t.close()


def texts(data: dict) -> list[str]:
    return [m["text"] for m in data["messages"]]


class SnapshotTest(unittest.TestCase):
    def setUp(self):
        self.rows = [say(f"m{n}") for n in range(6)]
        self.text = "".join(self.rows)
        self.ends = [sum(len(r) for r in self.rows[:n]) for n in range(len(self.rows))]

    def test_the_snapshot_cuts_its_window_and_names_older(self):
        data = answer(self.text, messages=3)
        self.assertEqual(texts(data), ["m3", "m4", "m5"])
        self.assertEqual(data["first"]["text"], "m0")
        self.assertEqual(data["latest"]["text"], "m5")
        self.assertEqual(data["older"], answer(self.text)["messages"][2]["cursor"])
        self.assertEqual(data["floor"], data["messages"][0]["cursor"])
        self.assertTrue(data["truncated"])
        self.assertEqual(data["identity"]["session"], "sf-lead-1")

    def test_an_older_page_answers_before_with_its_boundary(self):
        data = answer(self.text, before=self.ends[3])
        self.assertTrue(data["page"])
        self.assertEqual(texts(data), ["m0", "m1", "m2"])
        self.assertIsNone(data["older"])

    def test_a_plain_resume_answers_only_what_follows(self):
        snap = answer(self.text)
        data = answer(self.text, cursor=snap["messages"][3]["cursor"])
        self.assertEqual(texts(data), ["m4", "m5"])
        self.assertFalse(data["gap"] or data["reset"])
        self.assertNotIn("first", data)

    def test_a_cursor_below_older_is_a_gap_with_the_snapshot(self):
        snap = answer(self.text, messages=3)
        data = answer(self.text, cursor=snap["older"] - 1, messages=3)
        self.assertTrue(data["gap"])
        self.assertEqual(texts(data), ["m3", "m4", "m5"])

    def test_a_gap_above_the_message_or_byte_bound_is_a_snapshot(self):
        cursor = answer(self.text)["messages"][0]["cursor"]
        self.assertIsNone(csnap.resume(answer(self.text)["messages"], None, cursor, {}, SAME, SAME,
                                       snapshot_messages=2, gap_bytes=chat.MAX_GAP_BYTES))
        self.assertTrue(answer(self.text, cursor=cursor, gap_bytes=3)["gap"])

    def test_a_cursor_ahead_and_a_before_past_a_shrunk_transcript_reset(self):
        ahead = answer(self.text, cursor=10 ** 9)
        self.assertTrue(ahead["reset"])
        self.assertFalse(ahead["gap"])
        shrunk = answer(self.text, before=10 ** 9)
        self.assertTrue(shrunk["reset"])
        self.assertIn("first", shrunk)

    def test_redaction_applies_to_a_resume_and_drops_a_message(self):
        cursor = answer(self.text)["messages"][2]["cursor"]
        data = answer(self.text, cursor=cursor, redact=lambda v: "" if v == "m4" else v.upper())
        self.assertEqual(texts(data), ["M3", "M5"])

    def test_the_wrappers_answer_as_the_module(self):
        t = Transcript(self.text)
        try:
            wrapped = chat._answer(t.fd, t.size, RECORD, "sf-lead-1", None, None, chat.claude_message, SAME, SAME)
        finally:
            t.close()
        self.assertEqual(wrapped, answer(self.text))

    def test_the_module_imports_neither_the_reader_nor_a_view(self):
        tree = ast.parse(Path(csnap.__file__).read_text())
        names = {a.name for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
        names |= {n.module for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)}
        self.assertNotIn("console_api_chat", names)
        self.assertFalse(any("view" in (name or "") for name in names))


if __name__ == "__main__":
    unittest.main()
