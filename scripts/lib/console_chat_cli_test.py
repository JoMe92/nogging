"""Medium tests for TASK-CAG-001: real ``nogg api chat`` reads against a fixture checkout.

Each case runs the real CLI with a private HOME, CODEX_HOME and NOGGING_ROOT, over recorded Claude,
Codex and Pi sessions in every available role, and proves the read sends no session action: every
session-control binary on PATH (tmux, herdr, claude, codex, pi, bd) only logs that it was called.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
NOGG = HERE.parent / "nogg"
ROLES = ("orchestrator", "planning", "lead", "specialist:code-reviewer")
IDS = {"claude": "123e4567-e89b-42d3-a456-4266141740{:02d}",
       "codex": "223e4567-e89b-42d3-a456-4266141740{:02d}",
       "pi": "aeff2846-0817-4bda-b5a7-74f2f6ee89{:02d}"}
CWD = "/tmp/cag-project"


def line(value: dict) -> str:
    return json.dumps(value) + "\n"


def text_row(agent: str, role: str, text: str) -> dict:
    if agent == "claude":
        return {"type": role, "message": {"role": role, "content": [{"type": "text", "text": text}]}}
    if agent == "codex":
        if role == "user":
            return {"type": "event_msg", "payload": {"type": "user_message", "message": text}}
        return {"type": "response_item", "payload": {"type": "message", "role": "assistant",
                                                     "content": [{"type": "output_text", "text": text}]}}
    return {"type": "message", "message": {"role": role, "content": [{"type": "text", "text": text}]}}


class ChatCliTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="nogg-chat-cli-")
        base = Path(self.temp.name)
        self.work, self.home, self.bin = base / "work", base / "home", base / "bin"
        self.calls = base / "calls.log"
        (self.work / "scripts").mkdir(parents=True)
        (self.work / ".nogging" / "state" / "sessions").mkdir(parents=True)
        self.home.mkdir()
        self.bin.mkdir()
        shutil.copy(NOGG, self.work / "scripts" / "nogg")
        (self.work / "scripts" / "lib").symlink_to(HERE)
        shutil.copy(HERE.parent.parent / ".nogging" / "config.json", self.work / ".nogging" / "config.json")
        for tool in ("tmux", "herdr", "claude", "codex", "pi", "bd", "gh", "git-never"):
            stub = self.bin / tool
            stub.write_text(f'#!/bin/sh\nprintf "%s %s\\n" {tool} "$*" >>"{self.calls}"\nexit 1\n')
            stub.chmod(0o755)
        self.records: list[dict] = []
        self.paths: dict[str, Path] = {}

    def tearDown(self):
        self.temp.cleanup()

    def add(self, agent: str, role: str, index: int, messages: int = 3) -> str:
        name = f"sf-{agent}-{role.split(':')[0]}-{index}"
        identity = IDS[agent].format(index)
        record = {"name": name, "role": role, "agent": agent, "working_dir": CWD, "state": "running",
                  "started_at": "2026-12-14T20:00:00Z"}
        rows = [text_row(agent, "user" if n % 2 == 0 else "assistant", f"{name} message {n}") for n in range(messages)]
        if agent == "claude":
            record["claude_session_id"] = identity
            path = self.home / ".claude" / "projects" / "-tmp-cag-project" / f"{identity}.jsonl"
        elif agent == "codex":
            record["codex_thread_id"] = identity
            path = self.home / ".codex" / "sessions" / "2026" / "12" / "14" / f"rollout-x-{identity}.jsonl"
            rows.insert(0, {"type": "session_meta", "payload": {"id": identity, "cwd": CWD}})
        else:
            path = self.home / ".pi" / "agent" / "sessions" / "--tmp-cag-project--" / f"2026-12-14T20-00-00-000Z_{identity}.jsonl"
            record.update({"pi_session_id": identity, "pi_session_file": str(path)})
            rows.insert(0, {"type": "session", "version": 3, "id": identity, "cwd": CWD})
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("".join(line(row) for row in rows))
        self.records.append(record)
        self.paths[name] = path
        self.save()
        return name

    def save(self):
        directory = self.work / ".nogging" / "state" / "sessions"
        for record in self.records:
            (directory / f"{record['name']}.json").write_text(json.dumps(record))

    def chat(self, name: str, cursor: int | None = None, before: str | None = None,
             message: str | None = None) -> tuple[int, dict]:
        env = {"PATH": f"{self.bin}:/usr/bin:/bin", "HOME": str(self.home), "CODEX_HOME": str(self.home / ".codex"),
               "NOGGING_ROOT": str(self.work), "PYTHONDONTWRITEBYTECODE": "1", "LANG": "C.UTF-8"}
        args = [str(self.work / "scripts" / "nogg"), "api", "chat", name]
        if cursor is not None:
            args += ["--cursor", str(cursor)]
        if before is not None:
            args += ["--before", before]
        if message is not None:
            args += ["--message", message]
        done = subprocess.run(args, cwd=self.work, env=env, capture_output=True, text=True, timeout=60)
        return done.returncode, json.loads(done.stdout)

    def assert_no_session_action(self):
        self.assertFalse(self.calls.exists() and self.calls.read_text().strip(),
                         self.calls.read_text() if self.calls.exists() else "")

    def test_every_runtime_and_role_reads_only_its_own_conversation(self):
        names = [self.add(agent, role, index) for index, (agent, role) in
                 enumerate((a, r) for a in ("claude", "codex", "pi") for r in ROLES)]
        for name in names:
            with self.subTest(name=name):
                code, answer = self.chat(name)
                self.assertEqual(code, 0, answer)
                data = answer["data"]
                self.assertEqual(data["identity"]["session"], name)
                texts = [message["text"] for message in data["messages"]]
                self.assertEqual(texts, [f"{name} message {n}" for n in range(3)])
                self.assertEqual(data["first"]["text"], f"{name} message 0")
        self.assert_no_session_action()

    def test_message_reads_one_message_whole_and_refuses_the_rest(self):
        """TASK-HS4-002: `nogg api chat <name> --message <cursor>`."""
        name = self.add("claude", "orchestrator", 70)
        _, snap = self.chat(name)
        cursor = snap["data"]["messages"][1]["cursor"]
        code, answer = self.chat(name, message=str(cursor))
        self.assertEqual(code, 0, answer)
        self.assertEqual(answer["data"]["message"]["text"], f"{name} message 1")
        self.assertEqual(self.chat(name, message=str(cursor - 1))[1]["error"]["code"], "message_missing")
        for bad in ("-1", "01", "x"):
            self.assertEqual(self.chat(name, message=bad)[1]["error"]["code"], "bad_cursor")
        self.assertEqual(self.chat(name, cursor=1, message=str(cursor))[1]["error"]["code"], "bad_cursor")
        self.assert_no_session_action()

    def test_reconnect_after_a_bounded_gap_for_pi_and_new_roles(self):
        for index, (agent, role) in enumerate((("pi", "lead"), ("pi", "planning"), ("claude", "planning"),
                                               ("codex", "specialist:test-runner"), ("claude", "lead"))):
            name = self.add(agent, role, 40 + index)
            with self.subTest(name=name):
                _, first = self.chat(name)
                cursor = first["data"]["cursor"]
                with self.paths[name].open("a") as handle:
                    for n in range(3, 6):
                        handle.write(line(text_row(agent, "assistant", f"{name} message {n}")))
                _, gap = self.chat(name, cursor)
                self.assertFalse(gap["data"]["reset"])
                self.assertEqual([m["text"] for m in gap["data"]["messages"]], [f"{name} message {n}" for n in range(3, 6)])
                _, again = self.chat(name, gap["data"]["cursor"])
                self.assertEqual(again["data"]["messages"], [])
                _, stale = self.chat(name, gap["data"]["cursor"] + 10_000)
                self.assertTrue(stale["data"]["reset"])
        self.assert_no_session_action()

    def test_history_pages_through_the_cli_and_refuses_bad_boundaries(self):
        name = self.add("claude", "lead", 70)
        _, snap = self.chat(name)
        last = snap["data"]["messages"][-1]["cursor"]
        code, page = self.chat(name, before=str(last - 1))
        self.assertEqual(code, 0, page)
        self.assertTrue(page["data"]["page"])
        self.assertEqual([m["text"] for m in page["data"]["messages"]], [f"{name} message {n}" for n in range(2)])
        for bad in ("-1", "01", "x"):
            code, refused = self.chat(name, before=bad)
            self.assertEqual((code, refused["error"]["code"]), (1, "bad_cursor"))
        self.assert_no_session_action()

    def test_unsupported_sources_are_refused_without_transcript_data(self):
        pi = self.add("pi", "lead", 60)
        self.records.append({"name": "sf-agy-lead", "role": "lead", "agent": "agy", "working_dir": CWD})
        self.records.append({"name": "sf-loop", "role": "loop", "agent": "claude", "working_dir": CWD,
                             "claude_session_id": IDS["claude"].format(61)})
        self.records.append({"name": "sf-pi-cold", "role": "lead", "agent": "pi", "working_dir": CWD,
                             "pi_session_id": IDS["pi"].format(62)})
        self.save()
        expected = {"sf-agy-lead": "unknown_session", "sf-loop": "unknown_session", "not-recorded": "unknown_session",
                    "sf-pi-cold": "pi_identity_unverified"}
        for name, code in expected.items():
            with self.subTest(name=name):
                status, answer = self.chat(name)
                self.assertEqual(status, 1)
                self.assertEqual(answer["error"]["code"], code)
                self.assertIsNone(answer.get("data"))
        # A twin record claiming the same Pi transcript makes the original unreadable too.
        twin = dict(next(r for r in self.records if r["name"] == pi), name="sf-pi-twin")
        self.records.append(twin)
        self.save()
        status, answer = self.chat(pi)
        self.assertEqual((status, answer["error"]["code"]), (1, "pi_identity_unverified"))
        self.assertIsNone(answer.get("data"))
        self.assert_no_session_action()


    def test_poll_reads_its_own_record_among_many_and_falls_back_otherwise(self):
        """TASK-AIK-002: same answers with fifty other records; Pi, renamed and missing records as before."""
        directory = self.work / ".nogging" / "state" / "sessions"
        for n in range(50):
            (directory / f"sf-other-{n}.json").write_text(json.dumps(
                {"name": f"sf-other-{n}", "role": "lead", "agent": "claude", "working_dir": CWD,
                 "claude_session_id": IDS["claude"].format(200 + n)}))
        for agent in ("claude", "codex"):
            name = self.add(agent, "lead", 80 if agent == "claude" else 81)
            with self.subTest(agent=agent):
                _, snap = self.chat(name)
                code, poll = self.chat(name, snap["data"]["cursor"])
                self.assertEqual(code, 0, poll)
                self.assertEqual(poll["data"], {"reset": False, "gap": False, "identity": snap["data"]["identity"],
                                                "messages": [], "cursor": snap["data"]["cursor"],
                                                "floor": snap["data"]["floor"]})
        pi = self.add("pi", "lead", 82)
        twin = dict(next(r for r in self.records if r["name"] == pi), name="sf-pi-twin-82")
        (directory / "sf-pi-twin-82.json").write_text(json.dumps(twin))
        self.assertEqual(self.chat(pi, 0)[1]["error"]["code"], "pi_identity_unverified")
        renamed = self.add("claude", "lead", 83)
        (directory / f"{renamed}.json").rename(directory / "stored-elsewhere.json")
        code, found = self.chat(renamed, 0)
        self.assertEqual(code, 0, found)
        self.assertEqual(found["data"]["identity"]["session"], renamed)
        self.assertEqual(self.chat("sf-not-recorded", 0)[1]["error"]["code"], "unknown_session")
        self.assert_no_session_action()

    def test_a_pi_send_receipt_in_the_cli_store_makes_only_its_row_the_owners(self):
        """TASK-CXH-002: the real CLI reads the private receipt store under the state directory.

        Only the row whose digest matches a receipt there is ``owner``; a decoy receipt for the other
        row, written to nearby wrong locations, must not count, so a wrong or absent store fails."""
        import console_chat_send as cs
        import console_receipts as store
        name = self.add("pi", "lead", 90, messages=0)
        record = next(r for r in self.records if r["name"] == name)
        with self.paths[name].open("a") as handle:
            for role, text in (("user", "sent from the console"), ("assistant", "ok"),
                               ("user", "typed in the terminal")):
                handle.write(line(text_row("pi", role, text)))

        def receipt(directory: Path, text: str, key: str):
            fields = {"session": name, "agent": "pi", "conversation": cs.conversation_of(record),
                      "length": len(text), "digest": cs.text_digest(text), "key": key, "text": text}
            store.write(store.private_dir(directory), cs.receipt_issue(key),
                        cs.receipt(fields, "started", "2026-12-17T00:00:00Z"))

        state = self.work / ".nogging" / "state"
        _, before = self.chat(name)
        self.assertEqual([m["sender"] for m in before["data"]["messages"]], ["input", "agent", "input"])
        receipt(state / "console" / "chat-sends", "sent from the console", "cxh-right")
        for wrong in (state / "chat-sends", state / "console", self.home / ".nogging" / "state" / "console" / "chat-sends"):
            receipt(wrong, "typed in the terminal", "cxh-decoy")
        code, answer = self.chat(name)
        self.assertEqual(code, 0, answer)
        got = [(m["sender"], m["text"]) for m in answer["data"]["messages"]]
        self.assertEqual(got, [("owner", "sent from the console"), ("agent", "ok"),
                               ("input", "typed in the terminal")])
        self.assert_no_session_action()


if __name__ == "__main__":
    unittest.main()
