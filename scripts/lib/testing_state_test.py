"""The worktree state of a run record (agent-work-context Decision 6): the fingerprint and the
content comparison between two states, on temporary Git repositories. Offline."""
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
import testing_state as s

ENV = {**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
       "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid"}


class Repo(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.git("init", "-q", "-b", "develop")
        self.write("src/app.py", "print(1)\n")
        self.write("docs/guide.md", "# Guide\n")
        self.commit("chore: start")

    def git(self, *args):
        return subprocess.run(["git", "-C", str(self.root), *args], check=True, capture_output=True,
                              text=True, env=ENV).stdout

    def write(self, name, text):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def commit(self, message):
        self.git("add", "-A")
        self.git("commit", "-qm", message)

    def state(self):
        return s.fingerprint(self.root)

    def changed(self, then, now):
        return s.changed_paths(self.root, then, now)


class Fingerprint(Repo):
    def test_a_dirty_tree_is_fingerprinted(self):
        clean = self.state()
        self.assertEqual(clean["head"], self.git("rev-parse", "HEAD").strip())
        self.assertEqual(clean["paths"], {})
        self.write("src/app.py", "print(2)\n")
        edited = self.state()
        self.write("notes.txt", "new\n")
        untracked = self.state()
        self.assertEqual(edited["head"], clean["head"])
        self.assertNotEqual(edited["diff"], clean["diff"], "an uncommitted edit changes the diff hash")
        self.assertEqual(edited["untracked"], clean["untracked"])
        self.assertNotEqual(untracked["untracked"], edited["untracked"], "an untracked file changes its hash")
        self.assertEqual(sorted(untracked["paths"]), ["notes.txt", "src/app.py"])
        self.assertEqual(self.state(), untracked, "the same tree gives the same state")

    def test_a_large_file_counts_by_size(self):
        self.write("big.bin", "x" * (s.LARGE_FILE_BYTES + 1))
        self.assertEqual(self.state()["paths"]["big.bin"], f"size:{s.LARGE_FILE_BYTES + 1}")

    def test_the_bound_and_a_broken_repository_read_unknown(self):
        self.assertEqual(s.fingerprint(self.root, bound=0), s.UNKNOWN)
        ticks = iter([0.0, 0.0, 0.0, 5.0, 5.0, 5.0, 5.0, 5.0])
        self.assertEqual(s.fingerprint(self.root, bound=2, clock=lambda: next(ticks, 9.0)), s.UNKNOWN)
        with tempfile.TemporaryDirectory() as plain:
            self.assertEqual(s.fingerprint(plain), s.UNKNOWN, "no repository")

    def test_too_many_dirty_paths_keep_the_hashes_only(self):
        for number in range(s.PATHS_KEPT + 1):
            self.write(f"many/{number}.txt", str(number))
        state = self.state()
        self.assertNotIn("paths", state)
        self.assertEqual(self.changed(state, self.state()), [], "the same state still compares")
        self.write("many/0.txt", "changed")
        self.assertIsNone(self.changed(state, self.state()), "without paths a difference cannot be named")


class Changed(Repo):
    def test_an_edit_committed_unchanged_still_matches(self):
        self.write("src/app.py", "print(2)\n")
        self.write("src/new.py", "x = 1\n")
        tested = self.state()
        self.commit("feat: edit")
        self.assertEqual(self.changed(tested, self.state()), [])

    def test_an_edit_after_the_run_is_named(self):
        self.write("src/app.py", "print(2)\n")
        tested = self.state()
        self.commit("feat: edit")
        self.write("src/app.py", "print(3)\n")
        self.write("docs/guide.md", "# Guide, revised\n")
        self.assertEqual(self.changed(tested, self.state()), ["docs/guide.md", "src/app.py"])
        self.commit("feat: again")
        self.assertEqual(self.changed(tested, self.state()), ["docs/guide.md", "src/app.py"])

    def test_a_deleted_file_and_an_undone_edit(self):
        tested = self.state()
        (self.root / "src/app.py").unlink()
        self.assertEqual(self.changed(tested, self.state()), ["src/app.py"])
        self.write("src/app.py", "print(1)\n")
        self.assertEqual(self.changed(tested, self.state()), [], "the content is back")

    def test_what_cannot_be_compared_is_none(self):
        tested = self.state()
        self.write("src/app.py", "print(2)\n")
        self.assertIsNone(self.changed(s.UNKNOWN, self.state()))
        self.assertIsNone(self.changed({**tested, "head": "f" * 40}, self.state()), "a head this repository lacks")
        self.assertIsNone(self.changed({k: v for k, v in tested.items() if k != "paths"}, self.state()))


class Validation(unittest.TestCase):
    def test_a_record_state_is_validated(self):
        good = {"head": "a" * 40, "diff": "b" * 64, "untracked": "c" * 64, "paths": {"x.py": "d" * 40}}
        self.assertEqual(s.valid_state(good), good)
        self.assertEqual(s.valid_state(None), s.UNKNOWN, "an old record without state")
        self.assertEqual(s.valid_state("unknown"), s.UNKNOWN)
        self.assertEqual(s.valid_state({**good, "diff": "nope"}), s.UNKNOWN)
        self.assertEqual(s.valid_state({**good, "head": "a" * 39}), s.UNKNOWN)
        dropped = s.valid_state({**good, "paths": {"x.py": "<script>"}})
        self.assertNotIn("paths", dropped, "a malformed map is dropped alone")
        self.assertEqual(dropped["diff"], "b" * 64)

    def test_docs_and_markdown_never_make_a_run_stale(self):
        self.assertTrue(s.doc_only("docs/work-context.md"))
        self.assertTrue(s.doc_only("docs/img/flow.svg"))
        self.assertTrue(s.doc_only("openspec/changes/x/tasks.md"))
        self.assertFalse(s.doc_only("scripts/nogg"))
        self.assertFalse(s.doc_only("scripts/lib/docs_helper.py"))


if __name__ == "__main__":
    unittest.main()
