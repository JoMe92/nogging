"""Small transcript parser and cursor contract tests for ``nogg api chat``."""
from __future__ import annotations

import json
import os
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


PI_ID = "aeff2846-0817-4bda-b5a7-74f2f6ee8911"
OTHER_PI_ID = "beff2846-0817-4bda-b5a7-74f2f6ee8912"


def pi_msg(role: str, text: str) -> dict:
    return {"type": "message", "message": {"role": role, "content": [{"type": "thinking", "thinking": "hidden"},
                                                                       {"type": "text", "text": text}]}}


class SenderFixture:
    """The shared fixture of the receipt and specialist sender tests; it defines no test (TASK-CCA-001)."""

    ROLE = "lead"

    def setUp(self):
        import console_chat_send as cs
        import console_receipts as store
        self.cs, self.store = cs, store
        self.temp = tempfile.TemporaryDirectory(prefix="nogg-chat-sent-")
        self.base = Path(self.temp.name)
        self.home = self.base / "home"
        self.sends = store.private_dir(self.base / "sends")
        self.session = {"name": "sf-lead-x", "role": "lead", "agent": "claude",
                        "working_dir": "/tmp/project", "claude_session_id": CLAUDE_ID}
        path = self.home / ".claude" / "projects" / "-tmp-project" / f"{CLAUDE_ID}.jsonl"
        path.parent.mkdir(parents=True)
        path.write_bytes(b"".join(row(item) for item in [
            claude("user", "You are in your worktree /x"), claude("user", "  mine\r\nnext\n"),
            claude("user", "old exact"), claude("user", "[nogg wake x]"), claude("assistant", "ok")]))

    def tearDown(self):
        self.temp.cleanup()

    def send(self, text, *, state="started", session="sf-lead-x", conversation=CLAUDE_ID, normal=True, key="k"):
        fields = {"session": session, "agent": "claude", "conversation": conversation, "length": len(text),
                  "digest": self.cs.text_digest(text), "key": key}
        if normal:
            fields["text"] = text
        doc = self.cs.receipt(fields, state, "2026-12-17T00:00:00Z")
        self.assertNotIn(text, json.dumps(doc), "a receipt never holds the text")
        self.store.write(self.sends, self.cs.receipt_issue(key), doc)

    def senders(self, record=None, sent_dir="default"):
        record = record or self.session
        data = chat.chat_data([record], record["name"], home=self.home, codex_home=self.home / ".codex",
                              redact=lambda v: v, scrub_secrets=lambda v: v,
                              sent_dir=self.sends if sent_dir == "default" else sent_dir)
        return [m["sender"] for m in data["messages"]]

    def transcript(self, agent, texts, role=None):
        """A Claude, Codex or Pi transcript of ``agent`` holding ``texts`` as user rows, then one agent reply."""
        role = role or self.ROLE
        name = f"sf-specialist-{agent}" if role.startswith("specialist") else f"sf-{role}-{agent}"
        base = {"name": name, "role": role, "agent": agent, "working_dir": "/tmp/project"}
        if agent == "claude":
            path = self.home / ".claude" / "projects" / "-tmp-project" / f"{CLAUDE_ID}.jsonl"
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"".join(row(claude("user", t)) for t in texts) + row(claude("assistant", "ok")))
            return {**base, "claude_session_id": CLAUDE_ID}, CLAUDE_ID
        if agent == "codex":
            path = self.home / ".codex" / "sessions" / "2026" / "12" / "17" / f"rollout-2026-12-17-{CODEX_ID}.jsonl"
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(row(codex_meta(CODEX_ID)) + b"".join(row(codex_user(t)) for t in texts)
                             + row(codex_assistant("ok")))
            return {**base, "codex_thread_id": CODEX_ID}, CODEX_ID
        path = self.home / ".pi" / "agent" / "sessions" / "--tmp-project--" / f"2026-12-17T00-00-00-000Z_{PI_ID}.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(row({"type": "session", "version": 3, "id": PI_ID, "cwd": "/tmp/project"})
                         + b"".join(row(pi_msg("user", t)) for t in texts) + row(pi_msg("assistant", "ok")))
        return {**base, "pi_session_id": PI_ID, "pi_session_file": str(path)}, PI_ID

    def clear(self):
        for old in self.sends.glob("*.json"):
            old.unlink()



class SentOnlyTests(SenderFixture, unittest.TestCase):
    """TASK-CX5-003 (design Decision 3): outside the Orchestrator, only the Console's own sends are the owner's."""

    def runtime_record(self, agent, role):
        """A Claude, Codex or Pi transcript with a kickoff, a Console send and a delivery."""
        texts = ["You are in your worktree /x", "Orchestrator: claim SPEC-1", "Nogging dispatcher: wake", "mine\r\nnext\n"]
        return self.transcript(agent, texts + ["[nogg wake]"], role)

    def test_kickoffs_are_input_and_console_sends_are_the_owners(self):
        self.assertEqual(self.senders(), ["input", "input", "input", "system", "agent"])
        self.send("mine\nnext", key="a")
        self.send("old exact", normal=False, key="b")
        self.assertEqual(self.senders(), ["input", "owner", "owner", "system", "agent"])

    def test_only_sends_to_this_session_and_conversation_match(self):
        self.send("mine\nnext", session="sf-lead-y", key="b")
        self.send("mine\nnext", conversation=CODEX_ID, key="c")
        self.send("mine\nnext", state="refused", key="e")
        self.assertEqual(self.senders()[1], "input")
        # TASK-HS6-004 (design Decision 4): a pending receipt is the Console's own send in flight.
        for state in ("pending", "queued", "unverified"):
            self.send("mine\nnext", state=state, key="d")
            self.assertEqual(self.senders()[1], "owner")

    def test_an_unreadable_or_missing_store_matches_nothing(self):
        self.send("mine\nnext", key="a")
        self.assertEqual(self.senders(sent_dir=None)[1], "input")
        self.assertEqual(self.senders(sent_dir=self.base / "absent")[1], "input")
        os.chmod(self.sends / f"{self.cs.receipt_issue('a')}.json", 0o644)
        self.assertEqual(self.senders()[1], "input", "a receipt that is not private matches nothing")

    def started(self, text, session="sf-lead-x", state="launched", key="s", first="sent"):
        import console_session_start as ss
        starts = self.store.private_dir(self.base / "started")
        doc = {"key": key, "agent": "claude", "tier": "standard", "length": len(text),
               "digest": ss.text_digest(text), "state": state, "at": "2026-12-20T00:00:00Z",
               "planning_id": "console-0a1b2c3d"}
        if state == "launched":
            doc.update(session=session, first_message=first)
        self.store.write(starts, ss.receipt_issue(key), doc)
        return starts

    def start_senders(self, start_dir, record=None):
        record = record or self.session
        data = chat.chat_data([record], record["name"], home=self.home, codex_home=self.home / ".codex",
                              redact=lambda v: v, scrub_secrets=lambda v: v, sent_dir=self.sends,
                              start_dir=start_dir)
        return [m["sender"] for m in data["messages"]]

    def test_the_start_receipts_first_message_is_the_owners_for_that_session_only(self):
        """TASK-HS3-005 (design Decision 4), medium: a real receipt folder and a transcript fixture."""
        record, _ = self.transcript("claude", ["  Plane X\r\n", "später"], role="planning")
        record["name"] = "sf-planning-a"
        starts = self.started("  Plane X\r\n", session="sf-planning-other")
        self.assertEqual(self.start_senders(starts, record), ["input", "input", "agent"])
        self.started("  Plane X\r\n", state="pending", key="p")
        self.assertEqual(self.start_senders(starts, record)[0], "input", "a pending start names no session")
        self.started("später", session="sf-planning-a", key="o")
        self.assertEqual(self.start_senders(starts, record)[1], "input", "only the first owner row can match")
        (starts / f"{__import__('console_session_start').receipt_issue('o')}.json").unlink()
        self.started("  Plane X\r\n", session="sf-planning-a", key="t")
        self.assertEqual(self.start_senders(starts, record), ["owner", "input", "agent"])
        self.assertEqual(self.start_senders(None, record)[0], "input")
        self.assertEqual(self.start_senders(self.base / "absent", record)[0], "input")
        os.chmod(starts / f"{__import__('console_session_start').receipt_issue('t')}.json", 0o644)
        self.assertEqual(self.start_senders(starts, record)[0], "input", "an unreadable receipt matches nothing")

    def test_a_repeated_text_is_not_the_owners_through_the_start_receipt(self):
        record, _ = self.transcript("claude", ["Plane X", "Plane X"], role="planning")
        record["name"] = "sf-planning-a"
        starts = self.started("Plane X", session="sf-planning-a")
        self.assertEqual(self.start_senders(starts, record), ["owner", "input", "agent"])
        self.send("Plane X", session="sf-planning-a", key="r")
        self.assertEqual(self.start_senders(starts, record), ["owner", "owner", "agent"],
                         "a send receipt still matches as before")

    def test_a_failed_first_message_matches_nothing(self):
        record, _ = self.transcript("claude", ["Plane X"], role="planning")
        record["name"] = "sf-planning-a"
        starts = self.started("Plane X", session="sf-planning-a", first="failed")
        self.assertEqual(self.start_senders(starts, record), ["input", "agent"])

    def test_the_lookup_reads_at_most_the_newest_receipts(self):
        self.send("mine\nnext", key="a")
        os.utime(self.sends / f"{self.cs.receipt_issue('a')}.json", ns=(1, 1))
        for index in range(3):
            self.send(f"other {index}", key=f"n{index}")
        with patch.object(self.cs, "MAX_SENT_RECEIPTS", 3):
            normal, _ = self.cs.sent_digests(self.sends, "sf-lead-x", CLAUDE_ID, read=self.store.read, limit=3)
        self.assertNotIn(self.cs.normal_digest("mine\nnext"), normal)
        self.assertEqual(self.cs.MAX_SENT_RECEIPTS, 500)

    def test_claude_codex_and_pi_planner_and_lead_transcripts(self):
        for agent in ("claude", "codex", "pi"):
            for role in ("planning", "lead"):
                with self.subTest(agent=agent, role=role):
                    for old in self.sends.glob("*.json"):
                        old.unlink()
                    record, conversation = self.runtime_record(agent, role)
                    self.assertEqual(self.senders(record), ["input"] * 4 + ["system", "agent"], "fail closed without a receipt")
                    self.send("  mine\nnext  ", session=record["name"], conversation=conversation, key=f"{agent}{role}")
                    self.assertEqual(self.senders(record), ["input"] * 3 + ["owner", "system", "agent"])
                    self.assertEqual(self.senders(record, sent_dir=None), ["input"] * 4 + ["system", "agent"])

    def test_the_orchestrator_keeps_the_old_rule(self):
        record = {**self.session, "role": "orchestrator", "name": "nogg-orchestrator-claude"}
        self.assertEqual(self.senders(record), ["owner", "owner", "owner", "system", "agent"])


class SharedIdentityTests(SenderFixture, unittest.TestCase):
    """TASK-CCA-003 (design Decision 3): the read takes its identity rules from the send module."""

    def test_the_read_module_has_no_identity_rules_of_its_own(self):
        self.assertIs(chat.IDENTITY_FIELD, self.cs.IDENTITY_FIELD)
        self.assertIs(chat.SESSION_NAME, self.cs.SESSION_NAME)

    def test_a_read_answer_names_the_same_identity_for_each_runtime(self):
        for agent in ("claude", "codex", "pi"):
            with self.subTest(agent=agent):
                record, conversation = self.transcript(agent, ["hi"])
                data = chat.chat_data([record], record["name"], home=self.home, codex_home=self.home / ".codex",
                                      redact=lambda v: v, scrub_secrets=lambda v: v, sent_dir=self.sends)
                self.assertEqual(data["identity"], {"session": record["name"], "agent": agent, "role": "lead",
                                                    "conversation": conversation})

    def test_the_unread_read_reports_an_unshaped_pi_identity_as_no_conversation(self):
        record = {"name": "sf-lead-pi", "role": "lead", "agent": "pi", "working_dir": "/tmp/project",
                  "pi_session_id": "../not shaped"}
        answer = chat.unread_data([record], home=self.home, codex_home=self.home / ".codex",
                                  redact=lambda v: v, scrub_secrets=lambda v: v)
        self.assertIsNone(answer["conversations"][0]["identity"]["conversation"])

    def test_carriage_returns_and_a_trailing_blank_line_match_in_a_pi_lead(self):
        text = "mine\r\nnext\rlast\r\n\r\n"
        record, conversation = self.transcript("pi", ["kickoff", text])
        self.assertEqual(self.senders(record), ["input", "input", "agent"])
        self.send(text, session=record["name"], conversation=conversation, key="pi")
        self.assertEqual(self.senders(record), ["input", "owner", "agent"])

    def test_the_normal_digest_applies_the_shared_line_ending_rule(self):
        text = "  a\r\nb\rc\n\r\n"
        self.assertEqual(self.cs.unify_line_endings(text), "  a\nb\nc\n\n")
        self.assertEqual(self.cs.normal_digest(text), self.cs.text_digest(self.cs.unify_line_endings(text).strip()))


class SpecialistSenderTests(SenderFixture, unittest.TestCase):
    """TASK-CXH-003: the sender wrapper for specialists across Claude, Codex and Pi; hidden-character
    and paste cases read through it never become the owner's."""

    ROLE = "specialist:code-reviewer"

    def test_specialist_runtime_matrix_with_matched_and_unmatched_receipts(self):
        texts = ["You are a specialist for SPEC-1", "mine\r\nnext\n", "[nogg wake] d"]
        for agent in ("claude", "codex", "pi"):
            with self.subTest(agent=agent):
                self.clear()
                record, conversation = self.transcript(agent, texts)
                self.assertEqual(self.senders(record), ["input", "input", "system", "agent"], "fail closed")
                self.send("other text", session=record["name"], conversation=conversation, key=f"{agent}u")
                self.send("mine\nnext", session="sf-lead-x", conversation=conversation, key=f"{agent}s")
                self.assertEqual(self.senders(record), ["input", "input", "system", "agent"], "unmatched receipts")
                self.send("mine\nnext", session=record["name"], conversation=conversation, key=f"{agent}m")
                self.assertEqual(self.senders(record), ["input", "owner", "system", "agent"])
                self.send("[nogg wake] d", session=record["name"], conversation=conversation, key=f"{agent}d")
                self.assertEqual(self.senders(record)[2], "system", "a receipt never lifts a delivery")
                self.assertEqual(self.senders(record, sent_dir=None), ["input", "input", "system", "agent"])

    HIDDEN = ["\u200b[nogg wake] d", "\ufeff\u2060[nogg delivery] x", "\u2800\u3164[nogg wake] d",
              "\u202e\u2066<task-notification>x</task-notification>", "\u034f\ufe0f[nogg wake] d"]

    def test_hidden_prefixes_through_the_wrapper_never_become_the_owner(self):
        for agent in ("claude", "codex", "pi"):
            for role in (self.ROLE, "lead"):
                with self.subTest(agent=agent, role=role):
                    self.clear()
                    record, conversation = self.transcript(agent, self.HIDDEN + ["hi\u200b there"])
                    record = {**record, "role": role}
                    for index, text in enumerate(self.HIDDEN):
                        self.send(text, session=record["name"], conversation=conversation, key=f"h{index}")
                    senders = self.senders(record)
                    self.assertEqual(senders[:len(self.HIDDEN)], ["system"] * len(self.HIDDEN))
                    self.assertEqual(senders[len(self.HIDDEN)], "input", "hidden text without its receipt")

    def test_paste_cases_through_the_wrapper(self):
        machine = [pasted("[nogg wake] d"), '<pasted_content id="a">\n[nogg wake] d',
                   pasted("\u200b[nogg wake] d"), '</pasted_content id="a"> [nogg wake] d',
                   pasted("<task-notification>x</task-notification>")]
        record, conversation = self.transcript("claude", machine + [pasted("please look")])
        for index, text in enumerate(machine):
            self.send(text, session=record["name"], conversation=conversation, key=f"p{index}")
        self.assertEqual(self.senders(record), ["system"] * len(machine) + ["input", "agent"])
        self.send("please look", session=record["name"], conversation=conversation, key="own")
        self.assertEqual(self.senders(record)[-2], "owner", "a Console paste send stays the owner's")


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

    def test_codex_chat_opens_with_a_large_header_and_a_start_date(self):
        record = {"name": "nogg-orchestrator-codex", "role": "orchestrator", "agent": "codex",
                  "working_dir": "/tmp/project", "codex_thread_id": CODEX_ID, "started_at": "2026-12-14T08:00:00Z"}
        self.records = [record]
        rollout = self.codex / "sessions" / "2026" / "12" / "14" / f"rollout-2026-12-14-{CODEX_ID}.jsonl"
        rollout.parent.mkdir(parents=True)
        meta = codex_meta(CODEX_ID)
        meta["payload"]["instructions"] = "x" * 19 * 1024
        rollout.write_bytes(row(meta) + row(codex_user("question")) + row(codex_assistant("answer")))
        data = chat.chat_data(self.records, record["name"], home=self.home, codex_home=self.codex,
                              redact=lambda value: value, scrub_secrets=lambda value: value)
        self.assertEqual([m["text"] for m in data["messages"]], ["question", "answer"])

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

    def test_only_a_recorded_supervised_session_is_read(self):
        self.write_claude([claude("user", "secret")])
        for records, name in [([], self.session["name"]), ([{**self.session, "role": "loop"}], self.session["name"]),
                              ([{**self.session, "agent": "agy"}], self.session["name"]),
                              ([{**self.session, "role": "researcher"}], self.session["name"]),
                              (self.records, "another-session"), (self.records, "../escape")]:
            with self.assertRaises(chat.ChatUnavailable) as caught:
                chat.chat_data(records, name, home=self.home, codex_home=self.codex,
                               redact=lambda value: value, scrub_secrets=lambda value: value)
            self.assertEqual(caught.exception.code, "unknown_session")

    def test_planning_lead_and_specialist_sessions_are_eligible(self):
        self.write_claude([claude("user", "hello"), claude("assistant", "hi")])
        for role in ("orchestrator", "planning", "lead", "specialist:code-reviewer", None):
            record = {**self.session, "role": role}
            data = chat.chat_data([record], record["name"], home=self.home, codex_home=self.codex,
                                  redact=lambda value: value, scrub_secrets=lambda value: value)
            self.assertEqual(data["identity"]["role"], role or "lead")
            self.assertEqual([item["text"] for item in data["messages"]], ["hello", "hi"])

    def pi_record(self, name="sf-lead-pi", session_id=PI_ID, cwd="/tmp/project", header=None, file_id=None):
        directory = self.home / ".pi" / "agent" / "sessions" / "--tmp-project--"
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / f"2026-12-14T20-00-00-000Z_{file_id or session_id}.jsonl"
        head = header if header is not None else {"type": "session", "version": 3, "id": session_id, "cwd": cwd}
        path.write_bytes(row(head) + row({"type": "message", "message": {"role": "system", "content": "sys"}})
                         + row(pi_msg("user", f"ask {name}")) + row({"type": "custom_message", "content": "x"})
                         + row({"type": "message", "message": {"role": "toolResult", "content": [{"type": "text", "text": "tool"}]}})
                         + row(pi_msg("assistant", f"answer {name}")))
        return {"name": name, "role": "lead", "agent": "pi", "working_dir": "/tmp/project",
                "pi_session_id": session_id, "pi_session_file": str(path)}

    def read(self, records, name, **kw):
        return chat.chat_data(records, name, home=self.home, codex_home=self.codex,
                              redact=lambda value: value, scrub_secrets=lambda value: value, **kw)

    def test_pi_is_read_only_from_its_exactly_matched_recorded_file(self):
        record = self.pi_record()
        data = self.read([record], record["name"])
        self.assertEqual(data["identity"], {"session": "sf-lead-pi", "agent": "pi", "role": "lead", "conversation": PI_ID})
        self.assertEqual([(m["sender"], m["text"]) for m in data["messages"]],
                         [("input", "ask sf-lead-pi"), ("agent", "answer sf-lead-pi")])

    def test_pi_refuses_without_an_exact_identity_match(self):
        good = self.pi_record()
        other = self.pi_record(name="sf-other", session_id=OTHER_PI_ID)
        cases = [
            {k: v for k, v in good.items() if k != "pi_session_file"},
            {k: v for k, v in good.items() if k != "pi_session_id"},
            {**good, "pi_session_file": other["pi_session_file"]},
            {**good, "pi_session_file": "relative_" + PI_ID + ".jsonl"},
            {**good, "working_dir": "/tmp/elsewhere"},
            self.pi_record(name="sf-wrong-header", file_id=PI_ID, session_id=OTHER_PI_ID),
            self.pi_record(name="sf-fork", header={"type": "session", "id": PI_ID, "cwd": "/tmp/project", "parentSession": "x"}),
            self.pi_record(name="sf-noheader", header={"type": "message", "id": PI_ID, "cwd": "/tmp/project"}),
        ]
        cases[5] = {**cases[5], "pi_session_id": PI_ID}
        opened = []
        real_open = chat.os.open
        def spy(path, *args, **kwargs):
            opened.append(str(path))
            return real_open(path, *args, **kwargs)
        for record in cases:
            with self.subTest(record=record.get("name")), patch.object(chat.os, "open", spy), \
                    patch.object(chat.os, "scandir", side_effect=AssertionError("no search")):
                with self.assertRaises(chat.ChatUnavailable) as caught:
                    self.read([record], record["name"])
                self.assertIn(caught.exception.code, {"pi_identity_unverified", "transcript_unavailable", "transcript_missing"})
        self.assertTrue(all(path.endswith(".jsonl") for path in opened))

    def test_pi_file_must_resolve_inside_the_pi_sessions_root(self):
        record = self.pi_record()
        outside = self.base / "outside"
        outside.mkdir()
        target = outside / Path(record["pi_session_file"]).name
        target.write_bytes(Path(record["pi_session_file"]).read_bytes())
        link = self.home / ".pi" / "agent" / "sessions" / "--linked--"
        link.symlink_to(outside, target_is_directory=True)
        for path in (str(target), str(link / target.name)):
            with self.subTest(path=path), self.assertRaises(chat.ChatUnavailable) as caught:
                self.read([{**record, "pi_session_file": path}], record["name"])
            self.assertEqual(caught.exception.code, "pi_identity_unverified")

    def test_two_records_claiming_one_pi_transcript_are_refused(self):
        record = self.pi_record()
        for twin in ({**record, "name": "sf-twin"},
                     {**record, "name": "sf-twin", "pi_session_id": OTHER_PI_ID},
                     {**record, "name": "sf-twin", "pi_session_file": "/elsewhere/x.jsonl"}):
            with self.subTest(twin=twin), self.assertRaises(chat.ChatUnavailable) as caught:
                self.read([record, twin], record["name"])
            self.assertEqual(caught.exception.code, "pi_identity_unverified")

    def test_pi_token_like_secret_is_redacted(self):
        record = self.pi_record()
        path = Path(record["pi_session_file"])
        secret = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"
        with path.open("ab") as handle:
            handle.write(row(pi_msg("assistant", f"token {secret} and owner@example.com")))
        import session_signals as signals
        data = chat.chat_data([record], record["name"], home=self.home, codex_home=self.codex,
                              redact=lambda value: value, scrub_secrets=signals.scrub_secrets)
        dumped = json.dumps(data)
        self.assertNotIn(secret, dumped)
        self.assertNotIn("owner@example.com", dumped)
        self.assertIn("token", data["latest"]["text"])

    def test_cursors_stay_scoped_to_their_own_session(self):
        first, second = self.pi_record(), self.pi_record(name="sf-other", session_id=OTHER_PI_ID)
        records = [first, second]
        a = self.read(records, first["name"])
        b = self.read(records, second["name"])
        self.assertNotEqual(a["identity"]["conversation"], b["identity"]["conversation"])
        self.assertTrue(all("sf-other" not in m["text"] for m in a["messages"]))
        gap = self.read(records, second["name"], cursor=a["cursor"])
        self.assertTrue(all("sf-lead-pi" not in m["text"] for m in gap["messages"]))

    def test_cursor_gaps_are_bounded_and_invalid_cursors_reset(self):
        path = self.write_claude([claude("user", f"message-{index}") for index in range(5)])
        full = chat.chat_data(self.records, self.session["name"], home=self.home, codex_home=self.codex,
                              redact=lambda value: value, scrub_secrets=lambda value: value)
        gap = chat.chat_data(self.records, self.session["name"], cursor=full["messages"][1]["cursor"],
                             home=self.home, codex_home=self.codex, redact=lambda value: value,
                             scrub_secrets=lambda value: value)
        self.assertFalse(gap["reset"])
        self.assertEqual([m["text"] for m in gap["messages"]], ["message-2", "message-3", "message-4"])
        ahead = self.read(self.records, self.session["name"], cursor=full["cursor"] + 1)
        self.assertTrue(ahead["reset"])
        # A cursor below the first message of a complete snapshot misses nothing: no gap, no reset.
        early = self.read(self.records, self.session["name"], cursor=1)
        self.assertFalse(early["reset"] or early["gap"])
        self.assertEqual(len(early["messages"]), 5)
        self.assertIsNone(full["older"])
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


def queued(text: str, mode: str = "prompt") -> dict:
    return {"type": "attachment", "attachment": {"type": "queued_command", "prompt": text, "commandMode": mode}}


class ChatQueuedTests(unittest.TestCase):
    """TASK-CX3-001: a queued Claude message is a user-role row, shown once."""

    setUp, tearDown, write_claude = ChatApiTests.setUp, ChatApiTests.tearDown, ChatApiTests.write_claude

    def read(self, **kwargs) -> dict:
        return chat.chat_data(self.records, self.session["name"], home=self.home, codex_home=self.codex,
                              redact=lambda value: value, scrub_secrets=lambda value: value, **kwargs)

    def test_queued_rows_follow_the_sender_rule(self):
        self.assertEqual(chat.claude_message(queued("hello owner"))["sender"], "owner")
        self.assertEqual(chat.claude_message(queued("[nogg delivery] x"))["sender"], "system")
        self.assertEqual(chat.claude_message(queued("<task-notification>x</task-notification>"))["sender"], "system")
        self.assertIsNone(chat.claude_message(queued("/compact", "slash")))
        self.assertIsNone(chat.claude_message(queued("ls", "bash")))
        self.assertIsNone(chat.claude_message({"type": "attachment", "attachment": {"type": "file"}}))

    def test_queued_owner_text_sits_at_its_cursor_and_shows_once(self):
        path = self.write_claude([claude("user", "a"), queued("late note"), claude("assistant", "b"),
                                  claude("user", "late note"), claude("assistant", "c")])
        snap = self.read()
        self.assertEqual([(m["sender"], m["text"]) for m in snap["messages"]],
                         [("owner", "a"), ("owner", "late note"), ("agent", "b"), ("agent", "c")])
        self.assertTrue(all("queued" not in m for m in snap["messages"]))
        lines = path.read_bytes().split(b"\n")
        self.assertEqual(snap["messages"][1]["cursor"], sum(len(x) + 1 for x in lines[:2]))

    def test_a_repeat_with_another_sender_or_after_another_user_row_is_kept(self):
        self.write_claude([queued("same"), {**claude("user", "same"), "isMeta": True},
                           queued("again"), claude("user", "other"), claude("user", "again")])
        self.assertEqual([(m["sender"], m["text"]) for m in self.read()["messages"]],
                         [("owner", "same"), ("system", "same"), ("owner", "again"),
                          ("owner", "other"), ("owner", "again")])

    def test_resume_and_older_page_contain_it_once(self):
        path = self.write_claude([claude("user", "a")])
        first = self.read()
        with path.open("ab") as handle:
            handle.write(row(queued("queued text")) + row(claude("assistant", "b")))
        resumed = self.read(cursor=first["cursor"])
        self.assertEqual([m["text"] for m in resumed["messages"]].count("queued text"), 1)
        end = path.stat().st_size
        page = self.read(before=end)
        self.assertEqual([m["text"] for m in page["messages"]].count("queued text"), 1)


class ChatSourceTimeTests(unittest.TestCase):
    """TASK-CCU-005: each supported adapter carries the recorded source time, or none."""

    def test_source_time_normalizes_recorded_values_and_refuses_guesses(self):
        self.assertEqual(chat.source_time("2026-12-14T20:01:02.345Z"), "2026-12-14T20:01:02.345Z")
        self.assertEqual(chat.source_time("2026-12-14T21:01:02+01:00"), "2026-12-14T20:01:02.000Z")
        self.assertEqual(chat.source_time(1797278462345), "2026-12-14T20:01:02.345Z")
        for value in (None, "", "yesterday", "2026-12-14T20:01:02", True, -1, 10 ** 15, "x" * 80, [], {}):
            self.assertIsNone(chat.source_time(value), value)
        self.assertEqual(chat.source_time(None, "bad", "2026-01-01T00:00:00Z"), "2026-01-01T00:00:00.000Z")

    def test_source_time_lives_in_its_own_pure_module(self):
        # TASK-AJC-001: the chat reader re-exports the one normalization rule, unchanged.
        import console_chat_time as ct
        self.assertIs(chat.source_time, ct.source_time)
        self.assertEqual(ct.source_time("2026-12-14T20:01:02.345z"), "2026-12-14T20:01:02.345Z")
        self.assertEqual(ct.source_time(" 2026-12-14T20:01:02.3456+00:00 "), "2026-12-14T20:01:02.345Z")
        self.assertEqual(ct.source_time(1797278462345.9), "2026-12-14T20:01:02.345Z")
        for value in (0, 1e14, float("nan"), "1999-12-31T23:59:59Z", "2026-13-01T00:00:00Z"):
            self.assertIsNone(ct.source_time(value), value)
        self.assertIsNone(ct.source_time())
        self.assertEqual(ct.source_time(1797278462345, "2026-01-01T00:00:00Z"), "2026-12-14T20:01:02.345Z")

    def test_each_adapter_keeps_its_row_time(self):
        stamp = "2026-12-14T20:01:02.345Z"
        self.assertEqual(chat.claude_message({**claude("user", "hi"), "timestamp": stamp})["time"], stamp)
        self.assertIsNone(chat.claude_message(claude("assistant", "hi"))["time"])
        self.assertEqual(chat.codex_message({**codex_user("q"), "timestamp": stamp})["time"], stamp)
        self.assertEqual(chat.codex_message({**codex_assistant("a"), "timestamp": stamp})["time"], stamp)
        self.assertIsNone(chat.codex_message(codex_user("q"))["time"])
        self.assertEqual(chat.pi_message({**pi_msg("user", "p"), "timestamp": stamp})["time"], stamp)
        nested = pi_msg("assistant", "p")
        nested["message"]["timestamp"] = 1797278462345
        self.assertEqual(chat.pi_message(nested)["time"], stamp)
        self.assertIsNone(chat.pi_message(pi_msg("user", "p"))["time"])

    def test_times_survive_snapshot_resume_and_pages_for_every_runtime(self):
        with tempfile.TemporaryDirectory(prefix="nogg-chat-time-") as temp:
            home = Path(temp)
            stamps = [f"2026-12-14T20:00:{index:02d}.000Z" for index in range(3)]
            claude_path = home / ".claude" / "projects" / "-tmp-project" / f"{CLAUDE_ID}.jsonl"
            claude_path.parent.mkdir(parents=True)
            claude_path.write_bytes(row({**claude("user", "c0"), "timestamp": stamps[0]})
                                    + row({**claude("assistant", "c1"), "timestamp": stamps[1]})
                                    + row(claude("user", "c2")))
            rollout = home / ".codex" / "sessions" / "2026" / "12" / "14" / f"rollout-{CODEX_ID}.jsonl"
            rollout.parent.mkdir(parents=True)
            rollout.write_bytes(row(codex_meta(CODEX_ID)) + row({**codex_user("x0"), "timestamp": stamps[0]})
                                + row({**codex_assistant("x1"), "timestamp": stamps[1]}) + row(codex_user("x2")))
            pi_dir = home / ".pi" / "agent" / "sessions" / "--tmp-project--"
            pi_dir.mkdir(parents=True)
            pi_path = pi_dir / f"2026-12-14T20-00-00-000Z_{PI_ID}.jsonl"
            pi_path.write_bytes(row({"type": "session", "id": PI_ID, "cwd": "/tmp/project"})
                                + row({**pi_msg("user", "p0"), "timestamp": stamps[0]})
                                + row({**pi_msg("assistant", "p1"), "timestamp": stamps[1]}) + row(pi_msg("user", "p2")))
            records = [
                {"name": "o-claude", "role": "orchestrator", "agent": "claude", "working_dir": "/tmp/project",
                 "claude_session_id": CLAUDE_ID},
                {"name": "o-codex", "role": "orchestrator", "agent": "codex", "working_dir": "/tmp/project",
                 "codex_thread_id": CODEX_ID},
                {"name": "l-pi", "role": "lead", "agent": "pi", "working_dir": "/tmp/project",
                 "pi_session_id": PI_ID, "pi_session_file": str(pi_path)},
            ]
            expected = [stamps[0], stamps[1], None]
            for record in records:
                def read(**kw):
                    return chat.chat_data(records, record["name"], home=home, codex_home=home / ".codex",
                                          redact=lambda value: value, scrub_secrets=lambda value: value, **kw)
                snapshot = read()
                self.assertEqual([m["time"] for m in snapshot["messages"]], expected, record["agent"])
                self.assertEqual(snapshot["first"]["time"], stamps[0])
                self.assertIsNone(snapshot["latest"]["time"])
                first_cursor = snapshot["messages"][0]["cursor"]
                resumed = read(cursor=first_cursor)
                self.assertEqual([m["time"] for m in resumed["messages"]], expected[1:], record["agent"])
                page = read(before=snapshot["cursor"])
                self.assertEqual([m["time"] for m in page["messages"]], expected, record["agent"])
                self.assertEqual(json.loads(json.dumps(page))["messages"][0]["time"], stamps[0])


class ChatHistoryPageTests(unittest.TestCase):
    """TASK-CCU-004: bounded pages toward older messages, gap answers and cursor refusals."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="nogg-chat-page-")
        self.home = Path(self.temp.name)
        self.records = [{"name": "nogg-orchestrator-claude", "role": "orchestrator", "agent": "claude",
                         "working_dir": "/tmp/project", "claude_session_id": CLAUDE_ID}]
        self.path = self.home / ".claude" / "projects" / "-tmp-project" / f"{CLAUDE_ID}.jsonl"
        self.path.parent.mkdir(parents=True)

    def tearDown(self):
        self.temp.cleanup()

    def write(self, count: int, start: int = 0, mode: str = "wb") -> None:
        noise = row({"type": "progress", "message": {"content": "tool"}})
        with self.path.open(mode) as handle:
            for index in range(start, start + count):
                handle.write(row(claude("user" if index % 2 else "assistant", f"m{index}")) + noise)

    def read(self, **kw):
        return chat.chat_data(self.records, self.records[0]["name"], home=self.home, codex_home=self.home,
                              redact=lambda value: value, scrub_secrets=lambda value: value, **kw)

    def all_pages(self, older):
        texts, pages = [], 0
        while older is not None:
            page = self.read(before=older)
            self.assertTrue(page["page"])
            self.assertLessEqual(len(page["messages"]), chat.MAX_PAGE_MESSAGES)
            self.assertTrue(all(m["cursor"] <= older for m in page["messages"]))
            cursors = [m["cursor"] for m in page["messages"]]
            self.assertEqual(cursors, sorted(set(cursors)))
            if page["older"] is not None:
                self.assertLess(page["older"], min(cursors) if cursors else older)
            texts = [m["text"] for m in page["messages"]] + texts
            older, pages = page["older"], pages + 1
        return texts, pages

    def test_pages_reach_every_message_once_and_in_order(self):
        self.write(237)
        snap = self.read()
        self.assertEqual(len(snap["messages"]), chat.MAX_SNAPSHOT_MESSAGES)
        self.assertLess(snap["older"], snap["floor"])
        older, pages = self.all_pages(snap["older"])
        self.assertEqual(pages, 3)
        self.assertEqual(older + [m["text"] for m in snap["messages"]], [f"m{i}" for i in range(237)])

    def test_page_boundary_is_exact_and_small_transcripts_end(self):
        self.write(3)
        snap = self.read()
        self.assertIsNone(snap["older"])
        last = snap["messages"][-1]["cursor"]
        self.assertEqual([m["text"] for m in self.read(before=last)["messages"]], ["m0", "m1", "m2"])
        self.assertEqual([m["text"] for m in self.read(before=last - 1)["messages"]], ["m0", "m1"])
        self.assertEqual(self.read(before=0), {"page": True, "identity": snap["identity"], "before": 0,
                                                 "older": None, "messages": []})

    def test_scan_budget_defers_instead_of_skipping(self):
        self.write(1)
        with self.path.open("ab") as handle:
            for _ in range(40):
                handle.write(row({"type": "progress", "content": "x" * 100_000}))
        self.write(1, start=1, mode="ab")
        snap = self.read()
        with patch.object(chat, "MAX_PAGE_SCAN_BYTES", 1024 * 1024), patch.object(chat, "PAGE_CHUNK_BYTES", 256 * 1024):
            page = self.read(before=snap["messages"][-1]["cursor"] - 1)
            self.assertEqual(page["messages"], [])
            self.assertIsNotNone(page["older"])
            texts, _ = self.all_pages(page["older"])
        self.assertEqual(texts, ["m0"])

    def test_resume_below_the_snapshot_is_a_gap_and_bad_cursors_are_refused(self):
        self.write(30)
        cursor = self.read()["cursor"]
        self.write(150, start=30, mode="ab")
        gap = self.read(cursor=cursor)
        self.assertTrue(gap["gap"])
        self.assertFalse(gap["reset"])
        self.assertGreater(gap["older"], cursor)
        missing, _ = self.all_pages(gap["older"])
        recovered = [t for t in missing if int(t[1:]) >= 30]
        self.assertEqual(recovered + [m["text"] for m in gap["messages"]], [f"m{i}" for i in range(30, 180)])
        shrunk = self.read(before=self.path.stat().st_size + 1)
        self.assertTrue(shrunk["reset"])
        for kw in ({"before": -1}, {"before": True}, {"before": "5"}, {"cursor": 1, "before": 1}):
            with self.subTest(kw=kw), self.assertRaises(chat.ChatUnavailable) as caught:
                self.read(**kw)
            self.assertEqual(caught.exception.code, "bad_cursor")


class ChatResumeCostTests(unittest.TestCase):
    """TASK-AIK-002: a resume redacts only what its answer needs and opens the transcript once."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="nogg-chat-cost-")
        self.home = Path(self.temp.name)
        self.records = [{"name": "nogg-orchestrator-claude", "role": "orchestrator", "agent": "claude",
                         "working_dir": "/tmp/project", "claude_session_id": CLAUDE_ID}]
        self.path = self.home / ".claude" / "projects" / "-tmp-project" / f"{CLAUDE_ID}.jsonl"
        self.path.parent.mkdir(parents=True)
        self.calls = 0

    def tearDown(self):
        self.temp.cleanup()

    def write(self, texts, mode="wb"):
        with self.path.open(mode) as handle:
            for index, text in enumerate(texts):
                handle.write(row(claude("user" if index % 2 else "assistant", text)))

    def redact(self, value):
        self.calls += 1
        return "" if value.startswith("SECRET") else value

    def read(self, **kw):
        self.calls = 0
        return chat.chat_data(self.records, self.records[0]["name"], home=self.home, codex_home=self.home,
                              redact=self.redact, scrub_secrets=lambda value: value, **kw)

    def test_a_resume_with_nothing_new_redacts_at_most_two_messages(self):
        self.write([f"m{n}" for n in range(80)])
        snap = self.read()
        resumed = self.read(cursor=snap["cursor"])
        self.assertLessEqual(self.calls, 2)
        self.assertEqual(resumed, {"reset": False, "gap": False, "identity": snap["identity"], "messages": [],
                                   "cursor": snap["cursor"], "floor": snap["floor"]})

    def test_a_resume_returns_exactly_the_new_messages(self):
        self.write([f"m{n}" for n in range(10)])
        cursor = self.read()["cursor"]
        self.write(["n1", "n2", "n3"], mode="ab")
        resumed = self.read(cursor=cursor)
        self.assertEqual([m["text"] for m in resumed["messages"]], ["n1", "n2", "n3"])
        self.assertLessEqual(self.calls, 4)
        self.assertEqual(resumed["floor"], self.read()["floor"])

    def test_a_newest_message_that_redacts_to_nothing_keeps_the_cursor_at_text(self):
        self.write(["SECRET 0", "m1", "m2", "SECRET 3"])
        snap = self.read()
        self.assertEqual(snap["latest"]["text"], "m2")
        resumed = self.read(cursor=snap["cursor"])
        self.assertEqual((resumed["cursor"], resumed["floor"], resumed["messages"]),
                         (snap["cursor"], snap["floor"], []))

    def test_gap_and_reset_carry_the_full_snapshot_with_the_first_message(self):
        self.write([f"m{n}" for n in range(150)])
        snap = self.read()
        self.assertEqual(snap["first"]["text"], "m0")
        gap = self.read(cursor=0)
        reset = self.read(cursor=snap["cursor"] + 1)
        self.assertTrue(gap["gap"])
        self.assertTrue(reset["reset"])
        for answer in (gap, reset):
            self.assertEqual({k: v for k, v in answer.items() if k not in ("gap", "reset")}, snap)

    def test_every_read_opens_the_transcript_once(self):
        self.write([f"m{n}" for n in range(120)])
        snap = self.read()
        real_open, opened = os.open, []
        def counting(path, *args, **kw):
            if str(path) == str(self.path):
                opened.append(path)
            return real_open(path, *args, **kw)
        for kw in ({}, {"cursor": snap["cursor"]}, {"cursor": 0}, {"before": snap["floor"]}):
            with self.subTest(kw=kw), patch.object(chat.os, "open", counting):
                opened.clear()
                self.read(**kw)
                self.assertEqual(len(opened), 1)


class SenderClassifierTests(unittest.TestCase):
    """TASK-CPX-003: machine-made user rows become system; owner and agent rows stay as before."""

    MACHINE = [
        "[nogg wake] SPEC-abc is ready",
        '[nogg keepwarm] No action. Answer "ok" and nothing else.',
        "<system-reminder>\nremember the rules\n</system-reminder>",
        "<system-reminder>a</system-reminder>\n<task-notification>b</task-notification>\n",
        "<command-name>/clear</command-name><command-message>clear</command-message>",
        "<local-command-stdout>done</local-command-stdout>",
        "# AGENTS.md instructions for /tmp/project\n\nrules",
        "<environment_context>\n<cwd>/tmp</cwd>\n</environment_context>",
        "<user_instructions>do this</user_instructions>",
    ]
    OWNER = [
        "please look at the build",
        "what does [nogg wake] mean?",
        "<system-reminder>x</system-reminder> and please also fix the test",
        "see # AGENTS.md instructions",
        "<system-reminder>unclosed",
        "<system-reminder>x</task-notification>",
        "<unknown-tag>x</unknown-tag>",
        "<system-reminder>a</system-reminder> <task-notification>b",
    ]

    def test_closed_tags_with_blanks_are_system(self):
        text = ("<system-reminder>a</system-reminder>\n \t<task-notification>b</task-notification>\n\n"
                "<command-name>/x</command-name> <local-command-stdout>ok</local-command-stdout>\n")
        self.assertEqual(chat.claude_message(claude("user", text))["sender"], "system")
        self.assertEqual(chat.codex_message(codex_user(text))["sender"], "system")
        self.assertEqual(chat.pi_message(pi_msg("user", text))["sender"], "system")

    def test_long_row_of_unclosed_openers_is_fast(self):
        import time
        opener = "<system-reminder>"
        text = opener * (256 * 1024 // len(opener))
        start = time.monotonic()
        self.assertEqual(chat.user_sender(text), "owner")
        self.assertLess(time.monotonic() - start, 5.0)

    def assert_fast(self, text, sender):
        import time
        start = time.monotonic()
        self.assertEqual(chat.user_sender(text), sender)
        self.assertLess(time.monotonic() - start, 5.0)

    def test_long_row_of_closed_tags_with_blanks_is_fast(self):
        unit = "<system-reminder>a</system-reminder> \n\t<task-notification>b</task-notification>\n "
        self.assert_fast(unit * (256 * 1024 // len(unit)), "system")

    def test_long_row_of_blanks_is_fast(self):
        self.assert_fast(" \t\n" * (256 * 1024 // 3), "owner")

    def test_long_unterminated_command_opener_is_fast(self):
        self.assert_fast("<command-" + "a" * (256 * 1024), "owner")

    def test_claude_tool_result_only_row_is_no_message(self):
        row = {"type": "user", "message": {"role": "user", "content": [
            {"type": "tool_result", "tool_use_id": "t1", "content": "output"}]}}
        self.assertIsNone(chat.claude_message(row))

    def test_each_adapter_maps_machine_rows_to_system(self):
        for text in self.MACHINE:
            with self.subTest(text=text):
                self.assertEqual(chat.claude_message(claude("user", text))["sender"], "system")
                self.assertEqual(chat.codex_message(codex_user(text))["sender"], "system")
                self.assertEqual(chat.pi_message(pi_msg("user", text))["sender"], "system")

    def test_owner_lines_and_assistant_rows_unchanged(self):
        for text in self.OWNER:
            with self.subTest(text=text):
                self.assertEqual(chat.claude_message(claude("user", text))["sender"], "owner")
                self.assertEqual(chat.codex_message(codex_user(text))["sender"], "owner")
                self.assertEqual(chat.pi_message(pi_msg("user", text))["sender"], "owner")
        for text in self.MACHINE + self.OWNER:
            with self.subTest(assistant=text):
                self.assertEqual(chat.claude_message(claude("assistant", text))["sender"], "agent")
                self.assertEqual(chat.codex_message(codex_assistant(text))["sender"], "agent")
                self.assertEqual(chat.pi_message(pi_msg("assistant", text))["sender"], "agent")

    def test_claude_meta_and_compaction_flags(self):
        for flag in ("isMeta", "isCompactSummary"):
            with self.subTest(flag=flag):
                value = {**claude("user", "This session is being continued"), flag: True}
                self.assertEqual(chat.claude_message(value)["sender"], "system")
                self.assertEqual(chat.claude_message({**value, "message": {"role": "assistant", "content": "x"}})["sender"], "agent")
        self.assertEqual(chat.claude_message({**claude("user", "hi"), "isMeta": "true"})["sender"], "owner")

    def test_codex_response_item_instruction_block(self):
        value = {"type": "response_item", "payload": {"type": "message", "role": "user",
                 "content": [{"type": "input_text", "text": "# AGENTS.md instructions for /x\n..."}]}}
        self.assertEqual(chat.codex_message(value)["sender"], "system")

    def test_system_text_still_redacted_and_bounded(self):
        message = chat.claude_message(claude("user", "[nogg wake] mail owner@example.com " + "x" * 100000))
        safe = chat._sanitize_messages([message], redact=lambda t: t, scrub_secrets=lambda t: t)
        self.assertEqual(safe[0]["sender"], "system")
        self.assertNotIn("owner@example.com", safe[0]["text"])
        self.assertLessEqual(len(safe[0]["text"].encode()), chat.MAX_MESSAGE_BYTES)


def ask(tool_id: str, questions: list[dict]) -> dict:
    return {"type": "assistant", "message": {"role": "assistant", "content": [
        {"type": "tool_use", "id": tool_id, "name": "AskUserQuestion", "input": {"questions": questions}}]}}


def answered(tool_id: str, text: str = "Your questions have been answered: \"Pick?\"=\"B\"") -> dict:
    return {"type": "user", "message": {"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": tool_id, "content": text}]}}


def choice_question(text: str = "Pick?", count: int = 3) -> dict:
    return {"question": text, "header": "Pick", "multiSelect": False,
            "options": [{"label": f"Label {n}", "description": f"Why {n}"} for n in range(count)]}


class ChatQuestionTests(unittest.TestCase):
    """TASK-CX3-003: a runtime question dialog shows as a question and its answer; other tools stay hidden."""

    setUp, tearDown, write_claude = ChatApiTests.setUp, ChatApiTests.tearDown, ChatApiTests.write_claude
    read = ChatQueuedTests.read

    def test_a_question_with_three_choices_is_one_agent_message(self):
        self.write_claude([ask("toolu_1", [choice_question()])])
        [message] = self.read()["messages"]
        self.assertEqual((message["sender"], message["kind"]), ("agent", "question"))
        self.assertIn("Pick?", message["text"])
        for n in range(3):
            self.assertIn(f"- Label {n} \u2014 Why {n}", message["text"])
        self.assertNotIn("question_id", message)

    def test_every_question_of_a_block_is_shown(self):
        self.write_claude([ask("toolu_1", [choice_question("First?"), choice_question("Second?", 2)])])
        text = self.read()["messages"][0]["text"]
        self.assertIn("First?", text)
        self.assertIn("Second?", text)

    def test_the_matching_answer_is_the_owner_and_others_yield_nothing(self):
        shell = {"type": "assistant", "message": {"role": "assistant", "content": [
            {"type": "tool_use", "id": "toolu_9", "name": "Bash", "input": {"command": "ls"}}]}}
        output = {"type": "user", "message": {"role": "user", "content": [
            {"type": "tool_result", "tool_use_id": "toolu_9", "content": "secret file list"}]}}
        self.write_claude([answered("toolu_0"), ask("toolu_1", [choice_question()]), shell, output,
                           answered("toolu_1"), answered("toolu_2")])
        messages = self.read()["messages"]
        self.assertEqual([(m["sender"], m.get("kind")) for m in messages], [("agent", "question"), ("owner", "answer")])
        self.assertTrue(messages[1]["text"].startswith("Your questions have been answered:"))
        self.assertNotIn("answer_to", messages[1])
        self.assertIsNone(chat.claude_message(shell))
        self.assertIsNone(chat.claude_message(output))

    def test_an_older_page_pairs_across_chunks(self):
        path = self.write_claude([ask("toolu_1", [choice_question()]), answered("toolu_1")])
        page = self.read(before=path.stat().st_size)
        self.assertEqual([m.get("kind") for m in page["messages"]], ["question", "answer"])

    def test_oversized_choice_text_is_bounded_and_markup_stays_data(self):
        big = {"question": "Q?", "options": [{"label": "<b>x</b>" + "L" * 2000, "description": "D" * 2000}] * 10}
        text = self.read_one([ask("toolu_1", [big] * 5)])["text"]
        self.assertIn("<b>x</b>", text)
        self.assertLessEqual(text.count("- "), chat.MAX_QUESTIONS * chat.MAX_CHOICES)
        self.assertLess(len(text), chat.MAX_QUESTIONS * chat.MAX_CHOICES * 720 + 5000)
        self.assertNotIn("L" * (chat.MAX_LABEL_CHARS + 1), text)

    def read_one(self, rows):
        self.write_claude(rows)
        return self.read()["messages"][0]


class ChatQueuedFollowUpTests(unittest.TestCase):
    """PR #992 review follow-ups on the queued-row rule (done with TASK-CX3-003)."""

    setUp, tearDown, write_claude = ChatApiTests.setUp, ChatApiTests.tearDown, ChatApiTests.write_claude
    read = ChatQueuedTests.read

    def test_queued_rows_pass_the_real_redact_and_scrub(self):
        import session_redaction
        import session_signals as signals
        secret = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"
        self.write_claude([queued(f"use {secret} api_key=hunter22 for owner@example.com")])
        data = chat.chat_data(self.records, self.session["name"], home=self.home, codex_home=self.codex,
                              redact=session_redaction.redact, scrub_secrets=signals.scrub_secrets)
        dumped = json.dumps(data)
        for leaked in (secret, "hunter22", "owner@example.com"):
            self.assertNotIn(leaked, dumped)
        self.assertEqual(data["messages"][0]["sender"], "owner")
        self.assertIn("use", data["messages"][0]["text"])

    def test_malformed_attachments_yield_nothing(self):
        for value in (None, "x", [], {"type": "queued_command"}, {"type": "queued_command", "commandMode": "prompt"},
                      {"type": "queued_command", "commandMode": "prompt", "prompt": 7},
                      {"type": "queued_command", "commandMode": "prompt", "prompt": "   "},
                      {"type": "queued_command", "commandMode": ["prompt"], "prompt": "x"}):
            self.assertIsNone(chat.claude_message({"type": "attachment", "attachment": value}), value)
        self.write_claude([{"type": "attachment", "attachment": {"type": "queued_command", "prompt": {"x": 1}}},
                           claude("assistant", "ok")])
        self.assertEqual([m["text"] for m in self.read()["messages"]], ["ok"])

    def test_a_repeat_after_the_resume_cursor_is_not_shown_again(self):
        path = self.write_claude([claude("user", "a"), queued("late")])
        first = self.read()
        self.assertEqual(first["messages"][-1]["text"], "late")
        with path.open("ab") as handle:
            handle.write(row(claude("assistant", "b")) + row(claude("user", "late")))
        resumed = self.read(cursor=first["cursor"])
        self.assertEqual([m["text"] for m in resumed["messages"]], ["b"])

    def test_a_pair_split_by_a_page_boundary_shows_once(self):
        filler = [claude("assistant", f"m{n}") for n in range(chat.MAX_PAGE_MESSAGES)]
        path = self.write_claude([claude("user", "a"), queued("late")] + filler + [claude("user", "late")])
        newer = self.read(before=path.stat().st_size)
        self.assertIsNotNone(newer["older"])
        older = self.read(before=newer["older"])
        texts = [m["text"] for m in older["messages"] + newer["messages"]]
        self.assertEqual(texts.count("late"), 1)
        self.assertEqual(texts.count("a"), 1)

    def test_a_snapshot_cut_between_a_pair_shows_it_once_with_the_older_page(self):
        filler = [claude("assistant", f"m{n}") for n in range(chat.MAX_SNAPSHOT_MESSAGES)]
        self.write_claude([queued("late")] + filler + [claude("user", "late")])
        snap = self.read()
        older = [m["text"] for m in self.read(before=snap["older"])["messages"]] if snap["older"] is not None else []
        self.assertEqual((older + [m["text"] for m in snap["messages"]]).count("late"), 1)


class ChatQuestionReviewTests(unittest.TestCase):
    """PR #994 security review: pairing across boundaries, flags and sanitising of questions."""

    setUp, tearDown, write_claude = ChatApiTests.setUp, ChatApiTests.tearDown, ChatApiTests.write_claude
    read = ChatQueuedTests.read

    def kinds(self, messages):
        return [m.get("kind") for m in messages if m.get("kind")]

    def test_an_answer_on_a_newer_page_than_its_question_is_kept(self):
        filler = [claude("assistant", f"m{n} " + "x" * 200) for n in range(20)]
        path = self.write_claude([ask("toolu_1", [choice_question()])] + filler + [answered("toolu_1")])
        with patch.object(chat, "PAGE_CHUNK_BYTES", 1024), patch.object(chat, "MAX_PAGE_SCAN_BYTES", 2048):
            newer = self.read(before=path.stat().st_size)
            self.assertNotIn("question", self.kinds(newer["messages"]))
            self.assertEqual(self.kinds(newer["messages"]), ["answer"])

    def test_an_answer_in_a_snapshot_whose_question_lies_before_the_tail_is_kept(self):
        filler = [claude("assistant", f"m{n} " + "x" * 200) for n in range(20)]
        self.write_claude([ask("toolu_1", [choice_question()])] + filler + [answered("toolu_1")])
        with patch.object(chat, "MAX_SNAPSHOT_BYTES", 2048):
            snap = self.read()
        self.assertEqual(self.kinds(snap["messages"]), ["answer"])

    def test_an_unmatched_prefixed_result_yields_nothing_on_the_page_path(self):
        path = self.write_claude([claude("user", "a"), answered("toolu_7"), claude("assistant", "b")])
        page = self.read(before=path.stat().st_size)
        self.assertEqual([m["text"] for m in page["messages"]], ["a", "b"])

    def test_a_repeated_question_id_is_answered_once(self):
        self.write_claude([ask("toolu_1", [choice_question()]), answered("toolu_1"),
                           ask("toolu_1", [choice_question("Again?")]), answered("toolu_1")])
        self.assertEqual(self.kinds(self.read()["messages"]), ["question", "answer", "question"])

    def test_flagged_or_delivered_answers_are_not_the_owner(self):
        meta = {**answered("toolu_1"), "isMeta": True}
        summary = {**answered("toolu_1"), "isCompactSummary": True}
        self.assertIsNone(chat.claude_message(meta))
        self.assertIsNone(chat.claude_message(summary))
        self.assertIsNone(chat.claude_message(answered("toolu_1", "[nogg x] Your questions have been answered: y")))

    def test_secrets_in_a_question_and_answer_pass_the_real_redact_and_scrub(self):
        import session_redaction
        import session_signals as signals
        secret = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"
        question = {"question": f"Use {secret}?", "options": [{"label": "owner@example.com", "description": "api_key=hunter22"}]}
        self.write_claude([ask("toolu_1", [question]),
                           answered("toolu_1", f"Your questions have been answered: {secret} owner@example.com")])
        data = chat.chat_data(self.records, self.session["name"], home=self.home, codex_home=self.codex,
                              redact=session_redaction.redact, scrub_secrets=signals.scrub_secrets)
        dumped = json.dumps(data)
        for leaked in (secret, "hunter22", "owner@example.com"):
            self.assertNotIn(leaked, dumped)
        self.assertEqual(self.kinds(data["messages"]), ["question", "answer"])

    def test_hidden_characters_in_a_label_are_removed(self):
        question = {"question": "Pick\u200b?", "options": [{"label": "A\u202eB\u2066C", "description": "d\u200de"}]}
        self.write_claude([ask("toolu_1", [question])])
        text = self.read()["messages"][0]["text"]
        for hidden in ("\u200b", "\u202e", "\u2066", "\u200d"):
            self.assertNotIn(hidden, text)


def blob(role: str, text: str) -> dict:
    return {"type": "api-request-blob", "sessionId": "s", "hash": "h",
            "message": {"role": role, "content": [{"type": "text", "text": text}]}}


def pasted(text: str, ident: str = "27b0") -> str:
    return f'\n\n<pasted_content id="{ident}">\n{text}\n</pasted_content id="{ident}">\n'


class ChatConversationRowTests(unittest.TestCase):
    """TASK-CX4-001: only conversation rows are read; a paste wrapper is removed before the sender rule."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="nogg-chat-rows-")
        self.home = Path(self.temp.name) / "home"
        self.home.mkdir()
        self.session = {"name": "nogg-orchestrator-claude", "role": "orchestrator", "agent": "claude",
                        "working_dir": "/tmp/project", "claude_session_id": CLAUDE_ID}
        self.records = [self.session]

    def tearDown(self):
        self.temp.cleanup()

    def write_claude(self, records: list[dict]) -> Path:
        path = self.home / ".claude" / "projects" / "-tmp-project" / f"{CLAUDE_ID}.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"".join(row(item) for item in records))
        return path

    def read(self, **kwargs) -> dict:
        return chat.chat_data(self.records, self.session["name"], home=self.home, codex_home=self.home / ".codex",
                              redact=lambda value: value, scrub_secrets=lambda value: value, **kwargs)

    def newest(self, data: bytes):
        path = Path(self.temp.name) / "t.jsonl"
        path.write_bytes(data)
        fd, size = chat._open(path)
        try:
            return chat.newest_agent_cursor(fd, size, chat.claude_message, redact=lambda v: v,
                                            scrub_secrets=lambda v: v)
        finally:
            os.close(fd)

    def sender(self, text: str) -> str:
        return chat.claude_message(claude("user", text))["sender"]

    def stamped(self, role: str, text: str, time: str) -> dict:
        return {**claude(role, text), "timestamp": time}

    def test_a_request_blob_row_yields_nothing(self):
        self.assertIsNone(chat.claude_message(blob("assistant", "reply")))
        self.assertIsNone(chat.claude_message(blob("user", "owner")))
        self.assertIsNone(chat.claude_message({"type": "system", "message": {"role": "user", "content": "x"}}))

    def test_a_snapshot_shows_the_reply_once_with_its_time(self):
        self.write_claude([self.stamped("user", "go", "2026-12-17T03:30:00Z"),
                           self.stamped("assistant", "All done.", "2026-12-17T03:31:02Z"),
                           blob("assistant", "All done."), blob("user", "go")])
        messages = self.read()["messages"]
        self.assertEqual([(m["sender"], m["text"]) for m in messages], [("owner", "go"), ("agent", "All done.")])
        self.assertTrue(messages[1]["time"].startswith("2026-12-17T03:31:02"))

    def test_the_newest_agent_read_ignores_a_blob_row(self):
        head = row(claude("user", "hi")) + row(claude("assistant", "reply"))
        data = head + row(blob("assistant", "reply"))
        self.assertEqual(self.newest(data), len(head))

    def test_a_runtime_error_row_is_a_runtime_notice_from_the_agent(self):
        error = {**claude("assistant", "Login reached its time limit · Please run /login"),
                 "isApiErrorMessage": True}
        error["message"]["model"] = "<synthetic>"
        message = chat.claude_message(error)
        self.assertEqual((message["sender"], message["kind"]), ("agent", "runtime"))
        self.assertNotIn("kind", chat.claude_message(claude("assistant", "An ordinary reply.")))
        head = row(claude("user", "hi")) + row(claude("assistant", "reply"))
        self.assertEqual(self.newest(head + row(error)), len(head + row(error)))

    def test_a_wrapped_delivery_is_system_without_the_wrapper(self):
        message = chat.claude_message(claude("user", pasted("[nogg wake 3] digest")))
        self.assertEqual((message["sender"], message["text"]), ("system", "[nogg wake 3] digest"))

    def test_a_wrapped_owner_text_is_the_owners_with_only_its_text(self):
        message = chat.claude_message(claude("user", pasted("please look")))
        self.assertEqual((message["sender"], message["text"]), ("owner", "please look"))

    def test_two_wrappers_with_text_between_are_both_removed(self):
        text = pasted("one", "a1") + "middle" + pasted("two", "b2")
        self.assertEqual(chat.claude_message(claude("user", text))["text"], "one\nmiddle\n\ntwo")

    def test_an_incomplete_or_malformed_wrapper_stays_text(self):
        for text in ('<pasted_content id="a1">\nopen only', '<pasted_content id="a1">x</pasted_content id="b2">',
                     'x</pasted_content id="a1">', pasted(pasted("in", "b2"), "a1"),
                     pasted('x</pasted_content id="b2">'), '<pasted_content id="a b">' + pasted("y")):
            self.assertEqual(chat.unwrap_pastes(text), text)
        self.assertEqual(self.sender('<pasted_content id="a1">\n[nogg x] y'), "system")

    def test_a_malformed_wrapper_never_makes_a_delivery_the_owners(self):
        for text in ('<pasted_content id="a">\n[nogg wake] d\n</pasted_content id="b">',
                     pasted(pasted("[nogg wake] d", "b2"), "a1"),
                     pasted("[nogg wake] d") + '</pasted_content id="zz">',
                     '</pasted_content id="a"> [nogg wake] d'):
            self.assertEqual(self.sender(text), "system", text)
            self.assertEqual(chat.claude_message(queued(text))["sender"], "system", text)

    def test_a_leading_paste_tag_that_does_not_parse_is_system(self):
        for text in ('<pasted_content id="' + "a" * 200 + '">\n[nogg wake] d',
                     '<pasted_content id="a<b">\n[nogg wake] d', '</pasted_content id="a<b">\nhello',
                     '<pasted_content id="a">\n<pasted_content' + " x" * 100 + '>\n[nogg wake] d'):
            self.assertEqual(self.sender(text), "system", text)
            self.assertEqual(chat.claude_message(queued(text))["sender"], "system", text)

    def test_many_leading_tags_are_scanned_in_linear_time(self):
        text = '<pasted_content id="a">' * 20000 + "\nhello"
        self.assertEqual(self.sender(text), "owner")

    def test_owner_text_before_a_wrapped_delivery_stays_the_owners(self):
        self.assertEqual(self.sender("my note" + pasted("[nogg wake] d")), "owner")

    def test_a_wrapped_harness_tag_and_a_prefix_after_blanks_are_system(self):
        self.assertEqual(self.sender(pasted("<task-notification>x</task-notification>")), "system")
        self.assertEqual(self.sender(pasted("\n \t\n[nogg wake] d")), "system")
        self.assertEqual(self.sender(" \n" + pasted("  \n<system-reminder>r</system-reminder>")), "system")

    def test_a_queued_prompt_inside_a_wrapper_follows_the_same_rule(self):
        self.assertEqual(chat.claude_message(queued(pasted("[nogg delivery] x")))["sender"], "system")
        message = chat.claude_message(queued(pasted("mine")))
        self.assertEqual((message["sender"], message["text"]), ("owner", "mine"))

    def test_an_older_page_and_a_resume_across_a_blob_row_show_each_message_once(self):
        path = self.write_claude([claude("user", "a"), claude("assistant", "b")])
        first = self.read()
        with path.open("ab") as handle:
            handle.write(row(blob("assistant", "b")) + row(claude("assistant", "c")) + row(blob("assistant", "c")))
        self.assertEqual([m["text"] for m in self.read(cursor=first["cursor"])["messages"]], ["c"])
        page = self.read(before=path.stat().st_size)
        self.assertEqual([m["text"] for m in page["messages"]], ["a", "b", "c"])



class ChatUnreadTests(unittest.TestCase):
    """TASK-CX3-004: the bounded backward read behind the unread marks."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="nogg-chat-unread-")
        self.home = Path(self.temp.name) / "home"
        self.home.mkdir()
        self.ids = ["123e4567-e89b-42d3-a456-42661417400%d" % i for i in range(3)]
        self.records = [{"name": "sf-%s-%d" % (role, i), "role": role, "agent": "claude",
                         "working_dir": "/tmp/project", "claude_session_id": self.ids[i],
                         "started_at": "2026-12-1%dT00:00:00Z" % i}
                        for i, role in enumerate(["lead", "orchestrator", "planning"])]

    def tearDown(self):
        self.temp.cleanup()

    def write(self, index: int, rows: list[dict]) -> bytes:
        path = self.home / ".claude" / "projects" / "-tmp-project" / f"{self.ids[index]}.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        data = b"".join(row(item) for item in rows)
        path.write_bytes(data)
        return data

    def unread(self, **kw):
        return chat.unread_data(self.records, home=self.home, codex_home=self.home / ".codex",
                                redact=lambda v: v, scrub_secrets=lambda v: v, **kw)

    def newest(self, data: bytes, **kw):
        path = Path(self.temp.name) / "t.jsonl"
        path.write_bytes(data)
        fd, size = chat._open(path)
        try:
            return chat.newest_agent_cursor(fd, size, chat.claude_message, redact=lambda v: v,
                                            scrub_secrets=lambda v: v, **kw)
        finally:
            os.close(fd)

    def test_finds_the_newest_agent_message_across_a_chunk_boundary_and_skips_system_rows(self):
        head = row(claude("user", "hi")) + row(claude("assistant", "x" * 300))
        tail = row(claude("user", "<system-reminder>machine</system-reminder>")) + row(claude("user", "[nogg note]"))
        data = head + tail
        # The agent line outgrows the chunk: skipped, so unknown, never "no agent message".
        self.assertIsNone(self.newest(data, chunk=200, budget=4096))
        self.assertEqual(self.newest(data, chunk=400, budget=4096), len(head))
        self.assertEqual(self.newest(row(claude("user", "only the owner"))), 0)

    def test_reports_unknown_past_the_budget_never_read(self):
        data = row(claude("assistant", "old")) + b"".join(row(claude("user", "owner %d" % i)) for i in range(40))
        self.assertIsNone(self.newest(data, chunk=256, budget=512))

    def test_answers_identity_and_cursor_only_never_text(self):
        data = self.write(1, [claude("user", "secret owner text"), claude("assistant", "secret agent text")])
        answer = self.unread()
        encoded = json.dumps(answer)
        self.assertNotIn("secret", encoded)
        first = answer["conversations"][0]
        self.assertEqual(first, {"identity": {"session": "sf-orchestrator-1", "agent": "claude", "role": "orchestrator",
                                              "conversation": self.ids[1]}, "newest": len(data), "unknown": False})

    def test_a_missing_transcript_is_unknown_and_specialists_and_strangers_are_left_out(self):
        self.records += [{"name": "sf-spec", "role": "specialist:test-runner", "agent": "claude",
                          "working_dir": "/tmp/project", "claude_session_id": self.ids[0]},
                         {"name": "../bad", "role": "lead", "agent": "claude", "working_dir": "/tmp/project",
                          "claude_session_id": self.ids[0]}]
        names = [c["identity"]["session"] for c in self.unread()["conversations"]]
        self.assertEqual(names, ["sf-orchestrator-1", "sf-planning-2", "sf-lead-0"])
        self.assertTrue(all(c["unknown"] and c["newest"] is None for c in self.unread()["conversations"]))

    def test_conversations_that_have_not_ended_come_first_within_the_bound(self):
        # TASK-CX4-003: more ended Planners than the bound, one running Lead, a retired Orchestrator.
        self.records = [{"name": "sf-planning-%02d" % i, "role": "planning", "agent": "claude",
                         "working_dir": "/tmp/project", "started_at": "2026-12-%02dT00:00:00Z" % (i + 1),
                         "ended_at": "2026-12-%02dT01:00:00Z" % (i + 1)} for i in range(5)]
        self.records += [
            {"name": "sf-orchestrator-old", "role": "orchestrator", "agent": "claude", "working_dir": "/tmp/project",
             "started_at": "2026-12-20T00:00:00Z", "state": "Stopped"},
            {"name": "sf-orchestrator-now", "role": "orchestrator", "agent": "claude", "working_dir": "/tmp/project",
             "started_at": "2026-10-01T00:00:00Z", "state": "running"},
            {"name": "sf-lead-now", "role": "lead", "agent": "claude", "working_dir": "/tmp/project",
             "started_at": "2026-11-01T00:00:00Z", "state": "running"}]
        answer = self.unread(limit=4)
        names = [c["identity"]["session"] for c in answer["conversations"]]
        self.assertEqual(names, ["sf-orchestrator-now", "sf-lead-now", "sf-orchestrator-old", "sf-planning-04"])
        self.assertEqual((answer["limit"], answer["left_out"]), (4, 4))

    def test_an_os_error_on_one_transcript_leaves_only_that_one_unknown(self):
        good = self.write(1, [claude("assistant", "a")])
        self.write(2, [claude("assistant", "b")])
        real = chat._open

        def flaky(path):
            if self.ids[2] in str(path):
                raise OSError("disk error")
            return real(path)
        with patch.object(chat, "_open", flaky):
            answer = self.unread()
        found = {c["identity"]["session"]: (c["newest"], c["unknown"]) for c in answer["conversations"]}
        self.assertEqual(found["sf-orchestrator-1"], (len(good), False))
        self.assertEqual(found["sf-planning-2"], (None, True))

    def test_two_recorded_sessions_answer_and_a_third_beyond_the_bound_is_left_out(self):
        one = self.write(1, [claude("assistant", "a")])
        two = self.write(2, [claude("user", "q"), claude("assistant", "b"), claude("user", "r")])
        self.write(0, [claude("assistant", "c")])
        answer = self.unread(limit=2)
        self.assertEqual([(c["identity"]["session"], c["newest"]) for c in answer["conversations"]],
                         [("sf-orchestrator-1", len(one)), ("sf-planning-2", len(two) - len(row(claude("user", "r"))))])
        self.assertEqual(answer["left_out"], 1)


    def test_an_invalid_recorded_conversation_is_answered_without_its_identifier(self):
        self.records = [dict(self.records[0], claude_session_id="../not a session")]
        answer = self.unread()
        self.assertIsNone(answer["conversations"][0]["identity"]["conversation"])
        self.assertTrue(answer["conversations"][0]["unknown"])

    def test_an_empty_transcript_has_no_agent_message_and_a_redacted_reply_does_not_count(self):
        self.assertEqual(self.newest(b""), 0)
        data = row(claude("user", "hi")) + row(claude("assistant", "secret"))
        path = Path(self.temp.name) / "r.jsonl"
        path.write_bytes(data)
        fd, size = chat._open(path)
        try:
            blank = chat.newest_agent_cursor(fd, size, chat.claude_message, redact=lambda v: "",
                                             scrub_secrets=lambda v: v)
        finally:
            os.close(fd)
        self.assertEqual(blank, 0)

    def test_the_reader_and_the_unread_module_share_one_selection_rule(self):
        import console_chat_unread as cu
        self.assertIs(chat.record_ended, cu.record_ended)
        self.assertEqual(chat.MAX_UNREAD_CONVERSATIONS, cu.MAX_UNREAD_CONVERSATIONS)
        self.assertTrue(chat.record_ended({"state": "Done"}))
        self.assertFalse(chat.record_ended({"state": "running"}))


class UnreadUnchangedBySenderTests(SenderFixture, unittest.TestCase):
    """TASK-CXH-004: the sender wrapper and receipt matches never move the unread count or the
    newest-agent cursor: matched and unmatched owner input around agent replies, later input too."""

    ROLE = "specialist:code-reviewer"

    def lead_transcript(self, agent, texts):
        record, conversation = self.transcript(agent, texts)
        return {**record, "role": "lead", "name": f"sf-lead-{agent}"}, conversation

    def cursors(self, record):
        path, adapter = chat._source(record, home=self.home, codex_home=self.home / ".codex")
        unread = chat.unread_data([record], home=self.home, codex_home=self.home / ".codex",
                                  redact=lambda v: v, scrub_secrets=lambda v: v)["conversations"][0]["newest"]
        fd, size = chat._open(path)
        try:
            wrapped = chat.newest_agent_cursor(fd, size, chat.sent_only(adapter, self.sends, record["name"], record),
                                               redact=lambda v: v, scrub_secrets=lambda v: v)
        finally:
            os.close(fd)
        data = chat.chat_data([record], record["name"], home=self.home, codex_home=self.home / ".codex",
                              redact=lambda v: v, scrub_secrets=lambda v: v, sent_dir=self.sends)
        agents = [m["cursor"] for m in data["messages"] if m["sender"] == "agent"]
        return unread, wrapped, agents[-1], sum(1 for m in data["messages"] if m["sender"] != "agent")

    def test_matched_and_unmatched_input_leave_the_cursor_and_count_alone(self):
        texts = ["first ask", "second ask"]
        for agent in ("claude", "codex", "pi"):
            with self.subTest(agent=agent):
                self.clear()
                record, conversation = self.lead_transcript(agent, texts)
                path, _ = chat._source(record, home=self.home, codex_home=self.home / ".codex")
                with open(path, "ab") as handle:  # later input after the newest agent reply
                    handle.write(row({"claude": claude("user", "later ask"), "codex": codex_user("later ask"),
                                      "pi": pi_msg("user", "later ask")}[agent]))
                plain = self.cursors(record)
                self.assertEqual(plain[0], plain[1])
                self.assertEqual(plain[0], plain[2])
                senders = [m for m in self.senders(record)]
                self.assertEqual(senders, ["input", "input", "agent", "input"])
                for index, text in enumerate(texts + ["later ask"]):
                    self.send(text, session=record["name"], conversation=conversation, key=f"{agent}{index}")
                self.assertEqual(self.senders(record), ["owner", "owner", "agent", "owner"])
                self.assertEqual(self.cursors(record), plain, "matched receipts move nothing")
                self.send("unrelated", session=record["name"], conversation=conversation, key=f"{agent}x")
                self.assertEqual(self.cursors(record), plain)


class AskedBeforeLimitTests(unittest.TestCase):
    """SPEC-hhtbn hand-off: the bounded, fail-closed lookback for an answer's question."""

    def earlier(self, rows: list[dict]):
        temp = tempfile.TemporaryDirectory(prefix="nogg-asked-")
        self.addCleanup(temp.cleanup)
        path = Path(temp.name) / "t.jsonl"
        data = b"".join(row(item) for item in rows)
        path.write_bytes(data)
        fd, size = chat._open(path)
        self.addCleanup(os.close, fd)
        return chat._asked_before(fd, size, chat.claude_message)

    def test_a_question_within_the_lookback_is_found_and_one_further_back_is_not(self):
        rows = [ask("toolu_far", [choice_question()])] + [claude("assistant", "x" * 200) for _ in range(5)] \
            + [ask("toolu_near", [choice_question()])]
        with patch.object(chat, "QUESTION_LOOKBACK_BYTES", 600):
            found = self.earlier(rows)
            self.assertTrue(found("toolu_near"))
            self.assertFalse(found("toolu_far"))
        self.assertEqual(chat.QUESTION_LOOKBACK_BYTES, 1024 * 1024)

    def test_at_most_eight_answers_are_looked_up_across_one_boundary(self):
        ids = ["toolu_%d" % n for n in range(10)]
        found = self.earlier([ask(i, [choice_question()]) for i in ids])
        self.assertEqual([found(i) for i in ids], [True] * chat.MAX_QUESTION_LOOKUPS + [False] * 2)
        self.assertEqual(chat.MAX_QUESTION_LOOKUPS, 8)
        self.assertTrue(found("toolu_0"), "an id already looked up keeps its answer")



class HiddenCharSenderTests(unittest.TestCase):
    """TASK-CX5-001 (design Decision 1): the sender rule sees the text with hidden characters removed."""

    HIDDEN = ("\ufeff", "\u200b", "\u2060", "\u200e", "\u200c", "\u200d", "\u00ad", "\u202e",
              "\u2066", "\u2067", "\u2068", "\u2069", "\u3164", "\uffa0", "\u115f", "\u1160", "\u2800",
              "\u034f", "\ufe00", "\ufe0f", "\U000e0100", "\U000e01ef",
              "\u17b4", "\u17b5", "\u180b", "\u180c", "\u180d", "\u180f", " \u200b\t\u3164 ")

    @staticmethod
    def claude(text, role="user"):
        return chat.claude_message({"type": role, "message": {"role": role, "content": text}})

    @staticmethod
    def codex(text):
        return chat.codex_message({"type": "event_msg", "payload": {"type": "user_message", "message": text}})

    @staticmethod
    def pi(text):
        return chat.pi_message({"type": "message", "message": {"role": "user", "content": text}})

    def test_hidden_char_before_delivery_is_system_in_every_adapter(self):
        for mark in self.HIDDEN:
            for read in (self.claude, self.codex, self.pi):
                message = read(mark + "[nogg wake x]")
                self.assertEqual(message["sender"], "system", (mark, read))
                self.assertEqual(message["text"], mark + "[nogg wake x]")

    def test_hidden_char_before_injected_block_and_harness_tag_is_system(self):
        for text in ("\u200b# AGENTS.md instructions\nx", "\u200b<system-reminder>a</system-reminder>",
                     "<system-reminder>a</system-reminder>\ufeff"):
            for read in (self.claude, self.codex, self.pi):
                self.assertEqual(read(text)["sender"], "system", (text, read))

    def test_hidden_char_before_paste_wrapper_is_system(self):
        text = '\u200b<pasted_content id="p1">[nogg wake x]</pasted_content id="p1">'
        self.assertEqual(self.claude(text)["sender"], "system")
        self.assertEqual(chat.paste_sender('\u200b<pasted_content id="p1"x'), "system")

    def test_queued_prompt_with_hidden_char_is_system(self):
        row = {"type": "attachment", "attachment": {"type": "queued_command", "commandMode": "prompt",
                                                    "prompt": "\u200b[nogg wake x]"}}
        self.assertEqual(chat.claude_message(row)["sender"], "system")

    def test_owner_text_with_hidden_char_inside_is_unchanged(self):
        for read in (self.claude, self.codex, self.pi):
            message = read("hello\u200b\u3164 world")
            self.assertEqual(message["sender"], "owner")
            self.assertEqual(message["text"], "hello\u200b\u3164 world")

    def test_assistant_row_is_never_reclassified(self):
        text = "\u200b[nogg wake x]"
        self.assertEqual(self.claude(text, role="assistant")["sender"], "agent")
        codex = chat.codex_message({"type": "response_item", "payload": {
            "type": "message", "role": "assistant", "content": [{"type": "output_text", "text": text}]}})
        self.assertEqual(codex["sender"], "agent")
        pi = chat.pi_message({"type": "message", "message": {"role": "assistant", "content": text}})
        self.assertEqual(pi["sender"], "agent")

    def test_codex_queued_style_response_item_user_row_is_system(self):
        # Codex and Pi have no queued attachment; their other user-row shape gets the same rule.
        row = {"type": "response_item", "payload": {"type": "message", "role": "user",
                                                    "content": [{"type": "input_text", "text": "\u3164[nogg wake x]"}]}}
        self.assertEqual(chat.codex_message(row)["sender"], "system")
        pi = chat.pi_message({"type": "message", "message": {"role": "user",
                                                             "content": [{"type": "text", "text": "\u2800[nogg x]"}]}})
        self.assertEqual(pi["sender"], "system")

    def test_claude_cross_session_message_with_attributes_is_system(self):
        # TASK-HS6-002: a cross-session message, with attributes, is machine-made.
        text = '<cross-session-message from="nogg-lead-x" id="7">hi</cross-session-message>'
        self.assertEqual(self.claude(text)["sender"], "system")
        self.assertEqual(self.claude('<system-reminder kind="a">x</system-reminder>')["sender"], "system")
        quoted = 'see <cross-session-message from="x">hi</cross-session-message>'
        self.assertEqual(self.claude(quoted)["sender"], "owner")
        self.assertEqual(self.claude("please fix the bug")["sender"], "owner")

    def test_codex_machine_user_rows_are_system_and_a_quoted_tag_stays_owner(self):
        # TASK-HS6-002: the four Codex machine tags and client_authored: false are system rows.
        def row(text, **extra):
            payload = {"type": "message", "role": "user",
                       "content": [{"type": "input_text", "text": text}], **extra}
            return chat.codex_message({"type": "response_item", "payload": payload})
        for tag in ("recommended_plugins", "codex_internal_context", "hook_prompt",
                    "send_user_message_queue"):
            self.assertEqual(row(f"\n<{tag}>x</{tag}>")["sender"], "system", tag)
            self.assertEqual(row(f"why is <{tag}> shown?")["sender"], "owner", tag)
        self.assertEqual(row("hello", client_authored=False)["sender"], "system")
        self.assertEqual(row("hello", metadata={"client_authored": False})["sender"], "system")
        self.assertEqual(row("hello", client_authored=True)["sender"], "owner")
        self.assertEqual(row("hello")["sender"], "owner")
        event = chat.codex_message({"type": "event_msg", "payload": {
            "type": "user_message", "message": "<hook_prompt>x</hook_prompt>"}})
        self.assertEqual(event["sender"], "system")

    def test_answer_row_with_hidden_prefix_is_judged_on_the_shown_text(self):
        def row(text):
            return {"type": "user", "message": {"role": "user", "content": [
                {"type": "tool_result", "tool_use_id": "t1", "content": text}]}}
        answer = chat.claude_message(row("\u200b" + chat.ANSWER_PREFIX + " ok"))
        self.assertEqual(answer.get("kind"), "answer")
        self.assertEqual(answer["sender"], "owner")
        self.assertIsNone(chat._claude_answer([{"type": "tool_result", "tool_use_id": "t1",
                                                 "content": "\u200b[nogg x] " + chat.ANSWER_PREFIX}]))

    def test_hidden_char_inside_paste_tag_is_system(self):
        text = '<pasted_content\u200b id="p1">[nogg wake x]</pasted_content id="p1">'
        self.assertEqual(self.claude(text)["sender"], "system")

    def test_user_sender_itself_judges_the_shown_text(self):
        for mark in self.HIDDEN:
            self.assertEqual(chat.user_sender(mark + "[nogg wake x]"), "system", repr(mark))
            self.assertEqual(chat.user_sender(mark + "<system-reminder>a</system-reminder>"), "system", repr(mark))
        self.assertEqual(chat.user_sender("\u17b4hello"), "owner")

    def test_row_of_only_hidden_chars_yields_nothing(self):
        for read in (self.claude, self.codex, self.pi):
            self.assertIsNone(read("\u200b\ufeff\u2060\u3164\u2800"))


IMAGE_DATA = "iVBORw0KGgo" + "A" * 300_000


class ChatImageTests(unittest.TestCase):
    """TASK-CX5-004 (console-chat-ux-5 Decision 4): image rows show with their count, cut texts carry a mark."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="nogg-chat-image-")
        self.home = Path(self.temp.name)
        self.records = [{"name": "nogg-orchestrator-claude", "role": "orchestrator", "agent": "claude",
                         "working_dir": "/tmp/project", "claude_session_id": CLAUDE_ID}]
        self.path = self.home / ".claude" / "projects" / "-tmp-project" / f"{CLAUDE_ID}.jsonl"
        self.path.parent.mkdir(parents=True)

    def tearDown(self):
        self.temp.cleanup()

    def read(self, **kw):
        return chat.chat_data(self.records, self.records[0]["name"], home=self.home, codex_home=self.home,
                              redact=lambda value: value, scrub_secrets=lambda value: value, **kw)

    @staticmethod
    def claude_image(text, count=2, data=IMAGE_DATA):
        content = [{"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": data}}
                   for _ in range(count)]
        if text:
            content.append({"type": "text", "text": text})
        return {"type": "user", "message": {"role": "user", "content": content}}

    def parse(self, value, adapter):
        line = row(value)
        return chat._lines(line, 0, adapter, pair=False), line

    def assert_no_image_data(self, messages):
        self.assertNotIn("AAAAAAAAAA", json.dumps(messages))

    def test_each_runtime_returns_text_and_image_count_without_data(self):
        pi = {"type": "message", "message": {"role": "user", "content": [
            {"type": "text", "text": "look"}, {"type": "image", "data": IMAGE_DATA, "mimeType": "image/png"},
            {"type": "image", "data": IMAGE_DATA, "mimeType": "image/png"}]}}
        url = "data:image/png;base64," + IMAGE_DATA
        codex_item = {"type": "response_item", "payload": {"type": "message", "role": "user", "content": [
            {"type": "input_text", "text": "look"}, {"type": "input_image", "image_url": url},
            {"type": "input_image", "image_url": url}]}}
        codex_event = {"type": "event_msg", "payload": {"type": "user_message", "message": "look", "images": [url, url]}}
        for value, adapter in [(self.claude_image("look"), chat.claude_message), (pi, chat.pi_message),
                               (codex_item, chat.codex_message), (codex_event, chat.codex_message)]:
            messages, line = self.parse(value, adapter)
            self.assertGreater(len(line), chat.MAX_LINE_BYTES)
            self.assertEqual([(m["sender"], m["text"], m["images"]) for m in messages], [("owner", "look", 2)])
            self.assert_no_image_data(messages)

    def test_a_row_of_only_images_returns_the_count_and_is_kept_by_sanitizing(self):
        messages, _ = self.parse(self.claude_image("", count=30, data="B" * 20_000), chat.claude_message)
        self.assertEqual([(m["text"], m["images"]) for m in messages], [("", chat.MAX_IMAGES)])
        safe = chat._sanitize_messages(messages, redact=lambda v: v, scrub_secrets=lambda v: v)
        self.assertEqual(safe[0]["images"], chat.MAX_IMAGES)
        self.assertNotIn("images", chat.claude_message(claude("user", "plain")))

    def test_lines_above_the_bounds_stay_out(self):
        with patch.object(chat, "MAX_IMAGE_LINE_BYTES", 400_000):
            messages, line = self.parse(self.claude_image("big", count=2), chat.claude_message)
        self.assertGreater(len(line), 400_000)
        self.assertEqual(messages, [], "a line above the image line bound stays out")
        still = self.claude_image("x" * (chat.MAX_LINE_BYTES + 10), count=1)
        self.assertEqual(self.parse(still, chat.claude_message)[0], [], "too large without its image data")
        tool = {"type": "user", "message": {"role": "user", "content": [{"type": "text", "text": "y" * 300_000}]}}
        self.assertEqual(self.parse(tool, chat.claude_message)[0], [])

    def test_a_text_above_the_text_bound_is_cut_with_a_mark(self):
        text, cut = chat.safe_text_cut("é" * chat.MAX_MESSAGE_BYTES, lambda v: v, lambda v: v)
        self.assertTrue(cut)
        self.assertLessEqual(len(text.encode()), chat.MAX_MESSAGE_BYTES)
        self.assertEqual(chat.safe_text_cut("short", lambda v: v, lambda v: v), ("short", False))
        self.assertTrue(chat.safe_text_cut("a" * (chat.MAX_MESSAGE_BYTES * 4 + 1), lambda v: v, lambda v: v)[1])
        self.path.write_bytes(row(claude("assistant", "z" * (chat.MAX_MESSAGE_BYTES + 5))) + row(claude("assistant", "ok")))
        messages = self.read()["messages"]
        self.assertEqual([m.get("cut") for m in messages], [True, None])

    def write_spanning(self):
        """Small rows, then one image row, then small rows; returns the image row's end."""
        with self.path.open("wb") as handle:
            for index in range(5):
                handle.write(row(claude("assistant", f"a{index}")))
            handle.write(row(self.claude_image("shot")))
            end = handle.tell()
            for index in range(5):
                handle.write(row(claude("assistant", f"b{index}")))
        return end

    def every_text(self, older):
        texts = []
        while older is not None:
            page = self.read(before=older)
            texts = [m["text"] for m in page["messages"]] + texts
            older = page["older"]
        return texts

    def test_an_image_line_spanning_the_snapshot_start_appears_once(self):
        end = self.write_spanning()
        size = self.path.stat().st_size
        with patch.object(chat, "MAX_SNAPSHOT_BYTES", size - end + 100_000):
            snap = self.read()
            texts = self.every_text(snap["older"]) + [m["text"] for m in snap["messages"]]
            resumed = self.read(cursor=snap["messages"][0]["cursor"] - 1)
        self.assertEqual(texts, [f"a{i}" for i in range(5)] + ["shot"] + [f"b{i}" for i in range(5)])
        self.assertEqual(snap["messages"][0]["images"], 2)
        self.assertFalse(resumed["gap"])
        self.assert_no_image_data(snap)

    def test_an_image_line_spanning_a_page_chunk_appears_once(self):
        self.write_spanning()
        size = self.path.stat().st_size
        with patch.object(chat, "PAGE_CHUNK_BYTES", 100_000):
            page = self.read(before=size)
        self.assertEqual([m["text"] for m in page["messages"]],
                         [f"a{i}" for i in range(5)] + ["shot"] + [f"b{i}" for i in range(5)])
        self.assertIsNone(page["older"])


class SenderEntryPointTests(unittest.TestCase):
    """TASK-CCA-002 (design Decision 2): every adapter takes its sender from ``adapter_message``."""

    # text, meta flag -> pinned senders before the refactor: (Claude row, Claude queued, Codex, Pi)
    PINNED = [
        ("ok please", False, ("owner", "owner", "owner", "owner")),
        ("[nogg delivery] x", False, ("system",) * 4),
        ("<system-reminder>do x</system-reminder> hi", False, ("owner",) * 4),
        ("<command-name>/x</command-name>", False, ("system",) * 4),
        ("\u200b[nogg x] y", False, ("system",) * 4),
        ("<pasted_content>[nogg x]</pasted_content>", False, ("system", "system", "owner", "owner")),
        ("<pasted_content broken [nogg x]", False, ("system", "system", "owner", "owner")),
        ("meta", True, ("system", "owner", "owner", "owner")),
    ]

    def reads(self, text: str, meta: bool):
        flagged = {**claude("user", text), "isMeta": True} if meta else claude("user", text)
        return (chat.claude_message(flagged), chat.claude_message(queued(text)),
                chat.codex_message(codex_user(text)), chat.pi_message(pi_msg("user", text)))

    def test_each_runtime_matches_the_entry_point_and_the_pinned_value(self):
        for text, meta, pinned in self.PINNED:
            got = tuple(m["sender"] for m in self.reads(text, meta))
            self.assertEqual(got, pinned, text)
            shown = chat.unwrap_pastes(text)
            expected = (chat.adapter_message("user", shown, 0, None, machine_flag=meta, paste=True)["sender"],
                        chat.adapter_message("user", shown, 0, None, paste=True)["sender"],
                        chat.adapter_message("user", text, 0, None)["sender"],
                        chat.adapter_message("user", text, 0, None)["sender"])
            self.assertEqual(got, expected, text)

    def test_assistant_rows_stay_the_agents(self):
        for message in (chat.claude_message(claude("assistant", "[nogg x] y")),
                        chat.codex_message(codex_assistant("[nogg x] y")),
                        chat.pi_message(pi_msg("assistant", "[nogg x] y"))):
            self.assertEqual(message["sender"], "agent")

    def test_empty_or_hidden_only_rows_yield_nothing(self):
        for text in ("", "  ", "\u200b"):
            for message in self.reads(text, False):
                self.assertIsNone(message, repr(text))
            self.assertIsNone(chat.adapter_message("assistant", text, 0, None))


class SenderModuleTests(unittest.TestCase):
    """TASK-AJE-001: sender and paste classification live in console_chat_sender, unchanged."""

    def setUp(self):
        import console_chat_sender
        self.s = console_chat_sender

    def test_the_reader_keeps_its_callable_seams(self):
        for name in ("user_sender", "paste_sender", "unwrap_pastes", "_shown", "_only_harness_tags",
                     "_HARNESS_OPEN", "_INJECTED_PREFIXES", "_BLANK_LOOKING", "_PASTE_OPEN", "_PASTE_TAG"):
            self.assertIs(getattr(chat, name), getattr(self.s, name), name)

    def test_flags_injected_and_tag_only_text(self):
        s = self.s
        self.assertEqual(s.user_sender("hello"), "owner")
        self.assertEqual(s.user_sender("hello", machine_flag=True), "system")
        for text in ("[nogg wake] x", "  # AGENTS.md instructions\nx", "<environment_context>x",
                     "<user_instructions>x", "<system-reminder>a</system-reminder>\n<command-name>b</command-name>"):
            self.assertEqual(s.user_sender(text), "system", text)
        for text in ("<system-reminder>a</system-reminder> hi", "<system-reminder>open", "<other>a</other>", ""):
            self.assertEqual(s.user_sender(text), "owner", text)

    def test_hidden_and_blank_looking_characters_cannot_make_an_owner(self):
        for mark in ("\u200b", "\u2800", "\u3164", "\ufe0f", "\u034f", "\r\n"):
            self.assertEqual(self.s.user_sender(mark + "[nogg x]"), "system", repr(mark))
        self.assertEqual(self.s._shown("a\r\nb\u200b\tc\u2800"), "a\nb\tc")

    def test_valid_and_malformed_pastes(self):
        s = self.s
        ok = '<pasted_content id="a1">\nhi\n</pasted_content id="a1"> tail'
        self.assertEqual(s.unwrap_pastes(ok), "hi tail")
        for bad in ('<pasted_content id="a">x', '<pasted_content id="a">x</pasted_content id="b">',
                    '<pasted_content id="a"><pasted_content id="b">x</pasted_content id="b"></pasted_content id="a">',
                    '<pasted_content id="a">x</pasted_content id="a"> <pasted_content junk',
                    '<pasted_content id="' + "x" * 65 + '">y</pasted_content id="' + "x" * 65 + '">'):
            self.assertEqual(s.unwrap_pastes(bad), bad, bad)
        self.assertEqual(s.paste_sender('<pasted_content id="a"> hi'), "owner")
        self.assertEqual(s.paste_sender("<pasted_content junk"), "system")
        self.assertEqual(s.paste_sender('</pasted_content id="a">[nogg x]'), "system")
        self.assertEqual(s.paste_sender("hi", machine_flag=True), "system")

    def test_long_inputs_scan_in_bounded_time(self):
        import time
        start = time.monotonic()
        self.assertEqual(self.s.user_sender("<system-reminder>" * 20000), "owner")
        self.assertEqual(self.s.paste_sender('<pasted_content id="a">' * 20000), "owner")
        self.assertEqual(self.s.unwrap_pastes('<pasted_content id="a">' * 20000), '<pasted_content id="a">' * 20000)
        self.assertLess(time.monotonic() - start, 5)


class ChatImageModuleTests(unittest.TestCase):
    """TASK-AJD-001: inline-image removal lives in console_chat_images, unchanged."""

    def test_the_reader_keeps_its_callable_seam(self):
        import console_chat_images as images
        self.assertIs(chat.strip_image_data, images.strip_image_data)

    def test_claude_and_pi_data_blocks_are_emptied(self):
        data = "QUJD" * 32
        claude = json.dumps({"type": "image", "source": {"type": "base64", "data": data}}).encode()
        pi = json.dumps({"type": "image", "data": data, "mimeType": "image/png"}).encode()
        self.assertEqual(chat.strip_image_data(claude),
                         b'{"type": "image", "source": {"type": "base64", "data": ""}}')
        self.assertEqual(chat.strip_image_data(pi), b'{"type": "image", "data": "", "mimeType": "image/png"}')

    def test_codex_data_urls_and_escaped_slashes_are_emptied(self):
        line = b'{"image_url": "data:image/png;base64,ab\\/cd+/=="}'
        self.assertEqual(chat.strip_image_data(line), b'{"image_url": "data:image/x;base64,"}')
        escaped = b'{"data": "' + b"A\\/" * 40 + b'"}'
        self.assertEqual(chat.strip_image_data(escaped), b'{"data": ""}')

    def test_short_malformed_and_surrounding_text_are_kept(self):
        for line in (b'{"data": "' + b"A" * 63 + b'"}', b'{"data": "' + b"A" * 100,
                     b'{"data": "' + b"A" * 70 + b'!"}', b'"data:image/;base64,AAAA"',
                     b'"data:text/plain;base64,AAAA"', b"", b"plain text"):
            self.assertEqual(chat.strip_image_data(line), line)
        line = b'{"text": "before data", "data": "' + b"B" * 64 + b'", "after": "x"}'
        self.assertEqual(chat.strip_image_data(line), b'{"text": "before data", "data": "", "after": "x"}')

    def test_a_large_line_is_stripped_and_the_reader_limits_stay(self):
        line = b'{"data": "' + b"A" * (2 * chat.MAX_LINE_BYTES) + b'"}'
        self.assertEqual(chat.strip_image_data(line), b'{"data": ""}')
        self.assertEqual(chat.MAX_LINE_BYTES, 256 * 1024)
        self.assertEqual(chat.MAX_IMAGE_LINE_BYTES, 8 * 1024 * 1024)
        self.assertEqual(chat.MAX_IMAGES, 20)


class ChatLineModuleTests(unittest.TestCase):
    """TASK-AJF-001: line decoding and queued-repeat removal in ``console_chat_lines``."""

    @staticmethod
    def adapter(row):
        if not isinstance(row, dict) or "text" not in row:
            return None
        return {"sender": row.get("sender", "user"), "text": row["text"],
                **({"queued": True} if row.get("queued") else {})}

    def parse(self, raw, start=0, **kw):
        import console_chat_lines as lines
        kw.setdefault("line_limit", 64)
        kw.setdefault("image_line_limit", 4096)
        return lines.parse_lines(raw, start, self.adapter, **kw)

    def test_reader_reexports_the_module(self):
        import console_chat_lines as lines
        self.assertIs(chat.drop_repeats, lines.drop_repeats)
        self.assertIs(chat.parse_lines, lines.parse_lines)

    def test_malformed_and_partial_lines_and_cursors(self):
        raw = b'{"text": "a"}\n\xff\xfe\n{bad json\n\n{"text": "b"}\n{"text": "c"}'
        got = self.parse(raw, start=100)
        self.assertEqual([(m["text"], m["cursor"]) for m in got], [("a", 114), ("b", 142)])
        kept = self.parse(raw, start=100, drop_partial=False)
        self.assertEqual(kept[-1], {"cursor": 100 + len(raw), "sender": "user", "text": "c"})

    def test_line_limits_and_image_data(self):
        image = b'{"text": "pic", "data": "' + b"A" * 200 + b'"}'
        self.assertEqual([m["text"] for m in self.parse(image + b"\n")], ["pic"])
        self.assertEqual(self.parse(image + b"\n", images=False), [])
        self.assertEqual(self.parse(image + b"\n", image_line_limit=100), [])
        long_text = b'{"text": "' + b"x" * 100 + b'"}\n'
        self.assertEqual(self.parse(long_text), [])

    def test_queued_repeats_by_sender_and_boundary(self):
        import console_chat_lines as lines
        rows = [{"cursor": 10, "sender": "operator", "text": "hi", "queued": True},
                {"cursor": 20, "sender": "operator", "text": "hi"}]
        self.assertEqual(lines.drop_repeats(rows), [{"cursor": 10, "sender": "operator", "text": "hi"}])
        self.assertEqual(lines.drop_repeats(rows, 15), [{"cursor": 20, "sender": "operator", "text": "hi"}])
        other = [rows[0], {"cursor": 20, "sender": "orchestrator", "text": "hi"}]
        self.assertEqual(len(lines.drop_repeats(other)), 2)
        agent_between = [rows[0], {"cursor": 15, "sender": "agent", "text": "x"}, rows[1]]
        self.assertEqual([m["cursor"] for m in lines.drop_repeats(agent_between)], [10, 15])


class ChatAdapterModuleTests(unittest.TestCase):
    """TASK-AJG-001: the runtime row adapters in ``console_chat_adapters`` keep their outputs."""

    @classmethod
    def setUpClass(cls):
        import console_chat_adapters as adapters
        cls.a = adapters

    def user(self, content, **extra):
        return {"type": "user", "timestamp": "2026-12-14T21:01:02+01:00",
                "message": {"role": "user", "content": content}, **extra}

    def test_reader_reexports_the_same_adapters(self):
        for name in ("claude_message", "codex_message", "pi_message", "adapter_message",
                     "MAX_IMAGES", "IMAGE_TYPES"):
            self.assertIs(getattr(chat, name), getattr(self.a, name))

    def test_each_runtime_row_and_malformed_input(self):
        self.assertEqual(self.a.claude_message(self.user("hi")),
                         {"sender": "owner", "text": "hi", "time": "2026-12-14T20:01:02.000Z"})
        codex = {"type": "event_msg", "payload": {"type": "user_message", "message": "go",
                                                   "images": ["x", "y"]}}
        self.assertEqual(self.a.codex_message(codex),
                         {"sender": "owner", "text": "go", "time": None, "images": 2})
        pi = {"type": "message", "timestamp": 1765742462000,
              "message": {"role": "assistant", "content": [{"type": "text", "text": "ok"}]}}
        self.assertEqual(self.a.pi_message(pi)["sender"], "agent")
        for bad in (None, [], "x", {"type": "user"}, {"type": "tool"},
                    {"type": "message", "message": {"role": "tool", "content": "x"}}):
            self.assertIsNone(self.a.claude_message(bad))
            self.assertIsNone(self.a.codex_message(bad))
            self.assertIsNone(self.a.pi_message(bad))

    def test_sender_queued_paste_and_metadata(self):
        self.assertEqual(self.a.claude_message(self.user("[nogg x] y"))["sender"], "system")
        self.assertEqual(self.a.claude_message(self.user("note", isMeta=True))["sender"], "system")
        queued = {"type": "attachment", "attachment": {"type": "queued_command",
                                                       "commandMode": "prompt", "prompt": "later"}}
        self.assertEqual(self.a.claude_message(queued),
                         {"sender": "owner", "text": "later", "time": None, "queued": True})
        queued["attachment"]["commandMode"] = "bash"
        self.assertIsNone(self.a.claude_message(queued))
        pasted = '<pasted_content id="p">[nogg x]</pasted_content id="p">'
        self.assertEqual(self.a.claude_message(self.user(pasted))["sender"], "system")

    def test_image_only_and_capped_images(self):
        many = [{"type": "image"}] * (self.a.MAX_IMAGES + 5)
        message = self.a.claude_message(self.user(many))
        self.assertEqual((message["text"], message["images"]), ("", self.a.MAX_IMAGES))
        self.assertIsNone(self.a.claude_message(self.user([])))

    def test_questions_answers_and_runtime_notices(self):
        ask = {"type": "assistant", "message": {"role": "assistant", "content": [
            {"type": "text", "text": "Pick"},
            {"type": "tool_use", "id": "t1", "name": "AskUserQuestion",
             "input": {"questions": [{"question": "Which?", "options": [{"label": "A"}]}]}}]}}
        question = self.a.claude_message(ask)
        self.assertEqual((question["kind"], question["question_id"], question["text"]),
                         ("question", "t1", "Pick\n\nWhich?\n- A"))
        answer = self.a.claude_message(self.user([{"type": "tool_result", "tool_use_id": "t1",
                                                   "content": "Your questions have been answered: A"}]))
        self.assertEqual((answer["sender"], answer["kind"], answer["answer_to"]), ("owner", "answer", "t1"))
        error = {"type": "assistant", "isApiErrorMessage": True,
                 "message": {"role": "assistant", "content": "limit"}}
        self.assertEqual(self.a.claude_message(error),
                         {"sender": "agent", "text": "limit", "time": None, "kind": "runtime"})


class DisplaySanitizationTests(unittest.TestCase):
    """TASK-AJI-001: the extracted display boundary keeps order, bounds and unread parity."""

    def test_order_redactor_then_scrubber_then_email(self):
        import console_chat_display as display
        calls = []
        def redact(v):
            calls.append(("redact", v)); return v.replace("SECRET", "a@b.example")
        def scrub(v):
            calls.append(("scrub", v)); return v + " x@y.example"
        text, cut = display.safe_text_cut("SECRET\r\nnext\u200b", redact, scrub)
        self.assertEqual([c[0] for c in calls], ["redact", "scrub"])
        self.assertEqual(calls[1][1], "a@b.example\r\nnext\u200b")
        self.assertEqual(text, "***EMAIL***\nnext ***EMAIL***")
        self.assertFalse(cut)

    def test_bounds_non_string_and_images(self):
        import console_chat_display as display
        ident = lambda v: v
        self.assertEqual(display.safe_text_cut(None, ident, ident), ("", False))
        self.assertEqual(display.safe_text_cut(["x"], ident, ident), ("", False))
        text, cut = display.safe_text_cut("a" + "\u20ac" * display.MAX_MESSAGE_BYTES, ident, ident)
        self.assertTrue(cut)
        self.assertLessEqual(len(text.encode()), display.MAX_MESSAGE_BYTES)
        text.encode("utf-8")
        rows = [{"text": "  "}, {"text": None, "images": [{"type": "image/png"}]}, {"text": "hi"}]
        seen = []
        safe = display.sanitize_messages(rows, redact=lambda v: seen.append(v) or v, scrub_secrets=ident)
        self.assertEqual([r["text"] for r in safe], ["", "hi"])
        self.assertEqual(seen, ["  ", "hi"])

    def test_seams_and_unread_parity(self):
        import console_chat_display as display
        self.assertIs(chat.safe_text_cut, display.safe_text_cut)
        self.assertIs(chat._safe_text, display.safe_text)
        self.assertIs(chat._sanitize_messages, display.sanitize_messages)
        self.assertEqual(chat.MAX_MESSAGE_BYTES, display.MAX_MESSAGE_BYTES)
        hidden = lambda v: "\u200b"
        for value in ("reply", "\u200b", None):
            self.assertEqual(chat._safe_text(value, hidden, lambda v: v).strip() != "",
                             bool(display.sanitize_messages([{"text": value}], redact=hidden,
                                                            scrub_secrets=lambda v: v)))


class TranscriptLookupPinTests(unittest.TestCase):
    """TASK-AJZ-001 pin: literal transcript lookup results, written before the move to
    console_chat_source and passing against the original reader."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        self.codex = self.home / ".codex"
        self.work = self.home / "work"
        self.work.mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def refusal(self, record, records=()):
        with self.assertRaises(chat.ChatUnavailable) as caught:
            chat._source(record, home=self.home, codex_home=self.codex, records=list(records))
        return str(caught.exception.args[0])

    def test_constants(self):
        self.assertEqual(chat.MAX_CODEX_FILES, 2000)
        self.assertEqual(chat.UUID.pattern,
                         r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")

    def test_claude_path_literal(self):
        record = {"agent": "claude", "claude_session_id": CLAUDE_ID, "working_dir": "/tmp/a.b_c d"}
        path, adapter = chat._source(record, home=self.home, codex_home=self.codex)
        self.assertEqual(path, self.home / ".claude" / "projects" / "-tmp-a-b-c-d" / f"{CLAUDE_ID}.jsonl")
        self.assertIs(adapter, chat.claude_message)
        record_default = {"claude_session_id": CLAUDE_ID, "working_dir": "/tmp/x"}
        self.assertEqual(chat._source(record_default, home=self.home, codex_home=self.codex)[0].parent.name, "-tmp-x")

    def test_identity_and_working_dir_refusals(self):
        self.assertEqual(self.refusal({"agent": "claude", "claude_session_id": "x", "working_dir": "/t"}),
                         "transcript_unavailable")
        self.assertEqual(self.refusal({"agent": "claude", "claude_session_id": CLAUDE_ID, "working_dir": "t"}),
                         "transcript_unavailable")
        self.assertEqual(self.refusal({"agent": "gemini", "working_dir": "/t"}), "transcript_unavailable")
        self.assertEqual(self.refusal({"agent": "pi", "working_dir": "/t"}), "pi_identity_unverified")

    def pi_file(self, name=None, **header):
        root = self.home / ".pi" / "agent" / "sessions" / "d"
        root.mkdir(parents=True, exist_ok=True)
        path = root / (name or f"t_{PI_ID}.jsonl")
        head = {"type": "session", "id": PI_ID, "cwd": str(self.work), **header}
        path.write_bytes(row(head))
        return path

    def pi(self, path, **extra):
        return {"name": "sf-lead-pin", "agent": "pi", "pi_session_id": PI_ID, "working_dir": str(self.work),
                "pi_session_file": str(path), **extra}

    def test_pi_accept_and_refusals(self):
        good = self.pi_file()
        self.assertEqual(chat._source(self.pi(good), home=self.home, codex_home=self.codex),
                         (good, chat.pi_message))
        outside = self.home / "out" / good.name
        outside.parent.mkdir()
        outside.write_bytes(good.read_bytes())
        link = self.home / ".pi" / "agent" / "sessions" / "link"
        link.symlink_to(outside.parent)
        cases = [self.pi(good, pi_session_file=None), self.pi(good, pi_session_file=f"d/t_{PI_ID}.jsonl"),
                 self.pi(self.pi_file(name="wrong.jsonl")), self.pi(outside), self.pi(link / good.name),
                 self.pi(self.home / ".pi" / "agent" / "sessions" / ".." / "out" / good.name),
                 self.pi(self.pi_file(name=f"u_{PI_ID}.jsonl", id=OTHER_PI_ID)),
                 self.pi(self.pi_file(name=f"v_{PI_ID}.jsonl", cwd="/elsewhere")),
                 self.pi(self.pi_file(name=f"w_{PI_ID}.jsonl", parentSession="p"))]
        for record in cases:
            with self.subTest(record["pi_session_file"]):
                self.assertEqual(self.refusal(record), "pi_identity_unverified")
        mine = self.pi(good)
        for other in ({"name": "o", "agent": "pi", "pi_session_id": PI_ID},
                      {"name": "o", "agent": "claude", "pi_session_file": str(good)}):
            self.assertEqual(self.refusal(mine, [mine, other]), "pi_identity_unverified")

    def codex_file(self, folder, cwd="/tmp/project", name=None):
        path = self.codex / "sessions" / folder / (name or f"rollout-{CODEX_ID}.jsonl")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(row(codex_meta(CODEX_ID, cwd)))
        return path

    def test_codex_search(self):
        record = {"agent": "codex", "codex_thread_id": CODEX_ID, "working_dir": "/tmp/project"}
        self.assertEqual(self.refusal(record), "transcript_missing")
        self.codex_file("a/b/c/d")  # deeper than the search depth
        self.codex_file("x", cwd="/other")
        self.assertEqual(self.refusal(record), "transcript_missing")
        found = self.codex_file("2026/12/20")
        self.assertEqual(chat._source(record, home=self.home, codex_home=self.codex), (found, chat.codex_message))
        (self.codex / "sessions" / "lnk").symlink_to(found.parent)
        self.assertEqual(chat._source(record, home=self.home, codex_home=self.codex)[0], found)
        self.codex_file("2026/12/21")
        self.assertEqual(self.refusal(record), "transcript_missing")


class WholeMessageTests(unittest.TestCase):
    """TASK-HS4-002 (console-chat-hub-stage-4 Decision 1): one message read whole by its cursor."""

    setUp, tearDown, write_claude = ChatApiTests.setUp, ChatApiTests.tearDown, ChatApiTests.write_claude

    def whole(self, message, records=None, name=None, **kw):
        return chat.message_data(records or self.records, name or self.session["name"], message=message,
                                 home=self.home, codex_home=self.codex,
                                 redact=kw.get("redact", lambda v: v),
                                 scrub_secrets=kw.get("scrub", lambda v: v), sent_dir=kw.get("sent_dir"))

    def code(self, *args, **kw):
        with self.assertRaises(chat.ChatUnavailable) as raised:
            self.whole(*args, **kw)
        return raised.exception.code

    def test_a_cut_message_is_read_whole_at_its_cursor(self):
        long = "x" * (40 * 1024)
        self.write_claude([claude("user", "hi"), claude("assistant", long), claude("assistant", "end")])
        snap = chat.chat_data(self.records, self.session["name"], home=self.home, codex_home=self.codex,
                              redact=lambda v: v, scrub_secrets=lambda v: v)
        shown = snap["messages"][1]
        self.assertTrue(shown["cut"])
        data = self.whole(shown["cursor"])
        self.assertEqual(data["message"]["text"], long)
        self.assertEqual(data["message"]["cursor"], shown["cursor"])
        self.assertNotIn("cut", data["message"])
        self.assertEqual(data["identity"]["session"], self.session["name"])
        self.assertEqual(self.whole(snap["messages"][0]["cursor"])["message"]["text"], "hi")

    def test_above_the_bound_the_read_ends_there_and_stays_cut(self):
        self.write_claude([claude("assistant", "y" * (200 * 1024))])
        cursor = (self.home / ".claude" / "projects" / "-tmp-project" / f"{CLAUDE_ID}.jsonl").stat().st_size
        data = self.whole(cursor)
        self.assertEqual(len(data["message"]["text"].encode()), chat.MAX_FULL_MESSAGE_BYTES)
        self.assertTrue(data["message"]["cut"])

    def test_the_text_is_redacted_and_scrubbed(self):
        self.write_claude([claude("assistant", "key SECRET and mail a@b.example")])
        cursor = (self.home / ".claude" / "projects" / "-tmp-project" / f"{CLAUDE_ID}.jsonl").stat().st_size
        data = self.whole(cursor, scrub=lambda v: v.replace("SECRET", "***"))
        self.assertEqual(data["message"]["text"], "key *** and mail ***EMAIL***")

    def test_a_cursor_that_ends_no_message_line_is_missing(self):
        path = self.write_claude([claude("user", "hi"), {"type": "progress", "message": {"content": "x"}},
                                  claude("assistant", "ok")])
        raw = path.read_bytes()
        first = raw.index(b"\n") + 1
        second = raw.index(b"\n", first) + 1
        for cursor in (0, 1, first - 1, second, len(raw) + 1, len(raw) + 999):
            self.assertEqual(self.code(cursor), "message_missing", cursor)
        for bad in (-1, True, "5", 1.5, None):
            self.assertEqual(self.code(bad), "bad_cursor", bad)
        self.assertEqual(self.code(first, name="nogg-orchestrator-codex"), "unknown_session")

    def test_the_sender_rule_applies_outside_the_orchestrator(self):
        lead = {**self.session, "name": "sf-lead-x", "role": "lead"}
        path = self.write_claude([claude("user", "typed elsewhere")])
        data = self.whole(path.stat().st_size, records=[lead], name="sf-lead-x")
        self.assertEqual(data["message"]["sender"], "input")


if __name__ == "__main__":
    unittest.main()
