"""The check view of `nogg bead checks` (agent-work-context Decision 7): small and pure, from
fixture run records and injected Git facts (the differ). Offline."""
import datetime as dt
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
import bead_checks as c

BEAD = "SPEC-t1"
TESTED = {"head": "a" * 40, "diff": "b" * 64, "untracked": "c" * 64, "paths": {"src/app.py": "d" * 40}}
NOW = dt.datetime(2026, 12, 12, 12, 0, tzinfo=dt.timezone.utc)
TASK = """- [ ] TASK-X-001 [standard] Something.
  Tests: small (Python, pure): "A pass on the current state proves", "An edit makes a pass stale" (names the file); medium: the rest.
  Check: new scripts/lib/bead_checks_test.py; scripts/nogg-test.test.sh. Branch feat/x."""


def run(stage="commit", status="passed", at="2026-12-12T10:00:00+00:00", state=TESTED, **fields):
    return {"id": f"{stage}-{at}", "at": at, "stage": stage, "status": status, "exit": 0 if status == "passed" else 1,
            "bead": BEAD, "head": "a" * 40, "branch": "feat/x", "failed_names": [], "state": state, **fields}


def differ(changes):
    """A differ that knows one answer: the changed paths between the tested state and now."""
    return lambda then, now: [] if then == now else changes


def facts(runs, changes=None, current=TESTED, **fields):
    return c.Facts(BEAD, runs=runs, current=current, current_source="worktree /w", differ=differ(changes),
                   task_text=TASK, now=NOW, **fields)


def stage(view, name):
    return next(item for item in view["technical"]["stages"] if item["stage"] == name)


class Technical(unittest.TestCase):
    def test_a_pass_on_the_current_state_proves(self):
        view = c.build(facts([run("changed"), run("commit")]))
        self.assertEqual(stage(view, "commit")["status"], "proven")
        self.assertEqual(stage(view, "commit")["reason"], "passed at 2026-12-12T10:00:00+00:00 on the current state")

    def test_a_pass_committed_unchanged_still_proves(self):
        moved = {**TESTED, "head": "e" * 40, "paths": {}}
        view = c.build(facts([run()], changes=[], current=moved))
        self.assertEqual(stage(view, "commit")["status"], "proven", "the content matches; only the commit moved")

    def test_an_edit_makes_a_pass_stale_and_names_the_file(self):
        view = c.build(facts([run()], changes=["docs/x.md", "src/app.py"], current={**TESTED, "diff": "f" * 64}))
        commit = stage(view, "commit")
        self.assertEqual(commit["status"], "stale")
        self.assertEqual(commit["changed_files"], ["src/app.py"], "a docs change is never a relevant one")
        self.assertIn("src/app.py", commit["reason"])

    def test_a_docs_only_edit_keeps_it_proven(self):
        view = c.build(facts([run()], changes=["docs/guide.md", "openspec/changes/x/tasks.md"],
                             current={**TESTED, "diff": "f" * 64}))
        commit = stage(view, "commit")
        self.assertEqual(commit["status"], "proven")
        self.assertIn("only docs or Markdown changed", commit["reason"])

    def test_a_note_never_proves(self):
        issue = {"notes": "nogg test commit passed, all green; nogg test changed passed", "started_at": None}
        view = c.build(facts([], issue=issue))
        self.assertEqual([item["status"] for item in view["technical"]["stages"]], ["missing", "missing"])
        self.assertIn("no passing or failing nogg test commit run is recorded for SPEC-t1", stage(view, "commit")["reason"])
        other = c.build(facts([{**run(), "bead": "SPEC-other"}]))
        self.assertEqual(stage(other, "commit")["status"], "missing", "another Bead's run proves nothing here")

    def test_a_skipped_or_refused_run_proves_nothing(self):
        view = c.build(facts([run(status="skipped"), run(status="refused", at="2026-12-12T11:00:00+00:00")]))
        self.assertEqual(stage(view, "commit")["status"], "missing")
        self.assertIn("the newest run was refused", stage(view, "commit")["reason"])

    def test_the_newest_run_decides_and_a_failure_names_its_tests(self):
        runs = [run(), run(status="failed", at="2026-12-12T11:00:00+00:00", failed_names=["t.test_a"])]
        commit = stage(c.build(facts(runs)), "commit")
        self.assertEqual(commit["status"], "failed")
        self.assertEqual(commit["reason"], "failed at 2026-12-12T11:00:00+00:00 (exit 1) on t.test_a")

    def test_an_old_record_without_state_is_unknown(self):
        view = c.build(facts([run(state="unknown")]))
        self.assertEqual(stage(view, "commit")["status"], "unknown")
        self.assertIn("recorded no worktree state", stage(view, "commit")["reason"])
        lost = c.build(c.Facts(BEAD, runs=[run()], current="unknown", current_source="the worktree is gone", now=NOW))
        self.assertIn("the worktree is gone", stage(lost, "commit")["reason"])
        self.assertEqual(stage(c.build(facts([run()], changes=None, current={**TESTED, "diff": "f" * 64})), "commit")
                         ["status"], "unknown", "a state that cannot be compared")

    def test_repeated_failure_is_flagged_and_names_the_test(self):
        runs = [run("changed", "failed", f"2026-12-12T0{n}:00:00+00:00", failed_names=["t.test_a"]) for n in range(3)]
        view = c.build(facts(runs))
        changed = stage(view, "changed")
        self.assertEqual(changed["repeated_failure"], {"runs": 3, "tests": ["t.test_a"], "exit": None})
        self.assertIn("repeated failure: the last 3 runs failed on t.test_a", changed["reason"])
        self.assertEqual(view["diagnostics"]["repeated_failures"], ["changed"])
        varied = runs[:2] + [run("changed", "failed", "2026-12-12T03:00:00+00:00", failed_names=["t.test_b"])]
        self.assertIsNone(stage(c.build(facts(varied)), "changed")["repeated_failure"])
        nameless = [run("changed", "failed", f"2026-12-12T0{n}:00:00+00:00", exit=2) for n in range(3)]
        self.assertEqual(stage(c.build(facts(nameless)), "changed")["repeated_failure"]["exit"], 2)
        self.assertIsNone(stage(c.build(facts(runs[:2])), "changed")["repeated_failure"], "two runs are not three")

    def test_the_required_stages_and_the_checklist_come_from_the_task(self):
        view = c.build(facts([run("bead")]))
        self.assertEqual([(s["stage"], s["required"]) for s in view["technical"]["stages"]],
                         [("changed", True), ("commit", True), ("bead", False)])
        self.assertEqual(view["technical"]["scenarios"], ["A pass on the current state proves", "An edit makes a pass stale"])
        self.assertIn("proves that its suites ran, not that each scenario", view["technical"]["note"])
        self.assertEqual(c.required_stages("run nogg test bead"), ["changed", "commit", "bead"])
        self.assertEqual(c.scenarios("small: the cap; medium: the bound"), ["small: the cap", "medium: the bound"])


class HandoffAndDecision(unittest.TestCase):
    def block(self, **fields):
        return c.handoff_block(c.Handoff(branch="feat/x", head="a" * 40, committed=True, **fields))

    def test_a_restricted_hand_off_is_complete_when_committed(self):
        block = self.block(pushed=False, restricted=True)
        self.assertTrue(block["complete"])
        self.assertIn("committed, not pushed", block["reason"])
        trusted = self.block(pushed=False)
        self.assertEqual((trusted["complete"], trusted["reason"]), (False, "committed, not pushed"))

    def test_the_pull_request_and_its_ci_decide_for_a_pushed_branch(self):
        self.assertEqual(self.block(pushed=True, pr={"number": 7, "state": "open", "ci": "passing"})["complete"], True)
        pending = self.block(pushed=True, pr={"number": 7, "state": "open", "ci": "pending"})
        self.assertEqual((pending["complete"], pending["reason"]), (False, "pull request #7 open, CI running"))
        self.assertTrue(self.block(pushed=True, pr={"number": 7, "state": "merged", "ci": "unknown"})["complete"])
        self.assertIn("state unknown", self.block(pushed=True, pr={"number": 7, "state": "unknown", "ci": "unknown"})["reason"])
        self.assertEqual(self.block(pushed=True)["reason"], "committed and pushed, no pull request known")

    def test_a_pull_request_never_completes_an_unpushed_head(self):
        # The PR number may come from a note naming another Bead's PR: an unpushed head is in none.
        block = self.block(pushed=False, pr={"number": 551, "state": "merged", "ci": "passing"})
        self.assertEqual((block["complete"], block["reason"]),
                         (False, "committed, not pushed; pull request #551 cannot hold this head"))
        self.assertTrue(self.block(pushed=None, pr={"number": 7, "state": "merged", "ci": "passing"})["complete"],
                        "an unknown push state keeps the pull request's word")

    def test_uncommitted_work_or_no_branch_is_incomplete(self):
        dirty = c.handoff_block(c.Handoff(branch="feat/x", committed=False, pushed=True, restricted=True))
        self.assertEqual((dirty["complete"], dirty["reason"]), (False, "branch feat/x has uncommitted changes"))
        self.assertFalse(c.handoff_block(c.Handoff())["complete"])

    def test_the_human_decision_is_read_and_kept_apart(self):
        block = c.decision_block(c.Decision(change="x", report="docs/acceptance/2026-12-01-x.md", signed=False))
        self.assertEqual(block, {"change": "x", "acceptance_report": "docs/acceptance/2026-12-01-x.md",
                                 "acceptance_signed": False, "reason": "docs/acceptance/2026-12-01-x.md: not signed",
                                 "read_only": True})
        self.assertEqual(c.decision_block(c.Decision(change="x", report="r.md", signed=True))["reason"], "r.md: signed")
        self.assertEqual(c.decision_block(c.Decision(change="x"))["reason"], "no acceptance report for change x")
        self.assertIn("maps to no change", c.decision_block(c.Decision())["reason"])
        view = c.build(facts([run()], handoff=c.Handoff(), decision=c.Decision(change="x", report="r.md", signed=True)))
        self.assertEqual(stage(view, "commit")["status"], "proven", "a signature changes no technical check")

    def test_the_check_view_has_no_ticket_line(self):
        view = c.build(facts([run()], decision=c.Decision(change="x")))
        self.assertFalse({"ticket", "verdict", "verdict_at"} & set(view["decision"]))
        text = c.render_text(view) + "\n".join(c.summary_lines(view))
        self.assertNotIn("ticket", text.lower())
        self.assertNotIn("verdict", text.lower())
        self.assertIn("Human decision (read only): no acceptance report for change x", text)


class Diagnostics(unittest.TestCase):
    def test_time_since_the_claim_and_the_tokens(self):
        view = c.build(facts([], issue={"started_at": "2026-12-12T09:30:00Z"}, tokens={"total": 120000, "output": 9000}))
        diag = view["diagnostics"]
        self.assertEqual((diag["since_claim_seconds"], diag["since_claim"]), (9000, "2 h 30 min"))
        self.assertIn("120,000 tokens (9,000 output)", c.render_text(view))
        unknown = c.build(facts([], tokens_note="no token store"))["diagnostics"]
        self.assertEqual((unknown["since_claim"], unknown["tokens_note"]), (None, "no token store"))

    def test_the_text_and_the_summary_carry_the_same_reasons(self):
        view = c.build(facts([run()], changes=["src/app.py"], current={**TESTED, "diff": "f" * 64}))
        reason = stage(view, "commit")["reason"]
        self.assertIn(reason, c.render_text(view))
        self.assertIn(f"nogg test commit: stale, {reason}", c.summary_lines(view))
        self.assertEqual(view["schema_version"], 1)


class LateCommits(unittest.TestCase):
    """`nogg bead checks` adds a `late_commits` block (Decision 9); the view itself, which the
    ticket API also serves, has none."""

    def test_a_late_commit_is_flagged(self):
        view = c.build(facts([run()]))
        self.assertNotIn("late_commits", view)
        self.assertNotIn("Late commits", c.render_text(view))
        flag = ("late commit from an earlier holder: 1234567890ab on chore/old at 2026-12-12T10:30:00+00:00, "
                "after the newest hand-off at 2026-12-12T10:00:00+00:00")
        view["late_commits"] = {"flagged": [flag], "reason": "1 late commit(s) from an earlier holder since the "
                                                             "newest hand-off at 2026-12-12T10:00:00+00:00"}
        text = c.render_text(view)
        self.assertIn("  Late commits: 1 late commit(s) from an earlier holder", text)
        self.assertIn(f"    {flag}", text)
        self.assertLess(text.index("Late commits"), text.index("Human decision"))

    def test_none_flagged_says_why(self):
        view = c.build(facts([run()]))
        view["late_commits"] = {"flagged": [], "reason": "no hand-off recorded, so no commit can be late"}
        self.assertIn("  Late commits: no hand-off recorded, so no commit can be late", c.render_text(view))


if __name__ == "__main__":
    unittest.main()
