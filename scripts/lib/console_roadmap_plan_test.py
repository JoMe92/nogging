"""Tests for the order of work and the roadmap conflicts (TASK-CFG-002). Pure: every fact is passed in,
and the Beads writes go to a fake."""
import json
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import console_roadmap_plan as plan  # noqa: E402

NOW = datetime(2026, 12, 11, 12, tzinfo=timezone.utc)


def task(identifier, change, status="open", deps=(), task_id=None):
    return {"id": identifier, "status": status, "labels": [f"openspec:change:{change}", f"openspec:task:{task_id or 'TASK-' + identifier}"],
            "dependencies": [{"issue_id": identifier, "depends_on_id": dep, "type": "blocks"} for dep in deps]}


def record(version=1, steps=None, conflicts=None, as_text=False, identifier="SPEC-plan", created="2026-12-01T00:00:00Z"):
    doc = {"version": version, "steps": steps or {}, "conflicts": conflicts or [], "updated_at": "2026-12-10T10:00:00Z"}
    return {"id": identifier, "status": "deferred", "issue_type": "chore", "labels": [plan.PLAN_LABEL], "created_at": created,
            "metadata": {plan.PLAN_KEY: json.dumps(doc) if as_text else doc}}


def placed(order):
    return [[(c["name"], c["placement"]) for c in step["changes"]] for step in order["steps"]]


class FakeBd:
    def __init__(self):
        self.calls = []

    def writes(self):
        return plan.PlanWrites(create=self.create, update=self.update)

    def create(self, doc):
        self.calls.append(("create", doc))
        return "SPEC-new"

    def update(self, identifier, doc):
        self.calls.append(("update", identifier, doc))


class OrderTests(unittest.TestCase):
    def test_parallel_and_then_sequential(self):
        beads = [task("a1", "a"), task("b1", "b"), task("c1", "c", deps=["a1"]), task("d1", "d", deps=["a1"])]
        order = plan.order_section(beads, ["a", "b", "c", "d"])
        self.assertEqual(placed(order), [[("a", "suggested"), ("b", "suggested")], [("c", "suggested"), ("d", "suggested")]])
        self.assertEqual([s["step"] for s in order["steps"]], [1, 2])
        self.assertEqual(order["version"], 0)
        self.assertEqual(order["warnings"], [])

    def test_evidence_is_named(self):
        beads = [task("SPEC-a1", "a", task_id="TASK-A-001"), task("SPEC-c1", "c", deps=["SPEC-a1"], task_id="TASK-C-001")]
        order = plan.order_section(beads, ["a", "c"])
        self.assertEqual(order["dependencies"], [{"change": "c", "depends_on": "a", "evidence": {
            "bead": "SPEC-c1", "task": "TASK-C-001", "waits_on": "SPEC-a1", "waits_on_task": "TASK-A-001", "via": []}}])

    def test_a_dependency_through_a_third_changes_open_bead(self):
        beads = [task("a1", "a"), task("b1", "b", deps=["a1"]), task("c1", "c", deps=["b1"])]
        deps = plan.derive_dependencies(beads, ["a", "b", "c"])
        self.assertEqual(sorted(deps), [("b", "a"), ("c", "a"), ("c", "b")])
        self.assertEqual(deps[("c", "a")]["via"], ["b1"])
        self.assertEqual(deps[("c", "b")]["via"], [])
        self.assertEqual(placed(plan.order_section(beads, ["a", "b", "c"])), [[("a", "suggested")], [("b", "suggested")], [("c", "suggested")]])

    def test_a_chain_through_a_ticket_bead_counts_too(self):
        beads = [task("a1", "a"), {"id": "t1", "status": "open", "labels": [], "dependencies": [
            {"issue_id": "t1", "depends_on_id": "a1", "type": "blocks"}]}, task("c1", "c", deps=["t1"])]
        self.assertEqual(sorted(plan.derive_dependencies(beads, ["a", "c"])), [("c", "a")])

    def test_a_closed_bead_does_not_hold_work_back(self):
        beads = [task("a1", "a", status="closed"), task("a2", "a"), task("c1", "c", deps=["a1"])]
        self.assertEqual(plan.derive_dependencies(beads, ["a", "c"]), {})
        # nor does a closed Bead in the middle of a chain
        beads = [task("a1", "a"), task("b1", "b", status="closed", deps=["a1"]), task("c1", "c", deps=["b1"])]
        self.assertEqual(plan.derive_dependencies(beads, ["a", "b", "c"]), {})

    def test_other_edge_types_and_unknown_beads_are_ignored(self):
        beads = [task("a1", "a"), {**task("c1", "c"), "dependencies": [
            {"issue_id": "c1", "depends_on_id": "a1", "type": "related"},
            {"issue_id": "c1", "depends_on_id": "nope", "type": "blocks"}]}]
        self.assertEqual(plan.derive_dependencies(beads, ["a", "c"]), {})

    def test_a_recorded_step_stays_and_a_suggested_one_follows_its_prerequisites(self):
        beads = [task("a1", "a"), task("b1", "b"), task("c1", "c", deps=["a1"]), record(steps={"a": 4, "b": 4})]
        order = plan.order_section(beads, ["a", "b", "c"])
        self.assertEqual(placed(order), [[("a", "recorded"), ("b", "recorded")], [("c", "suggested")]])
        self.assertEqual(order["version"], 1)

    def test_steps_are_renumbered_without_gaps(self):
        beads = [task("a1", "a"), task("b1", "b"), record(steps={"a": 3, "b": 9})]
        self.assertEqual([s["step"] for s in plan.order_section(beads, ["a", "b"])["steps"]], [1, 2])

    def test_a_contradicted_step_warns_and_is_kept(self):
        beads = [task("a1", "a"), task("b1", "b", deps=["a1"], task_id="TASK-B-001"), record(steps={"a": 1, "b": 1})]
        order = plan.order_section(beads, ["a", "b"])
        self.assertEqual(placed(order), [[("a", "recorded"), ("b", "recorded")]])
        self.assertEqual(len(order["warnings"]), 1)
        warning = order["warnings"][0]
        self.assertEqual((warning["change"], warning["waits_on"], warning["step"], warning["waits_on_step"]), ("b", "a", 1, 1))
        self.assertEqual(warning["message"], "now waits on a; move it")
        self.assertEqual(warning["evidence"]["bead"], "b1")

    def test_a_recorded_step_after_its_prerequisite_has_no_warning(self):
        beads = [task("a1", "a"), task("b1", "b", deps=["a1"]), record(steps={"a": 1, "b": 2})]
        self.assertEqual(plan.order_section(beads, ["a", "b"])["warnings"], [])

    def test_a_dependency_cycle_hides_no_change(self):
        beads = [task("a1", "a", deps=["b1"]), task("b1", "b", deps=["a1"])]
        order = plan.order_section(beads, ["a", "b"])
        self.assertEqual(sorted(name for step in placed(order) for name, _ in step), ["a", "b"])

    def test_the_plan_record_is_not_a_change_and_never_a_dependency(self):
        beads = [task("a1", "a"), record()]
        beads[1]["dependencies"] = [{"issue_id": "SPEC-plan", "depends_on_id": "a1", "type": "blocks"}]
        self.assertEqual(plan.derive_dependencies(beads, ["a"]), {})
        self.assertTrue(plan.is_plan_record(beads[1]))
        self.assertFalse(plan.is_plan_record(beads[0]))

    def test_changes_that_are_not_open_are_left_out(self):
        beads = [task("a1", "a"), task("b1", "b", deps=["a1"]), record(steps={"gone": 1}, conflicts=[{"a": "a", "b": "gone", "reason": "x"}])]
        order = plan.order_section(beads, ["b"])
        self.assertEqual(placed(order), [[("b", "suggested")]])
        self.assertEqual(order["conflicts"], [])

    def test_a_malformed_record_is_read_as_far_as_it_is_valid(self):
        bad = record(steps={"ok": 2, "bad": 0, "Worse": 1, "str": "3", "flag": True},
                     conflicts=[{"a": "z", "b": "a", "reason": "r"}, {"a": "a", "b": "a"}, "x", {"a": 1}])
        read = plan.read_plan([bad])
        self.assertEqual(read.steps, {"ok": 2})
        self.assertEqual(read.conflicts, [{"a": "a", "b": "z", "reason": "r"}])
        self.assertEqual(plan.read_plan([{"id": "SPEC-plan", "labels": [plan.PLAN_LABEL], "metadata": "not json"}]).version, 0)
        self.assertEqual(plan.read_plan("nope").bead_id, None)

    def test_metadata_as_json_text_is_read(self):
        read = plan.read_plan([record(version=7, steps={"a": 2}, as_text=True)])
        self.assertEqual((read.version, read.steps), (7, {"a": 2}))
        nested = record(version=2)
        nested["metadata"] = json.dumps({plan.PLAN_KEY: json.dumps({"version": 2, "steps": {"a": 1}})})
        self.assertEqual(plan.read_plan([nested]).steps, {"a": 1})

    def test_the_oldest_record_wins_when_two_exist(self):
        beads = [record(version=9, identifier="SPEC-late", created="2026-12-05T00:00:00Z"), record(version=2, identifier="SPEC-early")]
        self.assertEqual(plan.read_plan(beads).bead_id, "SPEC-early")

    def test_recorded_conflicts_are_listed_with_their_reasons(self):
        beads = [task("a1", "a"), task("b1", "b"), record(conflicts=[{"a": "b", "b": "a", "reason": "both rewrite the router"}])]
        order = plan.order_section(beads, ["a", "b"], clean=lambda text: text.upper())
        self.assertEqual(order["conflicts"], [{"changes": ["a", "b"], "reason": "BOTH REWRITE THE ROUTER"}])


class ConflictTests(unittest.TestCase):
    def test_a_planner_records_a_conflict(self):
        bd = FakeBd()
        result = plan.add_conflict([], "b", "a", "both rewrite the router", bd.writes(), NOW)
        self.assertEqual(result, {"result": "added", "version": 1, "conflict": {"changes": ["a", "b"], "reason": "both rewrite the router"}})
        kind, doc = bd.calls[0]
        self.assertEqual(kind, "create", "the plan record is created on the first write")
        self.assertEqual(doc, {"version": 1, "steps": {}, "conflicts": [{"a": "a", "b": "b", "reason": "both rewrite the router"}],
                               "updated_at": "2026-12-11T12:00:00Z"})
        self.assertEqual(plan.check_conflict_writer("session", {"role": "planning"}), "planner")
        self.assertEqual(plan.check_conflict_writer("operator", None), "operator")

    def test_a_second_write_updates_the_record_and_bumps_the_version(self):
        bd = FakeBd()
        beads = [record(version=4, steps={"a": 1}, conflicts=[{"a": "a", "b": "b", "reason": "r"}])]
        result = plan.add_conflict(beads, "a", "c", "x", bd.writes(), NOW)
        self.assertEqual(result["version"], 5)
        kind, identifier, doc = bd.calls[0]
        self.assertEqual((kind, identifier, doc["steps"]), ("update", "SPEC-plan", {"a": 1}))
        self.assertEqual([(c["a"], c["b"]) for c in doc["conflicts"]], [("a", "b"), ("a", "c")])

    def test_the_same_pair_again_changes_nothing(self):
        bd = FakeBd()
        beads = [record(conflicts=[{"a": "a", "b": "b", "reason": "first"}])]
        result = plan.add_conflict(beads, "b", "a", "second", bd.writes(), NOW)
        self.assertEqual(result["result"], "unchanged")
        self.assertEqual(result["conflict"]["reason"], "first")
        self.assertEqual(bd.calls, [])

    def test_a_lead_a_specialist_and_the_orchestrator_cannot_record_a_conflict(self):
        for klass, rec in (("session", {"role": "lead"}), ("session", {"role": "specialist:backend-engineer"}),
                           ("orchestrator", {"role": "orchestrator"}), ("unknown", None), ("weird", None), ("session", None)):
            with self.assertRaises(plan.PlanRefused, msg=klass) as caught:
                plan.check_conflict_writer(klass, rec)
            self.assertEqual(caught.exception.code, "not_allowed")
            self.assertIn("class", caught.exception.document())

    def test_the_reason_is_cut_at_200_characters_and_stays_text(self):
        bd = FakeBd()
        long = "x" * 450
        result = plan.add_conflict([], "a", "b", long, bd.writes(), NOW)
        self.assertEqual(len(result["conflict"]["reason"]), 200)
        messy = plan.clean_reason("both\x07 touch\nthe  router <b>now</b>‮ mail someone@example.org")
        self.assertEqual(messy, "both touch the router <b>now</b> mail <address>")

    def test_a_reason_and_two_different_names_are_required(self):
        bd = FakeBd()
        for a, b, reason in (("a", "b", "  "), ("a", "b", None), ("a", "a", "r"), ("A", "b", "r"), ("a", "", "r"), (None, "b", "r")):
            with self.assertRaises(plan.PlanRefused, msg=(a, b, reason)) as caught:
                plan.add_conflict([], a, b, reason, bd.writes(), NOW)
            self.assertEqual(caught.exception.code, "usage")
        self.assertEqual(bd.calls, [])

    def test_remove_and_list(self):
        bd = FakeBd()
        beads = [record(version=2, conflicts=[{"a": "a", "b": "b", "reason": "r1"}, {"a": "a", "b": "c", "reason": "r2"}])]
        self.assertEqual(plan.list_conflicts(beads), {"version": 2, "conflicts": [
            {"changes": ["a", "b"], "reason": "r1"}, {"changes": ["a", "c"], "reason": "r2"}]})
        removed = plan.remove_conflict(beads, "b", "a", bd.writes(), NOW)
        self.assertEqual((removed["result"], removed["version"]), ("removed", 3))
        self.assertEqual(bd.calls[0][2]["conflicts"], [{"a": "a", "b": "c", "reason": "r2"}])
        again = plan.remove_conflict(beads, "x", "y", bd.writes(), NOW)
        self.assertEqual(again["result"], "unchanged")
        self.assertEqual(len(bd.calls), 1)
        self.assertEqual(plan.remove_conflict([], "a", "b", bd.writes(), NOW)["result"], "unchanged")
        self.assertEqual(plan.list_conflicts([]), {"version": 0, "conflicts": []})


if __name__ == "__main__":
    unittest.main()
