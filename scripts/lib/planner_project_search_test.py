"""Bounded, offline project snapshot search and immutable source references for TASK-NCW-014."""
from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import planner_source as ps  # noqa: E402


def run(repo, *argv):
    return subprocess.run(["git", "-C", repo, *argv], check=True, capture_output=True, env={
        **os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
        "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid", "GIT_CONFIG_NOSYSTEM": "1",
    }).stdout


class ProjectSearchTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.repo = self.tmp.name
        run(self.repo, "init", "-q", "-b", "main")
        files = {
            "docs/guide.md": "# Evidence\nThe cache is bounded.\nSearch stays local.\n",
            "openspec/changes/demo/specs/thing/spec.md": "## Requirement\nThe cache remains bounded.\n",
            "openspec/changes/demo/execution-log.md": "private history cache is bounded\n",
            "openspec/changes/demo/acceptance-report.md": "private owner history cache is bounded\n",
            ".env": "TOKEN=cache is bounded\n",
            ".beads/private.json": '{"note":"cache is bounded"}\n',
            ".nogging/state/private.md": "cache is bounded\n",
            "binary.dat": "cache is bounded\0private\n",
            "large.md": "x" * (ps.LIMITS["search_file_bytes"] + 1),
            "bad.txt": b"cache is bounded\xff".decode("latin1"),
        }
        for name, text in files.items():
            file = Path(self.repo, name)
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(text.encode("latin1") if name == "bad.txt" else text.encode())
        run(self.repo, "add", "-A")
        run(self.repo, "commit", "-q", "-m", "initial")
        self.first = run(self.repo, "rev-parse", "HEAD").decode().strip()

    def tearDown(self):
        self.tmp.cleanup()

    def git(self, argv):
        done = subprocess.run(["git", "-C", self.repo, *argv], capture_output=True)
        return done.returncode, done.stdout

    def test_search_is_bounded_offline_and_excludes_private_or_non_text_sources(self):
        result = ps.search_source(self.git, self.first, "", "bounded")
        paths = {item["path"] for item in result["results"]}
        self.assertIn("docs/guide.md", paths)
        self.assertIn("openspec/changes/demo/specs/thing/spec.md", paths)
        self.assertTrue(paths.isdisjoint({".env", ".beads/private.json", ".nogging/state/private.md", "binary.dat", "large.md", "bad.txt",
                                          "openspec/changes/demo/execution-log.md", "openspec/changes/demo/acceptance-report.md"}))
        guide = next(item for item in result["results"] if item["path"] == "docs/guide.md")
        self.assertEqual(guide["commit"], self.first)
        self.assertEqual(guide["blob"], run(self.repo, "rev-parse", f"{self.first}:docs/guide.md").decode().strip())
        self.assertIn("2: The cache is bounded.", guide["text"])

    def test_a_changed_commit_proposes_new_excerpt_without_rewriting_the_saved_snapshot(self):
        old = ps.read_source(self.git, self.first, "docs/guide.md", 2, 1)
        Path(self.repo, "docs/guide.md").write_text("# Evidence\nThe cache changed.\nSearch stays local.\n")
        run(self.repo, "add", "docs/guide.md")
        run(self.repo, "commit", "-q", "-m", "change evidence")
        latest = run(self.repo, "rev-parse", "HEAD").decode().strip()
        proposed = ps.read_source(self.git, latest, old["path"], old["start"], old["end"] - old["start"] + 1)
        self.assertNotEqual(old["commit"], proposed["commit"])
        self.assertNotEqual(old["blob"], proposed["blob"])
        self.assertIn("2: The cache is bounded.", old["text"])
        self.assertIn("2: The cache changed.", proposed["text"])

    def test_search_refuses_invalid_queries_paths_and_missing_snapshots(self):
        for query in ("", "x", "x" * 121):
            with self.assertRaises(ps.Refused):
                ps.search_source(self.git, self.first, "", query)
        with self.assertRaises(ps.Refused):
            ps.search_source(self.git, self.first, ".beads", "cache")
        with self.assertRaises(ps.Refused) as missing:
            ps.search_source(self.git, self.first, "docs/missing", "cache")
        self.assertEqual(missing.exception.code, "not_found")
        with self.assertRaises(ps.Refused):
            ps.search_source(self.git, "0" * 40, "", "cache")


if __name__ == "__main__":
    unittest.main(verbosity=1)
