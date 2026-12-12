"""Unit checks of the pure compact-read logic: filters, age, sanitising and invalid input."""
import os
import sys
import unittest
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
import session_view as v

NOW = datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc)


def stamp(**delta):
    return (NOW - timedelta(**delta)).isoformat()


def rec(name, state="running", bead="SPEC-a", role="lead", **more):
    return {"name": name, "state": state, "bead_id": bead, "role": role, "started_at": stamp(hours=2), **more}


def make(name, state="running", unknown=False, **more):
    return v.row(rec(name, state, **more), state, unknown, NOW)


class Filters(unittest.TestCase):
    def test_running_keeps_uncertain_liveness(self):
        rows = [make("a"), make("b", "stopped"), make("c", unknown=True), make("d", "failed")]
        self.assertEqual([r["name"] for r in rows if v.keep(r, running=True)], ["a", "c"])

    def test_filters_intersect(self):
        rows = [make("a", bead="X", role="lead"), make("b", bead="X", role="specialist:backend-engineer"),
                make("c", bead="Y", role="specialist:backend-engineer")]
        got = [r["name"] for r in rows if v.keep(r, bead="X", role="specialist")]
        self.assertEqual(got, ["b"])
        self.assertEqual([r["name"] for r in rows if v.keep(r, role="specialist:backend-engineer")], ["b", "c"])
        self.assertEqual([r["name"] for r in rows if v.keep(r, bead="nope")], [])

    def test_loop_role_label(self):
        row = make("l", role="loop", loop_name="nightly")
        self.assertEqual(row["role"], "loop:nightly")
        self.assertTrue(v.keep(row, role="loop"))


class Window(unittest.TestCase):
    def test_never_hides_an_active_row(self):
        rows = [make(f"live{i}") for i in range(12)] + [make(f"old{i}", "stopped", ended_at=stamp(days=i + 1)) for i in range(9)]
        shown, omitted = v.window(rows, recent=3)
        self.assertEqual(sum(r["active"] for r in shown), 12)
        self.assertEqual(len(shown), 15)
        self.assertEqual(omitted, 6)
        self.assertEqual([r["name"] for r in shown if not r["active"]], ["old0", "old1", "old2"])

    def test_brief_keeps_role_and_status(self):
        lines = v.brief_lines([make("a", role="specialist:architect"), make("b", unknown=True)])
        self.assertIn("specialist:architect", lines[1])
        self.assertIn("running?", lines[2])
        self.assertTrue(lines[-1].startswith("? liveness"))
        self.assertEqual(v.brief_lines([]), ["no matching sessions"])


class Age(unittest.TestCase):
    def test_age_text_and_unknown(self):
        self.assertEqual(v.age_text(5), "5s")
        self.assertEqual(v.age_text(600), "10m")
        self.assertEqual(v.age_text(7200), "2h")
        self.assertEqual(v.age_text(3 * 86400), "3d")
        self.assertEqual(v.age_text(None), "unknown")

    def test_unreadable_and_future_clocks_are_unknown(self):
        self.assertIsNone(v.age_seconds("not a time", NOW))
        self.assertIsNone(v.age_seconds("2026-12-12T11:00:00", NOW))      # no zone: not guessed
        self.assertIsNone(v.age_seconds((NOW + timedelta(hours=1)).isoformat(), NOW))
        self.assertEqual(v.age_seconds("2026-12-12T11:00:00Z", NOW), 3600)
        self.assertIsNone(v.age_seconds(None, NOW))


class Sanitising(unittest.TestCase):
    def test_row_strips_control_characters_and_redacts(self):
        row = v.row(rec("n\x1b[31mame\n", owner="me token=abc123secret", working_dir="/tmp/\x07x"), "running", False, NOW,
                    redact=lambda t: t.replace("abc123secret", "***"))
        self.assertNotIn("\x1b", row["name"])
        self.assertNotIn("\n", row["name"])
        self.assertNotIn("abc123secret", row["owner"])
        self.assertNotIn("\x07", row["working_dir"])

    def test_tail_strips_screen_escapes_and_bounds(self):
        text = "\x1b[38;5;216mhello\x1b[39m\x1b[24;1H\r\n" + "\n".join(f"line {i} café →" for i in range(2000))
        lines, notes = v.tail_lines(text, 5)
        self.assertEqual(len(lines), 5)
        self.assertEqual(lines[-1], "line 1999 café →")
        self.assertTrue(any("last 5" in n for n in notes))
        self.assertFalse(any("\x1b" in l for l in lines))

    def test_tail_redacts_secret_shapes(self):
        lines, _ = v.tail_lines("export API_TOKEN=supersecretvalue12345\n", 3)
        self.assertNotIn("supersecretvalue12345", "".join(lines))

    def test_tail_lines_are_capped(self):
        lines, _ = v.tail_lines("x" * 10000, 3)
        self.assertLessEqual(len(lines[0]), v.TAIL_LINE_CHARS)


class Since(unittest.TestCase):
    CUT = datetime(2026, 12, 12, 10, 0, tzinfo=timezone.utc)

    def test_filters_by_stamp_and_follows_continuations(self):
        text = ("2026-12-12T09:00:00Z early\n  continuation of early\n"
                "2026-12-12T10:30:00Z late\n  continuation of late\n[2026-12-12T12:00:00+00:00] later\n")
        lines, notes = v.since_lines(text, self.CUT)
        self.assertEqual([l.strip() for l in lines],
                         ["2026-12-12T10:30:00Z late", "continuation of late", "[2026-12-12T12:00:00+00:00] later"])
        self.assertEqual(notes, [])

    def test_no_timestamps_is_stated_not_guessed(self):
        lines, notes = v.since_lines("plain output\nmore\n", self.CUT)
        self.assertEqual(lines, [])
        self.assertTrue(any("no line" in n for n in notes))

    def test_unzoned_clock_is_counted_not_compared(self):
        lines, notes = v.since_lines("2026-12-12 11:00:00 local clock\n2026-12-12T11:00:00Z ok\n", self.CUT)
        self.assertEqual(lines, ["2026-12-12T11:00:00Z ok"])
        self.assertTrue(any("no zone" in n for n in notes))


class Summary(unittest.TestCase):
    def events(self, *items):
        return [{"event": e, "timestamp": t, "source": s, "excerpt": x} for e, t, s, x in items]

    def test_signal_with_age_and_pull_request(self):
        ev = self.events(("turn_start", stamp(hours=1), "claude-hook", None),
                         ("done", stamp(minutes=30), "session-signal", "PR #42 open"),
                         ("turn_end", stamp(minutes=10), "claude-hook", "all done"))
        out = "\n".join(v.summary(rec("s"), "running", ev, NOW))
        self.assertIn("last event: turn_end 10m ago", out)
        self.assertIn("last signal: done 30m ago, #42: PR #42 open", out)
        self.assertIn("not verified", out)

    def test_old_signal_is_labelled_old(self):
        ev = self.events(("blocked", stamp(days=2), "session-signal", "needs a decision"))
        out = "\n".join(v.summary(rec("s"), "stopped", ev, NOW))
        self.assertIn("blocked 2d ago (old)", out)

    def test_lifecycle_prose_is_not_a_signal(self):
        ev = self.events(("turn_end", stamp(minutes=5), "claude-hook", "we are done"))
        out = "\n".join(v.summary(rec("s"), "idle", ev, NOW))
        self.assertIn("last signal: none recorded", out)

    def test_no_event_stream_says_unknown(self):
        out = "\n".join(v.summary(rec("s"), "failed", [], NOW))
        self.assertIn("last event: unknown (no readable event stream)", out)
        self.assertNotIn("done", out.split("\n", 1)[1].replace("last signal: none recorded", ""))

    def test_unmatched_clock_is_named(self):
        ev = self.events(("done", (NOW + timedelta(hours=3)).isoformat(), "session-signal", "PR #1 open"))
        out = "\n".join(v.summary(rec("s"), "running", ev, NOW))
        self.assertIn("at an unmatched clock", out)

    def test_truncation_is_stated(self):
        out = "\n".join(v.summary(rec("s"), "running", [], NOW, truncated=True))
        self.assertIn("newest part only", out)


class Document(unittest.TestCase):
    def test_json_is_complete_and_stable(self):
        rows = [make("b", started_at=None), make("a")]
        doc = v.document(rows, ["NOTE: x"])
        self.assertEqual(doc["count"], 2)
        self.assertEqual(doc["schema"], v.SCHEMA)
        self.assertEqual(doc["sessions"], v.document(list(reversed(rows)), ["NOTE: x"])["sessions"])


if __name__ == "__main__":
    unittest.main()
