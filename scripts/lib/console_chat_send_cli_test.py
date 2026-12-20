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
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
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

    def test_real_ticket_argv_reads_message_from_the_process_stdin_buffer(self):
        """Exercise the CLI parser and default sys.stdin.buffer path in a fresh process."""
        text = f"Subprozess {SENTINEL}\nzweite Zeile"
        name, agent, conversation = "sf-lead-subprocess", "codex", "conv-subprocess"
        self.add(name, "lead", agent, conversation)
        grant_id = "a" * 32
        created = datetime.now(timezone.utc)
        grants_dir = self.home / ".nogging" / "state" / "console" / "grants"
        grants_dir.mkdir(parents=True, mode=0o700)
        grant = {"action": "chat.send", "ticket": None,
                 "params": {"session": name, "agent": agent, "conversation": conversation,
                            "length": len(text.encode()), "digest": cs.text_digest(text), "key": KEY},
                 "created_at": created.isoformat(), "expires_at": (created + timedelta(minutes=2)).isoformat(),
                 "action_id": "test-action", "session_hash": "a" * 64}
        grant_path = grants_dir / f"{grant_id}.json"
        grant_path.write_text(json.dumps(grant))
        grant_path.chmod(0o600)
        sent_path = self.home / "delivery.json"

        # Load the actual scripts/nogg module in a child, replace only machine boundaries, then
        # invoke its normal main() with the actual ticket/chat-send argv and a real stdin pipe.
        harness = r'''import importlib.machinery, importlib.util, json, pathlib, sys
script, home, sent_path = sys.argv[1:4]
sys.path.insert(0, str(pathlib.Path(script).resolve().parent / "lib"))
loader = importlib.machinery.SourceFileLoader("nogg_subprocess_test", script)
spec = importlib.util.spec_from_loader(loader.name, loader)
n = importlib.util.module_from_spec(spec); sys.modules[loader.name] = n; loader.exec_module(n)
root = pathlib.Path(home); sessions = root / ".nogging/state/sessions"
n.ORCHESTRATOR_HOME = root
n.canonical_sessions_dir = lambda: sessions
n.console_caller_facts = lambda records: (None, "no caller", False)
n.tmux_sessions = lambda: {"sf-lead-subprocess"}
n.reconciled_state = lambda rec, live: "running"
n.orchestrator_session_name = lambda: "nogg-orchestrator-test"
def send(name, text, verify=False, attempt=None, **kw):
    attempt.begin()
    pathlib.Path(sent_path).write_text(json.dumps({"name": name, "length": len(text.encode()),
        "digest": __import__("hashlib").sha256(text.encode()).hexdigest()}))
    events = pathlib.Path(home) / ".nogging/state/sessions" / (name + ".events.jsonl")
    events.write_text(json.dumps({"event": "send", "length": len(text.encode()),
        "digest": __import__("hashlib").sha256(text.encode()).hexdigest()}) + "\n")
    return "submitted"
n._send_serialized = send
sys.argv = [script, "ticket", "chat-send", "--grant", "a" * 32]
n.main()
'''
        completed = subprocess.run([sys.executable, "-B", "-c", harness, str(HERE.parent / "nogg"),
                                     str(self.home), str(sent_path)], input=text.encode(),
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
        failure = completed.stderr.decode(errors="replace") + completed.stdout.decode(errors="replace")
        self.assertEqual(completed.returncode, 0, failure)
        stdout = completed.stdout.decode("utf-8")
        stderr = completed.stderr.decode("utf-8", errors="replace")
        self.assertNotIn(SENTINEL, stdout)
        self.assertNotIn(SENTINEL, stderr, "the CLI child stderr must not log the message")
        self.assertEqual(json.loads(stdout)["data"]["result"], "started")
        self.assertEqual(json.loads(sent_path.read_text()), {"name": name, "length": len(text.encode()),
                                                             "digest": cs.text_digest(text)})
        event_path = self.sessions / f"{name}.events.jsonl"
        self.assertNotIn(SENTINEL, event_path.read_text(), "session events must not retain message text")
        self.assertNotIn(SENTINEL, self.stored_text())

    def test_the_orchestrator_path_is_unchanged(self):
        self.add(ORCH, "orchestrator", "codex", "thread-o")
        self.route = "codex queue"
        self.assertEqual(self.send(self.grant(ORCH, "codex", "thread-o"))["result"], "queued")
        self.add(ORCH, "orchestrator", "pi", "pi-o")
        with self.assertRaises(grants.GateRefused) as caught:
            self.send(self.grant(ORCH, "pi", "pi-o", key="9b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d"))
        self.assertEqual(caught.exception.code, "unsupported_agent")

    # --- TASK-CIM-002: images -----------------------------------------------------------------

    def image(self, ext="jpg", mode=0o600, data=None):
        import os
        import secrets
        directory = self.home / ".nogging" / "state" / "console" / cs.IMAGES_DIR
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(directory, 0o700)
        image_id = secrets.token_hex(16)
        path = directory / f"{image_id}.{ext}"
        path.write_bytes(data if data is not None else cs.IMAGE_MAGIC[ext] + b"rest-of-image")
        os.chmod(path, mode)
        return image_id, str(path.resolve())

    def with_images(self, doc, ids):
        doc = dict(doc)
        doc["params"] = {**doc["params"], "images": list(ids)}
        return doc

    def test_chat_send_delivers_the_text_followed_by_one_path_line_per_image_in_order(self):
        self.add(ORCH, "orchestrator", "claude", "conv-o")
        first, first_path = self.image("png")
        second, second_path = self.image("jpg")
        result = self.send(self.with_images(self.grant(ORCH, "claude", "conv-o", text="Schau"), [first, second]))
        self.assertEqual((result["result"], result["images"]), ("started", 2))
        self.assertEqual(self.delivered, [(ORCH, f"Schau\n[Bild vom Product Owner: {first_path}]\n"
                                                 f"[Bild vom Product Owner: {second_path}]")])
        only, only_path = self.image("jpg")
        key = "9b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d"
        self.send(self.with_images(self.grant(ORCH, "claude", "conv-o", text="", key=key), [only]))
        self.assertEqual(self.delivered[-1], (ORCH, f"[Bild vom Product Owner: {only_path}]"), "an empty text sends only the line")
        receipts = self.home / ".nogging" / "state" / "console" / "chat-sends"
        stored = "".join(p.read_text() for p in receipts.iterdir())
        self.assertNotIn(first, stored, "a receipt holds the count, never an id")
        self.assertNotIn(cs.IMAGES_DIR, stored)

    def test_images_for_a_lead_and_a_missing_or_symlinked_image_are_refused_and_nothing_is_delivered(self):
        import os
        self.add(ORCH, "orchestrator", "claude", "conv-o")
        self.add("sf-lead-1", "lead", "claude", "conv-l")
        good, _ = self.image("jpg")
        with self.assertRaises(grants.GateRefused) as caught:
            self.send(self.with_images(self.grant("sf-lead-1", "claude", "conv-l"), [good]))
        self.assertEqual(caught.exception.code, "images_not_allowed")
        missing = "0" * 32
        with self.assertRaises(grants.GateRefused) as caught:
            self.send(self.with_images(self.grant(ORCH, "claude", "conv-o"), [good, missing]))
        self.assertEqual(caught.exception.code, "missing_image")
        outside = self.home / "elsewhere.jpg"
        outside.write_bytes(cs.IMAGE_MAGIC["jpg"] + b"x")
        os.chmod(outside, 0o600)
        linked = "1" * 32
        os.symlink(outside, self.home / ".nogging" / "state" / "console" / cs.IMAGES_DIR / f"{linked}.jpg")
        loose, _ = self.image("jpg", mode=0o644)
        wrong, _ = self.image("png", data=cs.IMAGE_MAGIC["jpg"] + b"x")
        for image_id in (linked, loose, wrong):
            with self.subTest(image=image_id), self.assertRaises(grants.GateRefused) as caught:
                self.send(self.with_images(self.grant(ORCH, "claude", "conv-o"), [image_id]))
            self.assertEqual(caught.exception.code, "bad_image")
        with self.assertRaises(grants.GateRefused) as caught:
            self.send(self.with_images(self.grant(ORCH, "claude", "conv-o", text=""), []))
        os.chmod(self.home / ".nogging" / "state" / "console" / cs.IMAGES_DIR, 0o755)
        with self.assertRaises(grants.GateRefused) as caught:
            self.send(self.with_images(self.grant(ORCH, "claude", "conv-o"), [good]))
        self.assertEqual(caught.exception.code, "bad_image", "a directory others can read is refused")
        self.assertEqual(self.delivered, [], "nothing reached the session-send path")

    # --- TASK-CAI-001: images for a Planner or Lead, as copies in its own worktree --------------

    def repo_with_worktree(self):
        import os
        repo = (self.home / "repo").resolve()
        repo.mkdir()
        env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
        git = lambda *args: subprocess.run(["git", *args], cwd=repo, check=True, capture_output=True, env=env)
        git("init", "-q", "-b", "main")
        git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "root")
        tree = (self.home / "tree").resolve()
        git("worktree", "add", "-q", str(tree), "-b", "feat")
        patch = mock.patch.object(NOGG, "ROOT", repo)
        patch.start()
        self.addCleanup(patch.stop)
        return repo, tree

    def status(self, tree):
        return subprocess.run(["git", "status", "--porcelain"], cwd=tree, check=True, capture_output=True,
                              text=True).stdout

    def test_a_planner_and_a_lead_get_worktree_copies_in_order_and_their_tree_stays_clean(self):
        import os
        repo, tree = self.repo_with_worktree()
        self.add("sf-planning-1", "planning", "claude", "conv-p")
        self.add("sf-lead-1", "lead", "pi", "pi-1")
        for name, path in (("sf-planning-1", repo), ("sf-lead-1", tree)):
            self.records[name]["working_dir"] = str(path)
            (self.sessions / f"{name}.json").write_text(json.dumps(self.records[name]))
        first, _ = self.image("png")
        second, _ = self.image("jpg")
        for index, (name, agent, conv, path) in enumerate((("sf-planning-1", "claude", "conv-p", repo),
                                                           ("sf-lead-1", "pi", "pi-1", tree))):
            key = f"{index}c1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d"
            result = self.send(self.with_images(self.grant(name, agent, conv, text="Schau", key=key), [first, second]))
            self.assertEqual((result["result"], result["images"]), ("started", 2))
            copies = path / ".nogging" / "chat-images"
            self.assertEqual(self.delivered[-1], (name, f"Schau\n[Bild vom Product Owner: {copies / (first + '.png')}]\n"
                                                        f"[Bild vom Product Owner: {copies / (second + '.jpg')}]"))
            self.assertEqual(os.stat(copies / f"{first}.png").st_mode & 0o777, 0o600)
            self.assertEqual(self.status(path), "", "the copies and their ignore file are never staged")
        receipts = self.home / ".nogging" / "state" / "console" / "chat-sends"
        stored = "".join(p.read_text() for p in receipts.iterdir())
        self.assertNotIn("chat-images", stored, "a receipt holds the count, never a path")

    def test_a_link_a_foreign_directory_or_a_specialist_refuses_and_nothing_is_delivered(self):
        import os
        repo, tree = self.repo_with_worktree()
        self.add("sf-lead-1", "lead", "claude", "conv-l")
        self.add("sf-spec-1", "specialist:test-runner", "claude", "conv-s")
        good, _ = self.image("jpg")
        outside = (self.home / "outside").resolve()
        outside.mkdir()
        loose = (self.home / "loose").resolve()
        loose.mkdir()
        linked_tree = self.home / "linked-tree"
        os.symlink(tree, linked_tree)
        cases = []
        def via(working_dir, code, setup=None):
            cases.append((working_dir, code, setup))
        via(str(loose), "images_not_allowed")        # not a worktree of this repository
        via(str(linked_tree), "images_not_allowed")  # a link to a worktree
        via(None, "images_not_allowed")              # no working directory
        def link_nogging():
            os.symlink(outside, tree / ".nogging")
        def link_images():
            os.unlink(tree / ".nogging")
            (tree / ".nogging").mkdir()
            os.symlink(outside, tree / ".nogging" / "chat-images")
        via(str(tree), "bad_image", link_nogging)
        via(str(tree), "bad_image", link_images)
        for index, (working_dir, code, setup) in enumerate(cases):
            if setup:
                setup()
            self.records["sf-lead-1"]["working_dir"] = working_dir
            (self.sessions / "sf-lead-1.json").write_text(json.dumps(self.records["sf-lead-1"]))
            key = f"{index}d1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d"
            with self.subTest(case=index), self.assertRaises(grants.GateRefused) as caught:
                self.send(self.with_images(self.grant("sf-lead-1", "claude", "conv-l", key=key), [good]))
            self.assertEqual(caught.exception.code, code)
            for path in (tree, linked_tree, loose, outside, self.home):
                self.assertNotIn(str(path), caught.exception.message, "a refusal never names a path")
        with self.assertRaises(grants.GateRefused) as caught:
            self.send(self.with_images(self.grant("sf-spec-1", "claude", "conv-s"), [good]))
        self.assertEqual(caught.exception.code, "unsupported_role")
        self.assertEqual(list(outside.iterdir()), [], "nothing was written through a link")
        self.assertEqual(list(loose.iterdir()), [])
        self.assertEqual(self.delivered, [], "nothing reached the session-send path")


if __name__ == "__main__":
    unittest.main()
