"""Small tests of the reviewed release scope (TASK-NCW-022): scope, changed SHA, capacity, access."""
import unittest

import console_ticket as ct
import release_scope as rs
from console_ticket_test import LINKED, NOW, ReleaseRecorder, lead, member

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


def scoped(tasks, *, beads=4, bead=None, cap=3, access="default", ready=None, closed=(), **extra):
    """Facts of a ticket whose plan maps TASK-BF-001..004, 002 needing 001; the owner confirmed `tasks`."""
    members = [member(n, "closed" if n in closed else "open") for n in range(1, beads + 1)]
    base = {"ticket": "SPEC-ab12", "bead": LINKED if bead is None else bead,
            "plan_commit": lambda change: PLAN,
            "worker_base": lambda change, commit: {"status": "integrated", "included": True, "plan_commit": commit,
                                                    "dependencies": [["TASK-BF-002", "TASK-BF-001"]] if beads > 1 else []},
            "change_beads": lambda change: members,
            "all_beads": lambda: members,
            "ready": ({m["id"] for m in members if m["status"] != "closed" and m["id"] != "SPEC-e002"}
                      if ready is None else set(ready)),
            "mapped_tasks": lambda change: {f"TASK-BF-{n:03d}" for n in range(1, beads + 1)},
            "console_config": {"max_leads": cap, "lead_access": access}, "now": NOW, "via": "grant",
            "confirmed": PLAN, "scope": None if tasks is None else {"tasks": tasks, "access": "default", "max_leads": 3}}
    # The dependency edge must be wired for the release to pass its base check.
    if beads > 1:
        members[1]["dependencies"] = [{"type": "blocks", "depends_on_id": "SPEC-e001"}]
    base.update(extra)
    return ct.ReleaseFacts(**base)


class ScopedReleaseTests(unittest.TestCase):
    def refused(self, code, read):
        rec = ReleaseRecorder()
        with self.assertRaises(ct.Refused) as caught:
            ct.release_ticket(read, rec.effects())
        self.assertEqual(caught.exception.code, code)
        self.assertEqual(rec.calls, [], "a refused scope records and starts nothing")
        return caught.exception

    def test_a_bounded_release_starts_only_its_tasks_and_records_the_scope(self):
        rec = ReleaseRecorder()
        data = ct.release_ticket(lambda: scoped(["TASK-BF-001", "TASK-BF-003"]), rec.effects())
        self.assertEqual([entry["bead"] for entry in data["launched"]], ["SPEC-e001", "SPEC-e003"])
        self.assertEqual({s["bead"]: s["reason"] for s in data["skipped"]}, {"SPEC-e004": "outside_scope"})
        record = rec.of("record")[0][1]
        self.assertEqual(record["scope"]["tasks"], ["TASK-BF-001", "TASK-BF-003"])
        self.assertEqual(record["scope"]["plan_commit"], PLAN)
        self.assertEqual(data["scope"], record["scope"])
        self.assertIn("for tasks TASK-BF-001, TASK-BF-003", rec.of("note")[0][1])

    def test_a_non_task_bead_never_enters_a_scope(self):
        follow_up = {"id": "SPEC-f001", "status": "open", "labels": ["openspec:change:board-filters"]}
        members = [member(1), follow_up]
        data = ct.release_ticket(lambda: scoped(["TASK-BF-001"], beads=1, change_beads=lambda change: members,
                                                ready={"SPEC-e001", "SPEC-f001"}), ReleaseRecorder().effects())
        self.assertEqual([entry["bead"] for entry in data["launched"]], ["SPEC-e001"])
        self.assertEqual({s["bead"]: s["reason"] for s in data["skipped"]}, {"SPEC-f001": "not_mapped"})

    def test_a_changed_access_profile_or_cap_refuses_with_a_diff(self):
        error = self.refused("scope_changed", lambda: scoped(["TASK-BF-001"], access="full-access"))
        self.assertEqual(error.extra["diff"], [{"field": "access", "confirmed": "default", "current": "full-access"}])
        error = self.refused("scope_changed", lambda: scoped(["TASK-BF-001"], cap=5))
        self.assertEqual(error.extra["diff"], [{"field": "max_leads", "confirmed": 3, "current": 5}])

    def test_an_ineligible_partial_plan_is_refused(self):
        error = self.refused("scope_incomplete", lambda: scoped(["TASK-BF-002"]))
        self.assertEqual(error.extra["missing"], [["TASK-BF-002", "TASK-BF-001"]])

    def test_the_cap_still_bounds_a_scope(self):
        running = [lead("lead-other", "SPEC-x999"), lead("lead-two", "SPEC-x998")]
        data = ct.release_ticket(lambda: scoped(["TASK-BF-001", "TASK-BF-003", "TASK-BF-004"], records=running),
                                 ReleaseRecorder().effects())
        self.assertEqual([entry["bead"] for entry in data["launched"]], ["SPEC-e001"])
        self.assertEqual([(s["bead"], s["reason"]) for s in data["skipped"]],
                         [("SPEC-e003", "no_room"), ("SPEC-e004", "no_room")])

    def test_a_plan_that_changes_during_the_release_starts_no_further_lead(self):
        answers = iter([PLAN, PLAN, NEWER])
        rec = ReleaseRecorder()
        data = ct.release_ticket(lambda: scoped(["TASK-BF-001", "TASK-BF-003", "TASK-BF-004"],
                                                plan_commit=lambda change: next(answers, NEWER)), rec.effects())
        self.assertEqual([entry["bead"] for entry in data["launched"]], ["SPEC-e001"])
        self.assertEqual([(s["bead"], s["reason"]) for s in data["skipped"]],
                         [("SPEC-e003", "plan_changed"), ("SPEC-e004", "plan_changed")])

    def test_a_recorded_scope_bounds_a_manual_release_and_is_rechecked(self):
        scope = rs.scope_document("board-filters", PLAN, ["TASK-BF-001"], "default", 3)
        earlier = {**LINKED, "metadata": {"nogg_release": {"at": "2026-12-10T08:00:00Z", "plan_commit": PLAN,
                                                           "by": "console", "scope": scope}}}
        rec = ReleaseRecorder()
        data = ct.release_ticket(lambda: scoped(None, bead=earlier, via="operator", confirmed=None), rec.effects())
        self.assertEqual([entry["bead"] for entry in data["launched"]], ["SPEC-e001"])
        self.assertEqual(rec.of("record"), [], "the same scope is not recorded twice")
        self.assertFalse(data["release"]["recorded"])
        # The plan moved on: the recorded scope is stale and nothing starts on it.
        error = self.refused("scope_changed", lambda: scoped(None, bead=earlier, via="operator", confirmed=None,
                                                             plan_commit=lambda change: NEWER))
        self.assertEqual(error.extra["diff"], [{"field": "plan_commit", "confirmed": PLAN, "current": NEWER}])
        # A wider scope confirmed later is recorded as a changed scope.
        rec = ReleaseRecorder()
        ct.release_ticket(lambda: scoped(["TASK-BF-001", "TASK-BF-003"], bead=earlier), rec.effects())
        self.assertIn("released again for a changed scope", rec.of("note")[0][1])

    def test_an_unverifiable_recorded_scope_never_widens_to_the_whole_plan(self):
        scope = rs.scope_document("board-filters", PLAN, ["TASK-BF-001"], "default", 3)
        for broken in ({**scope, "tasks": ["TASK-BF-001", "TASK-BF-003", "TASK-BF-004"]}, {**scope, "version": 2},
                       "TASK-BF-001"):
            earlier = {**LINKED, "metadata": {"nogg_release": {"at": "2026-12-10T08:00:00Z", "plan_commit": PLAN,
                                                               "by": "console", "scope": broken}}}
            error = self.refused("scope_invalid", lambda earlier=earlier: scoped(None, bead=earlier, via="operator",
                                                                                 confirmed=None))
            self.assertIn("cannot be verified", error.message)
            # A newly confirmed scope replaces it and is recorded.
            rec = ReleaseRecorder()
            data = ct.release_ticket(lambda earlier=earlier: scoped(["TASK-BF-001"], bead=earlier), rec.effects())
            self.assertEqual([entry["bead"] for entry in data["launched"]], ["SPEC-e001"])
            self.assertEqual(rec.of("record")[0][1]["scope"]["digest"], scope["digest"])

    def test_a_manual_release_without_a_scope_keeps_the_whole_plan(self):
        data = ct.release_ticket(lambda: scoped(None, via="operator", confirmed=None), ReleaseRecorder().effects())
        self.assertEqual([entry["bead"] for entry in data["launched"]], ["SPEC-e001", "SPEC-e003", "SPEC-e004"])
        self.assertIsNone(data["scope"])


if __name__ == "__main__":
    unittest.main()
