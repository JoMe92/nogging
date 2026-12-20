"""Tests for the chat backward reading rules (TASK-AJW-001)."""
from __future__ import annotations

import ast
import json
import os
import tempfile
import unittest
from pathlib import Path

import console_api_chat as chat
import console_chat_paging as cp


def user(text: str) -> str:
    return json.dumps({"type": "user", "message": {"role": "user", "content": text}}) + "\n"


def question(tool_id: str) -> str:
    return json.dumps({"type": "assistant", "message": {"role": "assistant", "content": [
        {"type": "tool_use", "id": tool_id, "name": "AskUserQuestion",
         "input": {"questions": [{"question": "Which?", "options": [{"label": "a"}, {"label": "b"}]}]}}]}}) + "\n"


def answer(tool_id: str) -> str:
    return json.dumps({"type": "user", "message": {"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": tool_id, "content": "a"}]}}) + "\n"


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


def page(t: Transcript, before: int, **over):
    args = dict(page_messages=50, chunk=512 * 1024, scan_budget=8 * 1024 * 1024, lookahead=64 * 1024)
    args.update(over)
    line_at = lambda fd, pos: cp.line_start(fd, pos, pread=chat._pread, max_line=8 * 1024 * 1024, chunk=64 * 1024)
    asked = lambda fd, start, adapter: cp.asked_before(fd, start, adapter, pread=chat._pread, lines=chat._lines,
                                                       lookback=1024 * 1024, max_lookups=8)
    return cp.page_before(t.fd, before, chat.claude_message, t.size, pread=chat._pread, lines=chat._lines,
                          drop_repeats=chat.drop_repeats, pair_questions=chat.pair_questions,
                          line_start_at=line_at, asked_before_at=asked, **args)


class LineStartTest(unittest.TestCase):
    def test_cut_line_and_bound(self):
        t = Transcript("abc\n" + "x" * 100 + "\n")
        try:
            kw = dict(pread=chat._pread, chunk=16)
            self.assertEqual(cp.line_start(t.fd, 50, max_line=1000, **kw), 4)
            self.assertEqual(cp.line_start(t.fd, 2, max_line=1000, **kw), 0)
            self.assertIsNone(cp.line_start(t.fd, 90, max_line=40, **kw))
        finally:
            t.close()


class AskedBeforeTest(unittest.TestCase):
    def test_window_and_lookup_limit(self):
        text = "".join(question(f"t{i}") for i in range(10))
        t = Transcript(text)
        try:
            kw = dict(pread=chat._pread, lines=chat._lines)
            earlier = cp.asked_before(t.fd, t.size, chat.claude_message, lookback=1 << 20, max_lookups=8, **kw)
            self.assertTrue(all(earlier(f"t{i}") for i in range(8)))
            self.assertFalse(earlier("t8"))  # ninth lookup fails closed
            self.assertTrue(earlier("t0"))  # remembered
            narrow = cp.asked_before(t.fd, t.size, chat.claude_message, lookback=len(question("t9")) + 5,
                                     max_lookups=8, **kw)
            self.assertFalse(narrow("t0"))  # outside the lookback window
            self.assertTrue(narrow("t9"))
            self.assertFalse(cp.asked_before(t.fd, 0, chat.claude_message, lookback=1 << 20,
                                             max_lookups=8, **kw)("t0"))
        finally:
            t.close()


class PageBeforeTest(unittest.TestCase):
    def test_exact_page_and_one_more(self):
        for count, cut in ((50, False), (51, True)):
            t = Transcript("".join(user(f"m{i}") for i in range(count)))
            try:
                rows, older = page(t, t.size)
                self.assertEqual(len(rows), 50)
                self.assertEqual(rows[-1]["text"], f"m{count - 1}")
                self.assertEqual(older is not None, cut)
            finally:
                t.close()

    def test_older_page_continues(self):
        t = Transcript("".join(user(f"m{i:03}") for i in range(120)))
        try:
            rows, older = page(t, t.size)
            self.assertEqual(rows[0]["text"], "m070")
            rows2, older2 = page(t, older)
            self.assertEqual(rows2[-1]["text"], "m069")
            self.assertEqual(rows2[0]["text"], "m020")
        finally:
            t.close()

    def test_scan_budget_defers(self):
        text = "".join(user(f"m{i:03}" + "z" * 200) for i in range(20))
        t = Transcript(text)
        try:
            rows, older = page(t, t.size, chunk=1024, scan_budget=1024)
            self.assertTrue(0 < len(rows) < 20)
            self.assertIsNotNone(older)
            rest, _ = page(t, older, chunk=1024, scan_budget=1 << 20)
            self.assertEqual(len(rest) + len(rows), 20)
        finally:
            t.close()

    def test_matches_wrapper(self):
        t = Transcript(question("q1") + answer("q1") + "".join(user(f"m{i}") for i in range(60)))
        try:
            self.assertEqual(page(t, t.size), chat._page_before(t.fd, t.size, chat.claude_message, t.size))
        finally:
            t.close()


class ImportTest(unittest.TestCase):
    def test_no_import_back(self):
        tree = ast.parse(Path(cp.__file__).read_text())
        names = {a.name for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
        names |= {n.module for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)}
        self.assertFalse({x for x in names if x and x.startswith("console_")}, names)


if __name__ == "__main__":
    unittest.main()
