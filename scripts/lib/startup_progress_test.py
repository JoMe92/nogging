"""Unit tests for the startup progress helper (TASK-ORF-003): quiet paths, phase names and
timeout wording. In process; a fake stream carries the output, and waits are on events, not sleeps."""
import threading
import unittest

import startup_progress as sp


class Stream:
    def __init__(self, tty=False):
        self.lines, self.tty, self.seen = [], tty, threading.Condition()

    def isatty(self):
        return self.tty

    def write(self, text):
        with self.seen:
            self.lines.extend(t for t in text.splitlines() if t)
            self.seen.notify_all()

    def flush(self):
        pass

    def wait_for(self, count, limit=10):
        with self.seen:
            return self.seen.wait_for(lambda: len(self.lines) >= count, limit)


FAST = {"NOGG_PROGRESS_DELAY": "0", "NOGG_PROGRESS_INTERVAL": "0.05"}


class WantedTest(unittest.TestCase):
    def test_a_terminal_is_shown_progress_and_a_pipe_is_not(self):
        self.assertTrue(sp.wanted({}, Stream(tty=True)))
        self.assertFalse(sp.wanted({}, Stream(tty=False)))

    def test_explicit_switches_win(self):
        self.assertTrue(sp.wanted({"NOGG_PROGRESS": "1"}, Stream(tty=False)))
        self.assertFalse(sp.wanted({"NOGG_PROGRESS": "0"}, Stream(tty=True)))
        self.assertFalse(sp.wanted({"NOGG_QUIET": "1", "NOGG_PROGRESS": "1"}, Stream(tty=True)))

    def test_a_stream_without_isatty_is_quiet(self):
        self.assertFalse(sp.wanted({}, object()))


class PhaseTest(unittest.TestCase):
    def test_the_first_phase_is_announced_at_once_with_the_command_name(self):
        out = Stream()
        progress = sp.StartupProgress("recover", out, {"NOGG_PROGRESS_DELAY": "60"})
        with progress.phase("reading Beads from the tracker"):
            self.assertEqual(out.lines, ["recover: starting: reading Beads from the tracker"])

    def test_a_known_timeout_is_worded(self):
        out = Stream()
        progress = sp.StartupProgress("doctor", out, {"NOGG_PROGRESS_DELAY": "60"})
        with progress.phase("probing the Codex sandbox", timeout=30):
            pass
        self.assertEqual(out.lines, ["doctor: starting: probing the Codex sandbox (times out after 30s)"])

    def test_wait_reports_only_the_safe_observation_and_elapsed_time(self):
        out = Stream()
        def state():
            return "managed sync activity observed; the cause of the wait is unknown"
        progress = sp.StartupProgress("bead write", out, FAST)
        with progress.phase("writing Bead claim", observe=state):
            self.assertTrue(out.wait_for(2))
        self.assertIn("managed sync activity observed", out.lines[1])
        self.assertIn("so far", out.lines[1])
        self.assertNotIn("pid", out.lines[1].casefold())

    def test_a_later_phase_that_finishes_before_the_delay_is_not_announced(self):
        out = Stream()
        progress = sp.StartupProgress("recover", out, {"NOGG_PROGRESS_DELAY": "60"})
        with progress.phase("one"):
            pass
        with progress.phase("two"):
            pass
        self.assertEqual(out.lines, ["recover: starting: one"])

    def test_a_later_phase_that_outlasts_the_delay_is_named_while_it_blocks(self):
        out = Stream()
        progress = sp.StartupProgress("recover", out, FAST)
        with progress.phase("one"):
            pass
        with progress.phase("checking sessions"):
            self.assertTrue(out.wait_for(2))
            self.assertEqual(out.lines[1], "recover: checking sessions")

    def test_a_long_phase_repeats_with_elapsed_time_not_a_line_per_record(self):
        out = Stream()
        progress = sp.StartupProgress("recover", out, FAST)
        with progress.phase("reading Beads"):
            self.assertTrue(out.wait_for(3))
        self.assertIn("so far", out.lines[1])
        self.assertTrue(out.lines[1].startswith("recover: still reading Beads, "))

    def test_nothing_is_printed_after_a_phase_ends(self):
        out = Stream()
        progress = sp.StartupProgress("recover", out, FAST)
        with progress.phase("one"):
            self.assertTrue(out.wait_for(2))
        count = len(out.lines)
        progress.close()
        done = threading.Event()
        done.wait(0.3)
        self.assertLessEqual(len(out.lines) - count, 1)   # at most a line already in flight
        count = len(out.lines)
        done.wait(0.3)
        self.assertEqual(len(out.lines), count)

    def test_an_exception_leaves_the_phase_and_propagates(self):
        out = Stream()
        progress = sp.StartupProgress("recover", out, {"NOGG_PROGRESS_DELAY": "60"})
        with self.assertRaises(SystemExit) as raised:
            with progress.phase("one"):
                raise SystemExit(3)
        self.assertEqual(raised.exception.code, 3)
        self.assertIsNone(progress.current)

    def test_a_closed_stream_never_changes_a_result(self):
        class Closed(Stream):
            def write(self, text):
                raise ValueError("I/O operation on closed file")
        progress = sp.StartupProgress("recover", Closed(), {"NOGG_PROGRESS_DELAY": "60"})
        with progress.phase("one"):
            pass

    def test_bad_timing_values_fall_back(self):
        progress = sp.StartupProgress("x", Stream(), {"NOGG_PROGRESS_DELAY": "soon", "NOGG_PROGRESS_INTERVAL": "-1"})
        self.assertEqual((progress.delay, progress.interval), (sp.DEFAULT_DELAY, sp.DEFAULT_INTERVAL))


if __name__ == "__main__":
    unittest.main()
