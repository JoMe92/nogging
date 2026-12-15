"""Tests for change_history: every change's planning time from one pass equals `git log -1` per change."""
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import change_history as ch  # noqa: E402


def block(commit, parents, date, files, source=None):
    head = " ".join([commit, *parents]) + (f" (from {source})" if source else "")
    rows = [f"commit {head}", "Author:     A <a@example.invalid>", "AuthorDate: x", "Commit:     A <a@example.invalid>",
            f"CommitDate: {date}", "", "    commit message openspec/changes/fake/x", ""]
    return "\n".join(rows + [f"openspec/changes/{name}" for name in files] + [""])


class ParseTests(unittest.TestCase):
    """Small: the walk over a parsed log, without git."""

    def test_a_merge_equal_to_one_parent_follows_it_and_skips_the_other_side(self):
        text = "".join([
            block("m", ["a", "s"], "2026-12-04T10:00:00Z", ["beta/x"], source="a"),   # differs from a only
            block("s", ["r"], "2026-12-05T10:00:00Z", ["gamma/x"]),                  # pruned for gamma
            block("a", ["r"], "2026-12-02T10:00:00Z", ["alpha/x"]),
            block("r", [], "2026-12-01T10:00:00Z", ["alpha/x", "beta/x", "gamma/x"]),
        ])
        found = ch.planned_times(text, ["alpha", "beta", "gamma", "none"])
        self.assertEqual(found, {"alpha": "2026-12-02T10:00:00Z", "beta": "2026-12-01T10:00:00Z",
                                 "gamma": "2026-12-01T10:00:00Z"})

    def test_a_merge_unlike_every_parent_is_the_answer(self):
        text = "".join([
            block("m", ["a", "s"], "2026-12-04T10:00:00Z", ["beta/x"], source="a"),
            block("m", ["a", "s"], "2026-12-04T10:00:00Z", ["beta/x"], source="s"),
            block("s", ["r"], "2026-12-03T10:00:00Z", ["beta/x"]),
            block("a", ["r"], "2026-12-02T10:00:00Z", ["beta/x"]),
            block("r", [], "2026-12-01T10:00:00Z", ["beta/x"]),
        ])
        self.assertEqual(ch.planned_times(text, ["beta"]), {"beta": "2026-12-04T10:00:00Z"})

    def test_message_lines_and_files_outside_a_change_count_for_nothing(self):
        text = block("r", [], "2026-12-01T10:00:00Z", ["README.md"])
        self.assertEqual(ch.planned_times(text, ["fake", "README.md"]), {})
        self.assertEqual(ch.planned_times("", ["alpha"]), {})


class RepositoryTests(unittest.TestCase):
    """Medium: a temporary repository with several changes, merges and an archived change."""

    def git(self, *args, date=None):
        env = {**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1"}
        if date:
            env.update(GIT_COMMITTER_DATE=date, GIT_AUTHOR_DATE=date)
        return subprocess.run(["git", "-C", self.work, "-c", "user.name=t", "-c", "user.email=t@example.invalid",
                               "-c", "commit.gpgsign=false", *args], env=env, capture_output=True, text=True,
                              check=True).stdout

    def write(self, name, text):
        path = Path(self.work, "openspec/changes", name, "tasks.md")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def commit(self, message, date):
        self.git("add", "-A")
        self.git("commit", "-q", "-m", message, date=date)

    def test_one_pass_equals_git_log_per_change(self):
        with tempfile.TemporaryDirectory() as work:
            self.work = work
            self.git("init", "-q", "-b", "main")
            self.write("alpha", "a\n")
            self.write("beta", "b\n")
            self.write("old", "o\n")
            self.commit("base", "2026-12-01T10:00:00Z")
            self.git("checkout", "-q", "-b", "side")
            self.write("beta", "b side\n")
            self.write("gamma", "g side\n")
            self.commit("side", "2026-12-05T10:00:00Z")
            self.git("checkout", "-q", "main")
            self.write("beta", "b main\n")
            self.commit("main", "2026-12-02T10:00:00Z")
            subprocess.run(["git", "-C", work, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "merge",
                            "-q", "side"], capture_output=True)
            self.write("beta", "b resolved\n")
            self.commit("merge", "2026-12-06T10:00:00Z")
            Path(work, "openspec/changes/archive").mkdir()
            self.git("mv", "openspec/changes/old", "openspec/changes/archive/2026-12-07-old")
            self.commit("archive", "2026-12-07T10:00:00Z")
            Path(work, "README").write_text("x\n")
            self.commit("outside", "2026-12-08T10:00:00Z")
            names = ["alpha", "beta", "gamma", "old", "archive", "none"]
            found = ch.planned_times(self.git(*ch.ARGS), names)
            for name in names:
                one = self.git("log", "-1", "--format=%cI", "--", f"openspec/changes/{name}").strip()
                self.assertEqual(found.get(name), one or None, name)
            self.assertEqual(found["beta"][:10], "2026-12-06")
            self.assertNotIn("none", found)


if __name__ == "__main__":
    unittest.main()
