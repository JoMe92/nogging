"""TASK-AVG-007: `nogg bead context`, `progress` and `discovery` run from scripts/lib/bead_cli.py;
scripts/nogg's delegates give the same answer, and a missing module fails the verbs naming it while
the start hook still prints its one line and exits zero."""
import argparse
import io
import json
import os
import sys
import unittest
from importlib.machinery import SourceFileLoader
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True
import bead_cli as cli  # noqa: E402


class BeadCliDelegateTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.nogg = SourceFileLoader("nogg_bead_cli_delegate", str(HERE.parent / "nogg")).load_module()

    def context_args(self, **extra):
        base = dict(bead_command="context", bead_id=None, hook=None, json=False, full=False, section=None)
        base.update(extra)
        return argparse.Namespace(**base)

    def write_args(self, bead_id, text="progress: x", kind="progress"):
        return argparse.Namespace(bead_command=kind, bead_id=bead_id, text=text, blocking=False)

    def both(self, delegate, direct):
        results = []
        for call in (delegate, direct):
            out, err = io.StringIO(), io.StringIO()
            with mock.patch.object(sys, "stdout", out), mock.patch.object(sys, "stderr", err):
                try:
                    call()
                    results.append(("ok", out.getvalue(), err.getvalue()))
                except SystemExit as exc:
                    results.append(("exit", exc.code, err.getvalue()))
                except RuntimeError as exc:
                    results.append(("error", str(exc)))
        return results

    def test_context_bad_id_is_refused_alike(self):
        args = self.context_args(bead_id="not a bead!")
        first, second = self.both(lambda: self.nogg.bead_context_cmd(args),
                                  lambda: cli.bead_context_cmd(self.nogg.WORKTREE_HOST, args))
        self.assertEqual(first, second)
        self.assertEqual(first[0], "error")

    def test_context_hook_outside_a_session_is_silent_alike(self):
        args = self.context_args(hook="pi")
        with mock.patch.dict(os.environ, {"NOGG_SESSION_NAME": ""}):
            first, second = self.both(lambda: self.nogg.bead_context_cmd(args),
                                      lambda: cli.bead_context_cmd(self.nogg.WORKTREE_HOST, args))
        self.assertEqual(first, second)
        self.assertEqual(first, ("ok", "", ""))

    def test_write_bad_id_is_refused_alike(self):
        args = self.write_args("bad id!")
        first, second = self.both(lambda: self.nogg.bead_write_cmd(args),
                                  lambda: cli.bead_write_cmd(self.nogg.WORKTREE_HOST, args))
        self.assertEqual(first, second)
        self.assertEqual(first[:2], ("exit", 2))

    def checks_args(self, bead_id, json_out=False):
        return argparse.Namespace(bead_command="checks", bead_id=bead_id, json=json_out)

    def test_checks_bad_id_is_refused_alike(self):
        args = self.checks_args("not a bead!")
        first, second = self.both(lambda: self.nogg.bead_checks_cmd(args),
                                  lambda: cli.bead_checks_cmd(self.nogg.WORKTREE_HOST, args))
        self.assertEqual(first, second)
        self.assertEqual(first[0], "error")

    def test_checks_delegates_reach_the_module(self):
        self.assertIs(self.nogg.bead_checks_module(), cli.bead_checks_module(self.nogg.WORKTREE_HOST))
        self.assertEqual(self.nogg.bead_checks_acceptance(None), (None, None))
        self.assertEqual(self.nogg.bead_checks_holders("SPEC-abc", [("p", {"bead_id": "SPEC-abc", "name": "s"})]),
                         cli.bead_checks_holders(self.nogg.WORKTREE_HOST, "SPEC-abc", [("p", {"bead_id": "SPEC-abc", "name": "s"})]))

    def test_checks_beads_unreachable_exits_3_alike(self):
        args = self.checks_args("SPEC-abc", json_out=True)
        with mock.patch.object(self.nogg, "bead_context_show", return_value=(None, "bd down")), \
             mock.patch.object(cli, "bead_checks_tokens", return_value=(None, "not read")):
            first, second = self.both(lambda: self.nogg.bead_checks_cmd(args),
                                      lambda: cli.bead_checks_cmd(self.nogg.WORKTREE_HOST, args))
        self.assertEqual(first[:2], ("exit", 3))
        self.assertEqual(second[:2], ("exit", 3))

    def missing(self):
        return mock.patch.object(self.nogg, "_lib_import", side_effect=ModuleNotFoundError(name="bead_cli"))

    def test_missing_module_fails_context_and_writes_naming_it(self):
        with self.missing():
            for call in (lambda: self.nogg.bead_context_cmd(self.context_args(bead_id="SPEC-abc")),
                         lambda: self.nogg.bead_write_cmd(self.write_args("SPEC-abc")),
                         lambda: self.nogg.bead_checks_cmd(self.checks_args("SPEC-abc"))):
                with self.assertRaises(RuntimeError) as caught:
                    call()
                self.assertIn("scripts/lib/bead_cli.py is not installed", str(caught.exception))

    def test_missing_module_hook_prints_one_line_per_runtime(self):
        for runtime in ("pi", "claude", "codex"):
            out = io.StringIO()
            with self.missing(), mock.patch.dict(os.environ, {"NOGG_SESSION_NAME": "sf-lead-x"}), \
                 mock.patch.object(sys, "stdout", out):
                self.assertIsNone(self.nogg.bead_context_cmd(self.context_args(hook=runtime)))
            text = out.getvalue()
            self.assertEqual(text.count("\n"), 1, runtime)
            self.assertIn("scripts/lib/bead_cli.py", text)
            if runtime != "pi":
                payload = json.loads(text)
                self.assertEqual(payload["hookSpecificOutput"]["hookEventName"], "SessionStart")
                self.assertEqual(payload.get("continue"), True if runtime == "codex" else None)

    def test_missing_module_hook_outside_a_session_prints_nothing(self):
        out = io.StringIO()
        with self.missing(), mock.patch.dict(os.environ, {"NOGG_SESSION_NAME": ""}), \
             mock.patch.object(sys, "stdout", out):
            self.nogg.bead_context_cmd(self.context_args(hook="pi"))
        self.assertEqual(out.getvalue(), "")


if __name__ == "__main__":
    unittest.main()
