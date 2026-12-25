"""Small proofs for the task-mapping check at a worker base (scripts/lib/task_mapping.py,
t3-remove-console Decision 1): exact task identity, unmapped follow-ups, archived changes and the
refusal of a task the base does not contain."""
from __future__ import annotations

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import task_mapping as tm  # noqa: E402

BEAD = {"labels": ["openspec:change:board-filters", "openspec:task:TASK-BRD-001"]}


def git(root: Path, *args: str) -> str:
    done = subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True, text=True)
    return done.stdout.strip()


class TaskMappingTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="nogg-plan-integration-")
        self.root = Path(self.tmp.name)
        git(self.root, "init", "-q", "-b", "develop")
        git(self.root, "config", "user.name", "Nogging Test")
        git(self.root, "config", "user.email", "test@example.invalid")
        self.task_path = self.root / "openspec/changes/board-filters/tasks.md"
        self.task_path.parent.mkdir(parents=True)
        self.task_path.write_text("- [ ] TASK-BRD-001 Filter the board\n", encoding="utf-8")
        git(self.root, "add", ".")
        git(self.root, "commit", "-qm", "docs: approved task mapping")
        self.plan = git(self.root, "rev-parse", "HEAD")
        git(self.root, "update-ref", "refs/remotes/origin/develop", self.plan)

    def tearDown(self):
        self.tmp.cleanup()

    def tearDown(self):
        self.tmp.cleanup()

    def test_exact_task_identity_must_match_the_change_and_base(self):
        bead = {"labels": ["openspec:change:board-filters", "openspec:task:TASK-BRD-001"]}
        self.assertEqual(tm.verify_task_mapping(bead, "board-filters", {"TASK-BRD-001"}),
                         (True, "TASK-BRD-001", None))
        self.assertEqual(tm.verify_task_mapping(bead, "board-filters", {"TASK-BRD-002"}),
                         (False, "TASK-BRD-001", "mismatched_mapping"))
        wrong_change = {"labels": ["openspec:change:other", "openspec:task:TASK-BRD-001"]}
        self.assertEqual(tm.verify_task_mapping(wrong_change, "board-filters", {"TASK-BRD-001"}),
                         (False, None, "mismatched_mapping"))

    def test_change_label_without_a_task_label_remains_unmapped(self):
        bead = {"labels": ["openspec:change:archived-work", "openspec:followup"]}
        # An unmapped Bead does not need a Git ref or an active tasks.md.
        self.assertIsNone(tm.require_task_mapping_at_ref(bead, self.root, "missing-ref"))

    def test_a_change_epic_is_unmapped_and_an_epic_with_a_task_label_is_refused(self):
        # beads-owned-status Decision 6: the epic satisfies no task, so a launch needs no base for it.
        epic = {"labels": ["openspec:change:board-filters", "openspec:epic"]}
        self.assertIsNone(tm.require_task_mapping_at_ref(epic, self.root, "missing-ref"))
        both = {"labels": ["openspec:change:board-filters", "openspec:epic", "openspec:task:TASK-BRD-001"]}
        with self.assertRaises(tm.TaskMappingRefused) as caught:
            tm.require_task_mapping_at_ref(both, self.root, "HEAD")
        self.assertIn("mismatched OpenSpec task mapping", str(caught.exception))

    def test_a_task_label_for_an_archived_change_is_unmapped(self):
        archived = self.root / "openspec/changes/archive/2026-12-13-board-filters"
        archived.parent.mkdir(parents=True)
        self.task_path.parent.rename(archived)
        git(self.root, "add", "-A")
        git(self.root, "commit", "-qm", "docs: archive board-filters")
        bead = {"labels": ["openspec:change:board-filters", "openspec:task:TASK-BRD-001"]}
        self.assertIsNone(tm.require_task_mapping_at_ref(bead, self.root, "HEAD"))

    def test_task_mapping_parser_rejects_duplicates_and_invalid_change_paths(self):
        duplicated = "- [ ] TASK-BRD-001 First\n- [x] TASK-BRD-001 Duplicate\n"
        self.assertIsNone(tm.task_ids(duplicated))
        self.assertIsNone(tm.task_file("../outside"))
        self.assertEqual(tm.show_tasks(self.root, self.plan, "../outside"), (None, "invalid_ref"))

    def test_a_task_in_the_base_passes_and_a_missing_one_is_refused(self):
        self.assertIsNone(tm.require_task_mapping_at_ref(BEAD, self.root, "HEAD"))
        other = {"labels": ["openspec:change:board-filters", "openspec:task:TASK-BRD-002"]}
        with self.assertRaises(tm.TaskMappingRefused) as caught:
            tm.require_task_mapping_at_ref(other, self.root, "HEAD")
        self.assertIn("does not match the approved task mapping", str(caught.exception))
        elsewhere = {"labels": ["openspec:change:roadmap-view", "openspec:task:TASK-RMV-001"]}
        with self.assertRaises(tm.TaskMappingRefused) as caught:
            tm.require_task_mapping_at_ref(elsewhere, self.root, "HEAD")
        self.assertIn("does not contain the approved task mapping", str(caught.exception))
        self.assertNotIn(str(self.root), str(caught.exception))

    def test_an_unverifiable_base_or_label_set_is_refused(self):
        with self.assertRaises(tm.TaskMappingRefused) as caught:
            tm.require_task_mapping_at_ref(BEAD, self.root, "no-such-ref")
        self.assertIn("could not be verified", str(caught.exception))
        twice = {"labels": BEAD["labels"] + ["openspec:task:TASK-BRD-002"]}
        with self.assertRaises(tm.TaskMappingRefused) as caught:
            tm.require_task_mapping_at_ref(twice, self.root, "HEAD")
        self.assertIn("mismatched OpenSpec task mapping", str(caught.exception))
        self.assertIsNone(tm.require_task_mapping_at_ref(None, self.root, "HEAD"))


if __name__ == "__main__":
    unittest.main()
