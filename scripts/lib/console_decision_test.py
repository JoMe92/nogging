"""Tests for answering one worker question (TASK-NCW-024, small). Pure: records and events by hand."""
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import console_decision as cd  # noqa: E402


def rec(**extra):
    base = {"name": "sf-lead-spec-a1", "role": "lead", "agent": "claude", "bead_id": "SPEC-a1",
            "started_at": "2026-12-12T10:00:00+00:00", "session_pid_start": "100"}
    base.update(extra)
    return base


def ev(kind, at, excerpt=None, notification=None):
    return {"event": kind, "timestamp": at, "excerpt": excerpt, "notification_type": notification}


BLOCKED = [ev("turn_start", "2026-12-12T10:01:00+00:00"),
           ev("blocked", "2026-12-12T10:05:00+00:00", "Which store? 1. SQLite 2. JSON files"),
           ev("turn_end", "2026-12-12T10:05:01+00:00")]


def view(record=None, events=BLOCKED, live=True):
    return cd.question_view(record or rec(), events, live=live, task="TASK-X-001")


def fields(v, **extra):
    base = {"session": v["session"], "instance": v["instance"], "bead": v["bead"],
            "observation": v["question"]["observation"] if v["question"] else None, "kind": "option", "option": 1}
    base.update(extra)
    return base


class CurrentQuestion(unittest.TestCase):
    def test_blocked_signal_stays_current_after_its_turn_ends(self):
        v = view()
        self.assertTrue(v["answerable"])
        self.assertEqual(v["question"]["kind"], "blocked")
        self.assertEqual(v["question"]["options"], ["SQLite", "JSON files"])

    def test_a_later_turn_clears_the_question(self):
        v = view(events=BLOCKED + [ev("turn_start", "2026-12-12T10:06:00+00:00")])
        self.assertIsNone(v["question"])
        self.assertEqual(v["reason"], "no_question")

    def test_needs_input_is_cleared_by_its_turn_end(self):
        events = [ev("needs_input", "2026-12-12T10:05:00+00:00", "Proceed?")]
        self.assertEqual(view(events=events)["question"]["kind"], "needs_input")
        self.assertIsNone(view(events=events + [ev("turn_end", "2026-12-12T10:05:30+00:00")])["question"])

    def test_a_dialog_is_read_only(self):
        for notification in ("permission_prompt", "agent_needs_input", None):
            events = [ev("needs_input", "2026-12-12T10:05:00+00:00", "Allow Bash?", notification)]
            v = view(events=events)
            self.assertFalse(v["answerable"])
            self.assertEqual(v["reason"], "dialog_question")
            with self.assertRaises(cd.Refused) as caught:
                cd.check_target(v, fields(v))
            self.assertEqual(caught.exception.code, "not_eligible")

    def test_role_restrictions(self):
        for role in ("planning", "orchestrator", "specialist:architect", "loop"):
            self.assertEqual(view(rec(role=role))["reason"], "not_lead", role)
        self.assertTrue(view(rec(role=None))["answerable"])   # a legacy record is a Lead

    def test_unsupported_targets_are_read_only(self):
        self.assertEqual(view(rec(agent="antigravity"))["reason"], "unsupported_agent")
        self.assertEqual(view(rec(control="happier"))["reason"], "unsupported_agent")
        self.assertEqual(view(rec(bead_id=None))["reason"], "no_bead")
        self.assertEqual(view(live=False)["reason"], "ended")

    def test_options_need_an_ordered_list(self):
        self.assertEqual(cd.parse_options("(A) keep it (B) drop it (C) ask later. More text"),
                         ["keep it", "drop it", "ask later."])
        self.assertEqual(cd.parse_options("Version 2. is out"), [])
        self.assertEqual(cd.parse_options("2. b 3. c"), [])
        self.assertEqual(len(cd.parse_options(" ".join(f"{n}. o{n}" for n in range(1, 8)))), cd.OPTION_LIMIT)


class StaleIdentity(unittest.TestCase):
    def test_a_replacement_launch_has_another_instance_and_observation(self):
        old, new = view(), view(rec(started_at="2026-12-12T11:00:00+00:00", session_pid_start="200"))
        self.assertNotEqual(old["instance"], new["instance"])
        self.assertNotEqual(old["question"]["observation"], new["question"]["observation"])
        with self.assertRaises(cd.Refused) as caught:
            cd.check_target(new, fields(old))
        self.assertEqual(caught.exception.code, "stale")

    def test_an_ended_original_is_stale(self):
        old = view()
        with self.assertRaises(cd.Refused) as caught:
            cd.check_target(view(live=False), fields(old))
        self.assertEqual(caught.exception.code, "stale")

    def test_a_new_question_needs_a_new_preview(self):
        old = view()
        newer = view(events=BLOCKED + [ev("turn_start", "2026-12-12T10:06:00+00:00"),
                                       ev("blocked", "2026-12-12T10:07:00+00:00", "Another?")])
        with self.assertRaises(cd.Refused) as caught:
            cd.check_target(newer, fields(old))
        self.assertEqual(caught.exception.code, "stale")
        cd.check_target(old, fields(old))   # the exact target passes

    def test_another_bead_or_a_planner_is_refused(self):
        v = view()
        with self.assertRaises(cd.Refused):
            cd.check_target(v, fields(v, bead="SPEC-other"))
        planner = view(rec(role="planning"))
        with self.assertRaises(cd.Refused) as caught:
            cd.check_target(planner, fields(planner))
        self.assertEqual(caught.exception.code, "not_eligible")


class TextLimits(unittest.TestCase):
    def test_free_answer_at_and_above_the_limit(self):
        at = "a" * cd.ANSWER_BYTES
        self.assertEqual(cd.clean_answer({"kind": "free", "text": at}, []), ("free", at))
        with self.assertRaises(cd.Refused) as caught:
            cd.clean_answer({"kind": "free", "text": at + "a"}, [])
        self.assertEqual(caught.exception.code, "too_long")
        with self.assertRaises(cd.Refused):   # multi-byte text counts bytes, not characters
            cd.clean_answer({"kind": "free", "text": "ä" * (cd.ANSWER_BYTES // 2 + 1)}, [])

    def test_hidden_or_empty_text_is_refused(self):
        for text in ("  ", "ok‮ko", "a\x1b[2Jb", "zero​width", 7):
            with self.assertRaises(cd.Refused, msg=repr(text)):
                cd.clean_answer({"kind": "free", "text": text}, [])
        self.assertEqual(cd.clean_answer({"kind": "free", "text": "one\ntwo\tthree"}, [])[1], "one\ntwo\tthree")

    def test_option_must_exist(self):
        self.assertEqual(cd.clean_answer({"kind": "option", "option": 2}, ["a", "b"]), ("option", "Option 2: b"))
        for option in (0, 3, True, "1"):
            with self.assertRaises(cd.Refused):
                cd.clean_answer({"kind": "option", "option": option}, ["a", "b"])
        with self.assertRaises(cd.Refused):
            cd.clean_answer({"kind": "shell", "text": "x"}, [])

    def test_agent_written_fields_never_reach_the_message(self):
        hostile = "2026\x1b[201~\x1b[Z\rINJECT\n"
        events = [ev("blocked", hostile, "Go? 1. yes 2. no", notification="x\x1b[Zy")]
        v = view(events=events)
        self.assertIsNone(v["question"]["asked_at"])
        self.assertIsNone(v["question"]["notification"])
        message = cd.compose(v, "Option 1: yes")
        self.assertNotIn("INJECT", message)
        self.assertFalse(any(ord(c) < 32 for c in message), repr(message))
        self.assertEqual(view(events=[ev("blocked", "2026-12-12T10:05:00Z", "Go?")])["question"]["asked_at"],
                         "2026-12-12T10:05:00+00:00")
        self.assertIsNone(view(rec(bead_id="SPEC-a1\rINJECT"))["bead"])

    def test_message_quotes_the_answer_on_one_line(self):
        message = cd.compose(view(), "use SQLite\n\nand WAL")
        self.assertIn('"use SQLite / and WAL"', message)
        self.assertNotIn("\n", message)
        self.assertIn(view()["question"]["observation"], message)


class Receipts(unittest.TestCase):
    def setUp(self):
        self.v = view()
        self.digest = cd.action_digest(self.v, "option", "Option 1: SQLite")
        self.receipt = cd.new_receipt(self.v, "option", self.digest, "m", "2026-12-12T10:10:00+00:00")

    def test_duplicate_answer(self):
        self.assertEqual(cd.prior_decision(None, self.digest), "send")
        self.assertEqual(cd.prior_decision(self.receipt, self.digest), "repeat")
        other = cd.action_digest(self.v, "free", "JSON")
        self.assertEqual(cd.prior_decision(self.receipt, other), "conflict")
        self.assertNotIn("SQLite", repr(self.receipt))   # a receipt holds no answer text

    def test_transport_routes(self):
        self.assertEqual(cd.outcome_state("pi inbox: delivered (queued): Pi runs it"), "queued")
        self.assertEqual(cd.outcome_state("pi inbox: delivered (started)"), "started")
        self.assertEqual(cd.outcome_state("pane"), "started")
        self.assertEqual(cd.outcome_state("codex queue"), "started")
        self.assertEqual(cd.outcome_state("pane unverified"), "unknown")
        self.assertEqual(cd.outcome_state(None), "unknown")

    def test_unknown_receipt_needs_the_transports_evidence(self):
        shown = cd.shown_receipt(self.receipt, self.v, BLOCKED, self.receipt["observation"])
        self.assertEqual(shown["state"], "unknown")   # pending reads as unknown
        later = BLOCKED + [ev("turn_start", "2026-12-12T10:11:00+00:00")]
        after = cd.question_view(rec(), later, live=True)
        # A later turn may have another cause (a nudge, a wake): it is no evidence of this answer.
        self.assertEqual(cd.reconcile(dict(self.receipt, state="unknown"), later), "unknown")
        self.assertEqual(cd.shown_receipt(dict(self.receipt, state="unknown"), after, later,
                                          self.receipt["observation"])["state"], "unknown")
        # A queued answer runs after the current turn: the next turn is it.
        self.assertEqual(cd.reconcile(dict(self.receipt, state="queued"), later), "started")
        self.assertEqual(cd.shown_receipt(dict(self.receipt, state="queued"), after, later,
                                          self.receipt["observation"])["state"], "resolved")
        earlier = BLOCKED + [ev("turn_start", "2026-12-12T10:09:00+00:00")]
        self.assertEqual(cd.reconcile(dict(self.receipt, state="queued"), earlier), "queued")

    def test_a_corrupt_receipt_is_never_a_fresh_send(self):
        for bad in ({"state": "bogus"}, {"digest": self.digest}, ["state"]):
            with self.assertRaises(cd.Refused) as caught:
                cd.prior_decision(bad, self.digest)
            self.assertEqual(caught.exception.code, "source_error")

    def test_issue_keys_of_one_launch_share_a_prefix(self):
        other = view(events=BLOCKED + [ev("turn_start", "2026-12-12T10:06:00+00:00"),
                                       ev("blocked", "2026-12-12T10:07:00+00:00", "Another?")])
        self.assertEqual(cd.issue_key(self.v)[:16], cd.issue_key(other)[:16])
        self.assertNotEqual(cd.issue_key(self.v), cd.issue_key(other))
        self.assertEqual(cd.issue_key(self.v)[:16], cd.launch_key(self.v["session"], self.v["instance"]))

    def test_started_is_not_resolved_while_the_question_stands(self):
        started = dict(self.receipt, state="started")
        self.assertEqual(cd.shown_receipt(started, self.v, BLOCKED, self.receipt["observation"])["state"], "started")
        self.assertEqual(cd.shown_receipt(dict(self.receipt, state="queued"), self.v, BLOCKED,
                                          self.receipt["observation"])["state"], "queued")
        self.assertIsNone(cd.shown_receipt({"state": "bogus"}, self.v, BLOCKED, None))


if __name__ == "__main__":
    unittest.main()
