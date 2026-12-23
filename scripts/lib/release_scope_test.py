"""Small tests of the reviewed release scope (TASK-NCW-022): scope, changed SHA, capacity, access."""
import unittest

import release_scope as rs

PLAN = "a" * 40
NEWER = "b" * 40
TASKS = {"TASK-BF-001", "TASK-BF-002", "TASK-BF-003"}
EDGES = {("TASK-BF-002", "TASK-BF-001"), ("TASK-BF-003", "TASK-BF-001")}


def check(confirmed, **extra):
    facts = {"change": "board-filters", "plan_commit": PLAN, "mapped": TASKS, "closed": set(), "edges": EDGES,
             "access": "default", "max_leads": 3}
    facts.update(extra)
    return rs.check_scope(confirmed, **facts)


class ScopeTests(unittest.TestCase):
    def refused(self, code, call):
        with self.assertRaises(rs.ScopeError) as caught:
            call()
        self.assertEqual(caught.exception.code, code)
        return caught.exception

    def test_a_confirmed_scope_becomes_a_versioned_document(self):
        doc = check({"tasks": ["TASK-BF-002", "TASK-BF-001"], "access": "default", "max_leads": 3})
        self.assertEqual(doc["version"], 1)
        self.assertEqual(doc["tasks"], ["TASK-BF-001", "TASK-BF-002"])
        self.assertEqual(doc["plan_commit"], PLAN)
        self.assertRegex(doc["digest"], r"^[0-9a-f]{64}$")
        self.assertEqual(rs.stored_scope(doc), doc, "a recorded scope reads back")
        # The digest binds every field: another task set is another scope.
        other = check({"tasks": ["TASK-BF-001"], "access": "default", "max_leads": 3})
        self.assertNotEqual(other["digest"], doc["digest"])

    def test_a_tampered_or_newer_record_is_not_trusted(self):
        doc = check({"tasks": ["TASK-BF-001"], "access": "default", "max_leads": 3})
        self.assertIsNone(rs.stored_scope({**doc, "tasks": ["TASK-BF-001", "TASK-BF-003"]}))
        self.assertIsNone(rs.stored_scope({**doc, "version": 2}))
        self.assertIsNone(rs.stored_scope({**doc, "access": "root"}))
        self.assertIsNone(rs.stored_scope("TASK-BF-001"))

    def test_malformed_scopes_are_refused(self):
        for tasks in ([], "", ["BF-1"], ["TASK-BF-001", "TASK-BF-001"], [1], None, ["TASK-BF-1;rm"]):
            self.refused("scope_invalid", lambda tasks=tasks: check({"tasks": tasks, "access": "default", "max_leads": 3}))
        self.refused("scope_invalid", lambda: check({"tasks": ["TASK-BF-001"], "access": "root", "max_leads": 3}))
        for cap in (0, 6, True, "x", None):
            self.refused("scope_invalid", lambda cap=cap: check({"tasks": ["TASK-BF-001"], "access": "default",
                                                                 "max_leads": cap}))
        self.assertEqual(rs.parse_tasks("TASK-BF-002, TASK-BF-001"), ["TASK-BF-001", "TASK-BF-002"])

    def test_a_changed_access_profile_or_cap_is_a_diff(self):
        error = self.refused("scope_changed", lambda: check(
            {"tasks": ["TASK-BF-001"], "access": "default", "max_leads": 3}, access="full-access", max_leads=2))
        self.assertEqual(error.extra["diff"], [
            {"field": "access", "confirmed": "default", "current": "full-access"},
            {"field": "max_leads", "confirmed": 3, "current": 2}])
        self.assertIn("Lead access confirmed default, now full-access; Lead cap confirmed 3, now 2", error.message)

    def test_a_task_no_longer_in_the_plan_is_a_diff(self):
        error = self.refused("scope_changed", lambda: check(
            {"tasks": ["TASK-BF-001", "TASK-BF-009"], "access": "default", "max_leads": 3}))
        self.assertEqual(error.extra["diff"], [{"field": "tasks", "removed": ["TASK-BF-009"]}])

    def test_a_partial_plan_without_its_prerequisite_is_ineligible(self):
        error = self.refused("scope_incomplete", lambda: check(
            {"tasks": ["TASK-BF-002"], "access": "default", "max_leads": 3}))
        self.assertEqual(error.extra["missing"], [["TASK-BF-002", "TASK-BF-001"]])
        self.assertIn("TASK-BF-002 needs TASK-BF-001", error.message)
        # A closed prerequisite is done, so the same partial scope is eligible.
        doc = check({"tasks": ["TASK-BF-002"], "access": "default", "max_leads": 3}, closed={"TASK-BF-001"})
        self.assertEqual(doc["tasks"], ["TASK-BF-002"])

    def test_a_recorded_scope_is_rechecked_against_a_changed_sha(self):
        doc = check({"tasks": ["TASK-BF-001"], "access": "default", "max_leads": 3})
        facts = {"mapped": TASKS, "closed": set(), "edges": EDGES, "access": "default", "max_leads": 3}
        self.assertEqual(rs.recheck(doc, plan_commit=PLAN, **facts), doc)
        error = self.refused("scope_changed", lambda: rs.recheck(doc, plan_commit=NEWER, **facts))
        self.assertEqual(error.extra["diff"], [{"field": "plan_commit", "confirmed": PLAN, "current": NEWER}])
        self.assertIn("plan commit confirmed aaaaaaaaaaaa, now bbbbbbbbbbbb", error.message)
        error = self.refused("scope_changed", lambda: rs.recheck(doc, plan_commit=PLAN, **{**facts, "max_leads": 5}))
        self.assertEqual(error.extra["diff"][0]["field"], "max_leads")

    def test_parallel_groups_follow_open_prerequisites(self):
        self.assertEqual(rs.parallel_groups(TASKS, EDGES, set()),
                         [["TASK-BF-001"], ["TASK-BF-002", "TASK-BF-003"]])
        self.assertEqual(rs.parallel_groups(TASKS, EDGES, {"TASK-BF-001"}), [["TASK-BF-002", "TASK-BF-003"]])
        cycle = {("TASK-BF-001", "TASK-BF-002"), ("TASK-BF-002", "TASK-BF-001")}
        self.assertEqual(rs.parallel_groups(TASKS, cycle, set()),
                         [["TASK-BF-003"], ["TASK-BF-001", "TASK-BF-002"]])


if __name__ == "__main__":
    unittest.main()
