"""Tests for console_chat_source, the chat transcript lookup (TASK-AJZ-001)."""
from __future__ import annotations

import ast
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import console_chat_source as src
from console_chat_adapters import claude_message, codex_message, pi_message

UUID_ID = "123e4567-e89b-42d3-a456-426614174000"
PI_ID = "019a1b2c-3d4e-7f80-9a1b-2c3d4e5f6a7b"


class Unavailable(Exception):
    pass


def read_at(path: Path, start: int, length: int) -> bytes:
    try:
        with open(path, "rb") as handle:
            handle.seek(start)
            return handle.read(length)
    except OSError:
        raise Unavailable("transcript_missing") from None


KW = {"unavailable": Unavailable, "read_at": read_at}


class SourceTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        self.codex = self.home / ".codex"
        self.work = str(self.home / "work")
        Path(self.work).mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def code(self, record, records=()):
        with self.assertRaises(Unavailable) as caught:
            src.source(record, home=self.home, codex_home=self.codex, records=list(records), **KW)
        return caught.exception.args[0]

    # --- Pi --------------------------------------------------------------------------------
    def pi_file(self, header=None, name=None):
        root = self.home / ".pi" / "agent" / "sessions" / "x"
        root.mkdir(parents=True, exist_ok=True)
        path = root / (name or f"2026_{PI_ID}.jsonl")
        head = {"type": "session", "id": PI_ID, "cwd": self.work} if header is None else header
        path.write_text(json.dumps(head) + "\n")
        return path

    def pi_record(self, path, **extra):
        return {"name": "sf-lead-pi", "agent": "pi", "pi_session_id": PI_ID, "working_dir": self.work,
                "pi_session_file": str(path), **extra}

    def test_pi_accepted(self):
        path = self.pi_file()
        got = src.source(self.pi_record(path), home=self.home, codex_home=self.codex, **KW)
        self.assertEqual(got, (path, pi_message))

    def test_pi_refusals(self):
        good = self.pi_file()
        outside = self.home / "elsewhere" / f"a_{PI_ID}.jsonl"
        outside.parent.mkdir()
        outside.write_text(good.read_text())
        cases = {
            "no recorded file": self.pi_record(good, pi_session_file=None),
            "relative file": self.pi_record(good, pi_session_file=f"x/a_{PI_ID}.jsonl"),
            "mismatched name": self.pi_record(self.pi_file(name="other.jsonl")),
            "outside root": self.pi_record(outside),
            "wrong header": self.pi_record(self.pi_file({"type": "session", "id": "nope", "cwd": self.work},
                                                        name=f"b_{PI_ID}.jsonl")),
            "parent session": self.pi_record(self.pi_file({"type": "session", "id": PI_ID, "cwd": self.work,
                                                           "parentSession": "p"}, name=f"c_{PI_ID}.jsonl")),
            "malformed identity": self.pi_record(good, pi_session_id="../x"),
        }
        for label, record in cases.items():
            with self.subTest(label):
                self.assertEqual(self.code(record), "pi_identity_unverified")

    def test_pi_second_claimant(self):
        path = self.pi_file()
        record = self.pi_record(path)
        other = {"name": "sf-other", "agent": "pi", "pi_session_id": "x", "pi_session_file": str(path)}
        self.assertEqual(self.code(record, [record, other]), "pi_identity_unverified")

    # --- Claude ----------------------------------------------------------------------------
    def test_claude_path(self):
        record = {"agent": "claude", "claude_session_id": UUID_ID, "working_dir": "/tmp/my.project"}
        got = src.source(record, home=self.home, codex_home=self.codex, **KW)
        self.assertEqual(got, (self.home / ".claude" / "projects" / "-tmp-my-project" / f"{UUID_ID}.jsonl",
                               claude_message))

    def test_relative_working_dir_and_bad_identity(self):
        self.assertEqual(self.code({"agent": "claude", "claude_session_id": UUID_ID, "working_dir": "rel"}),
                         "transcript_unavailable")
        self.assertEqual(self.code({"agent": "claude", "claude_session_id": "nope", "working_dir": "/tmp"}),
                         "transcript_unavailable")

    def test_unknown_agent(self):
        self.assertEqual(self.code({"agent": "other", "working_dir": "/tmp"}), "transcript_unavailable")

    # --- Codex -----------------------------------------------------------------------------
    def codex_file(self, sub, cwd="/tmp/project"):
        path = self.codex / "sessions" / sub / f"rollout-{UUID_ID}.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"type": "session_meta", "payload": {"id": UUID_ID, "cwd": cwd}}) + "\n")
        return path

    def codex_record(self):
        return {"agent": "codex", "codex_thread_id": UUID_ID, "working_dir": "/tmp/project"}

    def test_codex_one_match(self):
        path = self.codex_file("2026/12/20")
        self.codex_file("2026/12/21", cwd="/tmp/other")
        got = src.source(self.codex_record(), home=self.home, codex_home=self.codex, **KW)
        self.assertEqual(got, (path, codex_message))

    def test_codex_none_or_two(self):
        self.assertEqual(self.code(self.codex_record()), "transcript_missing")
        self.codex_file("2026/12/20")
        self.codex_file("2026/12/21")
        self.assertEqual(self.code(self.codex_record()), "transcript_missing")

    def test_codex_file_bound(self):
        (self.codex / "sessions").mkdir(parents=True)
        seen = []

        class Entry:
            name, path = "x.txt", "/nonexistent"

            def is_dir(self, follow_symlinks=True):
                seen.append(1)
                return False

            def is_file(self, follow_symlinks=True):
                return True

        class Scan:
            def __enter__(self):
                return self

            def __iter__(self):
                return iter([Entry() for _ in range(src.MAX_CODEX_FILES * 2)])

            def __exit__(self, *a):
                return False

        with patch.object(src.os, "scandir", return_value=Scan()):
            self.assertIsNone(src.codex_path(self.codex, UUID_ID, "/tmp/project", **KW))
        self.assertEqual(len(seen), src.MAX_CODEX_FILES)

    # TASK-HS6-001: a real-sized header and a full sessions tree still find the rollout.
    def big_codex_file(self, sub, size, name=UUID_ID):
        path = self.codex / "sessions" / sub / f"rollout-{name}.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        meta = {"type": "session_meta", "payload": {"id": UUID_ID, "cwd": "/tmp/project",
                                                    "instructions": "x" * size}}
        path.write_text(json.dumps(meta) + "\n" + json.dumps({"type": "event_msg"}) + "\n")
        return path

    def test_codex_header_of_19_kb_matches(self):
        path = self.big_codex_file("2026/12/20", 19 * 1024)
        self.assertEqual(src.codex_path(self.codex, UUID_ID, "/tmp/project", **KW), path)

    def test_codex_header_over_the_cap_is_refused(self):
        self.big_codex_file("2026/12/20", src.MAX_CODEX_HEADER + 10)
        self.assertIsNone(src.codex_path(self.codex, UUID_ID, "/tmp/project", **KW))

    def test_codex_start_day_found_among_2100_sessions(self):
        for index in range(2100):
            other = f"123e4567-e89b-42d3-a456-{index:012d}"
            target = self.codex / "sessions" / "2026" / "01" / f"{index % 28 + 1:02d}" / f"rollout-{other}.jsonl"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text("{}\n")
        path = self.codex_file("2026/12/21")
        self.assertIsNone(src.codex_path(self.codex, UUID_ID, "/tmp/project", **KW))
        record = {**self.codex_record(), "started_at": "2026-12-20T23:30:00Z"}
        self.assertEqual(src.source(record, home=self.home, codex_home=self.codex, **KW), (path, codex_message))

    def test_codex_ambiguous_day_match_refused(self):
        self.codex_file("2026/12/20")
        self.big_codex_file("2026/12/21", 10, name=f"2026-12-21-{UUID_ID}")
        record = {**self.codex_record(), "started_at": "2026-12-20T12:00:00Z"}
        self.assertEqual(self.code(record), "transcript_missing")

    # --- Boundary --------------------------------------------------------------------------
    def test_no_import_back(self):
        tree = ast.parse(Path(src.__file__).read_text())
        names = {a.name for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
        names |= {n.module for n in ast.walk(tree) if isinstance(n, ast.ImportFrom) and n.module}
        self.assertNotIn("console_api_chat", names)
        self.assertFalse([n for n in names if "view" in n or n.startswith("console_api")], names)


if __name__ == "__main__":
    unittest.main()
