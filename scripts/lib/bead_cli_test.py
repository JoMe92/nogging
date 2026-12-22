"""TASK-AVG-007: `nogg bead context`, `progress` and `discovery` run from scripts/lib/bead_cli.py;
scripts/nogg's delegates give the same answer, and a missing module fails the verbs naming it while
the start hook still prints its one line and exits zero."""
import argparse
import io
import json
import os
import sys
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True
import bead_cli as cli  # noqa: E402


class DelegateReturnTest(unittest.TestCase):
    def test_return_validation(self):
        import bead_writes
        text = "Commits: abcdef123\nTests: changed passed\nOpen points: none\nPR: none: branch demo committed, not pushed"
        self.assertEqual(cli.validate_return(text, "SPEC-abc", lambda sha: "feat: work [SPEC-abc]"), text)
        for bad in (text.replace("Tests:", "Testing:"),
                    text.replace("changed passed", '{"result": "passed"}'),
                    text.replace("changed passed", "status: passed\nresult: good")):
            with self.assertRaises(bead_writes.Refused):
                cli.validate_return(bad, "SPEC-abc", lambda sha: "feat: work [SPEC-abc]")
        with self.assertRaises(bead_writes.Refused):
            cli.validate_return(text.replace('changed passed', 'status: passed\nresult: good\nAll checks passed successfully.'), "SPEC-abc", lambda sha: "feat: work [SPEC-abc]")
        with self.assertRaises(bead_writes.Refused):
            cli.validate_return(text.replace('abcdef123', 'abcdef123\nmissing-sha'), "SPEC-abc", lambda sha: "feat: work [SPEC-abc]")
        for subject in (None, "feat: work [SPEC-other]"):
            with self.assertRaises(bead_writes.Refused):
                cli.validate_return(text, "SPEC-abc", lambda sha: subject)
        with self.assertRaises(bead_writes.Refused):
            cli.validate_return(text.replace("Commits: abcdef123", "Commits: abcdef123 (the fix)"), "SPEC-abc", lambda sha: "feat: work [SPEC-abc]")
        with self.assertRaises(bead_writes.Refused):
            cli.validate_return('{"Commits": "abcdef123"}', "SPEC-abc", lambda sha: "")

    def test_delegate_bounded_and_refusals(self):
        import bead_context as context
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            change = root / "openspec/changes/demo"
            change.mkdir(parents=True)
            (change / "tasks.md").write_text("- [ ] TASK-DEM-001 Work.\n  Per design Decision 1.\n")
            (change / "design.md").write_text("### Decision 1: Work\n\n" + "Requirement text.\n" * 3000)
            facts = context.Facts("SPEC-abc", root, issue={"status": "open"}, change="demo",
                                  task="TASK-DEM-001", git=lambda args: None)
            host = mock.Mock()
            host.is_bead_id.return_value = True
            host.bead_context_module.return_value = context
            host.bead_context_facts.return_value = facts
            output = io.StringIO()
            with mock.patch.object(sys, "stdout", output):
                cli.bead_delegate_cmd(host, argparse.Namespace(bead_id="SPEC-abc"))
            self.assertIn("SPEC-abc", output.getvalue())
            self.assertIn("TASK-DEM-001", output.getvalue())
            self.assertIn("Requirement text.", output.getvalue())
            self.assertIn("Commits: the commit SHAs only, nothing else on this line", output.getvalue())
            self.assertIn("main checkout or the Bead's worktree, not from a planning worktree",
                          " ".join(output.getvalue().split()))
            for heading in ("Tests:", "Open points:", "PR:"):
                self.assertIn(heading, output.getvalue())
            self.assertTrue(output.getvalue().rstrip().endswith("PR: number, or none: branch <name> committed, not pushed"))
            self.assertLessEqual(len(output.getvalue().encode()), context.CAP_BYTES)
            facts.issue["status"] = "closed"
            with self.assertRaisesRegex(RuntimeError, "closed"):
                cli.bead_delegate_cmd(host, argparse.Namespace(bead_id="SPEC-abc"))
            facts.issue["status"] = "open"
            facts.task = None
            with self.assertRaisesRegex(RuntimeError, "mapping"):
                cli.bead_delegate_cmd(host, argparse.Namespace(bead_id="SPEC-abc"))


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

    def handoff_args(self, bead_id, next_text=None):
        return argparse.Namespace(bead_command="handoff", bead_id=bead_id, next=next_text)

    def test_handoff_bad_id_is_refused_alike(self):
        args = self.handoff_args("not a bead!")
        first, second = self.both(lambda: self.nogg.bead_handoff_cmd(args),
                                  lambda: cli.bead_handoff_cmd(self.nogg.WORKTREE_HOST, args))
        self.assertEqual(first, second)
        self.assertEqual(first[0], "error")

    def test_handoff_non_holder_is_refused_and_writes_nothing(self):
        caller = {"name": "sf-lead-other", "role": "lead", "bead_id": "SPEC-zzz"}
        issue = {"id": "SPEC-abc", "labels": [], "notes": ""}
        with mock.patch.object(self.nogg, "calling_session_record", return_value=caller), \
             mock.patch.object(self.nogg, "session_records", return_value=[]), \
             mock.patch.object(self.nogg, "bead_context_show", return_value=(issue, None)), \
             mock.patch.object(self.nogg, "run") as bd:
            first, second = self.both(lambda: self.nogg.bead_handoff_cmd(self.handoff_args("SPEC-abc")),
                                      lambda: cli.bead_handoff_cmd(self.nogg.WORKTREE_HOST, self.handoff_args("SPEC-abc")))
        self.assertEqual(first, second)
        self.assertEqual(first[0], "error")
        self.assertIn("does not hold Bead SPEC-abc", first[1])
        bd.assert_not_called()

    def test_late_commits_without_handoff_flags_nothing(self):
        got = cli.bead_checks_late_commits(self.nogg.WORKTREE_HOST, "SPEC-abc", {"notes": ""}, "b")
        self.assertEqual(got["flagged"], [])
        self.assertIn("no hand-off recorded", got["reason"])

    def missing(self):
        return mock.patch.object(self.nogg, "_lib_import", side_effect=ModuleNotFoundError(name="bead_cli"))

    def test_missing_module_fails_context_and_writes_naming_it(self):
        with self.missing():
            for call in (lambda: self.nogg.bead_context_cmd(self.context_args(bead_id="SPEC-abc")),
                         lambda: self.nogg.bead_write_cmd(self.write_args("SPEC-abc")),
                         lambda: self.nogg.bead_checks_cmd(self.checks_args("SPEC-abc")),
                         lambda: self.nogg.bead_handoff_cmd(self.handoff_args("SPEC-abc"))):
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

    def test_broken_module_hook_stays_fail_open_but_verbs_raise(self):
        for error in (SyntaxError("bad"), ImportError("x", name="other"),
                      ModuleNotFoundError(name="other")):
            with mock.patch.object(self.nogg, "_lib_import", side_effect=error):
                out = io.StringIO()
                with mock.patch.dict(os.environ, {"NOGG_SESSION_NAME": "sf-lead-x"}), \
                     mock.patch.object(sys, "stdout", out):
                    self.assertIsNone(self.nogg.bead_context_cmd(self.context_args(hook="pi")))
                self.assertEqual(out.getvalue().count("\n"), 1)
                self.assertIn("failed to load", out.getvalue())
                with self.assertRaises(type(error)):
                    self.nogg.bead_context_cmd(self.context_args(bead_id="SPEC-abc"))

    def test_missing_module_hook_outside_a_session_prints_nothing(self):
        out = io.StringIO()
        with self.missing(), mock.patch.dict(os.environ, {"NOGG_SESSION_NAME": ""}), \
             mock.patch.object(sys, "stdout", out):
            self.nogg.bead_context_cmd(self.context_args(hook="pi"))
        self.assertEqual(out.getvalue(), "")


if __name__ == "__main__":
    unittest.main()
