import importlib.util
import json
import os
import tempfile
import sys
import time
import unittest
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

MODULE = Path(__file__).with_name("session_signals.py")
sys.path.insert(0, str(MODULE.parent))   # session_signals reads the pull request grammar beside it
spec = importlib.util.spec_from_file_location("session_signals", MODULE)
sig = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sig)

STAMP = "2026-10-30T10:00:00Z"


def pem(edge, kind=""):
    """A PEM marker built at runtime: the credential scan refuses the literal."""
    return f"-----{edge} {kind}PRIVATE" + " KEY-----"


class SessionNameTests(unittest.TestCase):
    """The one session name rule (TASK-AIJ-004): no value that could leave the sessions directory."""

    def test_refuses_what_no_launch_makes(self):
        for value in ("", ".x", "a\n", "a\x00b", "\x00", None, 7, b"abc", ["a"],
                      "../x", "a/b", "/tmp/x", "..", "Sf-lead", "a" * 202):
            with self.subTest(value=value):
                self.assertFalse(sig.is_session_name(value))

    def test_accepts_launch_names(self):
        for value in ("sf-lead-spec-abc-20261216t120000-0a1b", "nogg-orchestrator-nogging", "a" * 201, "0_x"):
            with self.subTest(value=value):
                self.assertTrue(sig.is_session_name(value))


class ExcerptTests(unittest.TestCase):
    def test_single_line_control_free_bounded_and_scrubbed(self):
        text = "a\nb\t\x07c owner@example.com " + "x" * 400
        out = sig.clean_excerpt(text, lambda s: s.replace("b", "B"))
        self.assertTrue(out.startswith("a B c ***EMAIL*** "))
        self.assertLessEqual(len(out), 300)
        self.assertNotRegex(out, r"[\x00-\x1f]")

    def test_secret_shapes_go_without_any_help_from_redact(self):
        for leak in ("token: s3cr3tvalue", '"api_key": "s3cr3tvalue"', "Authorization: Basic s3cr3tvalue",
                     "password=s3cr3tvalue", "ghp_" + "a" * 36, "sk-ant-" + "b" * 30, "glpat-" + "c" * 20,
                     "https://user:s3cr3tvalue@host/x", "aB3" * 14,
                     pem("BEGIN", "RSA ") + "\ns3cr3tvalue\nmore\n" + pem("END", "RSA "),
                     pem("BEGIN") + "\ns3cr3tvalue cut off here"):
            out = sig.clean_excerpt(f"saw {leak} there")
            self.assertIn("***REDACTED***", out, leak)
            self.assertNotIn("s3cr3tvalue", out, leak)

    def test_ordinary_text_and_heads_stay(self):
        for text in ("max_tokens: 4096", "author: a teammate", "head " + "a1b2c3d4" * 5, "sf-lead-spec-rn7m-20261030"):
            self.assertEqual(sig.clean_excerpt(text), text)

    def test_an_address_with_a_wide_character_goes_whole(self):
        self.assertEqual(sig.clean_excerpt("j\u00f6nas@b\u00fccher.de"), "***EMAIL***")

    def test_size_cannot_stall_it(self):
        started = time.monotonic()
        for text in ("a" * 256 * 1024, "a-" * 128 * 1024, "." * 256 * 1024):
            sig.clean_excerpt(text, lambda s: s)
        self.assertLess(time.monotonic() - started, 2)

    def test_a_secret_across_the_limit_is_still_seen_whole(self):
        out = sig.clean_excerpt("x " * 148 + "ghp_" + "a" * 36)
        self.assertNotIn("ghp_", out)

    def test_non_text_and_blank_are_none(self):
        self.assertIsNone(sig.clean_excerpt(None))
        self.assertIsNone(sig.clean_excerpt(" \n\t "))


class PayloadTests(unittest.TestCase):
    def test_junk_oversize_and_non_object_payloads_are_empty(self):
        self.assertEqual({}, sig.read_payload(b"{broken"))
        self.assertEqual({}, sig.read_payload(b"[1, 2]"))
        self.assertEqual({}, sig.read_payload(None))
        big = b'{"error": "x", "pad": "' + b"y" * sig.STDIN_LIMIT + b'"}'
        self.assertEqual({}, sig.read_payload(big))

    def test_idle_prompt_is_not_recorded_but_questions_are(self):
        self.assertFalse(sig.is_recorded("needs_input", {"notification_type": "idle_prompt"}))
        for kind in sig.QUESTION_NOTIFICATIONS:
            self.assertTrue(sig.is_recorded("needs_input", {"notification_type": kind}))
        self.assertTrue(sig.is_recorded("needs_input", {}))
        self.assertTrue(sig.is_recorded("turn_end", {"notification_type": "idle_prompt"}))

    def test_build_event_keeps_the_whitelist_only(self):
        payload = {"error": "rate_limit", "notification_type": "permission_prompt", "unknown": "x",
                   "background_tasks": [{"status": "running"}, {"status": "completed"}],
                   "last_assistant_message": "done"}
        event = sig.build_event("s1", "turn_end", payload, STAMP, "claude")
        self.assertEqual({"schema", "timestamp", "session", "event", "source", "error",
                          "notification_type", "background_tasks", "excerpt"}, set(event))
        self.assertEqual((2, "claude-hook", 1, "done"),
                         (event["schema"], event["source"], event["background_tasks"], event["excerpt"]))

    def test_build_event_survives_a_hostile_payload(self):
        event = sig.build_event("s1", "turn_end", {"error": 5, "background_tasks": "many",
                                                   "last_assistant_message": ["x"]}, STAMP)
        self.assertEqual((None, 0, None, "hook"),
                         (event["error"], event["background_tasks"], event["excerpt"], event["source"]))

    def test_signal_needs_a_known_kind_and_a_reason(self):
        self.assertEqual("session-signal", sig.build_signal("s1", "done", "PR open", STAMP)["source"])
        with self.assertRaises(ValueError):
            sig.build_signal("s1", "maybe", "x", STAMP)
        with self.assertRaises(ValueError):
            sig.build_signal("s1", "done", "  ", STAMP)


class CompletionTests(unittest.TestCase):
    CLEAN = {"dirty": False, "upstream": True, "ahead": 0}
    SESSION = {"role": "lead", "launch_prompt": "autonomous", "agent": "pi", "kickoff_sent_at": STAMP}

    def test_gaps_from_injected_facts(self):
        done = [{"event": "done"}]
        self.assertEqual([], sig.completion_gaps(self.CLEAN, done))
        self.assertEqual(["no-signal"], sig.completion_gaps(self.CLEAN, []))
        self.assertEqual(["dirty"], sig.completion_gaps(dict(self.CLEAN, dirty=True), done))
        self.assertEqual(["unpushed"], sig.completion_gaps(dict(self.CLEAN, ahead=2), done))
        self.assertEqual(["unpushed"], sig.completion_gaps(dict(self.CLEAN, upstream=False), done))
        self.assertEqual(["no-signal"], sig.completion_gaps(None, []), "unknown git proves no git gap")

    def test_the_message_is_fixed_and_names_each_gap(self):
        text = sig.guard_message(["dirty", "unpushed"])
        self.assertTrue(text.startswith("You are ending your turn with: uncommitted changes, unpushed commits. "))
        self.assertTrue(text.endswith("Do not answer with a plan."))

    def test_guard_scope(self):
        self.assertTrue(sig.guard_applies(self.SESSION, []))
        for change in ({"role": "planning"}, {"launch_prompt": "no-autonomous-claim"},
                       {"agent": "antigravity"}, {"kickoff_sent_at": None}):
            self.assertFalse(sig.guard_applies(dict(self.SESSION, **change), []), change)
        self.assertFalse(sig.guard_applies({}, []))

    def test_guard_bounds(self):
        for payload in ({"stop_hook_active": True}, {"stop_hook_active": False, "error": "rate_limit"},
                        {"stop_hook_active": False, "background_tasks": 1}):
            self.assertFalse(sig.guard_applies(self.SESSION, [], payload), payload)

    def test_a_signal_or_error_in_this_turn_excuses_the_stop(self):
        for excuse in ("blocked", "done", "turn_error"):
            self.assertFalse(sig.guard_applies(self.SESSION, [{"event": "turn_start"}, {"event": excuse}]), excuse)
            self.assertTrue(sig.guard_applies(self.SESSION, [{"event": excuse}, {"event": "turn_end"}]), excuse)
            self.assertTrue(sig.guard_applies(self.SESSION, [{"event": excuse}, {"event": "turn_start"}]), excuse)

    def test_a_stop_sequence_is_never_continued_twice(self):
        self.assertFalse(sig.guard_applies(self.SESSION, [{"event": "turn_start"}, {"event": "guard_continue"}]))
        self.assertTrue(sig.guard_applies(self.SESSION, [{"event": "guard_continue"}, {"event": "turn_start"}]))

    def test_a_hook_payload_blocks_only_with_an_explicit_false(self):
        self.assertTrue(sig.guard_applies(self.SESSION, [], {"stop_hook_active": False}))
        for payload in ({}, {"stop_hook_active": None}, {"stop_hook_active": "false"}):
            self.assertFalse(sig.guard_applies(self.SESSION, [], payload), payload)

    def test_this_turn_stops_at_the_last_turn_end(self):
        rows = [{"event": "done"}, {"event": "turn_end"}, {"event": "turn_start"}]
        self.assertEqual([{"event": "turn_start"}], sig.this_turn(rows))
        self.assertEqual([], sig.this_turn(rows[:2]))
        self.assertEqual(rows[:1], sig.this_turn(rows[:1]))
        self.assertEqual(["no-signal"], sig.completion_gaps(CompletionTests.CLEAN, sig.this_turn(rows[:2])))
        self.assertEqual([], sig.completion_gaps(CompletionTests.CLEAN, rows[:2]), "a finished Lead has no gap")


class StateTests(unittest.TestCase):
    def test_state_mapping(self):
        cases = {
            ("turn_start", None): "working",
            ("turn_end", None): "idle",
            ("turn_end", 2): "waiting_background",
            ("needs_input", None): "needs_input",
            ("session_end", None): "ended",
            ("mystery", None): "unknown",
        }
        for (name, background), state in cases.items():
            record = {"event": name, "background_tasks": background}
            self.assertEqual(state, sig.event_state(record), name)
        self.assertEqual("limit", sig.event_state({"event": "turn_error", "error": "rate_limit"}))
        self.assertEqual("idle", sig.event_state({"event": "turn_error", "error": "overloaded"}))

    def test_signals_are_not_states_and_are_skipped(self):
        self.assertIsNone(sig.event_state({"event": "done"}))
        state, record = sig.latest_state([{"event": "turn_end"}, {"event": "blocked"}])
        self.assertEqual(("idle", "turn_end"), (state, record["event"]))
        self.assertEqual((None, None), sig.latest_state([{"event": "done"}]))

    def test_a_signal_is_current_until_the_next_turn_starts(self):
        rows = [{"event": "turn_end"}, {"event": "blocked", "excerpt": "x"}]
        self.assertEqual("blocked", sig.current_signal(rows)["event"])
        self.assertIsNone(sig.current_signal(rows + [{"event": "turn_start"}]))

    def test_the_latest_explicit_signal_survives_later_turns(self):
        blocked = sig.build_signal("s1", "blocked", "rebase refused", STAMP)
        rows = [{"event": "turn_end"}, blocked, {"event": "turn_start"}, {"event": "turn_end"}]
        self.assertIsNone(sig.current_signal(rows), "the guard's view still forgets it at turn_start")
        self.assertEqual({"kind": "blocked", "reason": "rebase refused", "at": STAMP, "seq": 0},
                         sig.latest_explicit(rows))
        done = sig.build_signal("s1", "done", "fixed it", "2026-10-30T10:05:00Z")
        self.assertEqual("done", sig.latest_explicit([*rows, done])["kind"])
        self.assertIsNone(sig.latest_explicit([]))

    def test_same_second_signals_keep_their_append_order(self):
        blocked = sig.build_signal("s1", "blocked", "first", STAMP)
        again = sig.build_signal("s1", "blocked", "second", STAMP)
        done = sig.build_signal("s1", "done", "ok", STAMP)
        self.assertEqual(("done", 1), (sig.latest_explicit([blocked, done])["kind"], sig.latest_explicit([blocked, done])["seq"]))
        self.assertEqual("blocked", sig.latest_explicit([done, blocked])["kind"])
        self.assertEqual(("second", 1), (sig.latest_explicit([blocked, again])["reason"],
                                         sig.latest_explicit([blocked, again])["seq"]))
        later = sig.build_signal("s1", "blocked", "third", "2026-10-30T10:00:01Z")
        self.assertEqual(0, sig.latest_explicit([blocked, again, later])["seq"])

    def test_text_that_says_done_is_no_explicit_signal(self):
        excerpt = sig.build_event("s1", "turn_end", {"last_assistant_message": "done, PR #7 open"}, STAMP, "pi")
        hooked = {**sig.build_event("s1", "turn_end", {}, STAMP, "pi"), "event": "done"}
        self.assertIsNone(sig.latest_explicit([excerpt, hooked]))

    def test_a_guard_continuation_is_not_a_state(self):
        self.assertIsNone(sig.event_state({"event": "guard_continue"}))
        state, record = sig.latest_state([{"event": "turn_start"}, {"event": "guard_continue"}])
        self.assertEqual(("working", "turn_start"), (state, record["event"]))

    def test_read_events_never_blocks_or_follows_a_planted_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            fifo = Path(tmp) / "fifo.events.jsonl"
            os.mkfifo(fifo)
            self.assertEqual([], sig.read_events(fifo))
            real, link = Path(tmp) / "real", Path(tmp) / "link.events.jsonl"
            real.write_text('{"event":"turn_end"}\n')
            link.symlink_to(real)
            self.assertEqual([], sig.read_events(link))

    def test_read_events_skips_junk_and_missing_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "s1.events.jsonl"
            path.write_text('{"event":"turn_end"}\njunk\n{"event":5}\n[1]\n{"event":"turn_start"}\n')
            self.assertEqual(["turn_end", "turn_start"], [r["event"] for r in sig.read_events(path)])
            self.assertEqual([], sig.read_events(Path(tmp) / "none.jsonl"))


class EvidenceOrderTests(unittest.TestCase):
    def test_order_event_rollout_pane_and_unknown_stays_unknown(self):
        self.assertEqual(("idle", "event"), sig.resolve_state("idle", "idle", "idle"))
        self.assertEqual(("idle", "rollout"), sig.resolve_state(None, "idle", "unknown"))
        self.assertEqual(("limit", "pane"), sig.resolve_state(None, None, "limit"))
        self.assertEqual(("unknown", "none"), sig.resolve_state(None, None, "unknown"))
        self.assertEqual(("unknown", "none"), sig.resolve_state(None, None, None))

    def test_a_rollout_limit_is_not_hidden_by_an_idle_event_or_pane(self):
        self.assertEqual(("limit", "rollout"), sig.resolve_state(None, "limit", "idle"))
        self.assertEqual(("limit", "rollout"), sig.resolve_state("idle", "limit", "idle"))
        self.assertEqual(("limit", "rollout"), sig.resolve_state("idle", "limit", "unknown", herdr="done"))
        self.assertEqual(("limit", "rollout"), sig.resolve_state(None, "limit", None))

    def test_a_new_turn_or_an_end_beats_a_rollout_limit(self):
        self.assertEqual(("working", "rollout"), sig.resolve_state(None, "working", "limit"))
        self.assertEqual(("ended", "event"), sig.resolve_state("ended", "limit", "idle"))

    def test_live_working_beats_a_stale_idle(self):
        self.assertEqual(("working", "pane"), sig.resolve_state("idle", None, "working"))
        self.assertEqual(("working", "rollout"), sig.resolve_state("idle", "working", "idle"))
        self.assertEqual(("working", "pane"), sig.resolve_state(None, "idle", "working"))

    def test_stale_needs_input_yields_to_any_live_pane_state(self):
        self.assertEqual(("idle", "pane"), sig.resolve_state("needs_input", None, "idle"))
        self.assertEqual(("needs_input", "event"), sig.resolve_state("needs_input", None, "unknown"))

    def test_an_ended_event_is_final_and_waiting_is_not_overridden(self):
        self.assertEqual(("ended", "event"), sig.resolve_state("ended", "working", "working"))
        self.assertEqual(("waiting_background", "event"), sig.resolve_state("waiting_background", None, "working"))


class HerdrEvidenceTests(unittest.TestCase):
    def test_herdr_status_meaning(self):
        self.assertEqual("needs_input", sig.herdr_state("blocked"))
        self.assertEqual("idle", sig.herdr_state("done"))
        self.assertEqual("idle", sig.herdr_state("idle"))
        self.assertEqual("working", sig.herdr_state("working"))
        self.assertIsNone(sig.herdr_state("unknown"))
        self.assertIsNone(sig.herdr_state(None))
        self.assertIsNone(sig.herdr_state("surprise"))

    def test_herdr_sits_between_rollout_and_pane(self):
        self.assertEqual(("idle", "herdr"), sig.resolve_state(None, None, "working", herdr="done"))
        self.assertEqual(("needs_input", "herdr"), sig.resolve_state(None, None, "idle", herdr="blocked"))
        self.assertEqual(("idle", "rollout"), sig.resolve_state(None, "idle", "idle", herdr="done"))
        self.assertEqual(("working", "herdr"), sig.resolve_state(None, "idle", "idle", herdr="working"))
        self.assertEqual(("idle", "event"), sig.resolve_state("idle", None, "idle", herdr="done"))

    def test_unknown_herdr_proves_nothing(self):
        self.assertEqual(("working", "pane"), sig.resolve_state(None, None, "working", herdr="unknown"))
        self.assertEqual(("unknown", "none"), sig.resolve_state(None, None, None, herdr="unknown"))

    def test_a_pi_session_on_herdr_without_a_pane_adapter_is_classified(self):
        self.assertEqual(("working", "herdr"), sig.resolve_state(None, None, None, herdr="working"))
        self.assertEqual(("idle", "herdr"), sig.resolve_state(None, None, None, herdr="idle"))

    def test_live_herdr_working_beats_a_stale_idle_event(self):
        self.assertEqual(("working", "herdr"), sig.resolve_state("idle", None, None, herdr="working"))
        self.assertEqual(("idle", "herdr"), sig.resolve_state("needs_input", None, None, herdr="done"))

    def test_the_pane_still_reports_what_herdr_cannot_express(self):
        self.assertEqual(("limit", "pane"), sig.resolve_state(None, None, "limit", herdr="idle"))
        self.assertEqual(("waiting_background", "pane"),
                         sig.resolve_state(None, None, "waiting_background", herdr="working"))


def at(stamp):
    return datetime.fromisoformat(stamp)


@contextmanager
def host_zone(name):
    """The host's zone for the block: the result must not depend on it."""
    saved = os.environ.get("TZ")
    os.environ["TZ"] = name
    time.tzset()
    try:
        yield
    finally:
        if saved is None:
            os.environ.pop("TZ", None)
        else:
            os.environ["TZ"] = saved
        time.tzset()


CLAUDE_LIMIT = "You've hit your 5-hour limit · resets 3:10am (Europe/Berlin)"


class LimitResetTests(unittest.TestCase):
    """The PO's case: error at 2026-12-12 02:00 Berlin, `resets 3:10am (Europe/Berlin)`."""

    def test_the_reset_is_anchored_to_the_error_and_the_named_zone(self):
        error = at("2026-12-12T01:00:07+00:00")
        for zone in ("UTC", "America/New_York", "Europe/Berlin", "Asia/Tokyo"):
            with self.subTest(host=zone), host_zone(zone):
                self.assertEqual("2026-12-12T03:10:00+01:00", sig.reset_instant(CLAUDE_LIMIT, error))

    def test_a_reset_after_midnight_is_on_the_next_day(self):
        error = at("2026-12-12T22:50:00+00:00")   # 23:50 Berlin
        text = "You've hit your 5-hour limit · resets 12:20am (Europe/Berlin)"
        for zone in ("UTC", "America/New_York"):
            with self.subTest(host=zone), host_zone(zone):
                self.assertEqual("2026-12-13T00:20:00+01:00", sig.reset_instant(text, error))

    def test_a_reset_in_the_same_minute_as_the_error_is_not_a_day_later(self):
        self.assertEqual("2026-12-12T03:10:00+01:00",
                         sig.reset_instant(CLAUDE_LIMIT, at("2026-12-12T02:10:40+00:00")))

    def test_a_5_hour_reset_already_past_when_seen_stays_that_instant(self):
        """A second error just after the minute, or a late first sighting, is not a day later."""
        for seen in ("2026-12-12T02:11:00+00:00", "2026-12-12T07:00:00+00:00"):
            with self.subTest(seen=seen):
                self.assertEqual("2026-12-12T03:10:00+01:00", sig.reset_instant(CLAUDE_LIMIT, at(seen)))

    def test_a_reset_without_a_5_hour_window_is_the_next_one(self):
        self.assertEqual("2026-12-12T09:00:00+01:00", sig.reset_instant(
            "You've hit your weekly limit · resets 9am (Europe/Berlin)", at("2026-12-12T00:00:00+00:00")))
        self.assertEqual("2026-12-12T09:00:00+01:00", sig.reset_instant(
            "You've hit your weekly limit · resets Dec 12, 9am (Europe/Berlin)", at("2026-12-11T12:00:00+00:00")))
        self.assertEqual("2026-12-11T09:00:00+01:00", sig.reset_instant(
            "You've hit your weekly limit · resets Dec 11, 9am (Europe/Berlin)", at("2026-12-12T01:00:00+00:00")),
            "a dated reset already past is that date, not next year")

    def test_the_first_readable_reset_clause_counts(self):
        text = "I will reset 2 branches. " + CLAUDE_LIMIT
        self.assertEqual("2026-12-12T03:10:00+01:00", sig.reset_instant(text, at("2026-12-12T01:00:07+00:00")))

    def test_a_zone_named_outside_the_parentheses_is_never_the_host_zone(self):
        error = at("2026-12-12T01:00:07+00:00")
        with host_zone("America/New_York"):
            for text in ("You've hit your weekly limit · resets at 3:10am on Dec 15 (Europe/Berlin)",
                         "You've hit your 5-hour limit · resets 3:10am Europe/Berlin",
                         "You've hit your 5-hour limit · resets 3:10am UTC"):
                with self.subTest(text=text):
                    self.assertIsNone(sig.reset_instant(text, error))

    def test_other_clock_times_are_ignored(self):
        error = at("2026-12-12T01:00:07+00:00")
        screen = f"✻ Brewed for 2m 58s · done 1:44 AM ❯ wake at 01:00 ⎿ {CLAUDE_LIMIT} at 9:15"
        self.assertEqual("2026-12-12T03:10:00+01:00", sig.reset_instant(screen, error))
        self.assertIsNone(sig.reset_instant("✻ Brewed for 2m 58s · done 1:44 AM", error))

    def test_wordings(self):
        error = at("2026-12-12T01:00:07+00:00")
        cases = {
            "You've hit your 5-hour limit · resets 3am (Europe/Berlin)": "2026-12-12T03:00:00+01:00",
            "5-hour limit reached ∙ resets 04:30 (UTC)": "2026-12-12T04:30:00+00:00",
            "You've hit your weekly limit · resets Dec 15, 9am (Europe/Berlin)": "2026-12-15T09:00:00+01:00",
            "You've hit your weekly limit · resets Jan 2 at 9:30 am (Europe/Berlin)": "2027-01-02T09:30:00+01:00",
        }
        for text, expected in cases.items():
            with self.subTest(text=text):
                self.assertEqual(expected, sig.reset_instant(text, error))

    def test_no_named_zone_reads_the_clock_the_host_printed_it_in(self):
        with host_zone("America/New_York"):
            self.assertEqual("2026-12-12T15:30:00-05:00",
                             sig.reset_instant("Claude usage limit reached. Your limit will reset at 3:30pm.",
                                               at("2026-12-12T13:00:00+00:00")))

    def test_unreadable_is_none(self):
        error = at("2026-12-12T01:00:07+00:00")
        for text in ("resets soon", "resets 3 (Europe/Berlin)", "resets 25:10 (UTC)", "resets 13pm (UTC)",
                     "resets decimal 15, 9am (UTC)",
                     "resets 3:10am (Mars/Olympus)", "resets 3:10am (../../etc/passwd)", "resets Feb 30, 9am (UTC)",
                     None, 42):
            with self.subTest(text=text):
                self.assertIsNone(sig.reset_instant(text, error))
        self.assertIsNone(sig.reset_instant(CLAUDE_LIMIT, None))
        self.assertIsNone(sig.reset_instant(CLAUDE_LIMIT, datetime(2026, 12, 12, 2, 0)), "a naive moment")


class LimitSightingTests(unittest.TestCase):
    """A screen has no error time: its first sighting is the anchor, and it is kept."""
    FIRST = at("2026-12-12T01:00:30+00:00")   # 02:00:30 Berlin

    def test_the_first_sighting_anchors_the_reset(self):
        seen = sig.limit_sighting(None, CLAUDE_LIMIT, self.FIRST, [])
        self.assertEqual(("2026-12-12T01:00:30+00:00", "2026-12-12T03:10:00+01:00"),
                         (seen["observed_at"], seen["until"]))
        self.assertNotIn(CLAUDE_LIMIT, json.dumps(seen), "no screen text is kept")

    def test_later_checks_before_and_after_the_reset_keep_it(self):
        seen = sig.limit_sighting(None, CLAUDE_LIMIT, self.FIRST, [])
        for check in ("2026-12-12T02:05:00+00:00", "2026-12-12T02:11:00+00:00", "2026-12-12T09:00:00+00:00"):
            with self.subTest(check=check):
                self.assertEqual(seen, sig.limit_sighting(seen, CLAUDE_LIMIT, at(check), []))

    def test_a_new_limit_or_a_turn_since_the_sighting_starts_a_new_one(self):
        seen = sig.limit_sighting(None, CLAUDE_LIMIT, self.FIRST, [])
        later = at("2026-12-12T22:30:00+00:00")   # 23:30 Berlin
        other = "You've hit your 5-hour limit · resets 1am (Europe/Berlin)"
        self.assertEqual("2026-12-13T01:00:00+01:00", sig.limit_sighting(seen, other, later, [])["until"])
        turns = [{"event": "turn_start", "timestamp": "2026-12-12T02:10:05+00:00"}]
        renewed = sig.limit_sighting(seen, CLAUDE_LIMIT, later, turns)
        self.assertEqual(("2026-12-12T22:30:00+00:00", "2026-12-13T03:10:00+01:00"),
                         (renewed["observed_at"], renewed["until"]))
        older = [{"event": "turn_start", "timestamp": "2026-12-12T01:00:06+00:00"}]
        self.assertEqual(seen, sig.limit_sighting(seen, CLAUDE_LIMIT, later, older), "the limited turn itself")

    def test_a_redrawn_or_rewrapped_screen_is_the_same_limit(self):
        seen = sig.limit_sighting(None, CLAUDE_LIMIT, self.FIRST, [])
        later = at("2026-12-12T02:20:00+00:00")
        for text in (CLAUDE_LIMIT + " ──────── ❯", "⎿ You've hit your 5-hour limit · resets 3:10am (Europe/Berlin)",
                     "You've hit your 5-hour limit · resets 3:10 am (Europe/Berlin) /upgrade"):
            with self.subTest(text=text):
                self.assertEqual(seen, sig.limit_sighting(seen, text, later, []))

    def test_a_sighting_without_a_reset_learns_it_keeping_its_moment(self):
        seen = sig.limit_sighting(None, "You've hit your 5-hour limit · resets", self.FIRST, [])
        self.assertIsNone(seen["until"])
        learnt = sig.limit_sighting(seen, CLAUDE_LIMIT + " ignored", at("2026-12-12T02:20:00+00:00"), [])
        self.assertEqual(("2026-12-12T01:00:30+00:00", "2026-12-12T03:10:00+01:00"),
                         (learnt["observed_at"], learnt["until"]))

    def test_a_junk_or_future_sighting_is_replaced(self):
        for junk in ({}, {"observed_at": "soon"}, [], "x",
                     dict(sig.limit_sighting(None, CLAUDE_LIMIT, self.FIRST, []), observed_at="2026-12-13T00:00:00+00:00")):
            with self.subTest(junk=junk):
                self.assertEqual("2026-12-12T01:00:30+00:00",
                                 sig.limit_sighting(junk, CLAUDE_LIMIT, self.FIRST, [])["observed_at"])


class ResumeMarkerTests(unittest.TestCase):
    """SPEC-k3kx: one durable marker per limit episode, shared by every resumer."""
    SEEN, SENT = "2026-12-12T01:00:30+00:00", at("2026-12-12T02:10:20+00:00")
    LIMITED_TURN = "2026-12-12T01:00:06+00:00"

    def marker(self):
        return sig.resume_claim(None, self.SEEN, self.LIMITED_TURN, self.SENT)

    def test_the_newest_turn_start_is_the_turn_that_started_last(self):
        events = [{"event": "turn_start", "timestamp": "a"}, {"event": "turn_end", "timestamp": "b"},
                  {"event": "turn_start", "timestamp": "c"}, {"event": "done", "timestamp": "d"}]
        self.assertEqual("c", sig.turn_started(events))
        self.assertIsNone(sig.turn_started([{"event": "turn_end", "timestamp": "b"}]))

    def test_the_first_claim_is_written_and_names_its_limit(self):
        self.assertEqual({"anchor": self.SEEN, "sent_at": "2026-12-12T02:10:20+00:00"}, self.marker())

    def test_the_same_limit_or_one_seen_before_the_resume_is_covered(self):
        for anchor in (self.SEEN, "2026-12-12T01:00:31+00:00", "2026-12-12T02:10:20+00:00"):
            with self.subTest(anchor=anchor):
                self.assertTrue(sig.resume_covers(self.marker(), anchor, self.LIMITED_TURN))
                self.assertIsNone(sig.resume_claim(self.marker(), anchor, self.LIMITED_TURN, at("2026-12-12T03:00:00+00:00")))

    def test_the_old_screen_seen_anew_without_a_turn_since_the_resume_is_covered(self):
        self.assertTrue(sig.resume_covers(self.marker(), "2026-12-12T02:15:00+00:00", self.LIMITED_TURN))

    def test_a_screen_seen_anew_whose_reset_had_passed_by_the_resume_is_covered(self):
        hookless = None   # a screen-only limit records no turn, so its passed reset is what tells
        self.assertTrue(sig.resume_covers(self.marker(), "2026-12-12T02:20:00+00:00", hookless, "2026-12-12T03:10:00+01:00"))
        self.assertFalse(sig.resume_covers(self.marker(), "2026-12-12T02:20:00+00:00", hookless, "2026-12-12T07:30:00+01:00"))
        self.assertFalse(sig.resume_covers(self.marker(), "2026-12-12T02:20:00+00:00", hookless, "2026-12-12T07:30"),
                         "a reset without a zone tells nothing")

    def test_a_resumed_turn_that_hits_the_old_reset_again_is_a_new_episode(self):
        # The server was a little late: the resumed turn's error names the reset just gone by.
        resumed_turn = "2026-12-12T02:10:21+00:00"
        self.assertFalse(sig.resume_covers(self.marker(), "2026-12-12T02:10:23+00:00", resumed_turn,
                                           "2026-12-12T03:10:00+01:00"))

    def test_a_resumed_turn_in_the_same_second_as_the_resume_is_newer(self):
        self.assertFalse(sig.resume_covers(self.marker(), "2026-12-12T02:10:30+00:00", "2026-12-12T02:10:20+00:00",
                                           "2026-12-15T09:00:00+01:00"))

    def test_a_limit_after_the_resumed_turn_is_a_new_episode(self):
        resumed_turn = "2026-12-12T02:10:25+00:00"
        self.assertFalse(sig.resume_covers(self.marker(), "2026-12-12T02:11:00+00:00", resumed_turn))
        self.assertFalse(sig.resume_covers(self.marker(), "2026-12-12T02:11:00+00:00", None), "no turns recorded")
        claim = sig.resume_claim(self.marker(), "2026-12-12T02:11:00+00:00", resumed_turn, at("2026-12-12T07:11:00+00:00"))
        self.assertEqual({"anchor": "2026-12-12T02:11:00+00:00", "sent_at": "2026-12-12T07:11:00+00:00"}, claim)

    def test_what_cannot_be_read_covers(self):
        for junk in ([], "x", {}, {"sent_at": "soon"}, {"sent_at": "2026-12-12T02:10:20"}):
            with self.subTest(junk=junk):
                self.assertTrue(sig.resume_covers(junk, "2026-12-12T09:00:00+00:00", "2026-12-12T08:00:00+00:00"))
        self.assertTrue(sig.resume_covers(self.marker(), "unreadable", None))
        self.assertTrue(sig.resume_covers(self.marker(), "2026-12-12T09:00:00+00:00", "soon"))
        self.assertFalse(sig.resume_covers(None, self.SEEN, None), "no marker covers nothing")


class ReplacementTests(unittest.TestCase):
    """TASK-LCF-002: a replacement pull request is proven only by its exact identity."""
    HEAD = "8" * 40

    def done(self, reason, kind="done", at="2026-12-12T16:00:00Z"):
        return {"kind": kind, "reason": reason, "at": at, "seq": 0}

    def row(self, **fields):
        row = {"number": 602, "url": "https://github.com/o/r/pull/602", "isCrossRepository": False,
               "baseRefName": "develop", "headRefOid": self.HEAD, "state": "OPEN",
               "title": "feat(console): responsive navigation [SPEC-p8wi]"}
        row.update(fields)
        return row

    def test_the_hint_is_the_one_pull_request_the_done_names(self):
        self.assertEqual(602, sig.replacement_hint(self.done("PR #602 open, CI green (supersedes #600)")))
        self.assertEqual(616, sig.replacement_hint(self.done("PR #616 open, CI green; supersedes #609")))
        self.assertEqual(615, sig.replacement_hint(self.done("PR #615 open; PR #615 is green")))
        for reason in ("PR #602 open, supersedes PR #600", "pushed, see #602", "PR 602 open", "", "PR #12345678"):
            with self.subTest(reason=reason):
                self.assertIsNone(sig.replacement_hint(self.done(reason)))

    def test_a_later_blocker_or_an_older_instance_gives_no_hint(self):
        self.assertIsNone(sig.replacement_hint(self.done("PR #602 open", kind="blocked")))
        self.assertIsNone(sig.replacement_hint(None))
        self.assertIsNone(sig.replacement_hint({"kind": "done", "reason": None}))
        started = "2026-12-12T16:30:00+00:00"
        self.assertIsNone(sig.replacement_hint(self.done("PR #602 open"), started))
        self.assertIsNone(sig.replacement_hint(self.done("PR #602 open", at="soon"), started))
        self.assertEqual(602, sig.replacement_hint(self.done("PR #602 open", at="2026-12-12T17:00:00Z"), started))

    def test_the_exact_candidate_is_accepted_open_or_merged(self):
        self.assertIsNone(sig.replacement_refusal(self.row(), 602, self.HEAD, "SPEC-p8wi"))
        self.assertIsNone(sig.replacement_refusal(self.row(state="MERGED"), 602, self.HEAD, "SPEC-p8wi"))
        self.assertIsNone(sig.replacement_refusal(self.row(title="feat: navigation"), 602, self.HEAD, "SPEC-p8wi"))

    def test_any_other_identity_is_refused(self):
        cases = {
            "another number": (self.row(number=600), "another pull request"),
            "untrusted link": (self.row(url="http://github.com/o/r/pull/602"), "link"),
            "link to another": (self.row(url="https://github.com/o/r/pull/6020"), "link"),
            "fork": (self.row(isCrossRepository=True), "fork"),
            "unknown origin": (self.row(isCrossRepository=None), "fork"),
            "wrong base": (self.row(baseRefName="main"), "target develop"),
            "new head": (self.row(headRefOid="9" * 40), "current head"),
            "short head": (self.row(headRefOid=self.HEAD[:12]), "current head"),
            "closed": (self.row(state="CLOSED"), "closed without a merge"),
            "unknown state": (self.row(state=None), "state is unknown"),
            "unrelated Bead": (self.row(title="fix: other [SPEC-zzzz]"), "other work"),
            "two Beads": (self.row(title="fix [SPEC-p8wi] [SPEC-zzzz]"), "other work"),
            "no title": (self.row(title=None), "other work"),
        }
        for name, (row, words) in cases.items():
            with self.subTest(name):
                self.assertIn(words, sig.replacement_refusal(row, 602, self.HEAD, "SPEC-p8wi"))
        self.assertIn("another", sig.replacement_refusal(None, 602, self.HEAD, "SPEC-p8wi"))
        self.assertIn("current head", sig.replacement_refusal(self.row(headRefOid="HEAD"), 602, "HEAD", "SPEC-p8wi"))

    def observation(self, **fields):
        obs = {"pr_number": 602, "pr_state": "OPEN", "head_sha": self.HEAD,
               "delivery": {"pr": 602, "head": self.HEAD}}
        obs.update(fields)
        return obs

    def test_a_delivery_is_proven_for_its_candidate_head_and_age(self):
        self.assertTrue(sig.delivered(self.observation(), self.HEAD, 602, 30, 1800))
        self.assertFalse(sig.delivered(self.observation(), self.HEAD, 602, 1801, 1800), "stale cache")
        self.assertFalse(sig.delivered(self.observation(), self.HEAD, 602, None, 1800), "unreadable age")
        self.assertFalse(sig.delivered(self.observation(), self.HEAD, 602, -5, 1800), "future observation")
        self.assertTrue(sig.delivered(self.observation(pr_state="MERGED"), self.HEAD, 602, 99999, 1800))
        self.assertFalse(sig.delivered(self.observation(pr_state="CLOSED"), self.HEAD, 602, 1, 1800))
        self.assertFalse(sig.delivered(self.observation(), "9" * 40, 602, 1, 1800), "a new local head")
        self.assertFalse(sig.delivered(self.observation(), self.HEAD, 603, 1, 1800), "another candidate")
        self.assertFalse(sig.delivered(self.observation(delivery=None), self.HEAD, 602, 1, 1800), "unverified")
        self.assertFalse(sig.delivered(self.observation(pr_number=600), self.HEAD, 602, 1, 1800))
        self.assertFalse(sig.delivered({"status": "unknown", "candidate": 602}, self.HEAD, 602, 1, 1800))

    def test_only_the_unpushed_gap_is_removed(self):
        self.assertEqual(["dirty", "no-signal"], sig.without_unpushed(["dirty", "unpushed", "no-signal"], True))
        self.assertEqual(["unpushed"], sig.without_unpushed(["unpushed"], False))
        self.assertIsNone(sig.without_unpushed(None, True))

    def test_the_grammar_is_the_one_pull_request_grammar(self):
        import pull_request
        self.assertIs(sig.PR_REF, pull_request.PR_REF)


if __name__ == "__main__":
    unittest.main()
