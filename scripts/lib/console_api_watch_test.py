"""Tests for `nogg api watch` (TASK-CON-004).

Small tests drive the Watcher with injected sources, a fake event stream and a
fake clock. Medium tests run the real loop in a child process against the
suite's fake herdr on a temporary socket and a temporary records directory.
"""
import importlib.util
import json
import os
from pathlib import Path
import queue
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from datetime import datetime, timezone

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True
import console_api as api  # noqa: E402
import console_api_watch as watch  # noqa: E402
import console_watch_sources as sources  # noqa: E402

_spec = importlib.util.spec_from_file_location("console_api_test_helpers", HERE / "console_api_test.py")
_helpers = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_helpers)
validate_subset = _helpers.validate_subset
WATCH_SCHEMA = json.loads((ROOT / "schemas/console-api/v1/watch.schema.json").read_text())
HERDR = ROOT / "scripts/fixtures/herdr/bin/herdr"
CONTROL = ROOT / "scripts/fixtures/herdr/bin/herdr-stub-control"
NOW = lambda: datetime(2026, 12, 8, 12, tzinfo=timezone.utc)


def record(name, *, state="running", pane=None, role="lead", bead="SPEC-1"):
    rec = {"name": name, "role": role, "bead_id": bead, "state": state,
           "started_at": "2026-12-08T10:00:00Z", "agent": "claude"}
    if pane:
        rec.update(backend="herdr", backend_ref={"herdr_session": "t", "pane_id": pane, "label": name})
    return rec


class FakeStream:
    def __init__(self, owner, path, receipt):
        self.owner, self.path, self.receipt = owner, path, receipt
        self.frames_queue, self.closed, self.subs = [], False, None

    def open(self, subs):
        self.subs = subs
        self.owner.opened.append(subs)
        if self.owner.reject:
            code, message = self.owner.reject.pop(0)
            raise watch.SubscriptionRejected(code, message)

    def pending(self):
        return False

    def frames(self):
        if self.owner.lose:
            raise watch.StreamLost("eof")
        ready, self.frames_queue = self.frames_queue, []
        return ready

    def close(self):
        self.closed = True


class Harness:
    """A Watcher with every source in memory."""

    def __init__(self, records, *, herdr=True, panes=None):
        self.records = records
        self.status = {}
        self.classified = []
        self.fp = {"v": 0}
        self.agents = []
        self.herdr = herdr
        self.panes = panes
        self.opened, self.reject, self.lose = [], [], False
        self.events = []
        self.clock = 0.0
        sources = watch.Sources(
            records=lambda: [dict(r) for r in self.records],
            classify=self._classify,
            latest_signal=lambda rec: None,
            unmanaged=lambda names: list(self.agents),
            fingerprint=lambda recs: dict(self.fp),
            herdr_target=lambda recs: ("/tmp/s.sock", {"dev": 1}) if self.herdr else None,
            known_panes=lambda recs: sorted(self.panes if self.panes is not None
                                            else watch.record_panes(recs)),
            now=NOW)
        self.watcher = watch.Watcher(api, sources, self.events.append, clock=lambda: self.clock,
                                     stream_factory=self._factory)

    def _factory(self, path, receipt):
        self.stream = FakeStream(self, path, receipt)
        return self.stream

    def _classify(self, rec):
        self.classified.append(rec["name"])
        return {"state": self.status.get(rec["name"], "working"), "source": "herdr" if rec.get("backend") else "event"}

    def types(self):
        return [event["type"] for event in self.events]

    def take(self):
        events, self.events[:] = list(self.events), []
        return events


class WatcherSmallTests(unittest.TestCase):
    def test_starts_with_a_snapshot_that_matches_the_schema(self):
        h = Harness([record("lead-a", pane="w1:p1")])
        h.watcher.start()
        snap = h.events[0]
        self.assertEqual(snap["type"], "snapshot")
        self.assertFalse(snap["data"]["herdr_down"])
        self.assertTrue(validate_subset(snap, WATCH_SCHEMA, WATCH_SCHEMA))
        self.assertEqual(h.opened[0][:3], [{"type": "pane.created"}, {"type": "pane.closed"},
                                           {"type": "pane.exited"}])
        self.assertIn({"type": "pane.agent_status_changed", "pane_id": "w1:p1"}, h.opened[0])

    def test_a_status_change_is_streamed(self):
        h = Harness([record("lead-a", pane="w1:p1"), record("lead-b", pane="w1:p2")])
        h.watcher.start()
        h.take()
        h.classified.clear()
        h.status["lead-a"] = "idle"
        h.stream.frames_queue.append({"event": "pane.agent_status_changed",
                                      "data": {"pane_id": "w1:p1", "agent_status": "idle"}})
        h.watcher.on_herdr_readable(1.0)
        self.assertEqual(h.types(), ["session.changed"])
        self.assertEqual((h.events[0]["session"]["name"], h.events[0]["session"]["status"]), ("lead-a", "idle"))
        self.assertEqual(h.classified, ["lead-a"], "only the affected session is re-read")
        self.assertTrue(validate_subset(h.events[0], WATCH_SCHEMA, WATCH_SCHEMA))

    def test_the_raw_herdr_event_is_never_emitted(self):
        h = Harness([record("lead-a", pane="w1:p1")])
        h.watcher.start()
        h.take()
        # herdr claims idle, but the re-read classification still says working.
        h.stream.frames_queue.append({"event": "pane.agent_status_changed",
                                      "data": {"pane_id": "w1:p1", "agent_status": "idle"}})
        h.watcher.on_herdr_readable(1.0)
        self.assertEqual(h.events, [])

    def test_changed_and_removed_records_are_detected_by_stat(self):
        h = Harness([record("lead-a"), record("lead-b")])
        h.watcher.start()
        h.take()
        h.watcher.tick(2.0)
        self.assertEqual(h.events, [], "an unchanged stat re-reads nothing")
        h.records = [record("lead-a", state="idle"), record("lead-c")]
        h.fp["v"] = 1
        h.classified.clear()
        h.watcher.tick(4.0)
        self.assertEqual([(e["type"], e.get("session", {}).get("name") or e.get("name")) for e in h.events],
                         [("session.changed", "lead-a"), ("session.changed", "lead-c"),
                          ("session.removed", "lead-b")])
        self.assertEqual(sorted(h.classified), ["lead-a", "lead-c"])
        for event in h.events:
            self.assertTrue(validate_subset(event, WATCH_SCHEMA, WATCH_SCHEMA), event)

    def test_resubscribes_after_pane_created(self):
        h = Harness([record("lead-a", pane="w1:p1")])
        h.watcher.start()
        first = h.stream
        h.records.append(record("lead-b", pane="w1:p2"))
        first.frames_queue.append({"event": "pane_created", "data": {"pane": {"pane_id": "w1:p2"}}})
        h.take()
        h.watcher.on_herdr_readable(1.0)
        self.assertTrue(first.closed)
        self.assertIsNot(h.stream, first)
        self.assertIn({"type": "pane.agent_status_changed", "pane_id": "w1:p2"}, h.opened[-1])
        self.assertEqual([(e["type"], e["session"]["name"]) for e in h.events], [("session.changed", "lead-b")])

    def test_a_rejected_subscription_drops_vanished_panes(self):
        h = Harness([record("lead-a", pane="w1:p1")], panes={"w1:p1", "w1:p9"})
        h.reject = [("pane_not_found", "pane w1:p9 not found")]
        h.watcher.start()
        self.assertEqual(len(h.opened), 2)
        self.assertIn({"type": "pane.agent_status_changed", "pane_id": "w1:p9"}, h.opened[0])
        self.assertNotIn({"type": "pane.agent_status_changed", "pane_id": "w1:p9"}, h.opened[1])
        self.assertIn({"type": "pane.agent_status_changed", "pane_id": "w1:p1"}, h.opened[1])
        self.assertFalse(h.events[0]["data"]["herdr_down"])

    def test_an_unexplained_rejection_falls_back_to_lifecycle_only(self):
        h = Harness([record("lead-a", pane="w1:p1")])
        h.reject = [("pane_not_found", "a pane was not found")]
        h.watcher.start()
        self.assertEqual(h.opened[1], [{"type": kind} for kind in watch.LIFECYCLE])

    def test_backoff_schedule_is_capped(self):
        self.assertEqual([watch.backoff_delay(n) for n in range(1, 9)],
                         [0.5, 1.0, 2.0, 4.0, 8.0, 16.0, 30.0, 30.0])

    def test_a_lost_stream_reconnects_with_backoff_and_a_new_snapshot(self):
        h = Harness([record("lead-a", pane="w1:p1")])
        h.watcher.start()
        h.take()
        h.lose = True
        h.watcher.on_herdr_readable(10.0)
        self.assertIsNone(h.watcher.stream)
        self.assertEqual(h.watcher.next_reconnect, 10.5)
        self.assertEqual(h.events, [])
        h.lose = False
        h.watcher.tick(10.5)
        self.assertEqual(h.types(), ["snapshot"])
        self.assertFalse(h.events[0]["data"]["herdr_down"])
        # A connection that drops at once again backs off further.
        h.lose = True
        h.watcher.on_herdr_readable(11.0)
        self.assertEqual(h.watcher.next_reconnect, 12.0)

    def test_a_lost_notice_counts_as_lost_events(self):
        h = Harness([record("lead-a", pane="w1:p1")])
        h.watcher.start()
        h.stream.frames_queue.append({"type": "events_lost"})
        h.watcher.on_herdr_readable(3.0)
        self.assertIsNone(h.watcher.stream)
        self.assertIsNotNone(h.watcher.next_reconnect)

    def test_herdr_down_means_records_only_with_a_marker(self):
        h = Harness([record("lead-a")], herdr=False)
        h.watcher.start()
        self.assertEqual(h.opened, [], "no herdr target, no connection attempt")
        self.assertTrue(h.events[0]["data"]["herdr_down"])
        self.assertEqual(h.watcher.next_reconnect, 0.5)
        h.take()
        h.watcher.tick(0.5)
        self.assertEqual(h.events, [], "still down: no repeated snapshot")
        self.assertEqual(h.watcher.next_reconnect, 1.5)
        h.herdr = True
        h.watcher.tick(1.5)
        self.assertEqual(h.types(), ["snapshot"])
        self.assertFalse(h.events[0]["data"]["herdr_down"])

    def test_herdr_going_down_is_announced_once(self):
        h = Harness([record("lead-a", pane="w1:p1")])
        h.watcher.start()
        h.take()
        h.lose, h.herdr = True, False
        h.watcher.on_herdr_readable(5.0)
        h.watcher.tick(5.5)
        self.assertEqual(h.types(), ["snapshot"])
        self.assertTrue(h.events[0]["data"]["herdr_down"])
        h.watcher.tick(6.5)
        self.assertEqual(h.types(), ["snapshot"])

    def test_heartbeat_every_fifteen_seconds(self):
        h = Harness([record("lead-a")], herdr=False)
        h.watcher.start()
        h.take()
        h.watcher.tick(14.9)
        self.assertNotIn("heartbeat", h.types())
        h.watcher.tick(15.0)
        self.assertEqual(h.types().count("heartbeat"), 1)
        self.assertTrue(validate_subset(h.events[-1], WATCH_SCHEMA, WATCH_SCHEMA))
        h.watcher.tick(29.9)
        h.watcher.tick(30.0)
        self.assertEqual(h.types().count("heartbeat"), 2)

    def test_full_re_read_every_sixty_seconds(self):
        h = Harness([record("lead-a"), record("lead-b")], herdr=False)
        h.watcher.start()
        h.classified.clear()
        h.watcher.tick(59.0)
        self.assertEqual(h.classified, [])
        h.status["lead-b"] = "idle"
        h.watcher.tick(60.0)
        self.assertEqual(sorted(h.classified), ["lead-a", "lead-b"])
        changed = [e for e in h.events if e["type"] == "session.changed"]
        self.assertEqual([e["session"]["name"] for e in changed], ["lead-b"])

    def test_next_deadline_is_the_earliest_timer(self):
        h = Harness([record("lead-a")], herdr=False)
        h.watcher.start()
        self.assertEqual(h.watcher.next_deadline(), 0.5)
        h.herdr = True
        h.watcher.tick(0.5)
        self.assertEqual(h.watcher.next_deadline(), 2.0)

    def test_unmanaged_agents_are_added_or_resynchronised(self):
        h = Harness([record("lead-a")], herdr=False)
        h.watcher.start()
        h.take()
        h.agents = [{"harness": "codex", "status": "working", "working_directory": "/tmp/x", "terminal_title": "t"}]
        h.watcher.full()
        self.assertEqual(h.types(), ["agent.changed"])
        self.assertTrue(validate_subset(h.events[0], WATCH_SCHEMA, WATCH_SCHEMA))
        h.take()
        h.agents = [dict(h.agents[0], status="idle")]
        h.watcher.full()
        self.assertEqual(h.types(), ["snapshot"], "a changed or vanished agent has no identity: resync")
        self.assertEqual(h.events[0]["data"]["unmanaged"][0]["status"], "idle")


class StreamAndSocketSmallTests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="cw", dir="/tmp"))
        self.addCleanup(shutil.rmtree, self.dir, True)

    def serve(self, reply_lines, *, mode=0o600):
        path = str(self.dir / "s.sock")
        server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        server.bind(path)
        os.chmod(path, mode)
        server.listen(1)
        self.addCleanup(server.close)

        def run():
            conn, _ = server.accept()
            with conn:
                conn.makefile("rb").readline()
                for line in reply_lines:
                    conn.sendall(line)
                time.sleep(0.2)
        threading.Thread(target=run, daemon=True).start()
        info = os.lstat(path)
        return path, {"dev": info.st_dev, "ino": info.st_ino, "ctime_ns": info.st_ctime_ns}

    def test_socket_checks(self):
        path, receipt = self.serve([])
        watch.check_socket(path, receipt)
        with self.assertRaisesRegex(watch.HerdrUnavailable, "receipt"):
            watch.check_socket(path, dict(receipt, ino=receipt["ino"] + 1))
        with self.assertRaisesRegex(watch.HerdrUnavailable, "receipt"):
            watch.check_socket(path, None)
        link = self.dir / "link.sock"
        link.symlink_to(path)
        with self.assertRaisesRegex(watch.HerdrUnavailable, "symlink"):
            watch.check_socket(str(link), receipt)
        os.chmod(path, 0o660)
        with self.assertRaisesRegex(watch.HerdrUnavailable, "0600"):
            watch.check_socket(path, receipt)
        with self.assertRaisesRegex(watch.HerdrUnavailable, "108"):
            watch.check_socket("/" + "x" * 120, receipt)
        with self.assertRaisesRegex(watch.HerdrUnavailable, "unavailable"):
            watch.check_socket(str(self.dir / "missing.sock"), receipt)

    def test_frames_after_the_reply_are_read_and_eof_is_lost(self):
        path, receipt = self.serve([b'{"id":"nogg-api-watch","result":{"type":"subscription_started"}}\n'
                                    b'{"event":"pane.agent_status_changed","data":{"pane_id":"w1:p1"}}\n'])
        stream = watch.HerdrEventStream(path, receipt, timeout=2)
        stream.open(watch.subscriptions(["w1:p1"]))
        frames = stream.frames()
        self.assertEqual(watch.event_name(frames[0]), "pane.agent_status_changed")
        with self.assertRaises(watch.StreamLost):
            for _ in range(3):
                stream.frames()
        stream.close()

    def test_a_rejection_is_reported(self):
        path, receipt = self.serve([b'{"id":"nogg-api-watch","error":{"code":"pane_not_found","message":"pane w1:p9 not found"}}\n'])
        stream = watch.HerdrEventStream(path, receipt, timeout=2)
        with self.assertRaises(watch.SubscriptionRejected) as caught:
            stream.open(watch.subscriptions(["w1:p9"]))
        self.assertEqual(caught.exception.code, "pane_not_found")

    def test_an_oversized_frame_is_lost(self):
        path, receipt = self.serve([b'{"id":"nogg-api-watch","result":{"type":"subscription_started"}}\n',
                                    b"x" * 4096])
        stream = watch.HerdrEventStream(path, receipt, timeout=2, max_frame=1024)
        with self.assertRaisesRegex(watch.StreamLost, "size cap"):
            stream.open([])  # the reply and the frame may share one read
            for _ in range(5):
                stream.frames()

    def test_the_transport_seams_are_re_exported_unchanged(self):
        import console_watch_transport as transport
        for name in ("HerdrUnavailable", "StreamLost", "SubscriptionRejected", "HerdrEventStream",
                     "check_socket", "event_name", "frame_pane", "MAX_FRAME"):
            self.assertIs(getattr(watch, name), getattr(transport, name), name)
        self.assertEqual(watch.MAX_FRAME, 1024 * 1024)

    def test_a_fragmented_frame_is_joined(self):
        path, receipt = self.serve([b'{"id":"nogg-api-watch","result":{"type":"subscripti',
                                    b'on_started"}}\n{"event":"pane_cre',
                                    b'ated","data":{"pane":{"pane_id":"w1:p2"}}}\n'])
        stream = watch.HerdrEventStream(path, receipt, timeout=2)
        stream.open([])
        frames = []
        while not frames:
            frames = stream.frames()
        self.assertEqual([watch.event_name(f) for f in frames], ["pane.created"])
        self.assertEqual(watch.frame_pane(frames[0]), "w1:p2")
        stream.close()

    def test_a_malformed_frame_is_lost(self):
        path, receipt = self.serve([b'{"id":"nogg-api-watch","result":{"type":"subscription_started"}}\n', b"not json\n"])
        stream = watch.HerdrEventStream(path, receipt, timeout=2)
        with self.assertRaisesRegex(watch.StreamLost, "malformed"):
            stream.open([])  # the reply and the frame may share one read
            for _ in range(5):
                stream.frames()

    def test_stat_fingerprint_sees_records_and_active_events_only(self):
        (self.dir / "a.json").write_text("{}")
        (self.dir / "a.events.jsonl").write_text("x")
        recs = [record("a"), record("b", state="stopped")]
        fp = watch.stat_fingerprint(self.dir, lambda name: self.dir / f"{name}.events.jsonl", recs)
        self.assertIn(("record", "a.json"), fp)
        self.assertIsNotNone(fp[("events", "a")])
        self.assertNotIn(("events", "b"), fp)


DRIVER = r'''
import json, os, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
sys.dont_write_bytecode = True
import console_api as api
import console_api_watch as watch
records_dir, stub, receipt_file = Path(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4])

def records():
    out = []
    for path in sorted(records_dir.glob("*.json")):
        try: out.append(json.loads(path.read_text()))
        except ValueError: pass
    return out

def classify(rec):
    if rec.get("backend") == "herdr":
        try:
            pane = json.loads((stub / "state.json").read_text())["panes"][rec["backend_ref"]["pane_id"]]
            return {"state": pane.get("agent_status", "unknown"), "source": "herdr"}
        except (OSError, ValueError, KeyError):
            return {"state": "unknown", "source": "herdr"}
    return {"state": rec.get("state"), "source": "event"}

def herdr_target(recs):
    try:
        info = json.loads(receipt_file.read_text())
    except (OSError, ValueError):
        return None
    return info["path"], info["socket"]

sources = watch.Sources(records=records, classify=classify, latest_signal=lambda rec: None,
                        unmanaged=lambda names: [],
                        fingerprint=lambda recs: watch.stat_fingerprint(records_dir, lambda n: records_dir / f"{n}.events.jsonl", recs),
                        herdr_target=herdr_target,
                        known_panes=lambda recs: sorted(watch.record_panes(recs)))
sys.exit(watch.run(api, sources))
'''


class WatchSourcesSmallTests(unittest.TestCase):
    """The input reads extracted to console_watch_sources (TASK-AJO-001)."""

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, True)

    def test_watch_reexports_the_same_functions(self):
        self.assertIs(watch.stat_fingerprint, sources.stat_fingerprint)
        self.assertIs(watch.record_panes, sources.record_panes)

    def test_fingerprint_keeps_sizes_and_skips_closed_malformed_records(self):
        (self.dir / "a.json").write_text("{}")
        (self.dir / "b.json").write_text("{}")
        (self.dir / "a.events.jsonl").write_text("xyz")
        recs = [record("a"), record("b", state="stopped"), "junk", {"name": 3}, {"state": "running"}]
        fp = sources.stat_fingerprint(self.dir, lambda n: self.dir / f"{n}.events.jsonl", recs)
        self.assertEqual(fp[("record", "a.json")][0], 2)
        self.assertIn(("record", "b.json"), fp)
        self.assertEqual(fp[("events", "a")][0], 3)
        self.assertEqual(sorted(k for k in fp if k[0] == "events"), [("events", "a")])

    def test_fingerprint_missing_events_and_path_errors_are_none(self):
        def events(name):
            if name == "bad":
                raise ValueError("unsafe name")
            return self.dir / f"{name}.events.jsonl"
        fp = sources.stat_fingerprint(self.dir, events, [record("gone"), record("bad")])
        self.assertEqual(fp, {("events", "gone"): None, ("events", "bad"): None})

    def test_fingerprint_record_stat_failure_is_skipped(self):
        (self.dir / "a.json").write_text("{}")
        (self.dir / "b.json").write_text("{}")
        real = os.stat

        def stat_fn(path):
            if Path(path).name == "a.json":
                raise OSError("vanished")
            return real(path)
        fp = sources.stat_fingerprint(self.dir, lambda n: self.dir / n, [], stat_fn=stat_fn)
        self.assertEqual(list(fp), [("record", "b.json")])

    def test_fingerprint_missing_records_dir_is_empty(self):
        self.assertEqual(sources.stat_fingerprint(self.dir / "nope", lambda n: self.dir / n, []), {})

    def test_record_panes_shared_pane_and_filters(self):
        other = record("x", pane="p1")
        other["backend_ref"]["herdr_session"] = "other"
        no_session = record("y", pane="p2")
        del no_session["backend_ref"]["herdr_session"]
        tmux = record("z", pane="p3")
        tmux["backend"] = "tmux"
        recs = [record("a", pane="p1"), record("b", pane="p1"), record("c", pane="p4", state="stopped"),
                record("d"), other, no_session, tmux,
                {"name": "e", "backend": "herdr", "state": "running", "backend_ref": {"pane_id": 7}}]
        self.assertEqual(sources.record_panes(recs), {"p1": {"a", "b", "x"}, "p2": {"y"}})
        self.assertEqual(sources.record_panes(recs, "t"), {"p1": {"a", "b"}, "p2": {"y"}})
        self.assertEqual(sources.record_panes(recs, "other"), {"p1": {"x"}, "p2": {"y"}})


class LivenessPerRebuildTests(unittest.TestCase):
    """TASK-AIN-001: one liveness read per rebuild, as the `nogg` wiring does it."""

    def harness(self):
        h = Harness([record("lead-a"), record("lead-b"), record("lead-c")])
        h.alive, h.reads, live = {"lead-a", "lead-b"}, [], []
        def classify(rec):
            if not live:
                h.reads.append(1)
                live.append(set(h.alive))
            h.classified.append(rec["name"])
            return {"state": "working" if rec["name"] in live[0] else "ended", "source": "event"}
        h.watcher.sources.classify = classify
        h.watcher.sources.rebuild_started = live.clear
        return h

    def test_each_rebuild_reads_liveness_once(self):
        h = self.harness()
        h.watcher.start()
        self.assertEqual(len(h.reads), 1, "first snapshot")
        status = {n: e["status"] for n, e in watch._flatten(h.events[0]["data"]).items()}
        self.assertEqual(status["lead-a"], "working")
        self.assertNotEqual(status["lead-c"], "working", "lead-c is not alive")
        ended = status["lead-c"]
        h.take(); h.reads.clear()
        h.watcher.full()
        self.assertEqual(len(h.reads), 1, "full rebuild")
        self.assertEqual(h.events, [], "same liveness, no change event")
        h.reads.clear(); h.classified.clear()
        h.alive.discard("lead-b")
        h.records = [record("lead-a", state="idle"), record("lead-b", state="idle"), record("lead-c")]
        h.fp["v"] = 1
        h.watcher.tick(2.0)
        self.assertEqual(len(h.reads), 1, "rebuild after two changes")
        self.assertEqual(sorted(h.classified), ["lead-a", "lead-b"], "only the changed sessions")
        changed = {e["session"]["name"]: e["session"]["status"] for e in h.events if e["type"] == "session.changed"}
        self.assertEqual(changed.get("lead-b"), ended, "an end after the last read shows in the next rebuild")


class WatchMediumTests(unittest.TestCase):
    """The real loop against the extended fake herdr on a temporary socket."""

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="cwm", dir="/tmp"))
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.stub = self.dir / "s"
        self.records = self.dir / "r"
        self.stub.mkdir()
        self.records.mkdir()
        self.sock = str(self.dir / "h.sock")
        (self.stub / "socket_path").write_text(self.sock)
        self.receipt = self.dir / "receipt.json"
        self.env = dict(os.environ, HERDR_STUB_DIR=str(self.stub))
        self.server = None
        self.proc = None

    def tearDown(self):
        if self.proc is not None and self.proc.poll() is None:
            self.proc.kill()
            self.proc.wait(5)
        self.stop_server()

    def start_server(self):
        self.server = subprocess.Popen([str(HERDR), "--session", "t", "server"], env=self.env,
                                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        deadline = time.monotonic() + 5
        while not os.path.exists(self.sock):
            if time.monotonic() > deadline:
                self.fail("fake herdr server did not bind")
            time.sleep(0.02)
        info = os.lstat(self.sock)
        self.receipt.write_text(json.dumps({"path": self.sock, "socket": {
            "dev": info.st_dev, "ino": info.st_ino, "ctime_ns": info.st_ctime_ns}}))

    def stop_server(self):
        if self.server is not None and self.server.poll() is None:
            self.server.terminate()
            self.server.wait(5)
        self.server = None

    def new_pane(self, label):
        created = subprocess.run([str(HERDR), "--session", "t", "workspace", "create", "--label", "repo",
                                  "--cwd", "/tmp", "--no-focus"], env=self.env, check=True,
                                 capture_output=True, text=True)
        workspace = json.loads(created.stdout)["result"]["workspace"]["workspace_id"]
        request = {"id": "x", "method": "layout.apply", "params": {
            "workspace_id": workspace, "root": {"type": "pane", "label": label, "cwd": "/tmp",
                                                "command": ["true"], "env": {"HERDR_AGENT": "claude"}}}}
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
            client.settimeout(3)
            client.connect(self.sock)
            client.sendall((json.dumps(request) + "\n").encode())
            reply = json.loads(client.makefile("r").readline())
        return reply["result"]["layout"]["root"]["pane_id"]

    def write_record(self, rec):
        tmp = self.records / f".{rec['name']}.tmp"
        tmp.write_text(json.dumps(rec))
        os.replace(tmp, self.records / f"{rec['name']}.json")

    def start_watch(self):
        self.proc = subprocess.Popen([sys.executable, "-I", "-c", DRIVER, str(HERE), str(self.records),
                                      str(self.stub), str(self.receipt)],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                     env=self.env, text=True)
        self.lines = queue.Queue()

        def pump():
            for line in self.proc.stdout:
                self.lines.put(json.loads(line))
            self.lines.put(None)
        threading.Thread(target=pump, daemon=True).start()

    def wait_for(self, predicate, seconds=5.0):
        """Bounded wait on the output: the first event matching `predicate`."""
        deadline = time.monotonic() + seconds
        seen = []
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                self.fail(f"no matching event within {seconds}s; saw {seen}")
            try:
                event = self.lines.get(timeout=remaining)
            except queue.Empty:
                continue
            if event is None:
                self.fail(f"watch ended early; saw {seen}; stderr {self.proc.stderr.read()}")
            seen.append(event["type"])
            self.assertTrue(validate_subset(event, WATCH_SCHEMA, WATCH_SCHEMA), event)
            if predicate(event):
                return event

    def test_status_change_lost_stream_and_new_session(self):
        self.start_server()
        pane = self.new_pane("lead-a")
        rec = record("lead-a", pane=pane)
        rec["backend_ref"]["socket_path"] = self.sock
        self.write_record(rec)
        self.start_watch()
        snap = self.wait_for(lambda e: e["type"] == "snapshot")
        self.assertFalse(snap["data"]["herdr_down"])

        # A status change is streamed.
        subprocess.run([str(CONTROL), "set-agent-status", pane, "working"], env=self.env, check=True)
        event = self.wait_for(lambda e: e["type"] == "session.changed")
        self.assertEqual((event["session"]["name"], event["session"]["status"]), ("lead-a", "working"))

        # A lost event stream resynchronises.
        subprocess.run([str(CONTROL), "drop-events"], env=self.env, check=True)
        snap = self.wait_for(lambda e: e["type"] == "snapshot")
        self.assertFalse(snap["data"]["herdr_down"])
        subprocess.run([str(CONTROL), "set-agent-status", pane, "idle"], env=self.env, check=True)
        event = self.wait_for(lambda e: e["type"] == "session.changed")
        self.assertEqual(event["session"]["status"], "idle", "the new stream is subscribed again")

        # A new session appears within 5 s.
        self.write_record(record("lead-b", bead="SPEC-2"))
        event = self.wait_for(lambda e: e["type"] == "session.changed" and e["session"]["name"] == "lead-b")
        self.assertEqual(event["session"]["bead_id"], "SPEC-2")

        # Closing standard input ends it.
        self.proc.stdin.close()
        self.assertEqual(self.proc.wait(5), 0)

    def test_a_server_restart_resynchronises_and_sigterm_exits_zero(self):
        self.start_server()
        self.start_watch()
        self.assertFalse(self.wait_for(lambda e: e["type"] == "snapshot")["data"]["herdr_down"])
        self.stop_server()
        self.assertTrue(self.wait_for(lambda e: e["type"] == "snapshot")["data"]["herdr_down"])
        self.start_server()
        self.assertFalse(self.wait_for(lambda e: e["type"] == "snapshot")["data"]["herdr_down"])
        self.proc.send_signal(signal.SIGTERM)
        self.assertEqual(self.proc.wait(5), 0)

    def test_herdr_absent_from_the_start_starts_no_server(self):
        self.write_record(record("lead-a"))
        self.start_watch()
        snap = self.wait_for(lambda e: e["type"] == "snapshot")
        self.assertTrue(snap["data"]["herdr_down"])
        self.assertEqual([s["name"] for s in snap["data"]["groups"]["execution"]], ["lead-a"])
        self.proc.stdin.close()
        self.assertEqual(self.proc.wait(5), 0)
        self.assertFalse(os.path.exists(self.sock))
        calls = (self.stub / "calls.log").read_text() if (self.stub / "calls.log").exists() else ""
        self.assertNotIn("server", calls)


class WatchDiffSmallTests(unittest.TestCase):
    """The isolated comparison keeps the event order, payloads and multiplicity."""

    def setUp(self):
        import console_watch_diff as diff
        self.diff = diff

    @staticmethod
    def data(groups, unmanaged=()):
        return {"groups": groups, "unmanaged": list(unmanaged)}

    def test_watcher_reuses_the_module(self):
        self.assertIs(watch.watch_changes, self.diff.watch_changes)
        self.assertIs(watch._flatten, self.diff.flatten)
        self.assertIs(watch._canonical, self.diff.canonical)

    def test_identical_state_yields_no_events(self):
        a = {"name": "a", "state": "idle"}
        data = self.data({"g": [a]}, [{"pid": 1}])
        self.assertEqual(self.diff.watch_changes({"a": dict(a)}, [{"pid": 1}], data, 7), [])

    def test_order_changed_then_sorted_removed_then_agents(self):
        old = {"z": {"name": "z"}, "b": {"name": "b"}, "a": {"name": "a", "v": 1},
               "keep": {"name": "keep"}}
        new_a, new_c = {"name": "a", "v": 2}, {"name": "c"}
        data = self.data({"g1": [new_c, {"name": "keep"}], "g2": [new_a, "junk", {"x": 1}]},
                         [{"pid": 2}])
        self.assertEqual(self.diff.watch_changes(old, [], data, "v1"), [
            {"api_version": "v1", "type": "session.changed", "session": new_c},
            {"api_version": "v1", "type": "session.changed", "session": new_a},
            {"api_version": "v1", "type": "session.removed", "name": "b"},
            {"api_version": "v1", "type": "session.removed", "name": "z"},
            {"api_version": "v1", "type": "agent.changed", "agent": {"pid": 2}},
        ])

    def test_duplicate_agents_emit_every_occurrence_of_an_added_value(self):
        # Current behavior: one more copy of a value re-sends every copy of it.
        dup = {"pid": 3, "cmd": "x"}
        data = self.data({}, [dup, {"cmd": "x", "pid": 3}, {"pid": 4}])
        events = self.diff.watch_changes({}, [{"pid": 3, "cmd": "x"}, {"pid": 4}], data, 1)
        self.assertEqual([e["agent"] for e in events], [dup, {"cmd": "x", "pid": 3}])

    def test_vanished_or_changed_agent_needs_a_snapshot(self):
        self.assertIsNone(self.diff.watch_changes({}, [{"pid": 1}], self.data({}), 1))
        self.assertIsNone(self.diff.watch_changes({}, [{"pid": 1}, {"pid": 1}],
                                                  self.data({}, [{"pid": 1}]), 1))
        self.assertIsNone(self.diff.watch_changes({"a": {"name": "a"}}, [{"pid": 1}],
                                                  self.data({}, [{"pid": 9}]), 1))

    def test_canonical_json_ignores_key_order(self):
        data = self.data({}, [{"b": 1, "a": 2}])
        self.assertEqual(self.diff.watch_changes({}, [{"a": 2, "b": 1}], data, 1), [])


if __name__ == "__main__":
    unittest.main()
