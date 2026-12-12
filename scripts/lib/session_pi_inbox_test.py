"""Small tests of scripts/lib/session_pi_inbox.py (TASK-PIH-006): the wait,
withdraw and taken-without-acknowledgement decisions with an injected clock
and inbox, the readiness-marker judgement, and the owner-only message file."""
import importlib.util
import json
import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
MODULE = Path(__file__).with_name("session_pi_inbox.py")
spec = importlib.util.spec_from_file_location("session_pi_inbox", MODULE)
inbox = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inbox)
ROOT = MODULE.resolve().parents[2]


class Clock:
    def __init__(self):
        self.now = 0.0
        self.on_sleep = []

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds
        for hook in list(self.on_sleep):
            hook(self.now)


class FakeFiles:
    """The reader's side effects as plain state: what it took and recorded."""

    def __init__(self):
        self.acks, self.rejections, self.ledger = {}, {}, {}
        self.waiting, self.consumed, self.withdrawn = set(), [], []

    def ack(self, msg_id): return self.acks.get(msg_id)
    def rejected(self, msg_id): return self.rejections.get(msg_id)
    def ledger_state(self, msg_id): return self.ledger.get(msg_id)
    def pending(self, msg_id): return msg_id in self.waiting
    def consume(self, msg_id): self.consumed.append(msg_id)
    def leftovers(self): return sorted(set(self.acks) | set(self.rejections))

    def withdraw(self, msg_id):
        if msg_id not in self.waiting:
            return False
        self.waiting.discard(msg_id)
        self.withdrawn.append(msg_id)
        return True

    def take(self, msg_id, ack=None):
        self.waiting.discard(msg_id)
        self.ledger[msg_id] = "taken"
        if ack:
            self.ledger[msg_id] = ack
            self.acks[msg_id] = ack


ID = "1800000000000-0123456789abcdef"


def wait(files, clock, timeout=15.0):
    return inbox.await_outcome(files, ID, timeout, clock=clock, sleep=clock.sleep, interval=0.5)


class WaitDecisions(unittest.TestCase):
    def setUp(self):
        self.files, self.clock = FakeFiles(), Clock()
        self.files.waiting.add(ID)

    def test_an_acknowledged_start_is_delivered(self):
        self.files.take(ID, "started")
        self.assertEqual(wait(self.files, self.clock), inbox.Outcome("delivered", "started"))
        self.assertEqual(self.files.consumed, [ID])
        self.assertEqual(self.clock.now, 0.0, "no wait once the acknowledgement is there")

    def test_a_queued_acknowledgement_arrives_while_waiting(self):
        self.clock.on_sleep.append(lambda now: now >= 2 and self.files.take(ID, "queued"))
        self.assertEqual(wait(self.files, self.clock), inbox.Outcome("delivered", "queued"))
        self.assertLess(self.clock.now, 15)

    def test_an_untaken_message_is_withdrawn_at_the_bound(self):
        self.assertEqual(wait(self.files, self.clock), inbox.Outcome("withdrawn"))
        self.assertEqual(self.files.withdrawn, [ID])
        self.assertGreaterEqual(self.clock.now, 15.0)
        self.assertLess(self.clock.now, 15.5)

    def test_a_taken_message_without_acknowledgement_is_never_withdrawn_or_resent(self):
        self.clock.on_sleep.append(lambda now: now >= 1 and self.files.take(ID))
        self.assertEqual(wait(self.files, self.clock), inbox.Outcome("taken"))
        self.assertEqual(self.files.withdrawn, [])
        self.assertEqual(self.files.consumed, [], "nothing to consume until the reader settles it")

    def test_an_acknowledgement_landing_at_the_bound_still_counts(self):
        # The reader takes the message just before the withdrawal and acknowledges it.
        real_withdraw = self.files.withdraw
        def racing_withdraw(msg_id):
            self.files.take(msg_id, "started")
            return real_withdraw(msg_id)
        self.files.withdraw = racing_withdraw
        self.assertEqual(wait(self.files, self.clock), inbox.Outcome("delivered", "started"))

    def test_the_ledger_counts_only_once_the_bound_runs_out(self):
        # While waiting only an acknowledgement file settles it, so none is left
        # over to be reported again; past the bound the ledger still proves delivery.
        self.files.waiting.discard(ID)
        self.files.ledger[ID] = "started"
        self.assertEqual(wait(self.files, self.clock), inbox.Outcome("delivered", "started"))
        self.assertGreaterEqual(self.clock.now, 15.0)

    def test_an_interrupted_wait_withdraws_the_untaken_message(self):
        called = []
        def interrupt(now):
            raise KeyboardInterrupt
        self.clock.on_sleep.append(interrupt)
        with self.assertRaises(KeyboardInterrupt):
            inbox.await_outcome(self.files, ID, 15, clock=self.clock, sleep=self.clock.sleep, interval=0.5,
                                on_interrupt_withdrawn=lambda: called.append(True))
        self.assertEqual(self.files.withdrawn, [ID])
        self.assertEqual(called, [True])

    def test_an_interrupted_wait_leaves_a_taken_message_alone(self):
        called = []
        def take_then_interrupt(now):
            self.files.take(ID)
            raise KeyboardInterrupt
        self.clock.on_sleep.append(take_then_interrupt)
        with self.assertRaises(KeyboardInterrupt):
            inbox.await_outcome(self.files, ID, 15, clock=self.clock, sleep=self.clock.sleep, interval=0.5,
                                on_interrupt_withdrawn=lambda: called.append(True))
        self.assertEqual(self.files.withdrawn, [])
        self.assertEqual(called, [], "a taken message is not reported as withdrawn")

    def test_a_rejection_reports_its_reason(self):
        self.files.waiting.discard(ID)
        self.files.rejections[ID] = "group- or world-writable"
        self.assertEqual(wait(self.files, self.clock), inbox.Outcome("rejected", "group- or world-writable"))

    def test_unknown_after_a_restart_is_reported_as_such(self):
        self.files.waiting.discard(ID)
        self.files.acks[ID] = "unknown"
        self.assertEqual(wait(self.files, self.clock), inbox.Outcome("unknown"))


class RecheckAndEarlier(unittest.TestCase):
    def test_a_recheck_reads_the_acknowledgement(self):
        files = FakeFiles()
        files.take(ID, "queued")
        self.assertEqual(inbox.recheck(files, ID), inbox.Outcome("delivered", "queued"))

    def test_a_recheck_of_a_waiting_message_defers_to_the_wait(self):
        files = FakeFiles()
        files.waiting.add(ID)
        self.assertIsNone(inbox.recheck(files, ID))

    def test_a_recheck_with_no_evidence_is_taken(self):
        self.assertEqual(inbox.recheck(FakeFiles(), ID), inbox.Outcome("taken"))

    def test_earlier_outcomes_are_reported_once_and_consumed(self):
        files = FakeFiles()
        files.acks.update({"1-aaaaaaaa": "unknown", "2-bbbbbbbb": "started", ID: "started"})
        files.rejections["3-cccccccc"] = "larger than 64 KiB"
        found = inbox.earlier_outcomes(files, exclude=ID)
        self.assertEqual(found, [("1-aaaaaaaa", inbox.Outcome("unknown")),
                                 ("2-bbbbbbbb", inbox.Outcome("delivered", "started")),
                                 ("3-cccccccc", inbox.Outcome("rejected", "larger than 64 KiB"))])
        self.assertEqual(sorted(files.consumed), ["1-aaaaaaaa", "2-bbbbbbbb", "3-cccccccc"])

    def test_a_queued_report_says_it_is_not_completion(self):
        queued = inbox.describe(inbox.Outcome("delivered", "queued"))
        self.assertTrue(queued.startswith("delivered (queued)"))
        self.assertIn("may still run if that turn is aborted", queued)
        self.assertEqual(inbox.describe(inbox.Outcome("delivered", "started")), "delivered (started)")
        for outcome in (inbox.Outcome("delivered", "started"), inbox.Outcome("delivered", "queued")):
            self.assertNotRegex(inbox.describe(outcome), r"done|complete|finished")
        self.assertTrue(inbox.describe(inbox.Outcome("unknown")).startswith("delivery unknown"))
        self.assertTrue(inbox.describe(inbox.Outcome("withdrawn")).startswith("unverified"))
        self.assertTrue(inbox.describe(inbox.Outcome("taken")).startswith("taken, no acknowledgement"))


class MarkerJudgement(unittest.TestCase):
    RECORD = {"started_at": "2026-12-12T10:00:00+00:00", "pi_session_id": "sid-1"}

    def marker(self, **change):
        found = {"protocol": 1, "pid": 4242, "start_time": "777", "pid_ns": "pid:[1]",
                 "pi_session_id": "sid-1", "session_file": "/s/sid-1.jsonl",
                 "written_at": "2026-12-12T10:00:00.250Z"}
        found.update(change)
        return found

    # The launch wrapper 4000 runs the sandbox 4100, which runs Pi 4242.
    PARENTS = {4242: 4100, 4100: 4000, 4000: 1, 5000: 1}

    def judge(self, marker, record=None, alive=True, start="777", ns="pid:[1]", age=None):
        return inbox.judge_marker(marker, record or self.RECORD, alive=lambda pid: alive,
                                  start_of=lambda pid: start, pid_ns=ns,
                                  parent_of=self.PARENTS.get, age=age)

    def test_a_live_current_marker_counts(self):
        self.assertEqual(self.judge(self.marker()), ("ready", None))
        no_id = {"started_at": "2026-12-12T10:00:00+00:00"}
        self.assertEqual(self.judge(self.marker(pi_session_id="other"), record=no_id), ("ready", None),
                         "a record without a Pi session ID has nothing to compare")

    def test_a_stale_marker_is_not_trusted(self):
        cases = {
            "its process is gone": self.judge(self.marker(), alive=False),
            "start time differs": self.judge(self.marker(), start="778"),
            "another Pi session": self.judge(self.marker(pi_session_id="sid-2")),
            "predates": self.judge(self.marker(written_at="2026-12-12T09:59:59.900Z")),
            "another PID namespace": self.judge(self.marker(), ns="pid:[2]"),
            "this protocol": self.judge(self.marker(protocol=2)),
            "no process start time": self.judge(self.marker(start_time=None)),
            "names no process": self.judge(self.marker(pid="4242")),
            "names no process ": self.judge(self.marker(pid=2 ** 31)),
            "not the session's own Pi": self.judge(self.marker(), record={**self.RECORD, "session_pid": 5000}),
            "not the session's own Pi ": self.judge(
                self.marker(), record={**self.RECORD, "session_pid": 4000, "session_pid_start": "1"}),
            "stopped refreshing": self.judge(self.marker(), age=inbox.HEARTBEAT_STALE_SECONDS + 1),
        }
        for words, (state, why) in cases.items():
            self.assertEqual(state, "stale", words)
            self.assertIn(words.strip(), why)

    def test_the_session_s_own_pi_counts_through_its_launch_chain(self):
        for root in (4000, 4100, 4242):
            record = {**self.RECORD, "session_pid": root, "session_pid_start": "777"}
            self.assertEqual(self.judge(self.marker(), record=record, age=1.0), ("ready", None), root)

    # SPEC-vomy: an OpenSpec-fenced Pi is PID 3 in the fence's namespace pid:[9];
    # the host (pid:[1]) sees it as 4242, under the launch wrapper 4000.
    FENCED = {"started_at": "2026-12-12T10:00:00+00:00", "pi_session_id": "sid-1",
              "session_pid": 4000, "session_pid_start": "100", "session_pid_ns": "pid:[1]"}
    STARTS = {4242: "777", 4000: "100"}

    def judge_fenced(self, record=None, running=(4242, 4000), seen=None, starts=None):
        asked = []
        def locate(pid, ns):
            asked.append((pid, ns))
            return (seen if seen is not None else {(3, "pid:[9]"): 4242}).get((pid, ns))
        found = starts or self.STARTS
        verdict = inbox.judge_marker(self.marker(pid=3, pid_ns="pid:[9]"), record or self.FENCED,
                                     alive=lambda pid: pid in running, start_of=found.get,
                                     pid_ns="pid:[1]", parent_of=self.PARENTS.get, age=1.0, locate=locate)
        return verdict, asked

    def test_a_fenced_live_pi_counts_under_its_host_pid(self):
        verdict, asked = self.judge_fenced()
        self.assertEqual(verdict, ("ready", None))
        self.assertEqual(asked, [(3, "pid:[9]")])

    def test_a_fenced_marker_is_checked_like_any_other_once_located(self):
        cases = {
            "its process is gone": self.judge_fenced(running=(4000,))[0],
            "start time differs": self.judge_fenced(starts={4242: "778", 4000: "100"})[0],
            "not the session's own Pi": self.judge_fenced(seen={(3, "pid:[9]"): 5000},
                                                          starts={5000: "777", 4000: "100"},
                                                          running=(5000, 4000))[0],
        }
        for words, (state, why) in cases.items():
            self.assertEqual(state, "stale", words)
            self.assertIn(words, why)

    def test_a_fenced_dead_pi_is_gone_when_its_session_started_here(self):
        state, why = self.judge_fenced(seen={})[0]
        self.assertEqual(state, "stale")
        self.assertIn("its process is gone", why)

    def test_a_fenced_marker_that_cannot_be_seen_from_here_is_not_trusted(self):
        elsewhere = {**self.FENCED, "session_pid_ns": "pid:[5]"}
        for record in (elsewhere, {k: v for k, v in self.FENCED.items() if k != "session_pid_ns"}):
            state, why = self.judge_fenced(record=record, seen={})[0]
            self.assertEqual(state, "stale")
            self.assertIn("cannot be checked from here", why)
        state, why = inbox.judge_marker(self.marker(pid=3, pid_ns="pid:[9]"), self.FENCED, alive=lambda pid: True,
                                        start_of=lambda pid: "777", pid_ns="pid:[1]")
        self.assertIn("cannot be checked from here", why, "without a locator nothing is mapped")

    def test_an_unfenced_marker_is_never_located(self):
        record = {**self.FENCED, "session_pid": 4000, "session_pid_start": "100"}
        verdict = inbox.judge_marker(self.marker(pid_ns="pid:[1]"), record, alive=lambda pid: pid in (4242, 4000),
                                     start_of=self.STARTS.get, pid_ns="pid:[1]", parent_of=self.PARENTS.get,
                                     locate=lambda pid, ns: self.fail("a marker of this namespace was located"))
        self.assertEqual(verdict, ("ready", None))

    def test_a_process_is_located_by_its_innermost_pid_in_its_namespace(self):
        with tempfile.TemporaryDirectory() as tmp:
            proc = Path(tmp)
            def process(pid, ns, nspid):
                (proc / str(pid) / "ns").mkdir(parents=True)
                (proc / str(pid) / "ns" / "pid").symlink_to(ns)
                (proc / str(pid) / "status").write_text(f"Name:\tpi\nNSpid:\t{nspid}\nVmRSS:\t1 kB\n")
            process(4100, "pid:[9]", "4100\t1")
            process(4242, "pid:[9]", "4242\t3")
            process(3, "pid:[1]", "3")            # the host's own PID 3 is another process
            process(5000, "pid:[8]", "5000\t3")   # PID 3 of another fence
            (proc / "self").mkdir()
            (proc / "77").mkdir()                 # gone while scanning: no ns, no status
            self.assertEqual(inbox.locate_in_namespace(3, "pid:[9]", proc), 4242)
            self.assertEqual(inbox.locate_in_namespace(1, "pid:[9]", proc), 4100)
            self.assertIsNone(inbox.locate_in_namespace(2, "pid:[9]", proc))
            self.assertIsNone(inbox.locate_in_namespace(3, "pid:[7]", proc))
            self.assertIsNone(inbox.locate_in_namespace(3, "pid:[9]", proc / "missing"))
        own = inbox.locate_in_namespace(os.getpid(), os.readlink("/proc/self/ns/pid"))
        self.assertEqual(own, os.getpid(), "a process of this namespace is found under its own PID")

    def test_the_parent_and_age_are_read_from_the_system(self):
        self.assertEqual(inbox.process_parent(os.getpid()), os.getppid())
        self.assertIsNone(inbox.process_parent(2 ** 22 + 1))
        self.assertTrue(inbox.descends_from(os.getpid(), os.getppid(), inbox.process_parent))
        with tempfile.TemporaryDirectory() as tmp:
            self.assertIsNone(inbox.marker_age(tmp))
            (Path(tmp) / "ready.json").write_text("{}")
            os.utime(Path(tmp) / "ready.json", (100.0, 100.0))
            self.assertEqual(inbox.marker_age(tmp, now=lambda: 130.0), 30.0)


class Files(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = inbox.ensure_inbox(Path(self.tmp.name) / "sf-lead-x.pi-inbox")

    def tearDown(self):
        self.tmp.cleanup()

    def test_a_message_is_written_owner_only_and_whole(self):
        path = inbox.write_message(self.dir, ID, "Claim Bead SPEC-x")
        self.assertEqual(path.name, f"{ID}.msg.json")
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        self.assertEqual(json.loads(path.read_text()), {"id": ID, "text": "Claim Bead SPEC-x", "deliver": "prompt"})
        self.assertEqual(sorted(os.listdir(self.dir)), [path.name], "no temporary file is left")

    def test_a_message_expires_shortly_after_its_sender_stops_waiting(self):
        path = inbox.write_message(self.dir, ID, "bounded", wait=15, now=lambda: 1000.0)
        expected = int((1000.0 + 15 + inbox.EXPIRY_MARGIN_SECONDS) * 1000)
        self.assertEqual(json.loads(path.read_text())["expires_at"], expected)
        long = inbox.write_message(self.dir, "2-0123456789abcdef", "a long bound", wait=3600, now=lambda: 1000.0)
        self.assertLess(json.loads(long.read_text())["expires_at"], (1000.0 + inbox.MAX_EXPIRY_SECONDS) * 1000,
                        "never beyond the horizon the extension accepts")

    def test_non_ascii_text_is_measured_as_written(self):
        text = "ü" * 30000   # 60,000 bytes as UTF-8; six times that as JSON escapes
        path = inbox.write_message(self.dir, ID, text)
        self.assertEqual(json.loads(path.read_text(encoding="utf-8"))["text"], text)
        self.assertLessEqual(path.stat().st_size, inbox.MAX_BYTES)

    def test_a_rejection_reason_cannot_carry_terminal_escapes(self):
        rejected = self.dir / f"{ID}.rejected.json"
        rejected.write_text(json.dumps({"id": ID, "reason": "bad\x1b]0;owned\x07 file\n"}))
        os.chmod(rejected, 0o600)
        self.assertEqual(inbox.InboxFiles(self.dir).rejected(ID), "bad]0;owned file")

    def test_an_oversize_message_writes_nothing(self):
        with self.assertRaisesRegex(RuntimeError, "64 KiB"):
            inbox.write_message(self.dir, ID, "x" * inbox.MAX_BYTES)
        self.assertEqual(os.listdir(self.dir), [])

    def test_the_inbox_is_owner_only_and_never_a_link(self):
        self.assertEqual(stat.S_IMODE(os.lstat(self.dir).st_mode), 0o700)
        os.chmod(self.dir, 0o755)
        inbox.ensure_inbox(self.dir)
        self.assertEqual(stat.S_IMODE(os.lstat(self.dir).st_mode), 0o700)
        link = Path(self.tmp.name) / "linked.pi-inbox"
        link.symlink_to(self.dir)
        with self.assertRaisesRegex(RuntimeError, "not a directory"):
            inbox.ensure_inbox(link)

    def own(self, name, data):
        path = self.dir / name
        path.write_text(json.dumps(data))
        os.chmod(path, 0o600)
        return path

    def test_only_owner_only_regular_files_are_read(self):
        files = inbox.InboxFiles(self.dir)
        self.own("ledger.json", {"version": 1, "entries": [{"id": ID, "state": "started"}]})
        ack = self.own(f"{ID}.ack.json", {"id": ID, "status": "started"})
        self.assertEqual(files.ack(ID), "started")
        os.chmod(ack, 0o666)
        self.assertIsNone(files.ack(ID), "a world-writable acknowledgement is not evidence")
        target = Path(self.tmp.name) / "elsewhere.json"
        target.write_text(json.dumps({"id": ID, "status": "started"}))
        ack.unlink()
        ack.symlink_to(target)
        self.assertIsNone(files.ack(ID), "a linked acknowledgement is not followed")
        ack.unlink()
        os.link(target, ack)
        os.chmod(ack, 0o600)
        self.assertIsNone(files.ack(ID), "a hard-linked acknowledgement is not evidence")

    def test_a_forged_acknowledgement_while_the_message_waits_proves_nothing(self):
        files = inbox.InboxFiles(self.dir)
        inbox.write_message(self.dir, ID, "still waiting", wait=15)
        self.own(f"{ID}.ack.json", {"id": ID, "status": "started"})
        self.own("ledger.json", {"version": 1, "entries": [{"id": ID, "state": "started"}]})
        self.assertIsNone(files.ack(ID), "the message has not been taken")
        clock = Clock()
        self.assertEqual(inbox.await_outcome(files, ID, 2, clock=clock, sleep=clock.sleep, interval=0.5),
                         inbox.Outcome("withdrawn"), "it is withdrawn, never reported delivered")
        # Taken, but the ledger says otherwise: still no evidence.
        self.own("ledger.json", {"version": 1, "entries": [{"id": ID, "state": "taken"}]})
        self.assertIsNone(files.ack(ID))
        self.own("ledger.json", {"version": 1, "entries": [{"id": ID, "state": "started"}]})
        self.assertEqual(files.ack(ID), "started", "taken and recorded in the ledger: it counts")

    def test_a_traversing_session_name_is_refused(self):
        record = self.dir.parent / "sessions" / "w.json"
        self.assertEqual(inbox.inbox_dir(record, "sf-lead-spec-x-20261212t101010-ab12"),
                         record.parent / "sf-lead-spec-x-20261212t101010-ab12.pi-inbox")
        for name in ("../victim", "a/b", "..", ".hidden", "", "W", None):
            with self.assertRaisesRegex(RuntimeError, "not a valid session name"):
                inbox.inbox_dir(record, name)

    def test_withdraw_and_claim_cannot_both_succeed(self):
        files = inbox.InboxFiles(self.dir)
        path = inbox.write_message(self.dir, ID, "once")
        os.rename(path, self.dir / f"{ID}.msg.taken")   # the reader claims it
        self.assertFalse(files.withdraw(ID))
        inbox.write_message(self.dir, "2-0123456789abcdef", "twice")
        self.assertTrue(files.withdraw("2-0123456789abcdef"))
        self.assertFalse(files.pending("2-0123456789abcdef"))

    def test_the_shipped_lifecycle_extension_declares_the_protocol(self):
        self.assertEqual(inbox.lifecycle_protocol(ROOT), inbox.PROTOCOL)
        older = Path(self.tmp.name) / "older"
        (older / ".pi/extensions").mkdir(parents=True)
        (older / ".pi/extensions/nogging-lifecycle.ts").write_text("export default function () {}\n")
        self.assertIsNone(inbox.lifecycle_protocol(older))
        self.assertIsNone(inbox.lifecycle_protocol(Path(self.tmp.name) / "missing"))
        # A launch reads the protocol from its snapshot copy, not the worktree.
        snapshot = Path(self.tmp.name) / "snap.ts"
        snapshot.write_text((ROOT / inbox.LIFECYCLE_PATH).read_text())
        self.assertEqual(inbox.lifecycle_protocol(older, extension=snapshot), inbox.PROTOCOL)
        self.assertIsNone(inbox.lifecycle_protocol(ROOT, extension=Path(self.tmp.name) / "none.ts"))


if __name__ == "__main__":
    unittest.main()
