"""Unit tests for the hand-off note of `nogg bead handoff` (TASK-AWC-005).

Small and pure: a fixture check view (the shape scripts/lib/bead_checks.py builds), fixture run
records, a holding session's record and Bead notes. Covers "A hand-off is prose" and its lines
from the checks and runs; the brief's own parser (scripts/lib/bead_context.py) reads it back.
"""
import json
import os
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

import bead_context as bc
import bead_handoff as bh

BEAD = "SPEC-demo"
AT = "2026-12-12T10:00:00+00:00"
STATE_CLEAN = {"head": "a" * 40, "diff": "b" * 64, "untracked": "c" * 64, "paths": {}}
STATE_DIRTY = {"head": "d" * 40, "diff": "e" * 64, "untracked": "f" * 64,
               "paths": {"scripts/lib/parser.py": "1" * 40, "docs/x.md": "2" * 40}}


def view(stages=None, handoff=None):
    return {"technical": {"stages": stages if stages is not None else [
                {"stage": "changed", "required": True, "status": "proven",
                 "reason": "passed at 2026-12-12T09:00:00+00:00 on the current state"},
                {"stage": "commit", "required": True, "status": "stale",
                 "reason": "passed at 2026-12-12T09:10:00+00:00, then 1 relevant file(s) changed: scripts/lib/parser.py"}]},
            "handoff": handoff or {"branch": "chore/demo", "head": "d" * 40, "committed": True, "pushed": False,
                                   "pull_request": None, "complete": False, "reason": "committed, not pushed"}}


RUNS = [
    {"bead": BEAD, "stage": "changed", "status": "failed", "at": "2026-12-12T07:00:00+00:00", "exit": 1,
     "failed_names": ["old_test"]},
    {"bead": BEAD, "stage": "changed", "status": "failed", "at": "2026-12-12T08:30:00+00:00", "exit": 1,
     "failed_names": ["parser_test.test_empty"]},
    {"bead": BEAD, "stage": "changed", "status": "passed", "at": "2026-12-12T09:00:00+00:00", "exit": 0,
     "state": STATE_DIRTY},
    {"bead": BEAD, "stage": "commit", "status": "passed", "at": "2026-12-12T09:10:00+00:00", "exit": 0,
     "state": STATE_CLEAN},
    {"bead": "SPEC-other", "stage": "commit", "status": "failed", "at": "2026-12-12T09:20:00+00:00", "exit": 2},
]
HOLDER = {"name": "sf-lead-spec-demo-20261212t080000-ab12", "agent": "pi", "host": "delivery", "state": "running"}
NOTES = ("progress: parser half done\n"
         "Discovery (non-blocking): the lexer is slow on long lines.\n"
         "Discovery (blocking): the grammar file is missing from the plan.")


def note(**overrides):
    args = dict(bead_id=BEAD, at=AT, by=f"session {HOLDER['name']}", holder=HOLDER, view=view(), runs=RUNS,
                claimed_at="2026-12-12T08:00:00+00:00", notes=NOTES, next_step="finish the parser")
    args.update(overrides)
    return bh.compose(**args)


class HandoffIsProse(unittest.TestCase):
    def test_fixed_line_openers_in_order(self):
        lines = note().splitlines()
        self.assertTrue(lines[0].startswith(f"handoff: {BEAD} at {AT} by session sf-lead-"))
        self.assertEqual([line.split(":", 1)[0] + ":" for line in lines[1:]], list(bh.OPENERS))

    def test_no_serialized_data(self):
        text = note()
        with self.assertRaises(ValueError):
            json.loads(text)
        self.assertNotIn("{", text)
        self.assertFalse(any(re.match(r"^\s*[\w.-]+=", line) for line in text.splitlines()))

    def test_one_line_per_opener_even_for_multiline_input(self):
        text = note(next_step="finish\n\nthe   parser", notes="Discovery (blocking): line one\n")
        self.assertEqual(len(text.splitlines()), 1 + len(bh.OPENERS))
        self.assertIn("next step: finish the parser", text)

    def test_serialized_next_is_refused(self):
        for bad in ('{"next": "parser"}', '["a", "b"]', "   "):
            with self.assertRaises(bh.Refused):
                note(next_step=bad)
        with self.assertRaises(bh.Refused):
            note(next_step="x" * (bh.NEXT_LIMIT + 1))


class LinesFromChecksAndRuns(unittest.TestCase):
    def line(self, opener, **overrides):
        return next(line for line in note(**overrides).splitlines() if line.startswith(opener))

    def test_owner_names_session_runtime_and_host(self):
        self.assertEqual(self.line("owner:"), f"owner: session {HOLDER['name']}, runtime pi on host delivery; "
                                              f"written by session {HOLDER['name']}")
        self.assertIn("(stopped)", self.line("owner:", holder={**HOLDER, "state": "stopped"}))
        self.assertIn("no session record holds the Bead; written by the operator",
                      self.line("owner:", holder=None, by="the operator"))

    def test_git_reference(self):
        self.assertEqual(self.line("git reference:"), f"git reference: branch chore/demo, head {'d' * 12}, not pushed")
        pushed = view(handoff={"branch": "chore/demo", "head": "d" * 40, "committed": False, "pushed": True,
                               "pull_request": {"number": 7, "state": "open"}, "complete": False, "reason": "x"})
        self.assertIn("pushed, with uncommitted changes, pull request #7 open", self.line("git reference:", view=pushed))

    def test_open_criteria_from_the_check_view(self):
        line = self.line("open criteria:")
        self.assertIn("nogg test commit stale (passed at 2026-12-12T09:10:00+00:00, then 1 relevant file(s) "
                      "changed: scripts/lib/parser.py)", line)
        self.assertIn("hand-off incomplete (committed, not pushed)", line)
        self.assertNotIn("nogg test changed", line)       # proven
        done = view(stages=[{"stage": "commit", "required": True, "status": "proven", "reason": "ok"}],
                    handoff={"branch": "b", "head": "d" * 40, "committed": True, "pushed": True,
                             "complete": True, "reason": "pull request #7 merged"})
        self.assertIn("none; every required stage is proven", self.line("open criteria:", view=done))

    def test_evidence_names_the_state_each_pass_tested(self):
        line = self.line("evidence:")
        self.assertIn(f"nogg test changed passed at 2026-12-12T09:00:00+00:00 on head {'d' * 12} "
                      "with 2 uncommitted or untracked path(s)", line)
        self.assertIn(f"nogg test commit passed at 2026-12-12T09:10:00+00:00 on head {'a' * 12} clean", line)
        self.assertIn("no passing nogg test run is recorded", self.line("evidence:", runs=[]))

    def test_failed_attempts_since_the_claim_and_blocking_discoveries(self):
        line = self.line("failed attempts:")
        self.assertIn("nogg test changed failed at 2026-12-12T08:30:00+00:00 (exit 1) on parser_test.test_empty", line)
        self.assertNotIn("old_test", line)                 # before the claim
        self.assertNotIn("SPEC-other", line)
        self.assertIn("blocking discovery: Discovery (blocking): the grammar file is missing", line)
        self.assertNotIn("lexer", line)                    # non-blocking
        self.assertIn("old_test", self.line("failed attempts:", claimed_at=None))

    def test_next_step_is_derived_without_next(self):
        self.assertEqual(self.line("next step:", next_step=None),
                         "next step: run nogg test commit on the current state")


class TheBriefReadsItBack(unittest.TestCase):
    def test_newest_handoff_and_next_step(self):
        issue = {"id": BEAD, "notes": NOTES + "\n" + note(next_step="old step") + "\n"
                 + note(at="2026-12-12T11:00:00+00:00") + "\nEvidence: later note"}
        block = bc.newest_handoff(issue)
        self.assertTrue(block[0].startswith(f"handoff: {BEAD} at 2026-12-12T11:00:00+00:00"))
        self.assertEqual(len(block), 1 + len(bh.OPENERS) + 1)   # read to the next blank line
        self.assertEqual(bc.next_from(block[1:]), "finish the parser")

    def test_a_next_marker_inside_another_line_does_not_win(self):
        issue = {"id": BEAD, "notes": note(notes="Discovery (blocking): suggested next step: rewrite it")}
        self.assertEqual(bc.next_from(bc.newest_handoff(issue)[1:]), "finish the parser")

    def test_newest_handoff_time(self):
        notes = note(at="2026-12-12T09:00:00+00:00") + "\n" + note(at="2026-12-12T11:00:00Z")
        self.assertEqual(bh.newest_handoff_at(notes).isoformat(), "2026-12-12T11:00:00+00:00")
        self.assertIsNone(bh.newest_handoff_at("progress: nothing yet"))


class ALateCommitIsFlagged(unittest.TestCase):
    """The argv of `late_commit_args` against a temporary repository: an earlier holder's branch,
    the holder's branch, `develop` and a stash, with fixed committer times."""
    HANDOFF = bh._parse("2026-12-12T10:00:00+00:00")

    def git(self, *args, when=None):
        env = {**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
               "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid"}
        if when:
            env["GIT_AUTHOR_DATE"] = env["GIT_COMMITTER_DATE"] = when
        return subprocess.run(["git", "-C", self.root, *args], check=True, capture_output=True,
                              text=True, env=env).stdout

    def commit(self, subject, when):
        self.git("commit", "-q", "--allow-empty", "-m", subject, when=when)
        return self.git("rev-parse", "HEAD").strip()

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = self.tmp.name
        self.git("init", "-q", "-b", "develop")
        self.commit("chore: root", "2026-12-12T06:00:00+00:00")
        self.git("switch", "-q", "-c", "chore/old")
        self.commit(f"feat: first steps [{BEAD}]", "2026-12-12T09:00:00+00:00")
        self.late = self.commit(f"fix: one more thing [{BEAD}]", "2026-12-12T10:30:00+00:00")
        self.commit("fix: another Bead's work [SPEC-other]", "2026-12-12T10:40:00+00:00")
        self.git("switch", "-q", "-c", "chore/new", "develop")
        self.commit(f"feat: continue [{BEAD}]", "2026-12-12T11:00:00+00:00")
        self.git("switch", "-q", "develop")
        self.commit(f"feat: squash-merged earlier work [{BEAD}]", "2026-12-12T11:30:00+00:00")
        self.git("switch", "-q", "chore/new")
        Path(self.root, "wip.txt").write_text("wip\n")
        self.git("add", "wip.txt")
        self.git("stash", "push", "-q", "-m", f"wip [{BEAD}]", when="2026-12-12T12:00:00+00:00")

    def tearDown(self):
        self.tmp.cleanup()

    def flagged(self, holder="chore/new", since=None):
        since = since or self.HANDOFF
        return bh.late_commits(self.git(*bh.late_commit_args(BEAD, since, holder)), holder, since)

    def test_the_earlier_holders_late_commit_is_flagged(self):
        found = self.flagged()
        self.assertEqual([(c["commit"], c["branch"]) for c in found], [(self.late, "chore/old")])
        self.assertEqual(bh.late_commit_text(found[0], self.HANDOFF),
                         f"late commit from an earlier holder: {self.late[:12]} on chore/old at "
                         "2026-12-12T10:30:00+00:00, after the newest hand-off at 2026-12-12T10:00:00+00:00")

    def test_commits_before_the_handoff_the_holders_own_and_integration_are_not(self):
        self.assertEqual(self.flagged(since=bh._parse("2026-12-12T10:35:00+00:00")), [])
        on_old = self.flagged(holder="chore/old")
        self.assertEqual([c["branch"] for c in on_old], ["chore/new"])   # no develop, no stash

    def test_a_remote_copy_of_the_holders_branch_is_the_holders(self):
        commits = (f"{'1' * 40}\torigin/chore/new\t2026-12-12T11:00:00+00:00\tfeat: x [{BEAD}]\n"
                   f"{'2' * 40}\trefs/remotes/origin/chore/old\t2026-12-12T11:00:00+00:00\tfix: y [{BEAD}]\n"
                   f"{'3' * 40}\torigin/develop\t2026-12-12T11:00:00+00:00\tfeat: z [{BEAD}]\n")
        found = bh.late_commits(commits, "chore/new", self.HANDOFF)
        self.assertEqual([(c["commit"][0], c["branch"]) for c in found], [("2", "chore/old")])


if __name__ == "__main__":
    unittest.main(verbosity=2)
