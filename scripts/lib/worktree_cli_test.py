"""Small tests for the `worktree` and `pr` command module (TASK-AIF-003): it holds
no configuration of its own, `nogg`'s host reads every name when it is used and
never at import, and `nogg` tolerates a missing module."""
import argparse
import os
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
