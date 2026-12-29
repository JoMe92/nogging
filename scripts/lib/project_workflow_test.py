"""Small offline checks of the project chat choice and verified worker facts."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import project_workflow as workflow


class PreferenceTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.state = {"common_dir": str(self.root / ".git"), "checkout_root": str(self.root)}

    def choice(self, action="status", uid=10):
        output = io.StringIO()
        with patch.object(workflow.os, "getuid", return_value=uid), redirect_stdout(output):
            workflow.command(SimpleNamespace(action=action, json=True), self.state,
                             lambda path, value: path.write_text(json.dumps(value)))
        return json.loads(output.getvalue())["mode"]

    def test_read_only_default_personal_choice_and_reset(self):
        self.assertEqual(self.choice(), "ask")
        self.assertFalse(any(self.root.iterdir()))
        self.assertEqual(self.choice("auto"), "auto")
        self.assertEqual(self.choice(uid=20), "ask")
        self.assertEqual(self.choice("manual", uid=20), "manual")
        self.assertEqual(self.choice(), "auto")
        self.assertEqual(self.choice("reset"), "ask")
        self.assertEqual(self.choice(uid=20), "manual")

    def test_corrupt_state_never_enables_coordination(self):
        self.choice("auto")
        path = next(self.root.rglob("preference.json"))
        for raw in ('true', '{}', '"always"', 'auto'):
            path.write_text(raw)
            with self.assertRaisesRegex(RuntimeError, "invalid local choice"):
                self.choice()
            self.assertEqual(path.read_text(), raw)


class WorkerTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name) / "receipts"
        self.worker = dict(host="t3", project="project-id", delegation="task-id", target="thread-id",
                           run="run-id", role="implementation", state="active", result="integrated",
                           owned=True, permitted=True, recorded=True, idle=True, unblocked=True,
                           queue_empty=True, children_done=True, background_done=True, unscheduled=True,
                           unpinned=True, untouched=True, safe_effects=True, reviewed=True, green=True, merged=True)

        self.worker["observed"] = self.observed(self.worker)

    @staticmethod
    def observed(facts):
        return {k: facts[k] for k in ("project", "delegation", "target", "run", "role")}

    def decide(self, **changes):
        facts = {**self.worker, **changes}
        if "observed" not in changes:
            facts["observed"] = self.observed(facts)
        return workflow.worker_decision(self.directory, facts)["action"]

    def test_missing_or_unproven_fact_never_reserves_an_action(self):
        for field in self.worker:
            facts = self.worker.copy()
            del facts[field]
            with self.subTest(field=field):
                self.assertEqual(workflow.worker_decision(self.directory, facts)["action"], "keep")
                self.assertEqual(self.decide(**{field: False}), "keep")
                if self.worker[field] is True:
                    self.assertEqual(self.decide(**{field: "true"}), "keep")
        for role in ("planner", "design", "orchestrator", "owner", "unknown"):
            self.assertEqual(self.decide(role=role), "keep")
        for result in ("branch", "failed", "question", "cancelled", "unknown"):
            self.assertEqual(self.decide(result=result), "keep")
        self.assertEqual(self.decide(state="archived"), "keep")
        self.assertEqual(self.decide(host="terminal"), "keep")
        self.assertFalse(self.directory.exists())

    def test_wrong_project_foreign_thread_or_new_run_stays_open(self):
        for field in self.worker["observed"]:
            observed = {**self.worker["observed"], field: "another"}
            self.assertEqual(self.decide(observed=observed), "keep")
        self.assertFalse(self.directory.exists())

    def test_review_follow_up_and_integration_are_distinct(self):
        review = dict(result="review", resumable=True, merged=False, green=False, reviewed=False, open_pr=True)
        for key in ("resumable", "open_pr", "merged"):
            self.assertEqual(self.decide(**{**review, key: None}), "keep")
        self.assertEqual(self.decide(**review, queue_empty=False), "keep")
        self.assertEqual(self.decide(**review, background_done=False), "keep")
        self.assertEqual(self.decide(**review), "settle")
        self.assertEqual(self.decide(**review), "keep")
        self.assertEqual(self.decide(**review, state="settled"), "keep")
        self.assertEqual(self.decide(**review, run="fix"), "settle")
        self.assertEqual(self.decide(state="settled", run="fix", untouched=False), "keep")
        self.assertEqual(self.decide(state="settled", run="fix"), "archive")
        self.assertEqual(self.decide(run="fix"), "keep")

    def test_independent_review_needs_recorded_findings(self):
        review = dict(role="review", result="no-code", merged=False)
        self.assertEqual(self.decide(**review), "keep")
        self.assertEqual(self.decide(**review, findings_recorded=True), "keep")
        self.assertEqual(self.decide(**review, findings_recorded=True, code_free=True), "archive")

    def test_external_pane_requires_verified_exit_and_exclusive_use(self):
        pane = dict(host="herdr", role="lead", state="exited", dedicated=True, empty=True)
        for override in (dict(state="done"), dict(state="idle"), dict(dedicated=False), dict(empty=False),
                         dict(untouched=False), dict(permitted=False), dict(result="review", resumable=True)):
            self.assertEqual(self.decide(**{**pane, **override}), "keep")
        self.assertEqual(self.decide(**pane), "close")
        self.assertEqual(self.decide(**pane), "keep")

    def test_concurrent_deliveries_issue_exactly_one_action_and_no_plaintext(self):
        with ThreadPoolExecutor(max_workers=4) as pool:
            outcomes = list(pool.map(lambda _: self.decide(), range(8)))
        self.assertEqual(outcomes.count("archive"), 1)
        self.assertEqual(outcomes.count("keep"), 7)
        receipt, = self.directory.iterdir()
        self.assertNotIn("thread-id", receipt.name)
        self.assertEqual(receipt.read_bytes(), b"")


if __name__ == "__main__":
    unittest.main()
