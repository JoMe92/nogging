"""The lifecycle hook path writes what the full CLI writes (architecture-improvements-15
Decision 1): in a temporary repository with a linked worktree, `scripts/nogg session emit`
through the launcher's hook path and `python3 scripts/nogg session emit` (the full CLI)
append the same line, timestamp aside, to the session's own canonical events file."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

LIB = Path(__file__).resolve().parent
NOGG = LIB.parent / "nogg"
sys.path.insert(0, str(LIB))
sys.dont_write_bytecode = True
import session_emit  # noqa: E402
import session_signals  # noqa: E402

STATE = ".nogging/state/sessions"


def git(cwd, *args):
    subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", *args], cwd=cwd, check=True,
                   capture_output=True)


class HookParityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="nogg-emit-"))
        cls.main = cls.tmp / "main"
        cls.main.mkdir()
        git(cls.main, "init", "-q")
        (cls.main / ".nogging").mkdir()
        (cls.main / ".nogging/config.json").write_text("{}")
        git(cls.main, "commit", "-q", "--allow-empty", "-m", "x")
        git(cls.main, "worktree", "add", "-q", str(cls.tmp / "wt"))
        cls.wt = cls.tmp / "wt"
        (cls.wt / ".nogging").mkdir()
        (cls.wt / ".nogging/config.json").write_text("{}")
        (cls.main / STATE).mkdir(parents=True)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, True)

    def setUp(self):
        self.name = f"hk-{self._testMethodName[5:30].replace('_', '-')}"
        (self.main / STATE / f"{self.name}.json").write_text("{}")
        self.events = self.main / STATE / f"{self.name}.events.jsonl"

    def run_emit(self, full, args, payload=b"", **env):
        base = {k: v for k, v in os.environ.items() if not k.startswith(("NOGG_", "NOGGING_"))}
        base.update(NOGGING_ROOT=str(self.wt), NOGG_SESSION_NAME=self.name, NOGG_SESSION_AUTHORITY="trusted",
                    NOGG_TEST_TOKEN="hook-secret-value")
        base.update(env)
        base = {k: v for k, v in base.items() if v is not None}
        cmd = (["python3", "-I", "-B", str(NOGG)] if full else [str(NOGG)]) + ["session", "emit", *args]
        return subprocess.run(cmd, input=payload, env=base, capture_output=True, timeout=60)

    def lines(self):
        return [json.loads(line) for line in self.events.read_text().splitlines()] if self.events.exists() else []

    def test_each_event_writes_the_full_clis_line(self):
        payload = json.dumps({"last_assistant_message": "done hook-secret-value TOKEN=abc",
                              "notification_type": "permission_prompt", "error": "rate_limit",
                              "transcript_path": "/x"}).encode()
        cases = [("claude", e) for e in ("turn_start", "needs_input", "turn_error", "session_end")]
        cases += [("pi", "turn_start"), ("pi", "turn_end")]
        for agent, event in cases:
            with self.subTest(agent=agent, event=event):
                before = len(self.lines())
                for full in (False, True):
                    result = self.run_emit(full, [event, "--runtime", agent], payload, NOGG_SESSION_AGENT=agent)
                    self.assertEqual((result.returncode, result.stdout, result.stderr), (0, b"", b""))
                hook, cli = self.lines()[before:]
                self.assertEqual({**hook, "timestamp": ""}, {**cli, "timestamp": ""})
                self.assertEqual(hook["event"], event)
                self.assertNotIn("hook-secret-value", hook["excerpt"])
                self.assertIn("TOKEN=***REDACTED***", hook["excerpt"])
        self.assertFalse((self.wt / STATE / f"{self.name}.events.jsonl").exists(), "the canonical store")

    def test_a_full_events_file_is_rotated(self):
        self.events.write_bytes(b"x" * session_signals.EVENTS_ROTATE_BYTES)
        self.assertEqual(self.run_emit(False, ["turn_start"], NOGG_SESSION_AGENT="pi").returncode, 0)
        self.assertEqual(len(self.events.with_name(self.events.name + ".1").read_bytes()),
                         session_signals.EVENTS_ROTATE_BYTES)
        self.assertEqual([line["event"] for line in self.lines()], ["turn_start"])

    def test_a_symlinked_events_file_is_set_aside_and_not_followed(self):
        target = self.tmp / "elsewhere"
        target.write_text("")
        self.events.symlink_to(target)
        self.assertEqual(self.run_emit(False, ["turn_start"], NOGG_SESSION_AGENT="pi").returncode, 0)
        self.assertEqual(target.read_text(), "")
        self.assertFalse(self.events.is_symlink())
        self.assertEqual([line["event"] for line in self.lines()], ["turn_start"])
        self.assertTrue(list(self.events.parent.glob(self.events.name + ".corrupt.*")))

    def test_without_a_session_name_the_refusal_is_the_full_clis(self):
        hook = self.run_emit(False, ["turn_start"], NOGG_SESSION_NAME=None)
        cli = self.run_emit(True, ["turn_start"], NOGG_SESSION_NAME=None)
        self.assertEqual((hook.returncode, hook.stderr), (cli.returncode, cli.stderr))
        self.assertEqual(hook.returncode, 1)
        self.assertIn(b"NOGG_SESSION_NAME is not set", hook.stderr)

    def test_a_record_outside_the_canonical_store_stays_in_the_checkouts(self):
        (self.main / STATE / f"{self.name}.json").unlink()
        self.assertEqual(self.run_emit(False, ["turn_start"], NOGG_SESSION_AGENT="pi").returncode, 0)
        local = self.wt / STATE / f"{self.name}.events.jsonl"
        self.assertEqual(json.loads(local.read_text())["event"], "turn_start")
        self.assertFalse(self.events.exists())

    def test_the_main_checkout_is_read_from_the_git_files(self):
        self.assertEqual(session_emit.main_checkout(self.wt), self.main.resolve())
        self.assertEqual(session_emit.main_checkout(self.main), self.main)
        self.assertIsNone(session_emit.main_checkout(self.tmp))
        bare = self.tmp / "bare"
        bare.mkdir()
        git(bare, "init", "-q", "--bare", ".git")
        self.assertIsNone(session_emit.main_checkout(bare), "a bare .git: Git decides")
        config = self.main / ".git/config"
        saved = config.read_text()
        self.addCleanup(config.write_text, saved)
        config.write_text(saved + "[core]\n\tworktree = /elsewhere\n")
        self.assertIsNone(session_emit.main_checkout(self.main))
        self.assertIsNone(session_emit.main_checkout(self.wt))


if __name__ == "__main__":
    unittest.main()
