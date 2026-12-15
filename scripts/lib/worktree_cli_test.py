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

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import worktree_cli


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


if __name__ == "__main__":
    unittest.main()
