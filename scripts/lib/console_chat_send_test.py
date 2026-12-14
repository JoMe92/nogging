#!/usr/bin/env python3
"""Small tests of the Console message checks (TASK-CVS-002)."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import console_chat_send as cs  # noqa: E402
import console_receipts as store  # noqa: E402
import console_ticket_grants as grants  # noqa: E402

SENTINEL = "SENTINEL-7f3c-do-not-store"
KEY = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d"


def fields(text=f"Bitte prüfe {SENTINEL}", **over):
    doc = {"session": "nogg-orchestrator-demo", "agent": "claude", "conversation": "conv-1", "text": text,
           "length": len(text.encode("utf-8")), "digest": cs.text_digest(text), "key": KEY}
    doc.update(over)
    return doc


RECORD = {"name": "nogg-orchestrator-demo", "role": "orchestrator", "agent": "claude", "claude_session_id": "conv-1"}


class FieldTests(unittest.TestCase):
    def test_accepts_a_bounded_matching_message(self):
        checked = cs.check_fields(fields())
        self.assertEqual(checked["length"], len(fields()["text"].encode("utf-8")))

    def test_refuses_too_long_empty_hidden_and_mismatched(self):
        long = "x" * (cs.TEXT_MAX_BYTES + 1)
        for doc, code in ((fields(long), "too_long"), (fields("   "), "bad_field"),
                          (fields("a\u202eb"), "bad_field"), (fields("a\u00adb"), "bad_field"), (fields("a\U000e0001b"), "bad_field"), (fields("a\x1bb"), "bad_field"),
                          ({**fields(), "digest": "0" * 64}, "bad_grant"), ({**fields(), "length": 3}, "bad_grant"),
                          ({**fields(), "agent": "antigravity"}, "unsupported_agent"), ({**fields(), "key": "nope"}, "bad_field")):
            with self.assertRaises(cs.Refused) as caught:
                cs.check_fields(doc)
            self.assertEqual(caught.exception.code, code)
            self.assertNotIn(SENTINEL, caught.exception.message)

    def test_refuses_shell_and_slash_prefixes(self):
        for text in ("!ls -la", "/clear", "  \n /compact", "\t!ls"):
            with self.assertRaises(cs.Refused) as caught:
                cs.check_fields(fields(text))
            self.assertEqual(caught.exception.code, "command_prefix")
        self.assertEqual(cs.check_fields(fields("Pfad a/b und !wichtig"))["text"], "Pfad a/b und !wichtig")

    def test_multi_line_text_stays_literal(self):
        text = "Zeile 1\n\nZeile 2 mit $HOME und `x`\n\tEnde"
        self.assertEqual(cs.check_fields(fields(text))["text"], text)

    def test_exactly_the_limit_passes(self):
        cs.check_fields(fields("ä" * (cs.TEXT_MAX_BYTES // 2)))

    def test_checked_text_reaches_the_pane_literally_as_one_bracketed_paste(self):
        from session_backend_tmux import TmuxBackend
        text = "Zeile 1\n\n  Zeile 2 mit $HOME, `x` und \\n\n\tEnde"
        calls = []
        backend = TmuxBackend({}, run=None, invoke=lambda *args, **kw: calls.append((args, kw.get("stdin"))))
        backend.send_text({"name": "nogg-orchestrator-demo"}, cs.check_fields(fields(text))["text"])
        loads = [stdin for args, stdin in calls if args[0] == "load-buffer"]
        pastes = [args for args, _ in calls if args[0] == "paste-buffer"]
        self.assertEqual(loads, [text], "the text travels on stdin, unchanged")
        self.assertEqual(len(pastes), 1, "a multi-line message is one paste")
        self.assertIn("-p", pastes[0], "bracketed paste: the agent reads it as pasted text")
        self.assertFalse(any(args[0] == "send-keys" for args, _ in calls), "pasting never submits")


class TargetTests(unittest.TestCase):
    def check(self, record, state="running", name="nogg-orchestrator-demo"):
        cs.check_target(record, cs.check_fields(fields()), orchestrator_name=name, state=state)

    def test_ready_recorded_orchestrator_passes(self):
        self.check(RECORD)

    def test_refusals(self):
        cases = ((None, "running", "unknown_session"), ({**RECORD, "role": "researcher"}, "running", "unsupported_role"),
                 ({**RECORD, "role": "specialist:backend-engineer"}, "running", "unsupported_role"),
                 ({**RECORD, "agent": "pi"}, "running", "unsupported_agent"),
                 ({**RECORD, "claude_session_id": "conv-2"}, "running", "stale_target"),
                 (RECORD, "stopped", "not_ready"), (RECORD, None, "not_ready"))
        for record, state, code in cases:
            with self.assertRaises(cs.Refused) as caught:
                self.check(record, state)
            self.assertEqual(caught.exception.code, code)
        with self.assertRaises(cs.Refused) as caught:
            self.check(RECORD, name="nogg-orchestrator-other")
        self.assertEqual(caught.exception.code, "not_orchestrator")


class RoleTargetTests(unittest.TestCase):
    """TASK-CAG-002: a recorded Planner or Lead takes a message; no other role does."""

    def check(self, record, *, state="running", **over):
        sent = cs.check_fields(fields(session=record.get("name", "x"), **over))
        cs.check_target(record, sent, orchestrator_name="nogg-orchestrator-demo", state=state)

    def test_ready_planner_and_lead_of_every_runtime_pass(self):
        for role in ("planning", "lead", None):
            for agent, field in cs.IDENTITY_FIELD.items():
                record = {"name": "sf-lead-x", "agent": agent, field: "conv-9", **({"role": role} if role else {})}
                self.check(record, agent=agent, conversation="conv-9")

    def test_planner_and_lead_refusals(self):
        lead = {"name": "sf-lead-x", "role": "lead", "agent": "codex", "codex_thread_id": "conv-9"}
        cases = (({**lead, "role": "researcher"}, "running", "unsupported_role"),
                 ({**lead, "role": "specialist:test-runner"}, "running", "unsupported_role"),
                 ({**lead, "agent": "antigravity"}, "running", "unsupported_agent"),
                 ({**lead, "codex_thread_id": "conv-other"}, "running", "stale_target"),
                 ({**lead, "codex_thread_id": None}, "running", "stale_target"),
                 (lead, "stopped", "not_ready"), (lead, "starting", "not_ready"), (lead, None, "not_ready"))
        for record, state, code in cases:
            with self.subTest(code=code, state=state), self.assertRaises(cs.Refused) as caught:
                self.check(record, state=state, agent="codex", conversation="conv-9")
            self.assertEqual(caught.exception.code, code)

    def test_pi_orchestrator_is_still_refused(self):
        record = {**RECORD, "agent": "pi", "pi_session_id": "conv-1"}
        with self.assertRaises(cs.Refused) as caught:
            cs.check_target(record, cs.check_fields(fields(agent="pi")), orchestrator_name=RECORD["name"], state="running")
        self.assertEqual(caught.exception.code, "unsupported_agent")

    def test_command_markers_are_refused_for_a_lead(self):
        for text in ("!ls", "/clear", "  /model", "\t!pwd"):
            with self.subTest(text=text), self.assertRaises(cs.Refused) as caught:
                cs.check_fields(fields(text=text, session="sf-lead-x"))
            self.assertEqual(caught.exception.code, "command_prefix")


class ReceiptTests(unittest.TestCase):
    def test_outcomes(self):
        self.assertEqual(cs.outcome_of("submitted"), "started")
        self.assertEqual(cs.outcome_of("codex queue"), "queued")
        self.assertEqual(cs.outcome_of("pane unverified"), "unverified")
        self.assertEqual(cs.outcome_of(None), "unverified")

    def test_repeat_reports_the_first_outcome_and_pending_is_unverified(self):
        checked = cs.check_fields(fields())
        self.assertIsNone(cs.prior_outcome(None, checked))
        self.assertEqual(cs.prior_outcome(cs.receipt(checked, "queued", "t"), checked), "queued")
        self.assertEqual(cs.prior_outcome(cs.receipt(checked, "pending", "t"), checked), "unverified")
        for field, value in (("digest", "1" * 64), ("conversation", "conv-2"), ("agent", "codex")):
            with self.assertRaises(cs.Refused):
                cs.prior_outcome({**cs.receipt(checked, "started", "t"), field: value}, checked)

    def test_receipt_and_result_hold_no_text(self):
        checked = cs.check_fields(fields())
        with tempfile.TemporaryDirectory() as tmp:
            directory = store.private_dir(Path(tmp) / "chat-sends")
            issue = cs.receipt_issue(KEY)
            store.write(directory, issue, cs.receipt(checked, "started", "t"))
            raw = (directory / f"{issue}.json").read_text()
        self.assertNotIn(SENTINEL, raw)
        self.assertNotIn(SENTINEL, json.dumps(cs.result(checked, "started", repeat=False)))
        self.assertEqual(json.loads(raw)["digest"], checked["digest"])


class ReadTextTests(unittest.TestCase):
    def test_standard_input_is_bounded_utf8_and_required(self):
        import io
        self.assertEqual(cs.read_text(io.BytesIO("Grüße\n".encode())), "Grüße\n")
        self.assertEqual(len(cs.read_text(io.BytesIO(b"x" * cs.TEXT_MAX_BYTES))), cs.TEXT_MAX_BYTES)
        for raw, code in ((None, "text_required"), (b"", "text_required"),
                          (b"x" * (cs.TEXT_MAX_BYTES + 1), "too_long"), (b"\xc3", "bad_field")):
            with self.subTest(code=code), self.assertRaises(cs.Refused) as caught:
                cs.read_text(None if raw is None else io.BytesIO(raw))
            self.assertEqual(caught.exception.code, code)


class GrantTests(unittest.TestCase):
    def test_chat_send_grant_needs_every_field(self):
        from datetime import datetime, timedelta, timezone
        now = datetime.now(timezone.utc)
        granted = {k: v for k, v in fields().items() if k != "text"}
        doc = {"action": "chat.send", "ticket": None, "params": granted,
               "created_at": now.isoformat(), "expires_at": (now + timedelta(seconds=60)).isoformat()}
        grants.check_grant(doc, action="chat.send", ticket=None, plan_commit=None, now=now)
        # TASK-CCU-001: the text travels on standard input; a grant that holds it is refused.
        with self.assertRaises(grants.GateRefused):
            grants.check_grant({**doc, "params": fields()}, action="chat.send", ticket=None, plan_commit=None, now=now)
        partial = {**doc, "params": {k: v for k, v in granted.items() if k != "digest"}}
        with self.assertRaises(grants.GateRefused):
            grants.check_grant(partial, action="chat.send", ticket=None, plan_commit=None, now=now)
        with self.assertRaises(grants.GateRefused):
            grants.check_grant(doc, action="chat.send", ticket=None, plan_commit=None, now=now + timedelta(seconds=200))

    def test_gate_needs_a_grant_for_the_console(self):
        with self.assertRaises(grants.GateRefused):
            grants.check_gate("chat-send", "unknown", ticket=None)
        with self.assertRaises(grants.GateRefused):
            grants.check_gate("chat-send", "session", ticket=None)


if __name__ == "__main__":
    unittest.main()
