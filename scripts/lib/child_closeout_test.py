"""One-shot decisions, without a running T3 or session backend."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from child_closeout import decide, session_child, t3_child


def thread(**changes):
    return dict({"threadId": "c", "parentThreadId": "p", "relationshipToParent": "subagent",
                 "createdBy": "agent", "creationSource": "mcp", "status": "completed", "runCount": 1,
                 "activeRunId": None, "pendingRequestCount": 0, "linkedPullRequest": None,
                 "archived": False, "snoozed": False}, **changes)


class CloseoutTests(unittest.TestCase):
    def action(self, snapshot, **flags):
        facts = t3_child(snapshot, "p", "c")
        return decide(facts, **dict({"short": True, "accepted": True}, **flags))[0]

    def test_completed_direct_child_only_after_handoff(self):
        self.assertEqual(self.action(thread()), "archive")
        self.assertEqual(self.action(thread(), short=False), "keep")
        self.assertEqual(self.action(thread(), accepted=False), "keep")

    def test_an_idle_provider_child_needs_a_settled_result(self):
        native = thread(creationSource="provider", readOnly=True, runCount=0, status="idle")
        self.assertEqual(self.action(native), "keep")
        self.assertEqual(self.action(dict(native, settled=True)), "archive")

    def test_retain_uncertain_busy_or_important_work(self):
        for name, value in (("parentThreadId", "other"), ("threadId", "p"), ("createdBy", "user"),
                            ("relationshipToParent", "fork"), ("pinned", True), ("snoozed", True),
                            ("runCount", 2), ("status", "failed"), ("status", "waiting"),
                            ("status", "idle"), ("archived", True), ("activeRunId", "new"),
                            ("pendingRequestCount", 1), ("pendingQuestionRequestIds", ["q"]),
                            ("pendingBackgroundTasks", [{}]), ("blockedOnThreadWait", True),
                            ("linkedPullRequest", {}), ("pullRequests", [{}]), ("openPullRequestCount", 1)):
            with self.subTest(field=name, value=value):
                self.assertEqual(self.action(thread(**{name: value})), "keep")
        for missing in ("parentThreadId", "activeRunId", "pendingRequestCount", "linkedPullRequest", "runCount"):
            data = thread()
            del data[missing]
            self.assertEqual(self.action(data), "keep", missing)

    def test_same_rule_for_supervised_specialists(self):
        specialist = {"name": "review", "state": "stopped", "role": "specialist:review"}
        for backend in ("herdr", "tmux"):
            record = dict(specialist, backend=backend)
            facts = session_child(record, "review", "done")
            self.assertEqual(decide(facts, short=True, accepted=True)[0], "cleanup")
            self.assertEqual(decide(facts, short=False, accepted=True)[0], "keep")
            self.assertEqual(decide(facts, short=True, accepted=False)[0], "keep")
        for changes, signal in (({"state": "idle"}, "done"), ({"state": "failed"}, "done"),
                                ({"role": "lead"}, "done"), ({"name": "other"}, "done"),
                                ({}, "blocked"), ({}, None)):
            facts = session_child(dict(specialist, **changes), "review", signal)
            self.assertEqual(decide(facts, short=True, accepted=True)[0], "keep")


class CommandTests(unittest.TestCase):
    def test_native_and_managed_actions_are_advice_only(self):
        nogg = Path(__file__).resolve().parents[1] / "nogg"
        with tempfile.TemporaryDirectory() as tmp:
            store = Path(tmp) / ".nogging/state/sessions"
            store.mkdir(parents=True)
            (Path(tmp) / ".nogging/config.json").write_text("{}")
            record = store / "review.json"
            record.write_text(json.dumps({"name": "review", "state": "stopped", "role": "specialist:check",
                                          "backend": "herdr"}))
            events = store / "review.events.jsonl"
            events.write_text('{"event":"done","source":"session-signal"}\n')
            def decision(host, child, data=None):
                out = subprocess.run([nogg, "orchestrator", "child", child, "--host", host, "--short",
                                      "--accepted"], cwd=tmp, capture_output=True, text=True,
                                     env=dict(os.environ, NOGGING_ROOT=tmp, T3CODE_THREAD_ID="p"),
                                     input=json.dumps(data), check=True)
                return out.stdout.split(":")[0]
            self.assertEqual(decision("t3", "c", thread()), "archive")
            self.assertEqual(decision("session", "review"), "cleanup")
            self.assertEqual(json.loads(record.read_text())["state"], "stopped")
            events.write_text('{"event":"done"}\n')
            self.assertEqual(decision("session", "review"), "keep")
            events.write_text(events.read_text() + '{"event":"turn_start"}\n')
            self.assertEqual(decision("session", "review"), "keep")


if __name__ == "__main__":
    unittest.main()
