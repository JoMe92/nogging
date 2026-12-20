#!/usr/bin/env python3
"""Tests for TASK-CIM-005: a Planner session started and stopped from the Console.

Small tests decide over console_session_start alone. Medium tests run the real `nogg ticket
session-start` and `session-stop` handlers of scripts/lib/ticket_cli.py from the real scripts/nogg over
a private state directory; only the launch (`_ticket_nogg_call`), the kickoff, the liveness probe, the
planning lock and `session stop` are replaced by recorders.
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
import console_session_start as ss  # noqa: E402
import console_ticket as ct  # noqa: E402
import console_ticket_grants as grants  # noqa: E402

SENTINEL = "SENTINEL-cim005-never-on-argv"
KEY = "5b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d"
NOW = datetime(2026, 12, 20, 12, 0, tzinfo=timezone.utc)


def load_nogg():
    loader = importlib.machinery.SourceFileLoader("console_session_start_cli", str(HERE.parent / "nogg"))
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
    sys.modules[loader.name] = module
    loader.exec_module(module)
    return module


NOGG = load_nogg()
CLI = NOGG.ticket_module_cli()


def params_for(text, agent="codex", tier="standard", key=KEY):
    return {"agent": agent, "tier": tier, "length": len(text.encode("utf-8")), "digest": ss.text_digest(text), "key": key}


class SmallTests(unittest.TestCase):
    def test_the_description_is_cleaned_and_cut_to_120_characters(self):
        self.assertEqual(ss.description_of("\n  Prüfe die Übersicht\u200bder Sitzungen!\nzweite Zeile"),
                         "prufe-die-ubersicht-der-sitzungen")
        long = " ".join(["wort"] * 60)
        cut = ss.description_of(long)
        self.assertLessEqual(len(cut), 120)
        self.assertTrue(cut.startswith("wort-wort") and not cut.endswith("-"))
        self.assertEqual(ss.description_of("x" * 300), "x" * 120)
        self.assertEqual(ss.description_of("!!! ???"), ss.DESCRIPTION_FALLBACK)

    def test_launch_arguments_name_agent_and_tier_and_never_full_access(self):
        argv = ss.launch_arguments("console-0a1b2c3d", "topic", "pi", "complex")
        self.assertEqual(argv, ["session", "launch", "--role", "planning", "--planning-id", "console-0a1b2c3d",
                                "--description", "topic", "--agent", "pi", "--tier", "complex"])
        self.assertNotIn("--full-access", argv)

    def test_max_chat_sessions_is_an_integer_from_1_to_3_default_2(self):
        self.assertEqual(ss.max_chat_sessions_of({}), 2)
        self.assertEqual(ss.max_chat_sessions_of({"max_chat_sessions": 3}), 3)
        for bad in (0, 4, "2", True, 1.5, None):
            with self.subTest(bad=bad), self.assertRaises(ss.Refused) as caught:
                ss.max_chat_sessions_of({"max_chat_sessions": bad})
            self.assertEqual(caught.exception.code, "bad_config")

    def test_fields_are_checked_against_the_confirmed_digest(self):
        text = "Plane die Bildfreigabe"
        fields = ss.check_start_fields(params_for(text), text)
        self.assertEqual((fields["agent"], fields["tier"]), ("codex", "standard"))
        cases = ((params_for(text, agent="agy"), text, "bad_field"), (params_for(text, tier="max"), text, "bad_field"),
                 (params_for(text), text + "x", "bad_grant"), ({**params_for(text), "text": text}, text, "bad_grant"),
                 (params_for("/x"), "/x", "command_prefix"), (params_for("a\u202eb"), "a\u202eb", "bad_field"),
                 (params_for(" "), " ", "text_required"))
        for params, given, code in cases:
            with self.subTest(code=code), self.assertRaises(ss.Refused) as caught:
                ss.check_start_fields(params, given)
            self.assertEqual(caught.exception.code, code)

    def test_stop_refuses_without_receipt_changed_instance_and_lock_holder(self):
        record = {"name": "sf-planning-a", "role": "planning", "planning_id": "console-0a1b2c3d",
                  "started_at": "2026-12-20T11:00:00Z"}
        receipt = {"state": "launched", "session": "sf-planning-a", "planning_id": "console-0a1b2c3d"}
        fields = {"session": "sf-planning-a", "instance": "2026-12-20T11:00:00Z"}
        ss.check_stop(fields, receipt, record, {"held": False})
        cases = ((None, record, {}, "not_console_started"),
                 (receipt, dict(record, planning_id="other"), {}, "not_console_started"),
                 (receipt, dict(record, started_at="2026-12-20T11:05:00Z"), {}, "stale"),
                 (receipt, record, {"held": True, "session": "sf-planning-a"}, "planning_lock_held"),
                 (receipt, record, {"held": True, "session": None}, "planning_lock_held"),
                 (receipt, None, {}, "unknown_session"))
        for given_receipt, given_record, lock, code in cases:
            with self.subTest(code=code), self.assertRaises(ss.Refused) as caught:
                ss.check_stop(fields, given_receipt, given_record, lock)
            self.assertEqual(caught.exception.code, code)
        ss.check_stop(fields, receipt, record, {"held": True, "session": "sf-planning-other"})

    def test_started_digest_is_the_receipts_digest_for_that_session_only(self):
        """TASK-HS3-005: match, another session, a pending receipt and an unreadable store."""
        digest = ss.text_digest("Plane X")
        docs = {"a" * 32: {"state": "launched", "session": "sf-planning-a", "planning_id": "console-0a1b2c3d",
                           "digest": digest},
                "b" * 32: {"state": "pending", "planning_id": "chat-y", "digest": ss.text_digest("Y")}}
        with tempfile.TemporaryDirectory() as temp:
            for issue in docs:
                (Path(temp) / f"{issue}.json").write_text("{}")
            read = lambda directory, issue: docs[issue]  # noqa: E731
            self.assertEqual(ss.started_digest(temp, "sf-planning-a", read), digest)
            self.assertIsNone(ss.started_digest(temp, "sf-planning-b", read))
            self.assertIsNone(ss.started_digest(None, "sf-planning-a", read))
            self.assertIsNone(ss.started_digest(Path(temp) / "absent", "sf-planning-a", read))

            def broken(directory, issue):
                raise OSError("unreadable")
            self.assertIsNone(ss.started_digest(temp, "sf-planning-a", broken))
            docs["a" * 32] = dict(docs["a" * 32], first_message="failed")
            self.assertIsNone(ss.started_digest(temp, "sf-planning-a", read), "an undelivered first message")
            docs["a" * 32]["first_message"] = "sent"
            docs["a" * 32] = dict(docs["a" * 32], digest="not-a-digest")
            self.assertIsNone(ss.started_digest(temp, "sf-planning-a", read))


class CliTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="nogg-session-start-")
        self.home = Path(self.temp.name)
        self.sessions = self.home / ".nogging" / "state" / "sessions"
        self.sessions.mkdir(parents=True)
        self.locks = self.home / ".nogging" / "locks"
        self.launches: list[list[str]] = []
        self.delivered: list[tuple[str, str]] = []
        self.stopped: list[tuple[str, str]] = []
        self.launch_answer = None
        self.cfg = {"console": {}}
        self.routing = {"planning": [{"agent": "claude"}, {"agent": "codex"}, {"agent": "pi", "tiers": ["standard", "complex"]}]}
        patches = [
            mock.patch.object(NOGG, "ORCHESTRATOR_HOME", self.home),
            mock.patch.object(NOGG, "CFG", self.cfg),
            mock.patch.object(NOGG, "canonical_sessions_dir", lambda: self.sessions),
            mock.patch.object(NOGG, "planning_locks", lambda: self.locks),
            mock.patch.object(NOGG, "session_liveness", lambda recs: ({r["name"] for r in recs}, set())),
            mock.patch.object(NOGG, "session_kickoff", self.fake_kickoff),
            mock.patch.object(NOGG, "session_stop", self.fake_stop),
            mock.patch.object(NOGG, "canonical_repository_state", lambda root: {"locks_dir": str(self.locks)}),
            mock.patch.object(NOGG, "planning_lock_live", lambda record: record.get("live", True)),
            mock.patch.object(CLI, "_ticket_nogg_call", self.fake_launch),
            mock.patch.object(NOGG, "launch_routing_lists", lambda: self.routing),
            mock.patch.object(NOGG, "capability_answer", lambda agent, profile: {"agent": agent}),
        ]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)

    def tearDown(self):
        self.temp.cleanup()

    def fake_launch(self, h, argv, timeout):
        self.launches.append(list(argv))
        if self.launch_answer is not None:
            return ct.LaunchResult(*self.launch_answer)
        name = f"sf-planning-{len(self.launches)}"
        planning_id = argv[argv.index("--planning-id") + 1]
        self.record(name, planning_id)
        return ct.LaunchResult(0, f"routing ok\nlaunched {name}\n")

    def fake_kickoff(self, name, message):
        self.delivered.append((name, message))
        return "delivered"

    def fake_stop(self, name, reason, expected_instance=None):
        self.stopped.append((name, expected_instance))

    def record(self, name, planning_id, state="running", started="2026-12-20T11:00:00Z"):
        rec = {"name": name, "role": "planning", "agent": "codex", "planning_id": planning_id,
               "state": state, "started_at": started}
        (self.sessions / f"{name}.json").write_text(json.dumps(rec))
        return rec

    def set_lock(self, content):
        self.locks.mkdir(parents=True, exist_ok=True)
        (self.locks / "planning.lock").write_text(content)

    def start(self, text=f"Neues Thema {SENTINEL}\nmehr", key=KEY, owner=None, **kw):
        grant = {"params": params_for(text, key=key, **kw), **({"session_hash": owner} if owner else {})}
        return CLI.console_ticket_session_start(NOGG.WORKTREE_HOST, grant, lambda: NOW,
                                                stdin=io.BytesIO(text.encode("utf-8")))

    def stop(self, session, instance="2026-12-20T11:00:00Z"):
        grant = {"params": {"session": session, "instance": instance, "confirmed": True}}
        return CLI.console_ticket_session_stop(NOGG.WORKTREE_HOST, None, grant, lambda: NOW)

    def stored_text(self):
        return "".join(path.read_text(errors="replace") for path in self.home.rglob("*") if path.is_file())

    def test_the_start_launches_planning_with_agent_and_tier_and_delivers_the_text_first(self):
        text = f"Neues Thema {SENTINEL}\nmehr"
        data = self.start(text, agent="pi", tier="complex")
        self.assertEqual((data["outcome"], data["session"], data["first_message"]), ("launched", "sf-planning-1", "sent"))
        argv = self.launches[0]
        self.assertEqual(argv[:4], ["session", "launch", "--role", "planning"])
        self.assertEqual((argv[argv.index("--agent") + 1], argv[argv.index("--tier") + 1]), ("pi", "complex"))
        self.assertRegex(argv[argv.index("--planning-id") + 1], r"^console-[0-9a-f]{8}$")
        self.assertNotIn("--full-access", argv)
        self.assertEqual(self.delivered, [("sf-planning-1", text)])
        self.assertNotIn(SENTINEL, " ".join(argv), "the text never reaches the command line")
        self.assertNotIn(SENTINEL, self.stored_text(), "no receipt keeps the text")
        receipts = list((self.home / ".nogging/state/console/started-sessions").glob("*.json"))
        self.assertEqual(len(receipts), 1)
        doc = json.loads(receipts[0].read_text())
        self.assertEqual((doc["session"], doc["agent"], doc["tier"], doc["state"]), ("sf-planning-1", "pi", "complex", "launched"))

    def test_a_repeated_key_launches_nothing_more(self):
        first = self.start()
        again = self.start()
        self.assertEqual(len(self.launches), 1)
        self.assertEqual((again["outcome"], again["session"], again["launched"]), ("repeat", first["session"], []))
        with self.assertRaises(grants.GateRefused) as caught:
            self.start(text="anderes Thema")
        self.assertEqual(caught.exception.code, "idempotency_conflict")

    def test_cap_bad_config_and_usage_gate_launch_nothing_and_say_why(self):
        self.start(key="00000000-0000-4000-8000-000000000001")
        self.start(key="00000000-0000-4000-8000-000000000002")
        with self.assertRaises(grants.GateRefused) as caught:
            self.start(key="00000000-0000-4000-8000-000000000003")
        self.assertEqual(caught.exception.code, "cap_reached")
        self.assertEqual(len(self.launches), 2)
        # An ended session frees its room.
        self.record("sf-planning-1", json.loads((self.sessions / "sf-planning-1.json").read_text())["planning_id"],
                    state="stopped")
        self.cfg["console"]["max_chat_sessions"] = 9
        with self.assertRaises(grants.GateRefused) as caught:
            self.start(key="00000000-0000-4000-8000-000000000004")
        self.assertEqual(caught.exception.code, "bad_config")
        self.cfg["console"]["max_chat_sessions"] = 2
        self.launch_answer = (75, "usage gate: denied; resets 2026-12-20T15:00:00Z")
        with self.assertRaises(grants.GateRefused) as caught:
            self.start(key="00000000-0000-4000-8000-000000000005")
        self.assertEqual(caught.exception.code, "usage_denied")
        self.assertIn("usage gate", caught.exception.message)
        self.assertEqual(caught.exception.extra.get("reset"), "2026-12-20T15:00:00Z")
        self.assertEqual(len(self.delivered), 2, "a refused launch delivers nothing")
        # The refused key is free again once the gate admits.
        self.launch_answer = None
        self.assertEqual(self.start(key="00000000-0000-4000-8000-000000000005")["outcome"], "launched")

    def test_a_key_of_another_login_session_conflicts(self):
        self.start(owner="0123456789abcdef")
        with self.assertRaises(grants.GateRefused) as caught:
            self.start(owner="fedcba9876543210")
        self.assertEqual(caught.exception.code, "idempotency_conflict")
        self.assertEqual(self.start(owner="0123456789abcdef")["outcome"], "repeat")
        self.assertEqual(len(self.launches), 1)

    def test_an_uncertain_start_with_a_live_session_counts_toward_the_cap(self):
        self.cfg["console"]["max_chat_sessions"] = 1
        def uncertain(h, argv, timeout):
            self.launches.append(list(argv))
            self.record("sf-planning-x", argv[argv.index("--planning-id") + 1])
            return ct.LaunchResult(124, "timed out")
        with mock.patch.object(CLI, "_ticket_nogg_call", uncertain), self.assertRaises(grants.GateRefused):
            self.start(key="00000000-0000-4000-8000-00000000000a")
        with self.assertRaises(grants.GateRefused) as caught:
            self.start(key="00000000-0000-4000-8000-00000000000b")
        self.assertEqual(caught.exception.code, "cap_reached")
        self.assertEqual(len(self.launches), 1)

    def test_an_unready_or_unlisted_agent_launches_nothing(self):
        self.routing = {"planning": [{"agent": "claude"}, {"agent": "pi", "tiers": ["complex"]}]}
        for kw in ({"agent": "codex"}, {"agent": "pi", "tier": "standard"}):
            with self.subTest(**kw), self.assertRaises(grants.GateRefused) as caught:
                self.start(**kw)
            self.assertEqual(caught.exception.code, "agent_not_ready")
        self.routing = {}
        with self.assertRaises(grants.GateRefused) as caught:
            self.start(agent="claude")
        self.assertEqual(caught.exception.code, "agent_not_ready", "no routing list for planning fails closed")
        with mock.patch.object(NOGG, "capability_answer", mock.Mock(side_effect=RuntimeError("no profile"))):
            self.routing = {"planning": [{"agent": "claude"}]}
            with self.assertRaises(grants.GateRefused) as caught:
                self.start(agent="claude")
        self.assertEqual(caught.exception.code, "agent_not_ready")
        self.assertEqual(self.launches, [])

    def test_a_failed_launch_stays_uncertain_and_shows_no_output(self):
        self.launch_answer = (1, "launch refused: /home/someone/secret/path is not writable")
        with self.assertRaises(grants.GateRefused) as caught:
            self.start()
        self.assertEqual(caught.exception.code, "launch_uncertain")
        self.assertNotIn("/home", caught.exception.message + json.dumps(caught.exception.extra))
        self.launch_answer = None
        self.assertEqual(self.start()["outcome"], "unverified", "the key never launches again")
        self.assertEqual(len(self.launches), 1)

    def test_an_uncertain_launch_is_never_repeated(self):
        self.launch_answer = (124, "nogg session launch did not finish in 120 s")
        with self.assertRaises(grants.GateRefused) as caught:
            self.start()
        self.assertEqual(caught.exception.code, "launch_uncertain")
        again = self.start()
        self.assertEqual((again["outcome"], len(self.launches)), ("unverified", 1))

    def test_stop_refuses_unreceipted_changed_and_lock_holder_and_stops_a_receipted_session(self):
        data = self.start()
        name = data["session"]
        self.record("sf-planning-other", "ticket-spec-1")
        with self.assertRaises(grants.GateRefused) as caught:
            self.stop("sf-planning-other")
        self.assertEqual(caught.exception.code, "not_console_started")
        with self.assertRaises(grants.GateRefused) as caught:
            self.stop(name, instance="2026-12-20T10:00:00Z")
        self.assertEqual(caught.exception.code, "stale")
        for content in (json.dumps({"session_name": name}), "{half-writ", json.dumps({"session_name": None})):
            self.set_lock(content)
            with self.subTest(lock=content), self.assertRaises(grants.GateRefused) as caught:
                self.stop(name)
            self.assertEqual(caught.exception.code, "planning_lock_held", "an unreadable lock fails closed")
        self.assertEqual(self.stopped, [])
        self.set_lock(json.dumps({"session_name": name, "live": False}))
        self.assertEqual(self.stop(name), {"session": name, "result": "stopped", "worktree": "kept"})
        self.assertEqual(len(self.stopped), 1)
        self.assertRegex(self.stopped[0][1], r"^[0-9a-f]{16}$", "the stop is bound to the checked launch")

    def test_both_verbs_need_a_grant(self):
        for call in (lambda: CLI.console_ticket_session_start(NOGG.WORKTREE_HOST, None, lambda: NOW, stdin=io.BytesIO(b"x")),
                     lambda: CLI.console_ticket_session_stop(NOGG.WORKTREE_HOST, None, None, lambda: NOW)):
            with self.assertRaises(grants.GateRefused) as caught:
                call()
            self.assertEqual(caught.exception.code, "not_allowed")
        self.assertEqual(self.launches, [])


if __name__ == "__main__":
    unittest.main()
