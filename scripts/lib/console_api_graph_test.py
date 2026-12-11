"""Tests for `nogg api graph` (TASK-CFG-004). Pure: every Bead is passed in."""
import importlib.util
import json
import random
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import console_api as api  # noqa: E402
import console_api_graph as view  # noqa: E402

spec = importlib.util.spec_from_file_location("console_api_test_helpers", LIB / "console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)

START = datetime(2026, 9, 1, tzinfo=timezone.utc)
SCHEMAS = LIB.parents[1] / "schemas/console-api/v1"
NODE_FIELDS = {"id", "kind", "cluster", "change", "task_id", "status", "type", "priority", "title",
               "created_at", "closed_at", "layer", "x", "y"}


def at(hours):
    return (START + timedelta(hours=hours)).isoformat().replace("+00:00", "Z")


def bead(identifier, hours=0, change="graph-map", task="TASK-GRA-001", status="open", deps=(), **extra):
    labels = [f"openspec:change:{change}", f"openspec:task:{task}"] if change else []
    item = {"id": identifier, "title": f"Title of {identifier}", "status": status, "priority": 2,
            "issue_type": "task", "created_at": at(hours), "updated_at": at(hours + 1), "labels": labels,
            "dependencies": [{"issue_id": identifier, "depends_on_id": target, "type": "blocks"} for target in deps]}
    if status == "closed":
        item["closed_at"] = at(hours + 2)
    item.update(extra)
    return item


def ticket(identifier, hours=0, **extra):
    return bead(identifier, hours, change=None, **extra)


def read(beads):
    src = view.GraphSources(beads=lambda: beads, redact=lambda s: s.replace("hunter2", "[redacted]"),
                            scrub_secrets=lambda s: s)
    return view.graph_data(src)


def nodes_by_id(data):
    return {node["id"]: node for node in data["nodes"]}


class PrivacyTests(unittest.TestCase):
    def test_no_person_leaves_the_api(self):
        person = bead("SPEC-p1", owner="owner-person@example.org", created_by="Some Person",
                      assignee="Other Person", description="written by owner-person@example.org",
                      notes="a note by Some Person", close_reason="closed by Other Person",
                      title="Mail owner-person@example.org about hunter2")
        data = read([person])
        text = json.dumps(data)
        for private in ("owner-person@example.org", "Some Person", "Other Person", "hunter2", "a note"):
            self.assertNotIn(private, text)
        node = data["nodes"][0]
        self.assertEqual(set(node), NODE_FIELDS)
        self.assertEqual(node["title"], "Mail <address> about [redacted]")

    def test_a_title_is_cut_to_120_characters_and_controls_are_dropped(self):
        node = read([bead("SPEC-t1", title="x\u0007" + "y" * 300)])["nodes"][0]
        self.assertEqual(node["title"], "x" + "y" * 119)

    def test_the_plan_record_is_not_a_node(self):
        plan = ticket("SPEC-plan", labels=["nogging:roadmap-plan"], issue_type="chore")
        data = read([plan, bead("SPEC-a1", deps=["SPEC-plan"])])
        self.assertEqual([node["id"] for node in data["nodes"]], ["SPEC-a1"])
        self.assertEqual(data["edges"], [])
        self.assertEqual(data["total"], 1)


class ShapeTests(unittest.TestCase):
    def test_kinds_and_clusters(self):
        data = read([
            bead("SPEC-a1", 1), bead("SPEC-a2", 2, status="closed"), bead("SPEC-a3", 3, status="in_progress"),
            bead("SPEC-b1", 0, change="other-change"),
            ticket("SPEC-t1", 5, labels=["nogg:change:graph-map"]),
            bead("SPEC-o1", 6, issue_type="bug", labels=["openspec:followup"]),
        ])
        nodes = nodes_by_id(data)
        self.assertEqual((nodes["SPEC-a1"]["kind"], nodes["SPEC-a1"]["cluster"]), ("execution", "change:graph-map"))
        self.assertEqual(nodes["SPEC-a1"]["task_id"], "TASK-GRA-001")
        self.assertEqual((nodes["SPEC-t1"]["kind"], nodes["SPEC-t1"]["cluster"], nodes["SPEC-t1"]["change"]),
                         ("ticket", "tickets", "graph-map"))
        self.assertEqual((nodes["SPEC-o1"]["kind"], nodes["SPEC-o1"]["cluster"]), ("other", "other:bug"))
        clusters = {cluster["id"]: cluster for cluster in data["clusters"]}
        graph_map = clusters["change:graph-map"]
        self.assertEqual(graph_map["total"], 3)
        self.assertEqual(graph_map["counts"], {"open": 1, "in_progress": 1, "blocked": 0, "deferred": 0, "closed": 1})
        self.assertEqual((graph_map["kind"], graph_map["label"], graph_map["change"]), ("change", "graph-map", "graph-map"))
        self.assertEqual((graph_map["first_created_at"], graph_map["last_created_at"]), (at(1), at(3)))
        self.assertEqual((clusters["tickets"]["kind"], clusters["tickets"]["label"]), ("tickets", "Tickets"))
        self.assertEqual((clusters["other:bug"]["label"], clusters["other:bug"]["change"]), ("Other · bug", None))
        # Reading order follows the first creation of each cluster.
        self.assertEqual([cluster["id"] for cluster in data["clusters"]],
                         ["change:other-change", "change:graph-map", "tickets", "other:bug"])
        xs = [cluster["x"] for cluster in data["clusters"]]
        self.assertEqual(xs, sorted(xs))

    def test_clusters_wrap_into_rows_in_reading_order(self):
        data = read([bead(f"SPEC-c{index}", index, change=f"change-{index:02d}") for index in range(8)])
        places = [(cluster["y"], cluster["x"]) for cluster in data["clusters"]]
        self.assertEqual(places, sorted(places))
        self.assertEqual(len({y for y, _ in places}), 2)
        self.assertGreaterEqual(data["layout"]["width"], max(x for _, x in places))
        self.assertGreaterEqual(data["layout"]["height"], max(y for y, _ in places))

    def test_edges_carry_their_type_and_run_from_what_is_waited_on(self):
        child = bead("SPEC-a2", 2, deps=["SPEC-a1", "SPEC-a1", "SPEC-gone"], parent="SPEC-e1")
        child["dependencies"].append({"issue_id": "SPEC-a2", "depends_on_id": "SPEC-d1", "type": "discovered-from"})
        child["dependencies"].append({"issue_id": "SPEC-a2", "depends_on_id": "SPEC-d1", "type": "<b>bad</b>"})
        data = read([bead("SPEC-a1", 1), child, ticket("SPEC-e1", issue_type="epic"), ticket("SPEC-d1")])
        self.assertEqual(data["edges"], [
            {"from": "SPEC-a1", "to": "SPEC-a2", "type": "blocks"},
            {"from": "SPEC-d1", "to": "SPEC-a2", "type": "discovered-from"},
            {"from": "SPEC-e1", "to": "SPEC-a2", "type": "parent-child"},
        ])

    def test_the_answer_satisfies_its_schema(self):
        schema = json.loads((SCHEMAS / "graph.schema.json").read_text())
        data = read([bead("SPEC-a1", 1), bead("SPEC-a2", 2, deps=["SPEC-a1"], status="closed"), ticket("SPEC-t1")])
        doc = api.envelope(data, now=lambda: START)
        self.assertTrue(helpers.validate_subset(doc, schema, schema))

    def test_an_answer_that_is_not_a_list_is_unavailable(self):
        with self.assertRaises(view.tk.BeadsUnavailable):
            read({"error": "no database"})


class LayoutTests(unittest.TestCase):
    def test_a_dependency_comes_after_what_it_waits_on(self):
        data = read([bead("SPEC-b", 0, deps=["SPEC-a"]), bead("SPEC-a", 1)])
        nodes = nodes_by_id(data)
        self.assertGreater(nodes["SPEC-b"]["layer"], nodes["SPEC-a"]["layer"])
        self.assertGreater(nodes["SPEC-b"]["x"], nodes["SPEC-a"]["x"])

    def test_a_bead_sits_one_layer_after_the_deepest_it_waits_on(self):
        data = read([bead("SPEC-a", 0), bead("SPEC-b", 1, deps=["SPEC-a"]), bead("SPEC-c", 2, deps=["SPEC-a", "SPEC-b"]),
                     bead("SPEC-x", 3, change="elsewhere", deps=["SPEC-c"]), bead("SPEC-y", 4, deps=["SPEC-x"])])
        nodes = nodes_by_id(data)
        self.assertEqual([nodes[i]["layer"] for i in ("SPEC-a", "SPEC-b", "SPEC-c")], [0, 1, 2])
        # Only edges inside a cluster make layers: SPEC-y waits on a Bead of another change.
        self.assertEqual((nodes["SPEC-x"]["layer"], nodes["SPEC-y"]["layer"]), (0, 0))

    def test_the_layout_is_deterministic(self):
        beads = [bead(f"SPEC-n{index:02d}", index % 7, change=f"change-{index % 3}",
                      deps=[f"SPEC-n{index // 2:02d}", f"SPEC-n{index // 3:02d}"] if index else [],
                      status="closed" if index % 4 == 0 else "open") for index in range(40)]
        first = read(json.loads(json.dumps(beads)))
        shuffled = json.loads(json.dumps(beads))
        random.Random(7).shuffle(shuffled)
        self.assertEqual(read(shuffled), first)
        self.assertEqual(read(beads), first)

    def test_two_sweeps_untangle_a_crossing(self):
        # By creation SPEC-c comes before SPEC-d, so without the sweeps a→d and b→c would cross.
        data = read([bead("SPEC-a", 0), bead("SPEC-b", 1), bead("SPEC-c", 2, deps=["SPEC-b"]),
                     bead("SPEC-d", 3, deps=["SPEC-a"])])
        nodes = nodes_by_id(data)
        self.assertLess(nodes["SPEC-a"]["y"], nodes["SPEC-b"]["y"])
        self.assertLess(nodes["SPEC-d"]["y"], nodes["SPEC-c"]["y"])

    def test_a_long_layer_wraps_into_columns_before_the_next_layer(self):
        beads = [bead(f"SPEC-w{index:02d}", index) for index in range(view.LAYER_ROWS + 5)]
        beads.append(bead("SPEC-z", 99, deps=["SPEC-w00"]))
        data = read(beads)
        nodes = nodes_by_id(data)
        first_layer = [node for node in data["nodes"] if node["layer"] == 0]
        self.assertEqual(len({node["x"] for node in first_layer}), 2)
        self.assertGreater(nodes["SPEC-z"]["x"], max(node["x"] for node in first_layer))
        cluster = data["clusters"][0]
        self.assertTrue(all(0 < node["x"] < cluster["width"] and 0 < node["y"] < cluster["height"]
                            for node in data["nodes"]))

    def test_a_cycle_does_not_stop_the_layout(self):
        data = read([bead("SPEC-a", 0, deps=["SPEC-b"]), bead("SPEC-b", 1, deps=["SPEC-a"]), bead("SPEC-c", 2)])
        self.assertEqual(len(data["nodes"]), 3)
        self.assertTrue(all(isinstance(node["x"], int) for node in data["nodes"]))


class BoundTests(unittest.TestCase):
    def test_a_large_graph_is_cut(self):
        beads = [bead(f"SPEC-{index:05d}", index, change=f"change-{index % 30}",
                      status="open" if index % 6 == 0 else "closed") for index in range(6000)]
        data = read(beads)
        self.assertEqual((len(data["nodes"]), data["total"], data["truncated"]), (5000, 6000, True))
        kept = {node["id"] for node in data["nodes"]}
        self.assertTrue(all(item["id"] in kept for item in beads if item["status"] == "open"))
        # After the open ones, the newest closed Beads are kept.
        dropped = [item for item in beads if item["id"] not in kept]
        newest_dropped = max(item["created_at"] for item in dropped)
        oldest_kept_closed = min(node["created_at"] for node in data["nodes"] if node["status"] == "closed")
        self.assertLess(newest_dropped, oldest_kept_closed)

    def test_a_small_graph_is_whole(self):
        data = read([bead("SPEC-a1")])
        self.assertEqual((data["total"], data["truncated"]), (1, False))


if __name__ == "__main__":
    unittest.main()
