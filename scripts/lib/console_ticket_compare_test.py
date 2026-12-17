"""Tests for the informational plan comparison (workspace-delivery-trust TASK-WDT-002).

Small: the pure classification of two change trees. Medium: a temporary Git repository with a
history of real commits, read through `GitTrees` with its bounded Git processes."""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import console_ticket_compare as cmp  # noqa: E402

TASKS = (b"# Tasks\n\n## 1. Group\n\n"
         b"- [ ] TASK-AB-001 [standard] [~300 loc] One. Accept: the board filters.\n"
         b"  Tests: small.\n"
         b"- [ ] TASK-AB-002 [complex] Two.\n")
SPEC = b"### Requirement: Filter\n\n#### Scenario: One\n\n- **WHEN** x\n- **THEN** y\n"


def tree(tasks=TASKS, **more):
    files = {"tasks.md": ("100644", tasks), "specs/board/spec.md": ("100644", SPEC), "proposal.md": ("100644", b"Why.\n")}
    files.update(more)
    return files


def tick(data, task, mark="x"):
    return data.replace(f"- [ ] {task}".encode(), f"- [{mark}] {task}".encode())


class Classification(unittest.TestCase):
    def test_identical_trees(self):
        self.assertEqual(cmp.compare_files(tree(), tree())["status"], "identical")

    def test_a_task_tick_is_progress_only(self):
        result = cmp.compare_files(tree(), tree(tick(TASKS, "TASK-AB-001")))
        self.assertEqual(result, {"status": "progress_only", "paths": ["tasks.md"], "ticked": ["TASK-AB-001"], "unticked": []})

    def test_an_untick_and_an_upper_case_mark_are_progress_only(self):
        before = tick(tick(TASKS, "TASK-AB-001"), "TASK-AB-002")
        result = cmp.compare_files(tree(before), tree(tick(TASKS, "TASK-AB-002", "X")))
        self.assertEqual((result["status"], result["ticked"], result["unticked"]), ("progress_only", [], ["TASK-AB-001"]))

    def test_an_arbitrary_checklist_is_content(self):
        before = TASKS + b"\n## Notes\n- [ ] ask the owner\n"
        after = TASKS + b"\n## Notes\n- [x] ask the owner\n"
        self.assertEqual(cmp.compare_files(tree(before), tree(after))["status"], "changed")

    def test_an_indented_task_like_row_is_content(self):
        before = TASKS + b"  - [ ] TASK-AB-009 nested\n"
        self.assertEqual(cmp.compare_files(tree(before), tree(before.replace(b"[ ] TASK-AB-009", b"[x] TASK-AB-009")))["status"],
                         "changed")

    def test_a_tick_with_any_other_change_of_tasks_md_is_changed(self):
        for edit in (lambda t: t.replace(b"~300 loc", b"~400 loc"),             # estimate
                     lambda t: t.replace(b"Accept: the board", b"Accept: a board"),  # acceptance check
                     lambda t: t.replace(b"Tests: small.", b"Tests: small, medium."),
                     lambda t: t.replace(b"[complex] Two.", b"[complex] Two. Requires TASK-AB-001."),  # dependency text
                     lambda t: t.replace(b"[standard]", b"[routine]")):
            with self.subTest(edit=edit):
                after = edit(tick(TASKS, "TASK-AB-001"))
                self.assertEqual(cmp.compare_files(tree(), tree(after)),
                                 {"status": "changed", "paths": ["tasks.md"], "ticked": [], "unticked": []})

    def test_reordered_rows_are_changed(self):
        one, two = (b"- [ ] TASK-AB-001 [standard] One.\n", b"- [ ] TASK-AB-002 [complex] Two.\n")
        self.assertEqual(cmp.compare_files(tree(one + two), tree(two + one))["status"], "changed")

    def test_a_criterion_file_added_deleted_or_mode_change_is_changed(self):
        cases = {
            "criterion": tree(**{"specs/board/spec.md": ("100644", SPEC.replace(b"THEN** y", b"THEN** z"))}),
            "added": tree(**{"execution-log.md": ("100644", b"note\n")}),
            "mode": tree(**{"proposal.md": ("100755", b"Why.\n")}),
        }
        for name, after in cases.items():
            with self.subTest(name=name):
                result = cmp.compare_files(tree(), after)
                self.assertEqual(result["status"], "changed")
                self.assertNotIn("tasks.md", result["paths"])
        deleted = tree()
        del deleted["proposal.md"]
        self.assertEqual(cmp.compare_files(tree(), deleted)["paths"], ["proposal.md"])
        renamed = tree()
        renamed["why.md"] = renamed.pop("proposal.md")
        self.assertEqual(cmp.compare_files(tree(), renamed)["paths"], ["proposal.md", "why.md"])

    def test_a_tick_beside_another_file_change_is_changed(self):
        after = tree(tick(TASKS, "TASK-AB-001"), **{"proposal.md": ("100644", b"Why not.\n")})
        self.assertEqual(cmp.compare_files(tree(), after)["paths"], ["proposal.md", "tasks.md"])

    def test_a_tasks_md_mode_change_with_a_tick_is_changed(self):
        after = tree()
        after["tasks.md"] = ("100755", tick(TASKS, "TASK-AB-001"))
        self.assertEqual(cmp.compare_files(tree(), after)["status"], "changed")

    def test_malformed_tasks_md_is_ambiguous(self):
        repeated = TASKS + b"- [ ] TASK-AB-001 again\n"
        for before, after in ((repeated, tick(repeated, "TASK-AB-002")),
                              (TASKS + b"\xff\n", tick(TASKS, "TASK-AB-001") + b"\xff\n")):
            with self.subTest(before=before[-20:]):
                with self.assertRaises(cmp.Unavailable) as caught:
                    cmp.compare_files(tree(before), tree(after))
                self.assertEqual(caught.exception.code, "ambiguous_tasks")

    def test_line_endings_and_other_bytes_are_kept(self):
        crlf = TASKS.replace(b"\n", b"\r\n")
        self.assertEqual(cmp.compare_files(tree(crlf), tree(tick(crlf, "TASK-AB-002")))["status"], "progress_only")
        self.assertEqual(cmp.compare_files(tree(crlf), tree(TASKS))["status"], "changed")

    def test_the_digest_is_versioned_and_frames_every_field(self):
        digest = cmp.tree_digest(tree())
        self.assertTrue(digest.startswith("v1:"))
        # A byte moved from a path into its content must not collide.
        self.assertNotEqual(cmp.tree_digest({"ab": ("100644", b"c")}), cmp.tree_digest({"a": ("100644", b"bc")}))
        self.assertNotEqual(cmp.tree_digest({"a": ("100644", b"x")}), cmp.tree_digest({"a": ("100755", b"x")}))


def git(repo, *args, data=None):
    done = subprocess.run(["git", "-C", str(repo), *args], input=data, capture_output=True, check=True,
                          env={**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@invalid",
                               "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@invalid"})
    return done.stdout.decode().strip()


class History(unittest.TestCase):
    """Medium: real commits in a temporary repository."""

    def setUp(self):
        self.repo = Path(tempfile.mkdtemp(prefix="cmp-"))
        self.addCleanup(shutil.rmtree, self.repo)
        git(self.repo, "init", "-q", "-b", "develop")
        self.change = self.repo / "openspec/changes/board-filters"
        (self.change / "specs/board").mkdir(parents=True)
        (self.change / "tasks.md").write_bytes(TASKS)
        (self.change / "specs/board/spec.md").write_bytes(SPEC)
        (self.repo / "README").write_text("outside\n")
        self.released = self.commit("plan")
        self.calls = []

    def commit(self, message):
        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-q", "-m", message)
        return git(self.repo, "rev-parse", "HEAD")

    def comparer(self, **limits):
        def run(argv, **kwargs):
            self.calls.append(argv[3])
            return subprocess.run(argv, **kwargs)
        def popen(argv, **kwargs):
            self.calls.append(argv[3])
            return subprocess.Popen(argv, **kwargs)
        return cmp.Comparer(cmp.GitTrees(str(self.repo), limits=cmp.Limits(**limits), run=run, popen=popen))

    def compare(self, current, released=None, comparer=None, change="board-filters"):
        return (comparer or self.comparer()).compare(change, self.released if released is None else released, current)

    def test_a_tick_commit_is_progress_only_with_bounded_git_calls(self):
        (self.change / "tasks.md").write_bytes(tick(TASKS, "TASK-AB-001"))
        current = self.commit("tick")
        comparer = self.comparer()
        doc = self.compare(current, comparer=comparer)
        self.assertEqual((doc["status"], doc["ticked"], doc["released_commit"], doc["plan_commit"], doc["covers"]),
                         ("progress_only", ["TASK-AB-001"], self.released, current, "plan_files"))
        self.assertEqual(self.calls, ["rev-parse", "ls-tree", "ls-tree", "cat-file"])
        # The same pair again in one refresh: one rev-parse, no tree or blob read.
        self.assertEqual(self.compare(current, comparer=comparer)["status"], "progress_only")
        self.assertEqual(self.calls[4:], ["rev-parse"])

    def test_a_change_outside_the_change_directory_is_identical(self):
        (self.repo / "README").write_text("changed\n")
        self.assertEqual(self.compare(self.commit("other"))["status"], "identical")

    def test_a_criterion_change_and_a_permission_change_are_changed(self):
        (self.change / "specs/board/spec.md").write_bytes(SPEC.replace(b"THEN** y", b"THEN** z"))
        doc = self.compare(self.commit("criterion"))
        self.assertEqual((doc["status"], doc["paths"]), ("changed", ["specs/board/spec.md"]))
        os.chmod(self.change / "specs/board/spec.md", 0o755)
        later = self.commit("mode")
        doc = self.compare(later, released=git(self.repo, "rev-parse", "HEAD~1"))
        self.assertEqual((doc["status"], doc["paths"]), ("changed", ["specs/board/spec.md"]))

    def test_same_commit_needs_no_git(self):
        self.assertEqual(self.compare(self.released)["status"], "identical")
        self.assertEqual(self.calls, [])

    def test_first_release_and_unusable_inputs(self):
        comparer = self.comparer()
        self.assertEqual(comparer.compare("board-filters", None, self.released)["status"], "first_release")
        for released, current, change, reason in (
                (self.released[:12], self.released, "board-filters", "release_commit_unknown"),
                ("", self.released, "board-filters", "release_commit_unknown"),
                ("HEAD", self.released, "board-filters", "release_commit_unknown"),
                (self.released, None, "board-filters", "plan_commit_unknown"),
                (self.released, self.released, "../x", "plan_commit_unknown"),
                ("f" * 40, self.released, "board-filters", "missing_object"),
                (git(self.repo, "rev-parse", "HEAD^{tree}"), self.released, "board-filters", "missing_object"),
                (self.released, ("0" if self.released[0] != "0" else "1") + self.released[1:],
                 "board-filters", "missing_object")):
            with self.subTest(reason=reason, released=released):
                doc = comparer.compare(change, released, current)
                self.assertEqual((doc["status"], doc["reason"]), ("unavailable", reason))
        self.assertNotIn("ls-tree", self.calls)

    def test_a_change_directory_missing_at_the_release_is_unavailable(self):
        doc = self.compare(self.released, released=self.released, change="other-change")
        self.assertEqual(doc["status"], "identical")  # the same commit is never read
        other = self.repo / "openspec/changes/other-change"
        other.mkdir()
        (other / "tasks.md").write_bytes(TASKS)
        current = self.commit("new change")
        doc = self.compare(current, change="other-change")
        self.assertEqual((doc["status"], doc["reason"]), ("unavailable", "missing_object"))

    def test_a_missing_blob_is_unavailable(self):
        (self.change / "tasks.md").write_bytes(tick(TASKS, "TASK-AB-001"))
        current = self.commit("tick")
        blob = git(self.repo, "rev-parse", f"{self.released}:openspec/changes/board-filters/tasks.md")
        (self.repo / ".git/objects" / blob[:2] / blob[2:]).unlink()
        doc = self.compare(current)
        self.assertEqual((doc["status"], doc["reason"]), ("unavailable", "missing_object"))

    def test_a_symlink_is_unsupported(self):
        os.symlink("tasks.md", self.change / "link.md")
        doc = self.compare(self.commit("link"))
        self.assertEqual((doc["status"], doc["reason"]), ("unavailable", "unsupported_entry"))

    def test_the_bounds(self):
        (self.change / "tasks.md").write_bytes(tick(TASKS, "TASK-AB-001"))
        current = self.commit("tick")
        for limits in ({"files": 1}, {"file_bytes": 10}, {"total_bytes": len(TASKS)}, {"seconds": 0}):
            with self.subTest(limits=limits):
                doc = self.compare(current, comparer=self.comparer(**limits))
                self.assertEqual((doc["status"], doc["reason"]), ("unavailable", "limit"))

    def test_listing_stops_after_the_first_over_limit_record(self):
        consumed = []

        def records():
            for index in range(1000):
                consumed.append(index)
                yield f"100644 blob {'a' * 40} 1\tfile-{index}".encode()

        with self.assertRaises(cmp.Unavailable) as caught:
            cmp.parse_entries(records(), 5)
        self.assertEqual(caught.exception.code, "limit")
        self.assertEqual(len(consumed), 6)

    def test_large_real_tree_is_unavailable_without_finishing_its_listing(self):
        large = self.change / "specs/large"
        large.mkdir(parents=True)
        for index in range(5000):
            (large / f"file-{index:05}.md").write_text("criterion\n")
        current = self.commit("large change tree")
        processes = []

        def popen(argv, **kwargs):
            process = subprocess.Popen(argv, **kwargs)
            processes.append(process)
            return process

        comparer = cmp.Comparer(cmp.GitTrees(str(self.repo), popen=popen))
        doc = self.compare(current, comparer=comparer)
        self.assertEqual((doc["status"], doc["reason"]), ("unavailable", "limit"))
        self.assertEqual(len(processes), 2)
        self.assertEqual(processes[0].returncode, 0)
        self.assertLess(processes[1].returncode, 0, "the large ls-tree process is stopped at the cap plus one record")

    def test_lists_are_bounded(self):
        for index in range(cmp.PATH_LIMIT + 5):
            (self.change / f"note-{index:02}.md").write_text("x\n")
        doc = self.compare(self.commit("many"))
        self.assertEqual((doc["status"], len(doc["paths"]), doc["paths_truncated"]), ("changed", cmp.PATH_LIMIT, True))


class WholeInputTest(unittest.TestCase):
    def test_tokens_refuse_trailing_whitespace(self):
        for pattern, good in ((cmp.FULL_COMMIT, "a" * 40), (cmp.FULL_COMMIT, "b" * 64)):
            self.assertTrue(pattern.match(good))
            for tail in ("\n", " ", "\t", "\r"):
                self.assertIsNone(pattern.match(good + tail), (pattern.pattern, tail))


if __name__ == "__main__":
    unittest.main()
