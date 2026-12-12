#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PYTHONPATH="$ROOT/scripts/lib${PYTHONPATH:+:$PYTHONPATH}" python3 - <<'PY'
import json
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

import loop_cli
import loop_state


class LoopCliTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.main = self.tmp / "repo"
        self.main.mkdir()
        self.defs = self.main / ".nogging/loops.json"

    def args(self, action, **kw):
        values = dict(loop_command=action, name="night-work", json=False,
                      limit=20, prompt="Review the queue.", prompt_file=None,
                      every="30m", at=None, start=None, days=None, windows=None,
                      grace=None, mode="send", target="orchestrator", agent=None,
                      tier=None, model=None, effort=None, authority=None,
                      max_runtime=None, host=None, max_used_percent=None,
                      on_unknown=None)
        values.update(kw)
        return SimpleNamespace(**values)

    def invoke(self, action, multi_machine=False, **kw):
        return loop_cli.command(self.args(action, **kw), main_checkout=self.main,
                                definitions_path=self.defs, session_record=None,
                                multi_machine=multi_machine)

    def snapshot(self):
        return {str(p.relative_to(self.main)): p.read_bytes()
                for p in sorted(self.main.rglob("*")) if p.is_file()}

    def store_hostless(self, name="hostless"):
        """Store an enabled loop without a host, as a single-host add would have."""
        self.invoke("add", name=name)

    def test_add_approves_and_state_is_host_local(self):
        self.invoke("add")
        raw = json.loads(self.defs.read_text())
        self.assertEqual(raw["timezone"], loop_cli._host_timezone())
        self.assertEqual(raw["loops"]["night-work"]["run"]["mode"], "send")
        self.assertTrue((self.main / ".nogging/loops/night-work.md").exists())
        ledger = json.loads(loop_state.approvals_path(self.main).read_text())
        approval = ledger["loops"]["night-work"]
        self.assertEqual(len(approval["sha256"]), 64)
        self.assertNotIn("@", approval["user"])
        self.assertTrue(loop_state.approval_status(
            self.main, self.defs, __import__("loop_config").load(self.defs), "night-work")[0])

    def test_list_entries_give_the_next_run_as_a_utc_time_and_change_nothing(self):
        self.invoke("add")
        config = __import__("loop_config").load(self.defs)
        before = sorted(str(p.relative_to(self.main)) for p in self.main.rglob("*") if p.is_file())
        at = __import__("datetime").datetime(2026, 12, 11, 19, 40, tzinfo=__import__("datetime").timezone.utc)
        (entry,) = loop_cli.list_entries(self.main, self.defs, config, now=at)
        self.assertEqual((entry["name"], entry["state"], entry["last_outcome"], entry["last_run_at"]),
                         ("night-work", "enabled", "-", None))
        self.assertRegex(entry["next_at"], r"^2026-12-11T\d\d:\d\d:00Z$")
        self.assertIn("next_slot", entry)
        self.assertEqual(before, sorted(str(p.relative_to(self.main)) for p in self.main.rglob("*") if p.is_file()))

    def test_edited_prompt_requires_reapproval(self):
        self.invoke("add")
        prompt = self.main / ".nogging/loops/night-work.md"
        prompt.write_text("A changed standing instruction.")
        config = __import__("loop_config").load(self.defs)
        self.assertFalse(loop_state.approval_status(self.main, self.defs, config, "night-work")[0])

    def test_mutations_refuse_non_orchestrator_sessions(self):
        with self.assertRaisesRegex(RuntimeError, "only the Orchestration Agent"):
            loop_cli.command(self.args("add"), main_checkout=self.main,
                             definitions_path=self.defs,
                             session_record={"name": "lead", "role": "lead"})
        self.assertFalse(self.defs.exists())

    def test_pause_resume_remove_keep_run_history(self):
        self.invoke("add")
        history = self.main / ".nogging/state/loops/runs.jsonl"
        history.parent.mkdir(parents=True, exist_ok=True)
        history.write_text('{"loop":"night-work","event":"completed"}\n')
        self.invoke("pause")
        self.assertTrue(loop_state.read_state(self.main)["loops"]["night-work"]["paused"])
        self.invoke("resume")
        self.assertFalse(loop_state.read_state(self.main)["loops"]["night-work"]["paused"])
        self.invoke("remove")
        self.assertFalse((self.main / ".nogging/loops/night-work.md").exists())
        self.assertTrue(history.exists())

    def test_missing_run_log_is_empty_json(self):
        self.invoke("add")
        from contextlib import redirect_stdout
        from io import StringIO
        out = StringIO()
        with redirect_stdout(out):
            self.invoke("log", json=True)
        self.assertEqual(json.loads(out.getvalue())["runs"], [])

    def test_hostless_add_under_multi_machine_is_refused_before_any_write(self):
        with self.assertRaisesRegex(ValueError, "host"):
            self.invoke("add", multi_machine=True)
        self.assertEqual(self.snapshot(), {})

    def test_hostless_add_to_a_populated_repository_changes_nothing(self):
        self.invoke("add", name="first", host="alpha", multi_machine=True)
        before = self.snapshot()
        with self.assertRaisesRegex(ValueError, "second.*host|host"):
            self.invoke("add", name="second", multi_machine=True)
        self.assertEqual(self.snapshot(), before)

    def test_first_and_later_adds_with_a_host_succeed_and_single_host_needs_none(self):
        self.invoke("add", name="first", host="alpha", multi_machine=True)
        self.invoke("add", name="second", host="beta", multi_machine=True)
        self.invoke("add", name="third")
        raw = json.loads(self.defs.read_text())
        self.assertEqual(sorted(raw["loops"]), ["first", "second", "third"])

    def test_remove_repairs_a_stored_hostless_loop_and_keeps_other_approvals(self):
        self.invoke("add", name="keep", host="alpha")
        self.store_hostless()
        keep_before = loop_state.approvals_path(self.main).read_text()
        self.invoke("remove", name="hostless", multi_machine=True)
        raw = json.loads(self.defs.read_text())
        self.assertEqual(sorted(raw["loops"]), ["keep"])
        self.assertFalse((self.main / ".nogging/loops/hostless.md").exists())
        self.assertTrue((self.main / ".nogging/loops/keep.md").exists())
        ledger = json.loads(loop_state.approvals_path(self.main).read_text())
        self.assertEqual(sorted(ledger["loops"]), ["keep"])
        self.assertEqual(ledger["loops"]["keep"], json.loads(keep_before)["loops"]["keep"])

    def test_remove_refuses_when_another_entry_is_still_hostless(self):
        self.store_hostless("one")
        self.invoke("add", name="two")
        before = self.snapshot()
        with self.assertRaisesRegex(ValueError, "host"):
            self.invoke("remove", name="one", multi_machine=True)
        self.assertEqual(self.snapshot(), before)

    def test_remove_does_not_accept_unrelated_corruption(self):
        self.invoke("add", name="keep", host="alpha")
        self.store_hostless()
        raw = json.loads(self.defs.read_text())
        raw["loops"]["keep"]["schedule"] = {"every": "nonsense"}
        self.defs.write_text(json.dumps(raw))
        before = self.snapshot()
        with self.assertRaises(ValueError):
            self.invoke("remove", name="hostless", multi_machine=True)
        self.assertEqual(self.snapshot(), before)

    def test_other_actions_still_refuse_a_hostless_definition_under_multi_machine(self):
        self.store_hostless()
        with self.assertRaisesRegex(ValueError, "host"):
            self.invoke("approve", name="hostless", multi_machine=True)

    @unittest.skipIf(os.geteuid() == 0, "permission bits do not bind root")
    def test_denied_definition_write_leaves_no_prompt_and_a_retry_succeeds(self):
        self.invoke("add", name="first", host="alpha")
        before = self.snapshot()
        os.chmod(self.defs.parent, 0o555)
        try:
            with self.assertRaises(OSError):
                self.invoke("add", name="second", host="beta")
        finally:
            os.chmod(self.defs.parent, 0o755)
        self.assertEqual(self.snapshot(), before)
        self.invoke("add", name="second", host="beta")
        self.assertTrue((self.main / ".nogging/loops/second.md").exists())

    @unittest.skipIf(os.geteuid() == 0, "permission bits do not bind root")
    def test_denied_remove_changes_nothing_and_a_retry_succeeds(self):
        self.store_hostless()
        before = self.snapshot()
        os.chmod(self.defs.parent, 0o555)
        try:
            with self.assertRaises(OSError):
                self.invoke("remove", name="hostless", multi_machine=True)
        finally:
            os.chmod(self.defs.parent, 0o755)
        self.assertEqual(self.snapshot(), before)
        self.invoke("remove", name="hostless", multi_machine=True)
        self.assertEqual(json.loads(self.defs.read_text())["loops"], {})


unittest.main()
PY
