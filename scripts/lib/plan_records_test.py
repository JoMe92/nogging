"""Small tests for what `plan_records` reads from a plan: the task titles of a `tasks.md` text
(t3-remove-console, `beads-sync`: a wrapped task summary becomes the whole Bead title), the
change epic's classification, the fields of a task Bead and the `Depends on:` field
(beads-owned-status, Decisions 6 and 7)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import plan_records  # noqa: E402
from plan_records import task_rows  # noqa: E402


class TaskTitles(unittest.TestCase):
    def test_summary_wrapped_over_two_lines_joins_with_one_space(self):
        text = "- [ ] TASK-GRT-001 [standard] [~40 loc] Add the\n  greeting command to the CLI.\n"
        self.assertEqual(task_rows(text), [("TASK-GRT-001", "[standard] [~40 loc] Add the greeting command to the CLI.")])

    def test_one_line_summary_followed_by_follow_keeps_its_title(self):
        text = "- [ ] TASK-A-001 Do the thing.\n  Follow the `x` requirement.\n- [ ] TASK-A-002 Next\n"
        self.assertEqual(task_rows(text), [("TASK-A-001", "Do the thing."), ("TASK-A-002", "Next")])

    def test_summary_ending_before_tests_stops_at_the_field(self):
        text = "- [ ] TASK-A-001 Wraps over\n  a second line\n  Tests: small (x).\n  Check: scripts/a.test.sh\n"
        self.assertEqual(task_rows(text), [("TASK-A-001", "Wraps over a second line")])

    def test_blank_line_and_the_next_task_end_the_summary(self):
        text = "- [ ] TASK-A-001 Open\n\n  not part\n- [x] TASK-A-002 Open\n- [ ] TASK-A-003 Last"
        self.assertEqual([title for _, title in task_rows(text)], ["Open", "Open", "Last"])

    def test_sentence_end_marks_and_three_lines(self):
        text = "- [ ] TASK-A-001 One\n  two\n  three?\n  Follow on.\n"
        self.assertEqual(task_rows(text), [("TASK-A-001", "One two three?")])


BLOCK = """- [ ] TASK-X-002 [complex] [security] [~300 loc] A Lead starts from the Bead.
  Follow the `beads-sync` requirement "A materialized task Bead is complete" and design
  Decisions 2 and 4, and the `other` Decision 9.
  Tests: small (the fields).
  Medium (a stub bd).
  Check: scripts/nogg-materialize.test.sh. Branch feat/x.
  Depends on: TASK-X-001, SPEC-abc.""".split("\n")

DESIGN = """# Design

### Decision 2: The second decision

Text.

### Decision 4: Fourth

More.
"""


def classify(*labels):
    return plan_records.classify_mapping({"id": "SPEC-e", "labels": list(labels)})


class EpicClassification(unittest.TestCase):
    def test_an_epic_with_one_change_label_and_no_task_is_valid(self):
        got = classify("openspec:change:alpha", "openspec:epic")
        self.assertEqual((got.kind, got.change, got.task, got.diagnostics), ("epic", "alpha", None, ()))
        self.assertEqual(plan_records.mapping({"id": "SPEC-e", "labels": ["openspec:change:alpha", "openspec:epic"]}),
                         ("alpha", None))

    def test_an_epic_with_a_task_label_is_a_defect_naming_the_bead(self):
        got = classify("openspec:change:alpha", "openspec:epic", "openspec:task:TASK-A-001")
        self.assertEqual(got.kind, "invalid")
        codes = {d.code: d for d in got.diagnostics}
        self.assertIn("epic-with-task", codes)
        self.assertIn("SPEC-e", codes["epic-with-task"].message)
        self.assertEqual(codes["epic-with-task"].changes, ("alpha",))

    def test_an_epic_without_a_change_or_beside_a_followup_is_a_defect(self):
        self.assertEqual(classify("openspec:epic").kind, "invalid")
        self.assertTrue(classify("openspec:epic").diagnostics[0].repository_wide)
        self.assertEqual(classify("openspec:change:alpha", "openspec:epic", "openspec:followup").kind, "invalid")
        self.assertEqual(classify("openspec:change:alpha", "openspec:epic", "openspec:epic").kind, "invalid")

    def test_two_epics_for_one_change_are_a_defect_naming_both(self):
        issues = [{"id": "SPEC-e1", "labels": ["openspec:change:alpha", "openspec:epic"]},
                  {"id": "SPEC-e2", "labels": ["openspec:change:alpha", "openspec:epic"]},
                  {"id": "SPEC-e3", "labels": ["openspec:change:beta", "openspec:epic"]}]
        found = plan_records.epic_diagnostics(issues)
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0].code, "duplicate-change-epics")
        self.assertEqual((found[0].bead_ids, found[0].changes), (("SPEC-e1", "SPEC-e2"), ("alpha",)))
        self.assertIn("SPEC-e1", found[0].message)
        self.assertIn("SPEC-e2", found[0].message)


class TaskBeadFields(unittest.TestCase):
    def fields(self, design=DESIGN, capabilities=("beads-sync", "acceptance")):
        designs = {None: ("openspec/changes/x-change/design.md", design),
                   "other": ("openspec/changes/archive/2026-01-01-other/design.md", "### Decision 9: Elsewhere\n")}
        return plan_records.task_bead_fields("x-change", "TASK-X-002", "[complex] [security] [~300 loc] A Lead starts from the Bead.",
                                             BLOCK, designs.get, capabilities)

    def test_description_is_the_whole_block_after_a_line_naming_the_file(self):
        description = self.fields()["description"].split("\n")
        self.assertEqual(description[0], "openspec/changes/x-change/tasks.md")
        self.assertEqual(description[2:], BLOCK)

    def test_acceptance_is_the_behaviour_sentence_then_tests_and_check(self):
        self.assertEqual(self.fields()["acceptance"],
                         "A Lead starts from the Bead.\n\n"
                         "Tests: small (the fields). Medium (a stub bd).\n"
                         "Check: scripts/nogg-materialize.test.sh. Branch feat/x.")

    def test_spec_id_labels_and_title(self):
        fields = self.fields()
        self.assertEqual(fields["spec_id"], "openspec/changes/x-change#TASK-X-002")
        self.assertEqual(fields["labels"], ["openspec:change:x-change", "openspec:task:TASK-X-002",
                                            "tier:complex", "security"])
        self.assertEqual(fields["title"], "TASK-X-002: [complex] [security] [~300 loc] A Lead starts from the Bead.")

    def test_design_names_the_file_the_cited_decisions_and_the_named_capability_delta(self):
        self.assertEqual(self.fields()["design"].split("\n"), [
            "openspec/changes/x-change/design.md",
            "Decision 2: The second decision",
            "Decision 4: Fourth",
            "`other` Decision 9: Elsewhere (openspec/changes/archive/2026-01-01-other/design.md)",
            "openspec/changes/x-change/specs/beads-sync/spec.md"])

    def test_a_task_without_design_tier_or_security_gets_only_what_it_has(self):
        block = ["- [ ] TASK-X-003 Routine thing.", "  Tests: none (documentation)."]
        fields = plan_records.task_bead_fields("x-change", "TASK-X-003", "Routine thing.", block,
                                               lambda change: None, ())
        self.assertEqual(fields["labels"], ["openspec:change:x-change", "openspec:task:TASK-X-003"])
        self.assertEqual(fields["design"], "")
        self.assertEqual(fields["acceptance"], "Routine thing.\n\nTests: none (documentation).")
        routine = plan_records.task_bead_fields("x-change", "TASK-X-004", "[routine] [~5 loc] Go.",
                                                ["- [ ] TASK-X-004 [routine] [~5 loc] Go."], lambda change: None, ())
        self.assertIn("tier:routine", routine["labels"])
        self.assertEqual(routine["acceptance"], "Go.")

    def test_the_epic_fields_come_from_the_proposal(self):
        proposal = "# Keep status in Beads\n\n## Why\n\nBecause.\n\n## What Changes\n\n- x\n"
        epic = plan_records.epic_fields("x-change", proposal, True)
        self.assertEqual(epic["title"], "x-change: Keep status in Beads")
        self.assertEqual(epic["labels"], ["openspec:change:x-change", "openspec:epic"])
        self.assertEqual(epic["spec_id"], "openspec/changes/x-change")
        self.assertEqual(epic["description"], "Because.")
        self.assertEqual(epic["design"], "openspec/changes/x-change/design.md")
        long = plan_records.epic_fields("x-change", "# T\n## Why\n" + "w" * 5000 + "\n", False)
        self.assertTrue(long["description"].startswith("w" * 4000 + "\n"))
        self.assertNotIn("w" * 4001, long["description"])
        self.assertIn("openspec/changes/x-change/proposal.md", long["description"])
        self.assertEqual(long["design"], "")
        bare = plan_records.epic_fields("x-change", None, False)
        self.assertEqual(bare["title"], "x-change")
        self.assertIn("openspec/changes/x-change/proposal.md", bare["description"])


class DependsOn(unittest.TestCase):
    def test_the_field_lists_task_and_bead_ids(self):
        self.assertEqual(plan_records.depends_on(BLOCK), (["TASK-X-001", "SPEC-abc"], []))
        self.assertEqual(plan_records.depends_on(["- [ ] TASK-X-001 One."]), ([], []))
        self.assertEqual(plan_records.depends_on(["- [ ] TASK-X-009 Row.", "  Depends on: `TASK-A-001` and TASK-B-002."]),
                         (["TASK-A-001", "TASK-B-002"], []))
        ids, problems = plan_records.depends_on(["- [ ] TASK-X-009 Row.", "  Depends on: the first task."])
        self.assertEqual(ids, [])
        self.assertIn("the first task", problems[0])

    def test_a_wrapped_field_keeps_every_id_and_an_and_inside_an_id_is_no_separator(self):
        block = ["- [ ] TASK-X-009 Row.", "  Depends on: TASK-A-001, TASK-A-002,", "  TASK-A-003, SPEC-and."]
        self.assertEqual(plan_records.depends_on(block), (["TASK-A-001", "TASK-A-002", "TASK-A-003", "SPEC-and"], []))
        ids, problems = plan_records.depends_on(["- [ ] TASK-X-009 Row.", "  Depends on: TASK-A-001,."])
        self.assertEqual(ids, ["TASK-A-001"])
        self.assertIn("empty item", problems[0])

    def test_the_row_is_never_read_as_the_field(self):
        self.assertEqual(plan_records.depends_on(["- [ ] TASK-X-009 Explain Depends on: TASK-A-001 in docs."]), ([], []))

    def blocks(self, *pairs):
        return {task: ["- [ ] %s Do." % task] + (["  Depends on: %s." % deps] if deps else [])
                for task, deps in pairs}

    def test_known_ids_pass_and_bead_ids_are_returned_for_a_tracker_check(self):
        fails, beads = plan_records.dependency_findings(
            "c", self.blocks(("TASK-C-001", None), ("TASK-C-002", "TASK-C-001, TASK-D-001, SPEC-q1")),
            {"TASK-C-001", "TASK-C-002", "TASK-D-001"})
        self.assertEqual((fails, beads), ([], {"TASK-C-002": ["SPEC-q1"]}))

    def test_an_unknown_task_id_is_refused_by_name(self):
        fails, _ = plan_records.dependency_findings(
            "c", self.blocks(("TASK-C-001", "TASK-Z-404")), {"TASK-C-001"})
        self.assertEqual(fails, ["depends on: c: TASK-C-001 names TASK-Z-404, which is in no tasks.md"])

    def test_a_self_edge_and_a_cycle_are_refused_by_name(self):
        fails, _ = plan_records.dependency_findings(
            "c", self.blocks(("TASK-C-001", "TASK-C-001")), {"TASK-C-001"})
        self.assertEqual(fails, ["depends on: c: TASK-C-001 names itself"])
        fails, _ = plan_records.dependency_findings(
            "c", self.blocks(("TASK-C-001", "TASK-C-003"), ("TASK-C-002", "TASK-C-001"), ("TASK-C-003", "TASK-C-002")),
            {"TASK-C-001", "TASK-C-002", "TASK-C-003"})
        self.assertEqual(fails, ["depends on: c: a cycle TASK-C-001 -> TASK-C-003 -> TASK-C-002 -> TASK-C-001"])

    def test_an_unreadable_id_is_refused(self):
        fails, _ = plan_records.dependency_findings(
            "c", {"TASK-C-001": ["- [ ] TASK-C-001 Do.", "  Depends on: whatever comes first."]}, {"TASK-C-001"})
        self.assertEqual(len(fails), 1)
        self.assertIn("TASK-C-001", fails[0])
        self.assertIn("whatever comes first", fails[0])

    def test_task_blocks_reads_each_row_and_its_body(self):
        text = "# Tasks\n\n- [ ] TASK-C-001 One.\n  Tests: a.\n\n- [x] TASK-C-002 Two.\n  Depends on: TASK-C-001.\n"
        self.assertEqual(plan_records.task_blocks(text), {
            "TASK-C-001": ["- [ ] TASK-C-001 One.", "  Tests: a."],
            "TASK-C-002": ["- [x] TASK-C-002 Two.", "  Depends on: TASK-C-001."]})


class Reconcile(unittest.TestCase):
    """beads-owned-status Decision 8: which owned fields of a Bead differ from the plan."""
    FIELDS = {"title": "TASK-X-001: [standard] Do it.",
              "labels": ["openspec:change:c", "openspec:task:TASK-X-001", "tier:standard", "security"],
              "spec_id": "openspec/changes/c#TASK-X-001", "description": "openspec/changes/c/tasks.md\n\n- [ ] TASK-X-001 Do it.",
              "acceptance": "Do it.\n\nTests: small (a).", "design": "openspec/changes/c/design.md"}

    def bead(self, **over):
        row = {"id": "SPEC-1", "status": "open", "title": self.FIELDS["title"],
               "labels": list(self.FIELDS["labels"]), "spec_id": self.FIELDS["spec_id"],
               "description": self.FIELDS["description"], "acceptance_criteria": self.FIELDS["acceptance"],
               "design": self.FIELDS["design"], "notes": "progress: x", "assignee": "someone", "priority": 1}
        row.update(over)
        return row

    def test_a_bead_that_agrees_with_the_plan_differs_in_nothing(self):
        self.assertEqual(plan_records.owned_differences(self.bead(), self.FIELDS), {})

    def test_each_owned_field_that_differs_is_named_with_the_planned_value(self):
        diff = plan_records.owned_differences(self.bead(
            title="old", description="old", acceptance_criteria="old", spec_id="old", design="old"), self.FIELDS)
        self.assertEqual(list(diff), ["title", "description", "acceptance", "spec id", "design"])
        self.assertEqual(diff["acceptance"], self.FIELDS["acceptance"])
        self.assertEqual(diff["spec id"], self.FIELDS["spec_id"])

    def test_a_field_the_tracker_left_out_counts_as_empty_and_is_filled(self):
        row = self.bead()
        for key in ("description", "acceptance_criteria", "spec_id", "design"):
            del row[key]
        self.assertEqual(list(plan_records.owned_differences(row, self.FIELDS)),
                         ["description", "acceptance", "spec id", "design"])

    def test_surrounding_whitespace_is_not_a_difference(self):
        self.assertEqual(plan_records.owned_differences(self.bead(description="\n" + self.FIELDS["description"] + "  \n"),
                                                        self.FIELDS), {})

    def test_notes_status_assignee_priority_and_other_labels_are_not_owned(self):
        row = self.bead(notes="other", status="blocked", assignee="x", priority=0,
                        labels=self.FIELDS["labels"] + ["discovery", "team:a"])
        self.assertEqual(plan_records.owned_differences(row, self.FIELDS), {})

    def test_tier_and_security_labels_are_added_and_removed_and_nothing_else(self):
        row = self.bead(labels=["openspec:change:c", "openspec:task:TASK-X-001", "tier:complex", "discovery"])
        diff = plan_records.owned_differences(row, self.FIELDS)
        self.assertEqual(diff, {"labels": (["tier:standard", "security"], ["tier:complex"])})
        row = self.bead(labels=["openspec:change:c", "openspec:task:TASK-X-001", "tier:standard", "security"])
        plain = dict(self.FIELDS, labels=["openspec:change:c", "openspec:task:TASK-X-001", "tier:standard"])
        self.assertEqual(plan_records.owned_differences(row, plain), {"labels": ([], ["security"])})

    def test_an_empty_planned_value_never_erases_a_field(self):
        diff = plan_records.owned_differences(self.bead(design="hand written"), dict(self.FIELDS, design=""))
        self.assertEqual(diff, {})

    def test_a_closed_bead_is_never_reconciled(self):
        self.assertEqual(plan_records.owned_differences(self.bead(status="closed", title="old"), self.FIELDS), {})

    def test_orphans_are_the_open_beads_of_tasks_no_longer_in_the_plan(self):
        def row(bid, task, status="open", change="c"):
            return {"id": bid, "status": status, "labels": [f"openspec:change:{change}", f"openspec:task:{task}"]}
        issues = [row("SPEC-a", "TASK-X-001"), row("SPEC-b", "TASK-X-002"), row("SPEC-c", "TASK-X-003", "closed"),
                  row("SPEC-d", "TASK-Y-001", change="other"), {"id": "SPEC-e", "status": "open", "labels": []}]
        self.assertEqual(plan_records.orphan_beads(issues, "c", {"TASK-X-001"}), [("SPEC-b", "TASK-X-002")])


if __name__ == "__main__":
    unittest.main()
