"""Tests for the execution queue (TASK-NCW-026, small). Pure: the facts of a read are built by hand."""
import json
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import console_queue as cq  # noqa: E402
import console_roadmap_plan as plans  # noqa: E402

NOW = datetime(2026, 12, 12, 12, tzinfo=timezone.utc)


def task(identifier, change, status="open", waits=()):
    return {"id": identifier, "status": status, "labels": [f"openspec:change:{change}", f"openspec:task:TASK-{identifier}"],
            "dependencies": [{"type": "blocks", "depends_on_id": other} for other in waits]}


def record(roadmap=None, queue=None):
    meta = {}
    if roadmap is not None:
        meta[plans.PLAN_KEY] = roadmap
    if queue is not None:
        meta[cq.QUEUE_KEY] = json.dumps(queue)   # bd may print a value as a JSON string
    return {"id": "SPEC-plan", "status": "deferred", "labels": [plans.PLAN_LABEL], "created_at": "2026-12-01T00:00:00Z",
            "metadata": meta}


def facts(beads, changes, *, released=None, owners=None, ready=None, on_develop=lambda name: True,
          plan_commit=lambda name: None, live=0, max_leads=5):
    released = {"alpha": {}, "beta": {}, "gamma": {}} if released is None else released
    members = {c: [b["id"] for b in beads if f"openspec:change:{c}" in b.get("labels", ()) and b["status"] != "closed"]
               for c in changes}
    return cq.QueueFacts(
        beads=beads, open_changes=changes, members=members, owners=owners or {},
        ready={c: ids for c, ids in members.items()} if ready is None else ready,
        releases={c: cq.Release(ticket=f"SPEC-t{c}", at=r.get("at", "2026-12-10T00:00:00Z"), plan_commit=r.get("commit"),
                                status=r.get("status", "open"), priority=r.get("priority", 2))
                  for c, r in released.items() if c in changes},
        plan_commit=plan_commit, on_develop=on_develop, live_leads=live, max_leads=max_leads)


def adopted(steps, roadmap_version=0, order=(), version=1):
    return {"version": version, "adopted": {"roadmap_version": roadmap_version, "steps": steps, "at": "2026-12-11T00:00:00Z"},
            "order": list(order)}


def items(section, group):
    return [i["change"] for i in next(g for g in section["groups"] if g["group"] == group)["items"]]


class Recorder:
    def __init__(self):
        self.created, self.updated = [], []

    def writes(self):
        return cq.QueueWrites(create=lambda doc: self.created.append(doc) or "SPEC-plan",
                              update=lambda identifier, doc: self.updated.append((identifier, doc)))


THREE = [task("a1", "alpha"), task("b1", "beta"), task("g1", "gamma")]
NAMES = ["alpha", "beta", "gamma"]


class ReadTests(unittest.TestCase):
    def test_nothing_is_eligible_until_a_revision_is_adopted(self):
        section = cq.queue_section(facts(THREE, NAMES))
        self.assertEqual(items(section, "waiting"), NAMES)
        self.assertIsNone(section["next"])
        self.assertIsNone(section["revision"]["adopted"])
        self.assertEqual({d["change"] for d in section["revision"]["diff"]}, set(NAMES))
        self.assertIn("adopt a roadmap revision", section["explanation"])

    def test_stable_sorting_by_step_position_priority_release_and_name(self):
        beads = [*THREE, record(queue=adopted({"alpha": 2, "beta": 1, "gamma": 1}))]
        released = {"alpha": {"priority": 0}, "beta": {"priority": 2, "at": "2026-12-09T00:00:00Z"}, "gamma": {"priority": 2}}
        section = cq.queue_section(facts(beads, NAMES, released=released))
        # step first (alpha's P0 does not jump step 1), then the older release among equal priorities
        self.assertEqual(items(section, "eligible"), ["beta", "gamma", "alpha"])
        self.assertEqual(section["next"], "beta")
        released["gamma"]["priority"] = 1
        self.assertEqual(items(cq.queue_section(facts(beads, NAMES, released=released)), "eligible"), ["gamma", "beta", "alpha"])

    def test_ties_fall_back_to_the_name_and_an_explicit_position_wins(self):
        beads = [*THREE, record(queue=adopted({"alpha": 1, "beta": 1, "gamma": 1}))]
        self.assertEqual(items(cq.queue_section(facts(beads, NAMES)), "eligible"), NAMES)
        beads[-1] = record(queue=adopted({"alpha": 1, "beta": 1, "gamma": 1}, order=["gamma"]))
        section = cq.queue_section(facts(beads, NAMES))
        self.assertEqual(items(section, "eligible"), ["gamma", "alpha", "beta"])
        self.assertEqual(section["groups"][1]["items"][0]["position"], 1)

    def test_a_high_priority_item_on_unfinished_work_names_the_dependency_and_the_next_peer(self):
        beads = [task("a1", "alpha", waits=["g1"]), task("b1", "beta"), task("g1", "gamma", status="in_progress"),
                 record(queue=adopted({"alpha": 1, "beta": 1, "gamma": 1}))]
        released = {"alpha": {"priority": 0}, "beta": {"priority": 3}, "gamma": {}}
        section = cq.queue_section(facts(beads, NAMES, released=released, owners={"g1": "lead-g"},
                                         ready={"alpha": [], "beta": ["b1"], "gamma": []}))
        self.assertEqual(items(section, "running"), ["gamma"])
        self.assertEqual(section["next"], "beta")
        waiting = section["groups"][2]["items"][0]
        self.assertEqual((waiting["change"], waiting["why"]["code"], waiting["why"]["depends_on"]), ("alpha", "dependency", "gamma"))
        self.assertIn("a1 (TASK-a1) waits on g1 (TASK-g1)", waiting["why"]["reason"])
        self.assertEqual(section["explanation"],
                         "Next: beta (step 1), because alpha comes earlier but waits on gamma: a1 (TASK-a1) waits on g1 (TASK-g1).")

    def test_a_recorded_conflict_with_running_work_waits_and_an_unrelated_one_does_not(self):
        roadmap = {"version": 3, "steps": {}, "conflicts": [{"a": "alpha", "b": "gamma", "reason": "same files"}]}
        beads = [*THREE, record(roadmap=roadmap, queue=adopted({"alpha": 1, "beta": 1, "gamma": 1}, roadmap_version=3))]
        quiet = cq.queue_section(facts(beads, NAMES))
        self.assertEqual(items(quiet, "eligible"), NAMES)
        busy = cq.queue_section(facts(beads, NAMES, owners={"g1": "lead-g"}))
        alpha = busy["groups"][2]["items"][0]
        self.assertEqual((alpha["change"], alpha["why"]["code"]), ("alpha", "conflict"))
        self.assertIn("same files", alpha["why"]["reason"])

    def test_every_predicate_has_its_group_and_next_action(self):
        beads = [task("a1", "alpha"), task("b1", "beta"), task("g1", "gamma"), task("d1", "delta"), task("e1", "epsilon"),
                 record(queue=adopted({"alpha": 1, "beta": 1, "gamma": 1, "delta": 1}))]
        names = ["alpha", "beta", "delta", "epsilon", "gamma"]
        released = {"alpha": {"commit": "aaaaaaa"}, "beta": {"status": "deferred"}, "delta": {}, "epsilon": {}}
        section = cq.queue_section(facts(beads, names, released=released, plan_commit=lambda name: "bbbbbbbbbb",
                                         on_develop=lambda name: name != "delta"))
        codes = {i["change"]: i["why"]["code"] for g in section["groups"] for i in g["items"]}
        self.assertEqual(codes, {"alpha": "stale_release", "beta": "held", "gamma": "unreleased",
                                 "delta": "not_on_develop", "epsilon": "not_adopted"})
        self.assertEqual(items(section, "unreleased"), ["alpha", "gamma"])
        self.assertTrue(section["explanation"].startswith("Nothing can start now: "))

    def test_a_full_capacity_is_a_launch_constraint_not_a_reorder(self):
        beads = [*THREE, record(queue=adopted({"alpha": 1, "beta": 1, "gamma": 1}))]
        section = cq.queue_section(facts(beads, NAMES, live=5, max_leads=5))
        self.assertEqual(section["next"], "alpha")
        self.assertIn("one of 5 Lead slots is free", section["explanation"])

    def test_the_board_rank_and_the_roadmap_record_do_not_change_the_queue_order(self):
        beads = [*THREE, record(roadmap={"version": 4, "steps": {"gamma": 1, "alpha": 2, "beta": 2}, "conflicts": []},
                                queue=adopted({"alpha": 1, "beta": 1, "gamma": 1}, roadmap_version=2))]
        for bead in beads[:3]:
            bead["metadata"] = {"nogg_rank": {"alpha": 30, "beta": 20, "gamma": 10}[bead["labels"][0].split(":")[-1]]}
        section = cq.queue_section(facts(beads, NAMES))
        self.assertEqual(items(section, "eligible"), NAMES)
        revision = section["revision"]
        self.assertFalse(revision["current"])
        self.assertEqual(revision["roadmap_version"], 4)
        self.assertEqual(revision["diff"], [{"change": "alpha", "adopted": 1, "proposed": 2},
                                            {"change": "beta", "adopted": 1, "proposed": 2}])

    def test_a_change_added_after_adoption_waits_for_the_next_revision(self):
        beads = [*THREE, record(queue=adopted({"alpha": 1, "beta": 1}))]
        section = cq.queue_section(facts(beads, NAMES))
        self.assertEqual(items(section, "eligible"), ["alpha", "beta"])
        self.assertEqual(section["groups"][2]["items"][0]["why"]["code"], "not_adopted")

    def test_a_malformed_queue_value_is_read_as_nothing_recorded(self):
        beads = [*THREE, record(queue={"version": "x", "adopted": {"steps": []}, "order": [1, "Bad", "alpha", "alpha"]})]
        queue = cq.read_queue(beads)
        self.assertEqual((queue.version, queue.adopted, queue.order), (0, None, ["alpha"]))


class WriteTests(unittest.TestCase):
    def test_adopt_snapshots_the_displayed_steps_and_creates_the_record(self):
        rec = Recorder()
        beads = [task("a1", "alpha"), task("b1", "beta", waits=["a1"])]
        result = cq.write_queue(facts(beads, ["alpha", "beta"]), {"op": "adopt", "version": 0, "roadmap_version": 0},
                                rec.writes(), NOW)
        self.assertEqual(result, {"result": "adopted", "version": 1, "roadmap_version": 0, "changed": 2})
        doc = rec.created[0]
        self.assertEqual(doc["adopted"]["steps"], {"alpha": 1, "beta": 2})
        self.assertNotIn("nogg_rank", json.dumps(doc))

    def test_adopt_refuses_a_stale_queue_a_changed_roadmap_and_a_current_revision(self):
        beads = [*THREE, record(roadmap={"version": 2, "steps": {}, "conflicts": []},
                                queue=adopted({"alpha": 1, "beta": 1, "gamma": 1}, roadmap_version=2))]
        for fields, code in (({"op": "adopt", "version": 0, "roadmap_version": 2}, "queue_changed"),
                             ({"op": "adopt", "version": 1, "roadmap_version": 1}, "plan_changed"),
                             ({"op": "adopt", "version": 1, "roadmap_version": 2}, "unchanged")):
            rec = Recorder()
            with self.assertRaises(plans.PlanRefused) as caught:
                cq.write_queue(facts(beads, NAMES), fields, rec.writes(), NOW)
            self.assertEqual(caught.exception.code, code)
            self.assertEqual((rec.created, rec.updated), ([], []))

    def test_move_orders_eligible_peers_and_bumps_the_version(self):
        rec = Recorder()
        beads = [*THREE, record(queue=adopted({"alpha": 1, "beta": 1, "gamma": 1}))]
        result = cq.write_queue(facts(beads, NAMES), {"op": "move", "change": "gamma", "position": "before",
                                                      "other": "beta", "version": 1}, rec.writes(), NOW)
        self.assertEqual(result["peers"], ["alpha", "gamma", "beta"])
        identifier, doc = rec.updated[0]
        self.assertEqual((identifier, doc["version"], doc["order"]), ("SPEC-plan", 2, ["alpha", "gamma", "beta"]))
        beads[-1] = record(queue=doc)
        self.assertEqual(items(cq.queue_section(facts(beads, NAMES)), "eligible"), ["alpha", "gamma", "beta"])
        top = cq.write_queue(facts(beads, NAMES), {"op": "move", "change": "beta", "position": "top", "version": 2},
                             rec.writes(), NOW)
        self.assertEqual(top["peers"], ["beta", "alpha", "gamma"])

    def test_move_never_bypasses_a_dependency_a_step_or_a_stale_read(self):
        beads = [task("a1", "alpha", waits=["g1"]), task("b1", "beta"), task("g1", "gamma"),
                 record(queue=adopted({"alpha": 2, "beta": 1, "gamma": 1}))]
        cases = (({"op": "move", "change": "alpha", "position": "top", "version": 1}, "not_eligible"),
                 ({"op": "move", "change": "beta", "position": "before", "other": "alpha", "version": 1}, "not_eligible"),
                 ({"op": "move", "change": "beta", "position": "after", "other": "gamma", "version": 0}, "queue_changed"),
                 ({"op": "move", "change": "beta", "position": "before", "other": "gamma", "version": 1}, "unchanged"),
                 ({"op": "move", "change": "beta", "position": "top"}, "usage"),
                 ({"op": "move", "change": "beta", "position": "top", "other": "gamma", "version": 1}, "usage"),
                 ({"op": "drop", "version": 1}, "usage"))
        for fields, code in cases:
            rec = Recorder()
            with self.assertRaises(plans.PlanRefused, msg=fields) as caught:
                cq.write_queue(facts(beads, NAMES), fields, rec.writes(), NOW)
            self.assertEqual(caught.exception.code, code, fields)
            self.assertEqual(rec.updated, [])
        with self.assertRaises(plans.PlanRefused) as caught:
            cq.write_queue(facts(beads, NAMES), cases[0][0], Recorder().writes(), NOW)
        self.assertIn("waits on gamma", caught.exception.message)

    def test_move_across_adopted_steps_is_refused(self):
        beads = [*THREE, record(queue=adopted({"alpha": 1, "beta": 2, "gamma": 1}))]
        with self.assertRaises(plans.PlanRefused) as caught:
            cq.write_queue(facts(beads, NAMES), {"op": "move", "change": "beta", "position": "before", "other": "alpha",
                                                 "version": 1}, Recorder().writes(), NOW)
        self.assertEqual(caught.exception.code, "different_step")


if __name__ == "__main__":
    unittest.main()
