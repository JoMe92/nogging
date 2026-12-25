"""Unit tests for the sync writer's evidence shape (TASK-CCW-002, design §2) and the
retired commit exceptions (beads-owned-status, Decision 2).

Small and pure: byte fixtures for the paths, execution logs and checkbox flips
`writer_authority` accepts as sync evidence, and the edits it refuses; and the
`writer-check sync` and `task-tick-check` refusals, with no Git or tracker process.
"""
import contextlib
import io
import subprocess
import unittest
from unittest import mock

import task_tick
import writer_authority as wa
import writer_check

TASKS = (b"# Tasks\n\n- [ ] TASK-FIX-001 first\n  detail - [ ] TASK-FIX-009 prose\n"
         b"- [ ] TASK-FIX-001-B twin\n- [x] TASK-FIX-002 done\n- [ ] TASK-FIX-003 third\r\n")


def tick(data, task):
    marker = b"- [ ] " + task.encode() + b" "
    at = data.index(marker) + 3
    return data[:at] + b"x" + data[at + 1:]


class SyncPaths(unittest.TestCase):
    def test_only_live_logs_and_task_lists(self):
        self.assertEqual(wa.sync_path_kind("openspec/changes/fix/execution-log.md"), ("log", "fix"))
        self.assertEqual(wa.sync_path_kind("openspec/changes/fix/tasks.md"), ("tasks", "fix"))
        for rel in ("openspec/changes/fix/design.md", "openspec/changes/archive/tasks.md",
                    "openspec/changes/archive/2026-01-01-fix/tasks.md", "openspec/specs/x/spec.md",
                    "openspec/changes/../tasks.md", "openspec/changes/a..b/tasks.md",
                    "openspec/changes/fix/sub/tasks.md", "openspec/changes/fix/tasks.md.bak", "", None):
            self.assertIsNone(wa.sync_path_kind(rel), rel)


class ExecutionLog(unittest.TestCase):
    def test_append_and_new_log(self):
        old = b"# Execution log\n\n## TASK-FIX-001\n"
        self.assertIsNone(wa.appended_evidence(old, old + b"\n## TASK-FIX-002\n"))
        self.assertIsNone(wa.appended_evidence(None, b"# Execution log\n\n## TASK-FIX-001\n"))

    def test_rewrites_are_refused(self):
        old = b"# Execution log\n\n## TASK-FIX-001\n"
        self.assertIn("rewritten", wa.appended_evidence(old, old.replace(b"001", b"009") + b"x"))
        self.assertIn("rewritten", wa.appended_evidence(old, old))
        self.assertIn("rewritten", wa.appended_evidence(old, old[:-3]))
        self.assertIn("header", wa.appended_evidence(None, b"# Notes\n"))
        self.assertIn("unreadable", wa.appended_evidence(old, None))


class Checkboxes(unittest.TestCase):
    def test_mechanical_ticks(self):
        both = tick(tick(TASKS, "TASK-FIX-001"), "TASK-FIX-003")
        self.assertEqual(wa.ticked_tasks(TASKS, both), (["TASK-FIX-001", "TASK-FIX-003"], None))

    def test_other_edits_are_refused(self):
        refused = [
            TASKS.replace(b"first", b"fir5t"),                        # same length, prose edit
            TASKS.replace(b"- [x] TASK-FIX-002", b"- [ ] TASK-FIX-002"),  # an unticked box
            TASKS.replace(b"- [ ] TASK-FIX-009", b"- [x] TASK-FIX-009"),  # not a row: prose
            TASKS.replace(b"- [ ] TASK-FIX-001 first", b"- [X] TASK-FIX-001 first"),
            TASKS.replace(b"- [ ] TASK-FIX-001 first", b"- [-] TASK-FIX-001 first"),
            TASKS + b"\n",                                            # length changes
            TASKS,                                                    # nothing changed
        ]
        for new in refused:
            tasks, reason = wa.ticked_tasks(TASKS, new)
            self.assertIsNone(tasks, new)
            self.assertIn("more than checkboxes", reason)

    def test_duplicate_rows_are_refused(self):
        twice = TASKS + b"- [ ] TASK-FIX-003 again\n"
        tasks, reason = wa.ticked_tasks(twice, tick(twice, "TASK-FIX-003"))
        self.assertIsNone(tasks)
        self.assertIn("more than one row", reason)


class Delta(unittest.TestCase):
    LOG = "openspec/changes/fix/execution-log.md"
    TASKS_MD = "openspec/changes/fix/tasks.md"

    def setUp(self):
        self.objects = {"o-log": b"# Execution log\n", "n-log": b"# Execution log\n\n## TASK-FIX-001\n",
                        "o-tasks": TASKS, "n-tasks": tick(TASKS, "TASK-FIX-001")}
        self.entries = [("100644", "100644", "o-log", "n-log", "M", self.LOG),
                        ("100644", "100644", "o-tasks", "n-tasks", "M", self.TASKS_MD)]
        self.proof = {"paths": {self.LOG: {"mode": "100644", "blob": "n-log"},
                                self.TASKS_MD: {"mode": "100644", "blob": "n-tasks"}}}

    def check(self, entries=None, proof=None):
        return wa.sync_delta_refusal(self.entries if entries is None else entries,
                                     self.proof if proof is None else proof, self.objects.get)

    def test_the_generated_evidence_passes(self):
        self.assertEqual(self.check(), (None, {"fix": ["TASK-FIX-001"]}))
        added = [("000000", "100644", "0" * 40, "n-log", "A", self.LOG)]
        self.assertEqual(self.check(added, {"paths": {self.LOG: self.proof["paths"][self.LOG]}}), (None, {}))

    def test_mixed_edits_are_refused(self):
        design = ("100644", "100644", "o-d", "n-d", "M", "openspec/changes/fix/design.md")
        reason, _ = self.check(self.entries + [design])
        self.assertIn("staged beyond the generated evidence: openspec/changes/fix/design.md", reason)
        code = ("100644", "100644", "o-c", "n-c", "M", "code.py")
        self.assertIn("code.py", self.check(self.entries + [code])[0])
        self.assertIn("generated but not staged", self.check(self.entries[:1])[0])

    def test_changed_bytes_and_modes_are_refused(self):
        self.objects["other"] = self.objects["n-log"] + b"x"
        moved = [self.entries[0][:3] + ("other",) + self.entries[0][4:], self.entries[1]]
        self.assertIn("not the evidence sync generated", self.check(moved)[0])
        mode = [("100644", "100755") + self.entries[1][2:], self.entries[0]]
        self.assertIn("not the evidence sync generated", self.check(mode)[0])
        proof = {"paths": {**self.proof["paths"], self.TASKS_MD: {"mode": "100755", "blob": "n-tasks"}}}
        self.assertIn("changes type or mode", self.check(mode, proof)[0])
        link = [("120000", "100644") + self.entries[1][2:], self.entries[0]]
        self.assertIn("changes type or mode", self.check(link)[0])

    def test_deletions_and_wrong_shapes_are_refused(self):
        gone = [("100644", "000000", "o-log", "0" * 40, "D", self.LOG)]
        proof = {"paths": {self.LOG: {"mode": "000000", "blob": "0" * 40}}}
        self.assertIn("changes type or mode", self.check(gone, proof)[0])
        self.objects["n-tasks"] = TASKS.replace(b"first", b"fir5t")
        self.assertIn("more than checkboxes", self.check()[0])
        self.objects["n-log"] = b"# Rewritten\n"
        self.assertIn("rewritten", self.check()[0])

    def test_a_missing_record_is_refused(self):
        for proof in ({}, {"paths": {}}, {"paths": []}, []):
            self.assertIn("names no generated evidence", wa.sync_delta_refusal(self.entries, proof, dict.get)[0])
        self.assertIn("not evidence sync writes", self.check(
            [("100644", "100644", "o", "n", "M", "openspec/changes/fix/design.md")],
            {"paths": {"openspec/changes/fix/design.md": {"mode": "100644", "blob": "n"}}})[0])


class RetiredExceptions(unittest.TestCase):
    """Task status lives in Beads: no commit check admits a tick or a sync claim."""

    def tearDown(self):
        task_tick._TASK_TICK_HOOK_INDEX[0] = False

    def refusal(self, call):
        err = io.StringIO()
        with contextlib.redirect_stderr(err), self.assertRaises(SystemExit) as stop:
            call()
        self.assertEqual(stop.exception.code, 1)
        return err.getvalue()

    def test_a_sync_claim_is_refused_without_reading_anything(self):
        with mock.patch("subprocess.run", side_effect=AssertionError("writer-check sync started a process")):
            text = self.refusal(lambda: writer_check.writer_check("/nonexistent", {}, "sync"))
        self.assertIn("writer-check: refused: the sync writer is retired", text)
        self.assertIn("nothing was committed and the index is untouched", text)

    def test_a_staged_tick_is_refused_with_guidance(self):
        staged = "openspec/changes/fix/tasks.md\0code.py\0OpenSpec/x y.md\0"
        with mock.patch("subprocess.run", return_value=subprocess.CompletedProcess([], 0, staged, "")):
            text = self.refusal(lambda: task_tick.task_tick_check("/nonexistent", {}))
        self.assertTrue(text.startswith("task-tick-check: refused: task status lives in Beads"), text)
        self.assertIn("`git restore --staged -- openspec/changes/fix/tasks.md`", text)
        self.assertIn("`git restore --staged -- 'OpenSpec/x y.md'`", text)
        self.assertNotIn("code.py", text)

    def test_the_check_reads_only_the_staged_names(self):
        # One Git call for the staged names: no tick record, HEAD or tracker can admit a change.
        # A real recorded tick is refused in scripts/hooks/pre-commit.test.sh.
        calls = []
        def run(args, **kwargs):
            calls.append(list(args))
            return subprocess.CompletedProcess(args, 0, "openspec/changes/fix/tasks.md\0", "")
        with mock.patch("subprocess.run", side_effect=run):
            self.refusal(lambda: task_tick.task_tick_check("/nonexistent", {}))
        self.assertEqual(len(calls), 1)
        self.assertIn("diff", calls[0])

    def test_nothing_staged_under_openspec_passes(self):
        err = io.StringIO()
        with mock.patch("subprocess.run", return_value=subprocess.CompletedProcess([], 0, "code.py\0", "")), \
                contextlib.redirect_stderr(err):
            self.assertIsNone(task_tick.task_tick_check("/nonexistent", {}))
        self.assertEqual(err.getvalue(), "")


if __name__ == "__main__":
    unittest.main(verbosity=2)
