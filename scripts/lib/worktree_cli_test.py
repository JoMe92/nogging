"""Small tests for the `worktree` and `pr` command module (TASK-AIF-003): it holds
no configuration of its own, `nogg`'s host reads every name when it is used and
never at import, and `nogg` tolerates a missing module."""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import worktree_adopt
import worktree_cli


class JournalTest(unittest.TestCase):
    def test_failed_replace_preserves_previous_phase_and_removes_temp(self):
        with tempfile.TemporaryDirectory() as directory:
            journal = Path(directory) / "lead.json"
            previous = b'{"phase":"paused"}\n'
            journal.write_bytes(previous)
            with patch("os.replace", side_effect=OSError("replace failed")):
                with self.assertRaisesRegex(OSError, "replace failed"):
                    worktree_cli._write_rebase_journal(journal, {"phase": "verification-failed"})
            self.assertEqual(journal.read_bytes(), previous)
            self.assertEqual(list(journal.parent.iterdir()), [journal])


class ModuleTest(unittest.TestCase):
    def test_the_module_holds_no_configuration(self):
        for name in ("CFG", "ROOT", "WORKTREE_STATE", "PR_STATE", "config"):
            self.assertFalse(hasattr(worktree_cli, name), name)

    def test_register_adds_both_commands(self):
        sub = argparse.ArgumentParser(prog="nogg").add_subparsers(dest="command")
        self.assertEqual(set(worktree_cli.register(sub)), set(worktree_cli.COMMANDS))

    def test_a_host_value_is_read_on_every_call(self):
        branches = iter(["fix/one", "develop"])
        host = SimpleNamespace(run=lambda *a, **k: SimpleNamespace(stdout=next(branches)))
        self.assertEqual(worktree_cli.current_branch(host), "fix/one")
        with self.assertRaisesRegex(RuntimeError, "not develop"):
            worktree_cli.current_branch(host)

    def test_dispatch_leaves_other_commands(self):
        self.assertFalse(worktree_cli.dispatch(SimpleNamespace(command="doctor"), SimpleNamespace()))


class AdoptTest(unittest.TestCase):
    """Small: origin, conventional branch and refusal reasons of `worktree adopt`."""
    def host(self, conforms=True, mode="adaptive"):
        import ceremony
        return SimpleNamespace(
            IMPLEMENT_BRANCH_RE=re.compile(r"^(feat|fix|chore|docs|refactor|perf|test)/[a-z0-9]+(?:-[a-z0-9]+)*$"),
            ROOT=Path("/nonexistent"), labels=lambda issue: issue.get("labels") or [],
            ceremony_module=lambda: ceremony, ceremony_mode=lambda: mode,
            require_kebab=self.require_kebab,
            _worktree_cli=lambda: SimpleNamespace(fast_lane_branch_gate=lambda *a: None,
                                                  task_branch_gate=lambda *a: None))

    @staticmethod
    def require_kebab(value, label):
        import spec_ids
        if not spec_ids.KEBAB_NAME.fullmatch(value or ""):
            raise RuntimeError(f"{label} must be a non-empty kebab-case value")
        return value

    @patch.dict(os.environ)
    def test_origin_is_t3_only_under_a_t3_worktrees_directory(self):
        os.environ.pop("T3CODE_THREAD_ID", None)
        self.assertEqual(worktree_adopt.worktree_origin("/home/u/.t3/worktrees/repo/t3-1"), "t3")
        for path in ("/home/u/src/repo-plan", "/home/u/.t3/repo", "/home/u/t3/worktrees/repo",
                     "/home/u/.t3/worktrees"):
            with self.subTest(path=path):
                self.assertEqual(worktree_adopt.worktree_origin(path), "git")

    def test_adoption_origin_is_t3_when_the_thread_variable_is_set(self):
        other = "/home/u/t3home/worktrees/repo/t3-1"   # a T3 with another base directory
        with patch.dict(os.environ, {"T3CODE_THREAD_ID": "thread-1"}):
            self.assertEqual(worktree_adopt.adopt_origin(other), "t3")
            self.assertEqual(worktree_adopt.adopt_origin("/home/u/src/repo-plan"), "t3")
            # cleanup and recover read the path only, whatever the caller's environment says
            self.assertEqual(worktree_adopt.worktree_origin(other), "git")
        for value in ("", "   "):
            with self.subTest(value=value), patch.dict(os.environ, {"T3CODE_THREAD_ID": value}):
                self.assertEqual(worktree_adopt.adopt_origin(other), "git")
        with patch.dict(os.environ):
            os.environ.pop("T3CODE_THREAD_ID", None)
            self.assertEqual(worktree_adopt.adopt_origin(other), "git")
            self.assertEqual(worktree_adopt.adopt_origin("/home/u/.t3/worktrees/repo/t3-1"), "t3")

    def test_planning_branch_from_the_planning_id(self):
        h = self.host()
        self.assertEqual(worktree_adopt.planning_branch(h, "t3a", "t3-foundation"), "plan/t3a/t3-foundation")
        with self.assertRaisesRegex(RuntimeError, "planning description must be"):
            worktree_adopt.planning_branch(h, "t3a", "Not Kebab")

    def test_bead_branch_from_the_mapping(self):
        h = self.host()
        mapped = {"labels": ["openspec:change:t3", "openspec:task:TASK-T3F-002"]}
        self.assertEqual(worktree_adopt.bead_branch(h, "SPEC-a1", mapped, "t3/x"), "feat/task-t3f-002")
        self.assertEqual(worktree_adopt.bead_branch(h, "SPEC-a1", {"labels": ["ceremony:fast"]}, "t3/x"),
                         "fix/fast-spec-a1")
        self.assertEqual(worktree_adopt.bead_branch(self.host(mode="always-full"), "SPEC-a1",
                                                    {"labels": ["ceremony:fast"]}, "t3/x"), "chore/spec-a1")
        self.assertEqual(worktree_adopt.bead_branch(h, "SPEC-a1", {"labels": []}, "t3/x"), "chore/spec-a1")
        with self.assertRaisesRegex(RuntimeError, "several tasks"):
            worktree_adopt.bead_branch(h, "SPEC-a1", {"labels": ["openspec:task:TASK-A-001",
                                                                 "openspec:task:TASK-A-002"]}, "t3/x")

    def test_a_conforming_task_branch_is_kept(self):
        mapped = {"labels": ["openspec:task:TASK-T3F-002"]}
        self.assertEqual(worktree_adopt.bead_branch(self.host(), "SPEC-a1", mapped, "chore/my-topic"),
                         "chore/my-topic")

    def test_a_task_id_that_is_not_one_is_refused(self):
        with self.assertRaisesRegex(RuntimeError, "not an OpenSpec task id"):
            worktree_adopt.task_branch("../x")

    def test_exactly_one_kind_is_required(self):
        for plan, bead in ((None, None), (("a", "b"), "SPEC-a1")):
            with self.subTest(plan=plan, bead=bead):
                with self.assertRaisesRegex(RuntimeError, "exactly one of --plan"):
                    worktree_adopt.adopt_worktree(SimpleNamespace(), "/tmp", plan, bead)

    def test_adoption_lines_note_only_unrecorded_linked_worktrees(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp) / ".nogging/state/worktrees"
            state.mkdir(parents=True)
            (state / "plan--a--b.json").write_text(json.dumps(
                {"origin": "t3", "branch": "plan/a/b", "path": "/w/.t3/worktrees/r/t3-1"}))
            listing = ("worktree /w/main\nHEAD 1\nbranch refs/heads/develop\n\n"
                       "worktree /w/.t3/worktrees/r/t3-1\nHEAD 1\nbranch refs/heads/plan/a/b\n\n"
                       "worktree /w/gone\nHEAD 1\nbranch refs/heads/gone\nprunable gitdir file points to non-existent location\n\n"
                       "worktree /w/loose dir\nHEAD 1\ndetached\n")
            h = SimpleNamespace(ROOT=Path(tmp), ORCHESTRATOR_HOME=Path(tmp), WORKTREE_STATE=state,
                                run=lambda *a, **k: SimpleNamespace(returncode=0, stdout=listing))
            lines = worktree_adopt.adoption_lines(h)
        self.assertEqual(lines[0], "plan--a--b.json: adopted (t3) plan/a/b at /w/.t3/worktrees/r/t3-1")
        self.assertEqual(len(lines), 2, lines)
        self.assertIn("unrecorded worktree /w/loose dir on (detached) (git)", lines[1])
        self.assertIn("adopt it with: ./scripts/nogg worktree adopt '/w/loose dir' (--plan", lines[1])


class HostTest(unittest.TestCase):
    def test_the_host_reads_nogg_names_when_used(self):
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / ".nogging").mkdir()
            (Path(tmp) / ".nogging/config.json").write_text("{}\n")
            os.environ["NOGGING_ROOT"] = tmp
            try:
                nogg = SourceFileLoader("nogg_worktree_host", str(HERE.parent / "nogg")).load_module()
            finally:
                os.environ.pop("NOGGING_ROOT", None)
            host = nogg.WORKTREE_HOST
            nogg.CFG = {"marker": 1}
            self.assertEqual(host.config(), {"marker": 1})
            nogg.ROOT = Path("/swapped")
            self.assertEqual(host.ROOT, Path("/swapped"))
            with self.assertRaises(AttributeError):
                host.no_such_name


class MissingModuleTest(unittest.TestCase):
    def test_a_bare_copy_runs_without_the_module(self):
        with tempfile.TemporaryDirectory() as tmp:
            scripts = Path(tmp) / "scripts"
            (scripts / "lib").mkdir(parents=True)
            (Path(tmp) / ".nogging").mkdir()
            (Path(tmp) / ".nogging/config.json").write_text("{}\n")
            shutil.copy(HERE.parent / "nogg", scripts / "nogg")
            env = {**os.environ, "NOGGING_ROOT": tmp, "PYTHONDONTWRITEBYTECODE": "1"}
            top = subprocess.run([sys.executable, str(scripts / "nogg"), "--help"],
                                 capture_output=True, text=True, env=env)
            self.assertEqual(top.returncode, 0, top.stderr)
            self.assertNotRegex(top.stdout, r"\n +(worktree|pr) ")
            probe = ("import sys; from importlib.machinery import SourceFileLoader as L; "
                     "m = L('n', sys.argv[1]).load_module()\n"
                     "try: m.cleanup_worktree('x.json')\n"
                     "except RuntimeError as e: print(e)")
            out = subprocess.run([sys.executable, "-c", probe, str(scripts / "nogg")],
                                 capture_output=True, text=True, env=env)
            self.assertIn("worktree_cli.py is not installed", out.stdout, out.stderr)


if __name__ == "__main__":
    unittest.main()
