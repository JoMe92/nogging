"""Tests for `nogg api health` (TASK-CKP-002). Small: pure sections on fixtures, an injected clock,
and the local readers run on files in a temporary directory (real `flock` for the test slots)."""
import json
import os
import shutil
import sys
import tempfile
import unittest
import importlib.util
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import console_api_health as health  # noqa: E402
import session_pause  # noqa: E402
import testing_nightly  # noqa: E402
import testing_slots  # noqa: E402

spec = importlib.util.spec_from_file_location("console_api_test_helpers", LIB / "console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)

NOW = datetime(2026, 12, 11, 12, tzinfo=timezone.utc)
SCHEMAS = LIB.parents[1] / "schemas/console-api/v1"


def iso(moment):
    return moment.isoformat().replace("+00:00", "Z")


def session(name, state, role="lead"):
    return {"name": name, "role": role, "state": state, "status": "working" if state == "running" else "idle"}


def clean(text, limit):
    return " ".join(str(text).split())[:limit] or None


class Facts:
    """Every reader of one read, each answering from a field the test can change or break."""

    def __init__(self):
        self.load = (0.5, 0.4, 0.3)
        self.cores = 4
        self.memory = {"total": 8_000_000, "available": 2_000_000}
        self.slots = {"count": 2, "held": [], "waiting": 0}
        self.nightly = None
        self.loops = []
        self.pause = {"paused": False}
        self.sessions = {"groups": {"orchestrator": [session("orch", "idle", "orchestrator")], "planning": [],
                                    "execution": [session("a", "running"), session("b", "idle")], "loop": []}}
        self.sync = {"ahead": 0, "behind": 0}
        self.fetched = (NOW - timedelta(minutes=30)).timestamp()
        self.broken = set()

    def reader(self, name):
        def read():
            if name in self.broken:
                raise OSError(f"{name} cannot be read")
            return getattr(self, name)
        return read

    def sources(self):
        names = ("load", "cores", "memory", "slots", "nightly", "loops", "pause", "sessions", "sync", "fetched")
        return health.HealthSources(**{name: self.reader(name) for name in names}, clean=clean, now=lambda: NOW)

    def read(self):
        return health.health_data(self.sources())["sections"]


class Sections(unittest.TestCase):
    def setUp(self):
        self.facts = Facts()

    def test_a_quiet_host_is_ok_in_every_section(self):
        sections = self.facts.read()
        self.assertEqual(list(sections), list(health.SECTIONS))
        self.assertEqual({name: s["level"] for name, s in sections.items()}, dict.fromkeys(health.SECTIONS, "ok"))
        self.assertEqual(sections["host"]["memory_used_percent"], 75.0)
        self.assertEqual(sections["sync"]["fetched_at"], "2026-12-11T11:30:00Z")

    def test_a_busy_host_is_marked(self):
        self.facts.load = (6.0, 3.5, 2.0)
        host = self.facts.read()["host"]
        self.assertEqual((host["level"], host["load"], host["cores"]), ("watch", [6.0, 3.5, 2.0], 4))
        self.facts.load = (4.0, 4.0, 4.0)
        self.assertEqual(self.facts.read()["host"]["level"], "ok", "a load equal to the cores is not above them")

    def test_a_host_without_memory_figures_still_answers(self):
        self.facts.broken.add("memory")
        host = self.facts.read()["host"]
        self.assertEqual((host["state"], host["memory_used_percent"]), ("ok", None))

    def test_slot_holders_are_named_by_stage(self):
        took = (NOW - timedelta(minutes=3)).timestamp()
        self.facts.slots = {"count": 2, "held": [{"slot": 1, "stage": "bead", "since": took}], "waiting": 2}
        tests = self.facts.read()["tests"]
        self.assertEqual(tests["held"], [{"stage": "bead", "since": "2026-12-11T11:57:00Z", "age_seconds": 180}])
        self.assertEqual((tests["queue"], tests["slots"], tests["level"]), (2, 2, "ok"))
        self.facts.slots["waiting"] = 3
        self.assertEqual(self.facts.read()["tests"]["level"], "watch", "a queue longer than 2 is watched")

    def test_a_failed_nightly_run_is_watched(self):
        self.facts.nightly = {"status": "failed", "at": "2026-12-11T05:00:00Z", "head": "0123456789abcdef0123"}
        tests = self.facts.read()["tests"]
        self.assertEqual(tests["nightly"], {"status": "failed", "at": "2026-12-11T05:00:00Z", "head": "0123456789ab"})
        self.assertEqual(tests["level"], "watch")
        self.facts.nightly["status"] = "passed"
        self.assertEqual(self.facts.read()["tests"]["level"], "ok")

    def test_loops_are_counted_with_the_next_run_and_the_latest_failure(self):
        self.facts.loops = [
            {"name": "digest", "state": "enabled", "next_at": "2026-12-11T13:00:00Z", "last_outcome": "completed"},
            {"name": "sweep", "state": "kept", "next_at": "2026-12-11T12:30:00Z", "last_outcome": "failed",
             "last_run_at": "2026-12-11T11:00:00Z"},
            {"name": "triage", "state": "paused (global, until 2026-12-14 08:00 CET)", "last_outcome": "-"},
            {"name": "old", "state": "suspended", "last_outcome": "suspended", "last_run_at": "2026-12-10T08:00:00Z"},
            {"name": "draft", "state": "unapproved", "last_outcome": "-"},
        ]
        loops = self.facts.read()["loops"]
        self.assertEqual({k: loops[k] for k in ("total", "active", "paused", "suspended", "inactive")},
                         {"total": 5, "active": 2, "paused": 1, "suspended": 1, "inactive": 1})
        self.assertEqual(loops["next"], {"loop": "sweep", "at": "2026-12-11T12:30:00Z"})
        self.assertEqual(loops["last_failed"], {"loop": "sweep", "outcome": "failed", "at": "2026-12-11T11:00:00Z"})
        self.assertEqual((loops["failing"], loops["level"]), (["sweep", "old"], "watch"))

    def test_no_loop_is_ok(self):
        loops = self.facts.read()["loops"]
        self.assertEqual((loops["total"], loops["next"], loops["last_failed"], loops["level"]), (0, None, None, "ok"))

    def test_a_pause_is_shown_with_its_end_and_not_who_set_it(self):
        self.facts.pause = {"paused": True, "started_at": "2026-12-11T08:00:00Z", "until": "2026-12-14T08:00:00Z",
                            "seconds_left": 244800, "keep_loops": ["digest"], "set_by": "operator"}
        pause = self.facts.read()["pause"]
        self.assertEqual(pause, {"state": "ok", "level": "ok", "paused": True, "until": "2026-12-14T08:00:00Z",
                                 "keep_loops": ["digest"], "problem": None})

    def test_a_pause_file_that_cannot_be_used_is_watched(self):
        self.facts.pause = {"paused": False, "problem": "not valid JSON"}
        pause = self.facts.read()["pause"]
        self.assertEqual((pause["paused"], pause["problem"], pause["level"]), (False, "not valid JSON", "watch"))

    def test_session_counts_match_the_agents_page(self):
        self.facts.sessions["groups"]["execution"] = [session("a", "running"), session("b", "running"),
                                                     session("c", "idle"), session("s", "running", "specialist:test-runner"),
                                                     session("d", "ended")]
        sessions = self.facts.read()["sessions"]
        self.assertEqual(sessions["groups"]["execution"], {"running": 3, "idle": 1, "ended": 1})
        self.assertEqual(sessions["groups"]["orchestrator"], {"running": 0, "idle": 1, "ended": 0})
        self.assertEqual((sessions["running"], sessions["idle"], sessions["ended"]), (3, 2, 1))

    def test_a_session_without_its_one_state_is_not_guessed(self):
        self.facts.sessions["groups"]["execution"].append({"name": "x", "status": "working", "lifecycle_state": "running"})
        self.assertEqual(self.facts.read()["sessions"], {"state": "unavailable", "error": "source_error"})

    def test_the_sync_ahead_and_behind_counts(self):
        self.facts.sync = {"ahead": 0, "behind": 19}
        sync = self.facts.read()["sync"]
        self.assertEqual((sync["ahead"], sync["behind"], sync["level"]), (0, 19, "ok"))
        self.facts.sync = {"ahead": 4, "behind": 19}
        self.assertEqual(self.facts.read()["sync"]["level"], "watch", "both ahead and behind is diverged")
        self.facts.fetched = None
        self.assertIsNone(self.facts.read()["sync"]["fetched_at"], "never fetched")
        self.facts.sync = {"ahead": -1, "behind": 0}
        self.assertEqual(self.facts.read()["sync"]["state"], "unavailable")

    def test_one_failing_source_leaves_the_rest_answering(self):
        for name, section in (("load", "host"), ("slots", "tests"), ("nightly", "tests"), ("loops", "loops"),
                              ("pause", "pause"), ("sessions", "sessions"), ("sync", "sync"), ("fetched", "sync")):
            with self.subTest(source=name):
                facts = Facts()
                facts.broken.add(name)
                sections = facts.read()
                self.assertEqual(sections[section], {"state": "unavailable", "error": "source_error"})
                self.assertTrue(all(s["state"] == "ok" for key, s in sections.items() if key != section))


class Readers(unittest.TestCase):
    """The local readers on fixture files: they answer, and they change nothing they read."""

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="chealth."))
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.fds = []
        self.addCleanup(lambda: [os.close(fd) for fd in self.fds])

    def snapshot(self, root):
        return {path: path.read_bytes() for path in sorted(Path(root).rglob("*")) if path.is_file()}

    def test_slot_holders_are_named_by_stage_through_the_test_slot_reader(self):
        root = str(self.dir / "slots")
        testing_slots.prepare(root)
        self.fds.append(testing_slots.try_acquire(root, 2, "bead"))
        took = (NOW - timedelta(minutes=3)).timestamp()
        os.utime(os.path.join(root, "slot.1"), (took, took))
        for stamp in (1, 2):
            fd, _ticket = testing_slots.join_queue(root, now_ns=lambda stamp=stamp: stamp)
            self.fds.append(fd)
        before = self.snapshot(root)
        slots = health.read_slots(testing_slots, root, 2)
        tests = health.tests_section(slots, None, NOW)
        self.assertEqual(tests["held"], [{"stage": "bead", "since": "2026-12-11T11:57:00Z", "age_seconds": 180}])
        self.assertEqual(tests["queue"], 2)
        self.assertEqual(self.snapshot(root), before)

    def test_a_missing_slot_directory_is_empty_and_stays_missing(self):
        root = self.dir / "never"
        self.assertEqual(health.read_slots(testing_slots, str(root), 2), {"count": 2, "held": [], "waiting": 0})
        self.assertFalse(root.exists())

    def test_an_unreadable_slot_directory_is_unavailable_and_the_rest_answers(self):
        root = self.dir / "slots"
        root.mkdir(mode=0o755)
        root.chmod(0o755)
        facts = Facts()
        facts.slots = None
        sources = facts.sources()
        sources.slots = lambda: health.read_slots(testing_slots, str(root), 2)
        sections = health.health_data(sources)["sections"]
        self.assertEqual(sections["tests"], {"state": "unavailable", "error": "source_error"})
        self.assertEqual([name for name, s in sections.items() if s["state"] == "ok"],
                         ["host", "loops", "pause", "sessions", "sync"])

    def test_the_nightly_result_from_its_state_file(self):
        self.assertIsNone(health.read_nightly(self.dir))
        record = testing_nightly.build_record(run_id="r1", at="2026-12-11T05:00:00Z", status="failed",
                                              head="0123456789abcdef", seconds=12.5)
        (self.dir / testing_nightly.RECORD_FILE).write_text(json.dumps(record))
        night = health.tests_section({"count": 1, "held": [], "waiting": 0}, health.read_nightly(self.dir), NOW)["nightly"]
        self.assertEqual(night, {"status": "failed", "at": "2026-12-11T05:00:00Z", "head": "0123456789ab"})
        (self.dir / testing_nightly.RECORD_FILE).write_text('{"schema": 99}')
        self.assertIsNone(health.read_nightly(self.dir), "a record of another schema is no run")

    def test_a_pause_is_shown_with_its_end(self):
        path = self.dir / "pause.json"
        until = datetime(2026, 12, 14, 8, tzinfo=timezone.utc)
        session_pause.write(path, session_pause.begin(None, until, ["digest"], "operator", NOW))
        before = path.read_bytes()
        view, active = health.read_pause(path, NOW)
        self.assertIsNotNone(active)
        pause = health.pause_section(view, clean)
        self.assertEqual((pause["paused"], pause["until"], pause["keep_loops"]), (True, "2026-12-14T08:00:00Z", ["digest"]))
        self.assertNotIn("set_by", pause)
        self.assertEqual(path.read_bytes(), before)
        view, active = health.read_pause(self.dir / "none.json", NOW)
        self.assertEqual((view, active), ({"paused": False}, None))

    def test_memory_from_proc_meminfo(self):
        path = self.dir / "meminfo"
        path.write_text("MemTotal:  8000000 kB\nMemFree: 100 kB\nMemAvailable:  2000000 kB\n")
        self.assertEqual(health.read_memory(str(path)), {"total": 8000000, "available": 2000000})
        path.write_text("MemTotal:  8000000 kB\n")
        with self.assertRaises(ValueError):
            health.read_memory(str(path))


class Contract(unittest.TestCase):
    def test_the_document_satisfies_its_schema(self):
        schema = json.loads((SCHEMAS / "health.schema.json").read_text())
        facts = Facts()
        facts.nightly = {"status": "passed", "at": "2026-12-11T05:00:00Z", "head": "0123456789ab"}
        facts.slots = {"count": 2, "held": [{"slot": 1, "stage": "bead", "since": NOW.timestamp() - 60}], "waiting": 1}
        facts.loops = [{"name": "digest", "state": "enabled", "next_at": "2026-12-11T13:00:00Z", "last_outcome": "failed"}]
        documents = [{"api_version": 1, "generated_at": "2026-12-11T12:00:00Z", "data": health.health_data(facts.sources())}]
        facts.broken.update({"load", "slots", "loops", "pause", "sessions", "sync"})
        documents.append({"api_version": 1, "generated_at": "2026-12-11T12:00:00Z", "data": health.health_data(facts.sources())})
        for document in documents:
            self.assertTrue(helpers.validate_subset(document, schema, schema), document)

    def test_the_example_satisfies_its_schema(self):
        schema = json.loads((SCHEMAS / "health.schema.json").read_text())
        example = json.loads((SCHEMAS / "examples/health.json").read_text())
        self.assertTrue(helpers.validate_subset(example, schema, schema))
        example["data"]["sections"]["pause"]["set_by"] = "someone"
        self.assertFalse(helpers.validate_subset(example, schema, schema), "no field beyond the schema")


if __name__ == "__main__":
    unittest.main()
