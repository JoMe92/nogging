"""The host-wide test slots: taking one, the ordered wait queue, the timeout, a dead
holder, the width per slot and what `run-quiet` counts as a suite. Real `flock`
calls in a private temporary directory; the clock and the sleep are fakes."""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
import testing_slots as s


class Clock:
    """A fake monotonic clock; `sleep` advances it and runs an optional hook."""

    def __init__(self, on_sleep=None):
        self.now, self.sleeps, self.on_sleep = 100.0, [], on_sleep

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.now += seconds
        if self.on_sleep:
            self.on_sleep(len(self.sleeps))


class Base(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = os.path.join(temporary.name, "slots")
        self.fds = []
        self.addCleanup(self.close_all)

    def close_all(self):
        for fd in self.fds:
            try:
                os.close(fd)
            except OSError:
                pass

    def hold(self, stage):
        fd = s.try_acquire(self.root, 2, stage)
        self.assertIsNotNone(fd)
        self.fds.append(fd)
        return fd

    def queued(self):
        return [n for n in os.listdir(os.path.join(self.root, s.QUEUE)) if not n.startswith(".")]


class Acquire(Base):
    def test_a_free_slot_is_taken_at_once_and_leaves_no_ticket(self):
        clock, waits = Clock(), []
        fd, waited = s.acquire(self.root, 2, "changed", 60, lambda *a: waits.append(a),
                               clock=clock, sleep=clock.sleep)
        self.fds.append(fd)
        self.assertIsNotNone(fd)
        self.assertEqual((waited, waits, clock.sleeps), (0.0, [], []))
        self.assertEqual(s.holders(self.root, 2), ["changed"])
        self.assertEqual(self.queued(), [])

    def test_no_free_slot_prints_one_waiting_line_then_times_out(self):
        s.prepare(self.root)
        self.hold("bead")
        self.hold("commit")
        clock, waits = Clock(), []
        fd, waited = s.acquire(self.root, 2, "changed", 12, lambda *a: waits.append(a), poll=5,
                               clock=clock, sleep=clock.sleep)
        self.assertIsNone(fd)
        self.assertEqual(waited, 12)
        self.assertEqual(waits, [(["bead", "commit"], 1)])
        self.assertEqual(clock.sleeps, [5, 5, 2])
        self.assertEqual(self.queued(), [])

    def test_a_dead_holder_frees_its_slot_without_cleanup(self):
        s.prepare(self.root)
        self.hold("bead")
        dying = self.hold("full")
        clock = Clock(on_sleep=lambda n: os.close(dying) if n == 1 else None)
        fd, waited = s.acquire(self.root, 2, "changed", 60, poll=5, clock=clock, sleep=clock.sleep)
        self.fds.append(fd)
        self.assertIsNotNone(fd)
        self.assertEqual(waited, 5)
        self.assertEqual(sorted(s.holders(self.root, 2)), ["bead", "changed"])

    def test_an_earlier_waiter_goes_first(self):
        s.prepare(self.root)
        self.hold("bead")
        earlier_fd, earlier = s.join_queue(self.root, now_ns=lambda: 1)
        self.fds.append(earlier_fd)
        clock, waits = Clock(on_sleep=lambda n: s.leave_queue(self.root, earlier_fd, earlier) if n == 2 else None), []
        fd, waited = s.acquire(self.root, 2, "changed", 60, lambda *a: waits.append(a), poll=5,
                               clock=clock, sleep=clock.sleep)
        self.fds.append(fd)
        # one slot is free, but the earlier waiter holds the first place until it leaves
        self.assertEqual(waits, [(["bead"], 2)])
        self.assertEqual(waited, 10)
        self.assertEqual(sorted(s.holders(self.root, 2)), ["bead", "changed"])

    def test_unusable_slot_directory_raises(self):
        with open(self.root, "w"):
            pass
        with self.assertRaises(s.SlotsUnusable):
            s.acquire(self.root, 2, "changed", 1)


class Queue(Base):
    def test_position_counts_live_waiters_ahead_and_drops_dead_tickets(self):
        s.prepare(self.root)
        first_fd, first = s.join_queue(self.root, now_ns=lambda: 1)
        dead_fd, dead = s.join_queue(self.root, now_ns=lambda: 2)
        os.close(dead_fd)   # a waiter killed while it waited
        mine_fd, mine = s.join_queue(self.root, now_ns=lambda: 3)
        self.fds += [first_fd, mine_fd]
        self.assertEqual(s.position(self.root, mine), 2)
        self.assertEqual(sorted(self.queued()), sorted([first, mine]))
        self.assertEqual(s.position(self.root, first), 1)


class ReadOnly(Base):
    """What the Console's health panel reads: holders with their stage and age, the queue
    length, and a slot directory it would refuse. None of it may create or remove a file."""

    def listing(self):
        return sorted((path, os.stat(os.path.join(path, name)).st_mtime_ns, name)
                      for path, _dirs, names in os.walk(self.root) for name in names)

    def test_slot_holders_are_named_by_stage_with_when_they_took_it(self):
        s.prepare(self.root)
        self.hold("bead")
        os.utime(os.path.join(self.root, "slot.1"), (1_000_000.0, 1_000_000.0))
        self.assertEqual(s.held_slots(self.root, 2), [{"slot": 1, "stage": "bead", "since": 1_000_000.0}])
        self.assertEqual(s.holders(self.root, 2), ["bead"])

    def test_the_queue_counts_live_waiters_and_removes_nothing(self):
        s.prepare(self.root)
        live = [s.join_queue(self.root, now_ns=lambda n=n: n) for n in (1, 3)]
        self.fds += [fd for fd, _ in live]
        dead_fd, _ = s.join_queue(self.root, now_ns=lambda: 2)
        os.close(dead_fd)
        before = self.listing()
        self.assertEqual(s.waiting(self.root), 2)
        self.assertEqual(self.listing(), before, "a dead ticket is left for a waiting run to remove")

    def test_a_missing_directory_is_empty_and_is_not_created(self):
        self.assertFalse(s.readable(self.root))
        self.assertEqual((s.waiting(self.root), s.held_slots(self.root, 2)), (0, []))
        self.assertFalse(os.path.exists(self.root))

    def test_a_directory_it_would_refuse_is_unusable(self):
        os.mkdir(self.root, 0o755)
        os.chmod(self.root, 0o755)
        with self.assertRaises(s.SlotsUnusable):
            s.readable(self.root)


class Width(unittest.TestCase):
    def test_cores_split_over_slots_at_least_one(self):
        self.assertEqual([s.jobs_per_slot(c, n) for c, n in ((4, 2), (4, 1), (3, 2), (1, 2), (0, 2), (8, 0))],
                         [2, 4, 1, 1, 1, 8])


class Suite(unittest.TestCase):
    def test_suites_and_builds(self):
        for argv in (["scripts/test"], ["./scripts/test", "--only", "a.test.sh"], ["/r/scripts/test-changed"],
                     ["bash", "scripts/x.test.sh"], ["python3", "-m", "pytest", "-q"], ["pytest"],
                     ["make", "-j2", "check"], ["npm", "test"], ["pnpm", "run", "build"], ["node", "--test", "t"],
                     ["cargo", "test"], ["go", "build", "./..."], ["env", "A=1", "scripts/test"],
                     ["nice", "-n", "10", "timeout", "600", "scripts/test"], ["FOO=1", "python3", "scripts/lib/a_test.py"]):
            self.assertTrue(s.suite_command(argv), argv)

    def test_other_commands_and_nogg_test(self):
        for argv in ([], ["ls"], ["scripts/nogg", "test", "changed"], ["test", "-f", "x"], ["npm", "install"],
                     ["make"], ["node", "server.js"], ["git", "status"], ["bash", "-c", "echo"], ["env"]):
            self.assertFalse(s.suite_command(argv), argv)


if __name__ == "__main__":
    unittest.main()
