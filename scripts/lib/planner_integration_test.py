"""Small proofs for the plan commit, task identity and worker-base gate."""
from __future__ import annotations

import subprocess
import tempfile
import unittest
from pathlib import Path

import planner_integration as pi


def git(root: Path, *args: str) -> str:
    done = subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True, text=True)
    return done.stdout.strip()


class IntegrationTest(unittest.TestCase):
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

    def test_commit_ancestry_is_proven_against_the_exact_worker_base(self):
        git(self.root, "checkout", "-q", "-b", "planning")
        (self.root / "openspec/changes/board-filters/design.md").write_text(
            "## Implementation dependencies\n| Task | Requires |\n| --- | --- |\n| TASK-BRD-001 | None |\n")
        git(self.root, "add", ".")
        git(self.root, "commit", "-qm", "docs: complete plan")
        plan = git(self.root, "rev-parse", "HEAD")
        base = git(self.root, "rev-parse", "origin/develop")
        self.assertEqual(pi.is_ancestor(self.root, self.plan, plan), (True, None))
        self.assertEqual(pi.is_ancestor(self.root, plan, base), (False, None))

    def test_exact_task_identity_must_match_the_change_and_base(self):
        bead = {"labels": ["openspec:change:board-filters", "openspec:task:TASK-BRD-001"]}
        self.assertEqual(pi.verify_task_mapping(bead, "board-filters", {"TASK-BRD-001"}),
                         (True, "TASK-BRD-001", None))
        self.assertEqual(pi.verify_task_mapping(bead, "board-filters", {"TASK-BRD-002"}),
                         (False, "TASK-BRD-001", "mismatched_mapping"))
        wrong_change = {"labels": ["openspec:change:other", "openspec:task:TASK-BRD-001"]}
        self.assertEqual(pi.verify_task_mapping(wrong_change, "board-filters", {"TASK-BRD-001"}),
                         (False, None, "mismatched_mapping"))

    def test_change_label_without_a_task_label_remains_unmapped(self):
        bead = {"labels": ["openspec:change:archived-work", "openspec:followup"]}
        # An unmapped Bead does not need a Git ref or an active tasks.md.
        self.assertIsNone(pi.require_task_mapping_at_ref(bead, self.root, "missing-ref"))

    def test_a_task_label_for_an_archived_change_is_unmapped(self):
        archived = self.root / "openspec/changes/archive/2026-12-13-board-filters"
        archived.parent.mkdir(parents=True)
        self.task_path.parent.rename(archived)
        git(self.root, "add", "-A")
        git(self.root, "commit", "-qm", "docs: archive board-filters")
        bead = {"labels": ["openspec:change:board-filters", "openspec:task:TASK-BRD-001"]}
        self.assertIsNone(pi.require_task_mapping_at_ref(bead, self.root, "HEAD"))

    def test_task_mapping_parser_rejects_duplicates_and_invalid_change_paths(self):
        duplicated = "- [ ] TASK-BRD-001 First\n- [x] TASK-BRD-001 Duplicate\n"
        self.assertIsNone(pi.task_ids(duplicated))
        self.assertIsNone(pi.task_file("../outside"))
        self.assertEqual(pi.show_tasks(self.root, self.plan, "../outside"), (None, "invalid_ref"))

    def test_local_only_plan_is_missing_until_the_worker_base_contains_it(self):
        git(self.root, "checkout", "-q", "-b", "planning")
        (self.root / "openspec/changes/board-filters/design.md").write_text(
            "## Implementation dependencies\n| Task | Requires |\n| --- | --- |\n| TASK-BRD-001 | None |\n")
        git(self.root, "add", ".")
        git(self.root, "commit", "-qm", "docs: complete plan")
        plan = git(self.root, "rev-parse", "HEAD")
        missing = pi.release_evidence(self.root, "board-filters", plan)
        self.assertEqual(missing["status"], "missing_base")
        git(self.root, "checkout", "-q", "develop")
        git(self.root, "merge", "--ff-only", "planning")
        git(self.root, "update-ref", "refs/remotes/origin/develop", git(self.root, "rev-parse", "HEAD"))
        integrated = pi.release_evidence(self.root, "board-filters", plan)
        self.assertEqual(integrated["status"], "integrated")
        self.assertTrue(integrated["included"])
        self.assertEqual(integrated["task_ids"], ["TASK-BRD-001"])

    def test_worker_base_must_preserve_the_plan_commit_task_mapping(self):
        git(self.root, "checkout", "-q", "-b", "planning")
        self.task_path.write_text("- [ ] TASK-BRD-002 Replaced mapping\n", encoding="utf-8")
        git(self.root, "add", ".")
        git(self.root, "commit", "-qm", "docs: replace approved mapping")
        plan = git(self.root, "rev-parse", "HEAD")
        git(self.root, "checkout", "-q", "develop")
        git(self.root, "merge", "--ff-only", "planning")
        self.task_path.write_text("- [ ] TASK-BRD-003 Divergent mapping\n", encoding="utf-8")
        git(self.root, "add", ".")
        git(self.root, "commit", "-qm", "docs: diverge worker mapping")
        git(self.root, "update-ref", "refs/remotes/origin/develop", "HEAD")
        result = pi.release_evidence(self.root, "board-filters", plan)
        self.assertEqual(result["status"], "mapping_mismatch")
        self.assertTrue(result["included"])
        self.assertEqual(result["plan_task_ids"], ["TASK-BRD-002"])
        self.assertEqual(result["task_ids"], ["TASK-BRD-003"])

    def test_approved_tasks_and_dependencies_are_read_from_the_same_plan_commit(self):
        git(self.root, "checkout", "-q", "-b", "planning")
        self.task_path.write_text("- [ ] TASK-BRD-001 First\n- [ ] TASK-BRD-002 Second\n", encoding="utf-8")
        design = self.root / "openspec/changes/board-filters/design.md"
        design.write_text("## Implementation dependencies\n| Task | Depends on |\n| --- | --- |\n"
                          "| TASK-BRD-002 | TASK-BRD-001 |\n", encoding="utf-8")
        git(self.root, "add", ".")
        git(self.root, "commit", "-qm", "docs: approved task dependencies")
        plan = git(self.root, "rev-parse", "HEAD")
        git(self.root, "checkout", "-q", "develop")
        git(self.root, "merge", "--ff-only", "planning")
        design.write_text("## Implementation dependencies\n| Task | Depends on |\n| --- | --- |\n"
                          "| TASK-BRD-001 | TASK-BRD-002 |\n", encoding="utf-8")
        git(self.root, "add", ".")
        git(self.root, "commit", "-qm", "docs: change worker-base design after approval")
        git(self.root, "update-ref", "refs/remotes/origin/develop", "HEAD")
        result = pi.release_evidence(self.root, "board-filters", plan)
        self.assertEqual(result["status"], "integrated")
        self.assertEqual(result["plan_task_ids"], ["TASK-BRD-001", "TASK-BRD-002"])
        self.assertEqual(result["dependencies"], [["TASK-BRD-002", "TASK-BRD-001"]])

    def test_errors_are_stable_and_do_not_return_paths_or_git_output(self):
        self.task_path.unlink()
        git(self.root, "add", "-u")
        git(self.root, "commit", "-qm", "docs: remove task mapping")
        git(self.root, "update-ref", "refs/remotes/origin/develop", "HEAD")
        result = pi.release_evidence(self.root, "board-filters", self.plan)
        self.assertEqual(result["status"], "unavailable")
        self.assertEqual(result["reason"], "task_file_missing")
        self.assertNotIn(str(self.root), repr(result))
        self.assertEqual(pi.is_ancestor(self.root, "bad", self.plan), (None, "invalid_commit"))

    def test_an_unavailable_commit_is_not_misreported_as_missing_from_the_base(self):
        result = pi.release_evidence(self.root, "board-filters", "f" * 40)
        self.assertEqual(result["status"], "unavailable")
        self.assertEqual(result["reason"], "git_unavailable")
        self.assertIsNone(result["included"])

    def test_dependency_edges_are_read_only_from_the_approved_plan_section(self):
        design = """# Design

## Implementation dependencies
| Task | Depends on |
| --- | --- |
| TASK-DEMO-001 | TASK-BASE-002 |
| TASK-OTHER-001 | TASK-BASE-001 |

## Other section
| TASK-DEMO-001 | TASK-OTHER-002 |
"""
        self.assertEqual(pi.dependency_edges(design, {"TASK-DEMO-001"}), [["TASK-DEMO-001", "TASK-BASE-002"]])
        self.assertEqual(pi.dependency_edges(design.replace("TASK-BASE-002", "None"), {"TASK-DEMO-001"}), [])
        self.assertIsNone(pi.dependency_edges("# Design without dependency table\n", {"TASK-DEMO-001"}))
        self.assertIsNone(pi.dependency_edges(design.replace("| --- | --- |", "| Task | Depends on |"),
                                              {"TASK-DEMO-001"}))

    def test_release_is_unavailable_without_a_valid_design_dependency_table(self):
        for content, expected in ((None, "design_file_missing"),
                                  ("## Implementation dependencies\n| not a table |\n", "dependency_table_invalid")):
            with self.subTest(expected=expected):
                git(self.root, "checkout", "-q", "develop")
                if content is not None:
                    design = self.root / "openspec/changes/board-filters/design.md"
                    design.write_text(content, encoding="utf-8")
                    git(self.root, "add", ".")
                else:
                    design = self.root / "openspec/changes/board-filters/design.md"
                    design.unlink(missing_ok=True)
                    (self.root / "incomplete-design.marker").write_text("design intentionally absent\n")
                    git(self.root, "add", "-A")
                git(self.root, "commit", "-qm", "docs: publish incomplete design")
                commit = git(self.root, "rev-parse", "HEAD")
                git(self.root, "update-ref", "refs/remotes/origin/develop", commit)
                result = pi.release_evidence(self.root, "board-filters", commit)
                self.assertEqual((result["status"], result["reason"]), ("unavailable", expected))

    def test_release_reports_diverged_develop_using_nogging_evidence(self):
        git(self.root, "checkout", "-q", "-b", "planning")
        design = self.root / "openspec/changes/board-filters/design.md"
        design.write_text("## Implementation dependencies\n| Task | Requires |\n| --- | --- |\n| TASK-BRD-001 | None |\n")
        git(self.root, "add", ".")
        git(self.root, "commit", "-qm", "docs: complete approved plan")
        plan = git(self.root, "rev-parse", "HEAD")
        git(self.root, "checkout", "-q", "develop")
        (self.root / "unrelated.txt").write_text("develop advanced independently\n")
        git(self.root, "add", ".")
        git(self.root, "commit", "-qm", "chore: advance develop independently")
        base = git(self.root, "rev-parse", "HEAD")
        git(self.root, "update-ref", "refs/remotes/origin/develop", base)
        result = pi.release_evidence(self.root, "board-filters", plan)
        self.assertEqual((result["status"], result["reason"], result["included"]),
                         ("diverged", "develop_diverged", False))


if __name__ == "__main__":
    unittest.main(verbosity=2)
