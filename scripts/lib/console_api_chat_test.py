"""Small transcript parser and cursor contract tests for ``nogg api chat``."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import console_api_chat as chat

CLAUDE_ID = "123e4567-e89b-42d3-a456-426614174000"
CODEX_ID = "223e4567-e89b-42d3-a456-426614174001"


def row(value: dict) -> bytes:
    return json.dumps(value, ensure_ascii=False).encode() + b"\n"


def claude(role: str, text: str) -> dict:
    return {"type": role, "message": {"role": role, "content": [{"type": "text", "text": text}]}}


def codex_meta(conversation: str, cwd: str = "/tmp/project") -> dict:
    return {"type": "session_meta", "payload": {"id": conversation, "cwd": cwd, "timestamp": "2026-12-14T00:00:00Z"}}


def codex_user(text: str) -> dict:
    return {"type": "event_msg", "payload": {"type": "user_message", "message": text}}


def codex_assistant(text: str) -> dict:
    return {"type": "response_item", "payload": {"type": "message", "role": "assistant",
                                                    "content": [{"type": "output_text", "text": text}]}}


class ChatApiTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="nogg-chat-api-")
        self.base = Path(self.temp.name)
        self.home = self.base / "home"
        self.codex = self.home / ".codex"
        self.home.mkdir()
        self.session = {"name": "nogg-orchestrator-claude", "role": "orchestrator", "agent": "claude",
                        "working_dir": "/tmp/project", "claude_session_id": CLAUDE_ID}
        self.records = [self.session]
        self.session_bytes = json.dumps(self.session).encode()

    def tearDown(self):
        self.temp.cleanup()

    def write_claude(self, records: list[dict]) -> Path:
        path = self.home / ".claude" / "projects" / "-tmp-project" / f"{CLAUDE_ID}.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"".join(row(item) for item in records))
        return path

    def test_claude_text_is_sanitized_and_markup_stays_data(self):
        self.write_claude([claude("user", "first <script>alert(1)</script>\x00\x1b[31m\u061c\u200b\u200c\u200d\u2028\u2029\ufeff"),
                           {"type": "progress", "message": {"content": "private tool data"}},
                           claude("assistant", "latest\x7f")])
        data = chat.chat_data(self.records, self.session["name"], home=self.home, codex_home=self.codex,
                              redact=lambda value: value, scrub_secrets=lambda value: value)
        self.assertEqual(data["first"]["text"], "first <script>alert(1)</script>[31m")
        self.assertEqual([(m["sender"], m["text"]) for m in data["messages"]],
                         [("owner", "first <script>alert(1)</script>[31m"), ("agent", "latest")])
        self.assertEqual(data["latest"]["text"], "latest")
        self.assertEqual(self.session_bytes, json.dumps(self.session).encode())

    def test_only_head_and_bounded_tail_messages_are_redacted(self):
        self.write_claude([claude("user", f"message-{index}") for index in range(150)])
        redacted = []
        scrubbed = []
        chat.chat_data(self.records, self.session["name"], home=self.home, codex_home=self.codex,
                       redact=lambda value: redacted.append(value) or value,
                       scrub_secrets=lambda value: scrubbed.append(value) or value)
        self.assertEqual(len(redacted), chat.MAX_SNAPSHOT_MESSAGES + 1)
        self.assertEqual(len(scrubbed), chat.MAX_SNAPSHOT_MESSAGES + 1)

    def test_codex_rollout_must_match_recorded_thread_and_working_directory(self):
        record = {"name": "nogg-orchestrator-codex", "role": "orchestrator", "agent": "codex",
                  "working_dir": "/tmp/project", "codex_thread_id": CODEX_ID}
        self.records = [record]
        rollout = self.codex / "sessions" / "2026" / "12" / "14" / f"rollout-2026-12-14-{CODEX_ID}.jsonl"
        rollout.parent.mkdir(parents=True)
        rollout.write_bytes(b"".join(row(item) for item in [codex_meta(CODEX_ID), codex_user("question"), codex_assistant("answer")]))
        before = rollout.read_bytes()
        data = chat.chat_data(self.records, record["name"], home=self.home, codex_home=self.codex,
                              redact=lambda value: value, scrub_secrets=lambda value: value)
        self.assertEqual([m["text"] for m in data["messages"]], ["question", "answer"])
        self.assertEqual(rollout.read_bytes(), before, "a read leaves the transcript unchanged")
        rollout.write_bytes(row(codex_meta(CODEX_ID, "/tmp/foreign")) + row(codex_user("other")))
        with self.assertRaises(chat.ChatUnavailable) as caught:
            chat.chat_data(self.records, record["name"], home=self.home, codex_home=self.codex,
                           redact=lambda value: value, scrub_secrets=lambda value: value)
        self.assertEqual(caught.exception.code, "transcript_missing")

    def test_codex_directory_scan_stops_at_its_entry_bound(self):
        checked = 0

        class Entry:
            name = "unrelated"
            path = "/unused"

            @staticmethod
            def is_dir(*, follow_symlinks):
                return False

            def is_file(self, *, follow_symlinks):
                nonlocal checked
                checked += 1
                return False

        class Scan:
            yielded = 0

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def __iter__(self):
                for _ in range(chat.MAX_CODEX_FILES * 2):
                    self.yielded += 1
                    yield Entry()

        scan = Scan()
        with patch.object(chat.os, "scandir", return_value=scan):
            path = chat._codex_path(self.codex, CODEX_ID, "/tmp/project")
        self.assertIsNone(path)
        self.assertEqual(checked, chat.MAX_CODEX_FILES)
        self.assertLessEqual(scan.yielded, chat.MAX_CODEX_FILES + 1)

    def test_only_a_recorded_orchestrator_is_read(self):
        self.write_claude([claude("user", "secret")])
        for records, name in [([], self.session["name"]), ([{**self.session, "role": "lead"}], self.session["name"]),
                              (self.records, "another-session")]:
            with self.assertRaises(chat.ChatUnavailable) as caught:
                chat.chat_data(records, name, home=self.home, codex_home=self.codex,
                               redact=lambda value: value, scrub_secrets=lambda value: value)
            self.assertEqual(caught.exception.code, "unknown_session")

    def test_cursor_gaps_are_bounded_and_invalid_cursors_reset(self):
        path = self.write_claude([claude("user", f"message-{index}") for index in range(5)])
        full = chat.chat_data(self.records, self.session["name"], home=self.home, codex_home=self.codex,
                              redact=lambda value: value, scrub_secrets=lambda value: value)
        gap = chat.chat_data(self.records, self.session["name"], cursor=full["messages"][1]["cursor"],
                             home=self.home, codex_home=self.codex, redact=lambda value: value,
                             scrub_secrets=lambda value: value)
        self.assertFalse(gap["reset"])
        self.assertEqual([m["text"] for m in gap["messages"]], ["message-2", "message-3", "message-4"])
        for cursor in (full["cursor"] + 1, 1):
            answer = chat.chat_data(self.records, self.session["name"], cursor=cursor, home=self.home,
                                    codex_home=self.codex, redact=lambda value: value, scrub_secrets=lambda value: value)
            self.assertTrue(answer["reset"])
        for cursor in (-1, True, "nope"):
            with self.assertRaises(chat.ChatUnavailable) as caught:
                chat.chat_data(self.records, self.session["name"], cursor=cursor, home=self.home,
                               codex_home=self.codex, redact=lambda value: value, scrub_secrets=lambda value: value)
            self.assertEqual(caught.exception.code, "bad_cursor")

    def test_snapshot_and_messages_are_bounded(self):
        self.write_claude([claude("user", "x" * 5000) for _ in range(160)])
        data = chat.chat_data(self.records, self.session["name"], home=self.home, codex_home=self.codex,
                              redact=lambda value: value, scrub_secrets=lambda value: value)
        self.assertEqual(len(data["messages"]), chat.MAX_SNAPSHOT_MESSAGES)
        self.assertTrue(data["truncated"])
        self.assertLessEqual(max(len(m["text"].encode()) for m in data["messages"]), chat.MAX_MESSAGE_BYTES)


if __name__ == "__main__":
    unittest.main()
