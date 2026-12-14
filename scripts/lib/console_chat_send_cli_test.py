#!/usr/bin/env python3
"""Medium tests for TASK-CAG-002: the real ``nogg ticket chat-send`` handler for Planner and Lead targets.

The handler runs from the real scripts/nogg over recorded sessions in a private state directory. Only
the tmux probe and the serialized delivery (`_send_serialized`, the existing `session send` path) are
replaced by recorders, so each case proves how many delivery attempts were made and that no receipt or
session record keeps the message text.
"""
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
import console_chat_send as cs  # noqa: E402
import console_ticket_grants as grants  # noqa: E402

SENTINEL = "SENTINEL-c4a1-cag-never-stored"
KEY = "5b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d"
ORCH = "nogg-orchestrator-demo"


def load_nogg():
    loader = importlib.machinery.SourceFileLoader("console_chat_send_cli", str(HERE.parent / "nogg"))
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
    sys.modules[loader.name] = module
    loader.exec_module(module)
    return module


NOGG = load_nogg()


class ChatSendCliTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="nogg-chat-send-")
        self.home = Path(self.temp.name)
        self.sessions = self.home / ".nogging" / "state" / "sessions"
        self.sessions.mkdir(parents=True)
        self.records: dict[str, dict] = {}
        self.states: dict[str, str] = {}
        self.delivered: list[tuple[str, str]] = []
        self.route = "submitted"
        self.fail_after_begin = False
        patches = [
            mock.patch.object(NOGG, "ORCHESTRATOR_HOME", self.home),
            mock.patch.object(NOGG, "canonical_sessions_dir", lambda: self.sessions),
            mock.patch.object(NOGG, "tmux_sessions", lambda: set(self.states)),
            mock.patch.object(NOGG, "reconciled_state", lambda rec, live: self.states.get(rec.get("name"))),
            mock.patch.object(NOGG, "orchestrator_session_name", lambda: ORCH),
            mock.patch.object(NOGG, "_send_serialized", self.fake_send),
        ]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)

    def tearDown(self):
        self.temp.cleanup()

    def fake_send(self, name, text, verify=False, attempt=None, **_):
        attempt.begin()
        self.delivered.append((name, text))
        if self.fail_after_begin:
            raise RuntimeError("the pane did not acknowledge the message")
        return self.route

    def add(self, name, role, agent, conversation, state="running"):
        field = cs.IDENTITY_FIELD[agent]
        record = {"name": name, "role": role, "agent": agent, field: conversation}
        self.records[name] = record
        self.states[name] = state
        (self.sessions / f"{name}.json").write_text(json.dumps(record))

    def grant(self, name, agent, conversation, text=f"Bitte prüfe {SENTINEL}", key=KEY):
        """The grant holds no text (TASK-CCU-001); the text rides beside it, on standard input."""
        return {"params": {"session": name, "agent": agent, "conversation": conversation,
                           "length": len(text.encode("utf-8")), "digest": cs.text_digest(text), "key": key},
                "stdin": text.encode("utf-8")}

    def send(self, doc, stdin=None):
        doc = dict(doc)
        raw = doc.pop("stdin", b"") if stdin is None else stdin
        return NOGG.console_ticket_chat_send(None, doc, lambda: datetime(2026, 12, 14, tzinfo=timezone.utc),
                                             stdin=io.BytesIO(raw))

    def stored_text(self):
        return "".join(path.read_text(errors="replace") for path in self.home.rglob("*") if path.is_file())

    def test_planner_and_lead_are_sent_once_and_a_duplicate_does_not_resend(self):
        self.add("sf-planning-1", "planning", "claude", "conv-p")
        self.add("sf-lead-1", "lead", "codex", "conv-l")
        self.add("sf-lead-2", "lead", "pi", "pi-sess-1")
        for index, (name, agent, conversation) in enumerate((("sf-planning-1", "claude", "conv-p"),
                                                             ("sf-lead-1", "codex", "conv-l"),
                                                             ("sf-lead-2", "pi", "pi-sess-1"))):
            key = f"{index}b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d"
            first = self.send(self.grant(name, agent, conversation, key=key))
            self.assertEqual((first["session"], first["result"], first["repeat"]), (name, "started", False))
            again = self.send(self.grant(name, agent, conversation, key=key))
            self.assertEqual((again["result"], again["repeat"]), ("started", True))
            self.assertNotIn(SENTINEL, json.dumps(first) + json.dumps(again))
        self.assertEqual([name for name, _ in self.delivered], ["sf-planning-1", "sf-lead-1", "sf-lead-2"])
        self.assertNotIn(SENTINEL, self.stored_text(), "no receipt or session record keeps the text")

    def test_unsupported_roles_and_unready_sessions_refuse_before_delivery(self):
        self.add("sf-research-1", "researcher", "claude", "c1")
        self.add("sf-spec-1", "specialist:test-runner", "claude", "c2")
        self.add("sf-lead-stopped", "lead", "claude", "c3", state="stopped")
        self.add("nogg-orchestrator-other", "orchestrator", "claude", "c5")
        cases = (("sf-research-1", "claude", "c1", "unsupported_role"), ("sf-spec-1", "claude", "c2", "unsupported_role"),
                 ("sf-lead-stopped", "claude", "c3", "not_ready"), ("nogg-orchestrator-other", "claude", "c5", "not_orchestrator"),
                 ("sf-unrecorded", "claude", "c6", "unknown_session"))
        for name, agent, conversation, code in cases:
            with self.subTest(code=code), self.assertRaises(grants.GateRefused) as caught:
                self.send(self.grant(name, agent, conversation))
            self.assertEqual(caught.exception.code, code)
            self.assertNotIn(SENTINEL, str(caught.exception))
        for text in (f"!{SENTINEL}", f"/{SENTINEL}"):
            self.add("sf-lead-1", "lead", "claude", "c7")
            with self.assertRaises(grants.GateRefused) as caught:
                self.send(self.grant("sf-lead-1", "claude", "c7", text=text))
            self.assertEqual(caught.exception.code, "command_prefix")
        self.assertEqual(self.delivered, [], "nothing reached the session-send path")

    def test_unverified_delivery_is_reported_once_and_never_retried(self):
        self.add("sf-lead-1", "lead", "claude", "conv-l")
        self.fail_after_begin = True
        first = self.send(self.grant("sf-lead-1", "claude", "conv-l"))
        self.assertEqual(first["result"], "unverified")
        self.fail_after_begin = False
        again = self.send(self.grant("sf-lead-1", "claude", "conv-l"))
        self.assertEqual((again["result"], again["repeat"]), ("unverified", True))
        self.assertEqual(len(self.delivered), 1)
        self.assertNotIn(SENTINEL, self.stored_text())

    def test_missing_oversized_mismatched_or_granted_text_is_refused_before_delivery(self):
        self.add("sf-lead-1", "lead", "claude", "conv-l")
        doc = self.grant("sf-lead-1", "claude", "conv-l")
        cases = ((b"", "text_required"), (b"x" * (cs.TEXT_MAX_BYTES + 1), "too_long"), (b"\xff\xfe", "bad_field"),
                 (f"Andere Nachricht {SENTINEL}".encode(), "bad_grant"))
        for raw, code in cases:
            with self.subTest(code=code), self.assertRaises(grants.GateRefused) as caught:
                self.send(doc, stdin=raw)
            self.assertEqual(caught.exception.code, code)
            self.assertNotIn(SENTINEL, str(caught.exception))
        holding = {"params": {**doc["params"], "text": f"Bitte prüfe {SENTINEL}"}, "stdin": doc["stdin"]}
        with self.assertRaises(grants.GateRefused) as caught:
            self.send(holding)
        self.assertEqual(caught.exception.code, "bad_grant")
        self.assertEqual(self.delivered, [], "nothing reached the session-send path")
        self.assertNotIn(SENTINEL, self.stored_text())

    def test_the_delivered_text_is_the_exact_standard_input(self):
        self.add("sf-planning-1", "planning", "pi", "pi-p")
        text = f"Zeile 1 {SENTINEL}\n\n  Zeile 2 mit $HOME\tEnde"
        self.assertEqual(self.send(self.grant("sf-planning-1", "pi", "pi-p", text=text))["result"], "started")
        self.assertEqual(self.delivered, [("sf-planning-1", text)])
        self.assertNotIn(SENTINEL, self.stored_text())

    def test_the_orchestrator_path_is_unchanged(self):
        self.add(ORCH, "orchestrator", "codex", "thread-o")
        self.route = "codex queue"
        self.assertEqual(self.send(self.grant(ORCH, "codex", "thread-o"))["result"], "queued")
        self.add(ORCH, "orchestrator", "pi", "pi-o")
        with self.assertRaises(grants.GateRefused) as caught:
            self.send(self.grant(ORCH, "pi", "pi-o", key="9b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d"))
        self.assertEqual(caught.exception.code, "unsupported_agent")


if __name__ == "__main__":
    unittest.main()
