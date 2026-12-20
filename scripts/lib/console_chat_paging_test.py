"""Tests for the chat backward reading rules (TASK-AJW-001)."""
from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import console_api_chat as chat


def user(text: str) -> str:
    return json.dumps({"type": "user", "message": {"role": "user", "content": text}}) + "\n"


def question(tool_id: str) -> str:
    return json.dumps({"type": "assistant", "message": {"role": "assistant", "content": [
        {"type": "tool_use", "id": tool_id, "name": "AskUserQuestion",
         "input": {"questions": [{"question": "Which?", "options": [{"label": "a"}, {"label": "b"}]}]}}]}}) + "\n"


class Transcript:
    def __init__(self, text: str):
        self.dir = tempfile.TemporaryDirectory()
        self.path = Path(self.dir.name) / "t.jsonl"
        self.path.write_text(text)
        self.size = len(text.encode())
        self.fd = os.open(self.path, os.O_RDONLY)

    def close(self):
        os.close(self.fd)
        self.dir.cleanup()


def texts(rows):
    return [r["text"] for r in rows]


class PinTest(unittest.TestCase):
    """Literal pins of the reading rules, written against the code before the move."""

    def test_line_start_literals(self):
        t = Transcript("abc\n" + "x" * 100 + "\n")
        try:
            with patch.object(chat, "LINE_START_CHUNK_BYTES", 16):
                self.assertEqual(chat._line_start(t.fd, 50), 4)
                self.assertEqual(chat._line_start(t.fd, 2), 0)
                with patch.object(chat, "MAX_IMAGE_LINE_BYTES", 40):
                    self.assertIsNone(chat._line_start(t.fd, 90))
        finally:
            t.close()

    def test_lookback_literals(self):
        t = Transcript("".join(question(f"t{i}") for i in range(10)))
        try:
            earlier = chat._asked_before(t.fd, t.size, chat.claude_message)
            self.assertEqual([earlier(f"t{i}") for i in range(10)], [True] * 8 + [False, False])
            self.assertTrue(earlier("t0"))
            with patch.object(chat, "QUESTION_LOOKBACK_BYTES", len(question("t9")) + 5):
                narrow = chat._asked_before(t.fd, t.size, chat.claude_message)
                self.assertEqual((narrow("t0"), narrow("t9")), (False, True))
            self.assertFalse(chat._asked_before(t.fd, 0, chat.claude_message)("t0"))
        finally:
            t.close()

    def test_page_bounds_literals(self):
        for count, cut in ((50, False), (51, True)):
            t = Transcript("".join(user(f"m{i}") for i in range(count)))
            try:
                rows, older = chat._page_before(t.fd, t.size, chat.claude_message, t.size)
                self.assertEqual(texts(rows), [f"m{i}" for i in range(count - 50, count)])
                self.assertEqual(older is not None, cut)
            finally:
                t.close()

    def test_older_pages_cover_every_message_once(self):
        t = Transcript("".join(user(f"m{i:03}") for i in range(120)))
        try:
            seen, before = [], t.size
            pages = []
            while before is not None:
                rows, before = chat._page_before(t.fd, before, chat.claude_message, t.size)
                pages.append(len(rows))
                seen = texts(rows) + seen
            self.assertEqual(pages, [50, 50, 20])
            self.assertEqual(seen, [f"m{i:03}" for i in range(120)])
        finally:
            t.close()

    def test_scan_budget_defers_without_loss(self):
        t = Transcript("".join(user(f"m{i:03}" + "z" * 200) for i in range(20)))
        try:
            with patch.object(chat, "PAGE_CHUNK_BYTES", 1024), patch.object(chat, "MAX_PAGE_SCAN_BYTES", 1024):
                seen, before, pages = [], t.size, 0
                while before is not None:
                    rows, before = chat._page_before(t.fd, before, chat.claude_message, t.size)
                    seen = texts(rows) + seen
                    pages += 1
            self.assertGreater(pages, 1)
            self.assertEqual([s[:4] for s in seen], [f"m{i:03}" for i in range(20)])
        finally:
            t.close()


if __name__ == "__main__":
    unittest.main()
