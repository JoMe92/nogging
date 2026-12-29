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
    def test_locked_refresh_guards_a_just_closed_planning_brief_but_allows_lead_returns(self):
        import bead_writes
        with tempfile.TemporaryDirectory() as root:
            host = mock.Mock(ORCHESTRATOR_HOME=Path(root))
            host.bead_context_show.return_value = ({"status": "closed"}, None)
            with mock.patch.object(cli, "bead_writes_module", return_value=bead_writes), \
                    mock.patch.object(cli, "bead_write_record") as write, mock.patch.object(sys, "stdout", io.StringIO()):
                with self.assertRaisesRegex(bead_writes.Refused, "closed"):
                    cli.record_return(host, "SPEC-abc", "return: example", "plan return")
                write.assert_not_called()
                cli.record_return(host, "SPEC-abc", "return: example", "bead return")
                write.assert_called_once()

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
            facts.acceptance = []
            with self.assertRaisesRegex(RuntimeError, "acceptance"):
                cli.bead_delegate_cmd(host, argparse.Namespace(bead_id="SPEC-abc"))
            import ceremony
            host.ceremony_module.return_value = ceremony
            facts.issue["title"] = "Fix CSV export"
            facts.acceptance = ["Export only authorized orders", "CSV header", "Empty result"]
            output = io.StringIO()
            with mock.patch.object(sys, "stdout", output):
                cli.bead_delegate_cmd(host, argparse.Namespace(bead_id="SPEC-abc"))
            self.assertIn("Export only authorized orders", output.getvalue())
            self.assertIn("worktree implement", output.getvalue())
            self.assertIn("Fix CSV export", output.getvalue())
            self.assertIn("<type>/fast-spec-abc", output.getvalue())
            self.assertIn("unregistered Git or T3 worktree", output.getvalue())


PLAN_RETURN = ("Change: t3x-thing\nCommits: aaaaaaa1 bbbbbbb2\nBeads: SPEC-one SPEC-two\n"
               "Open questions: none")


def plan_host(issue):
    import bead_context as context
    host = mock.Mock()
    host.is_bead_id.return_value = True
    host.bead_context_module.return_value = context
    host.bead_context_facts.return_value = context.Facts("SPEC-brief", Path("."), issue=issue)
    host.require_kebab.side_effect = lambda value, label: value
    return host, context


class PlanDelegateTest(unittest.TestCase):
    ISSUE = {"id": "SPEC-brief", "status": "open", "title": "Plan the thing", "assignee": "nobody",
             "description": "A short description.", "notes": "older note\nPLANNER BRIEF: plan the thing in one task."}

    def run_delegate(self, issue, planning_id="t3x", description="add-thing"):
        host, context = plan_host(issue)
        out = io.StringIO()
        with mock.patch.object(sys, "stdout", out):
            cli.plan_delegate_cmd(host, argparse.Namespace(brief_bead="SPEC-brief", planning_id=planning_id,
                                                           description=description))
        return out.getvalue(), context

    def test_hand_off_carries_brief_adopt_command_rules_and_return_format(self):
        text, context = self.run_delegate(dict(self.ISSUE))
        flat = " ".join(text.split())
        for expected in ("SPEC-brief", "PLANNER BRIEF: plan the thing in one task.", "A short description.",
                         "worktree adopt --plan t3x add-thing", "nogg t3 setup", "plan-begin", "nogging-planning",
                         "numbered questions in the design", "Do not push",
                         "`./scripts/nogg plan-end` before `./scripts/nogg worktree cleanup`"):
            self.assertIn(expected, flat)
        self.assertLess(flat.index("nogg plan-end"), flat.index("nogg worktree cleanup"))
        self.assertIn(cli.owner_entry("Open questions:"), text)
        self.assertIn("progress: owner: <what was asked>", text)
        self.assertTrue(text.rstrip().splitlines()[-1].startswith("Open questions:"))
        lines = text.splitlines()
        tail = lines[-4:]
        self.assertEqual([line.split(":")[0] for line in tail], ["Change", "Commits", "Beads", "Open questions"])
        self.assertIn("the planning commit SHAs only, nothing else on this line", tail[1])
        self.assertIn("Bead IDs only, nothing else on this line", tail[2])

    def test_hand_off_does_not_repeat_the_planning_skill(self):
        text, _ = self.run_delegate(dict(self.ISSUE))
        for step in ("openspec validate", "discoveries --ack", "NOGGING_WRITER", "nogg materialize", "triage"):
            self.assertNotIn(step, text)

    def test_notes_are_quoted_as_data_and_the_cap_keeps_the_newest_lines(self):
        issue = dict(self.ISSUE, notes="\n".join(f"old note line {n} " + "x" * 200 for n in range(400))
                     + "\nNEWEST BRIEF LINE")
        text, context = self.run_delegate(issue)
        self.assertLessEqual(len(text.encode()), context.CAP_BYTES)
        self.assertIn("> NEWEST BRIEF LINE", text)
        self.assertIn("[cut:", text)
        self.assertTrue(text.rstrip().splitlines()[-1].startswith("Open questions:"))
        self.assertIn("<<<bead-notes", text)

    def test_a_long_brief_line_is_kept_whole_within_the_cap(self):
        line = "PLANNER BRIEF: " + "assignment words " * 90 + "THE END OF THE ASSIGNMENT"
        self.assertGreater(len(line.encode()), 1000)
        text, context = self.run_delegate(dict(self.ISSUE, notes="older\n" + line))
        self.assertIn("> " + line, text)
        self.assertNotIn("[cut", text)
        self.assertNotIn("…", text)

    def test_a_brief_line_over_the_cap_is_cut_with_the_bd_show_command(self):
        line = "PLANNER BRIEF " + "x" * 40000 + " TAIL"
        text, context = self.run_delegate(dict(self.ISSUE, notes=line))
        self.assertLessEqual(len(text.encode()), context.CAP_BYTES)
        self.assertIn("PLANNER BRIEF ", text)
        cut = [row for row in text.splitlines() if "bd show SPEC-brief" in row]
        self.assertTrue(cut, text)
        self.assertTrue(any("cut" in row for row in cut))
        self.assertTrue(text.rstrip().splitlines()[-1].startswith("Open questions:"))

    def test_the_return_format_says_what_the_parser_enforces(self):
        text, _ = self.run_delegate(dict(self.ISSUE))
        flat = " ".join(text.split())
        self.assertIn("exactly these four headings", flat)
        self.assertIn("no text before the first heading", flat)
        self.assertNotIn("prose that ends with", flat)
        import bead_writes
        with self.assertRaisesRegex(bead_writes.Refused, "before the first"):
            cli.parse_plan_return("Summary of the work.\n" + PLAN_RETURN)

    def test_closed_unknown_and_unreachable_are_refused_without_output(self):
        host, _ = plan_host(dict(self.ISSUE, status="closed"))
        args = argparse.Namespace(brief_bead="SPEC-brief", planning_id="t3x", description="add-thing")
        with self.assertRaisesRegex(RuntimeError, "closed"):
            cli.plan_delegate_cmd(host, args)
        host.bead_context_facts.side_effect = RuntimeError("bead context: no such Bead SPEC-brief")
        with self.assertRaisesRegex(RuntimeError, "plan delegate: .*no such Bead"):
            cli.plan_delegate_cmd(host, args)
        host.bead_context_facts.side_effect = None
        host.bead_context_facts.return_value = mock.Mock(issue=None, bd_error="down")
        with self.assertRaisesRegex(RuntimeError, "unreachable"):
            cli.plan_delegate_cmd(host, args)
        host.is_bead_id.return_value = False
        with self.assertRaisesRegex(RuntimeError, "not a Bead ID"):
            cli.plan_delegate_cmd(host, args)

    def test_owner_entry_line_is_in_the_lead_hand_off_too(self):
        self.assertIn(cli.owner_entry("Open points:"), cli.DELEGATE_RULES)
        self.assertEqual(cli.owner_entry("Open points:").count("\n"), 0)
        self.assertIn("progress: owner: <what was asked>", cli.DELEGATE_RULES)
        self.assertTrue(cli.DELEGATE_RULES.rstrip().endswith("PR: number, or none: branch <name> committed, not pushed"))


class PlanReturnParserTest(unittest.TestCase):
    def parse(self, text):
        return cli.parse_plan_return(text)

    def test_a_complete_return(self):
        parsed = self.parse(PLAN_RETURN)
        self.assertEqual(parsed.change, "t3x-thing")
        self.assertEqual(parsed.commits, ["aaaaaaa1", "bbbbbbb2"])
        self.assertEqual(parsed.beads, ["SPEC-one", "SPEC-two"])
        self.assertEqual(parsed.questions, "none")

    def test_numbered_questions_and_a_list_of_commits_and_beads(self):
        text = ("Change: t3x-thing\nCommits:\n- aaaaaaa1\n- bbbbbbb2\nBeads: SPEC-one,\nSPEC-two\n"
                "Open questions:\n1. Which model for the planner?\n2. Who merges?")
        parsed = self.parse(text)
        self.assertEqual(parsed.commits, ["aaaaaaa1", "bbbbbbb2"])
        self.assertEqual(parsed.beads, ["SPEC-one", "SPEC-two"])
        self.assertIn("2. Who merges?", parsed.questions)

    def test_refusals_name_the_wrong_part(self):
        import bead_writes
        cases = {
            "missing heading": (PLAN_RETURN.replace("Beads:", "Bead list:"), "Beads"),
            "empty heading": (PLAN_RETURN.replace("Open questions: none", "Open questions:"), "Open questions"),
            "duplicate heading": (PLAN_RETURN + "\nChange: other", "duplicate Change"),
            "text before the headings": ("Done!\n" + PLAN_RETURN, "before the first"),
            "prose on the commits line": (PLAN_RETURN.replace("aaaaaaa1 bbbbbbb2", "aaaaaaa1 (the fix) bbbbbbb2"), "Commits"),
            "a non-hex commit": (PLAN_RETURN.replace("aaaaaaa1", "--output=x"), "Commits"),
            "prose on the beads line": (PLAN_RETURN.replace("SPEC-one SPEC-two", "SPEC-one and SPEC-two"), "Beads"),
            "a bad change name": (PLAN_RETURN.replace("t3x-thing", "T3x Thing"), "Change"),
            "a change with prose": (PLAN_RETURN.replace("Change: t3x-thing", "Change: t3x-thing and more"), "Change"),
            "a JSON body": ('{"Change": "t3x-thing", "Commits": ["aaaaaaa1"], "Beads": ["SPEC-one"]}', "JSON"),
            "a JSON section": (PLAN_RETURN.replace("none", '{"questions": []}'), "Open questions"),
            "a key/value block": (PLAN_RETURN.replace("Open questions: none", "Open questions:\nstatus: ok\nowner: nobody\nnext: x"),
                                  "key/value"),
            "no commit": (PLAN_RETURN.replace("aaaaaaa1 bbbbbbb2", " "), "Commits"),
            "an invisible character": (PLAN_RETURN.replace("none", "none\u202e"), "invisible"),
        }
        for name, (text, mention) in cases.items():
            with self.subTest(name):
                with self.assertRaises(bead_writes.Refused) as caught:
                    self.parse(text)
                self.assertIn(mention, str(caught.exception))


class PlanReturnCheckTest(unittest.TestCase):
    def check(self, text=PLAN_RETURN, problems=None, labels=None):
        problems = problems or {}
        labels = labels if labels is not None else {"SPEC-one": ["openspec:change:t3x-thing"],
                                                   "SPEC-two": ["openspec:change:t3x-thing"]}
        return cli.check_plan_return(text, lambda sha: problems.get(sha), lambda bead: labels.get(bead))

    def test_a_valid_return_is_returned_whole(self):
        self.assertEqual(self.check(), PLAN_RETURN)

    def test_a_commit_problem_names_the_commit(self):
        import bead_writes
        with self.assertRaisesRegex(bead_writes.Refused, "bbbbbbb2.*Nogging-Writer: planning"):
            self.check(problems={"bbbbbbb2": "lacks the `Nogging-Writer: planning` trailer"})

    def test_a_bead_of_another_change_or_an_unknown_bead_is_refused(self):
        import bead_writes
        with self.assertRaisesRegex(bead_writes.Refused, "SPEC-two.*openspec:change:t3x-thing"):
            self.check(labels={"SPEC-one": ["openspec:change:t3x-thing"], "SPEC-two": ["openspec:change:other"]})
        with self.assertRaisesRegex(bead_writes.Refused, "SPEC-two.*does not exist"):
            self.check(labels={"SPEC-one": ["openspec:change:t3x-thing"]})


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
