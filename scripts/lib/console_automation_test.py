"""Tests for automatic-work eligibility (TASK-NCW-027, small). Pure: the facts of a read are built by hand."""
import json
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import console_automation as ca  # noqa: E402
import console_roadmap_plan as plans  # noqa: E402

NOW = datetime(2026, 12, 14, 10, tzinfo=timezone.utc)   # a Monday, 11:00 in Berlin
PLAN = "a" * 40
DIGEST = "d" * 64
POLICY = {"enabled": True, "timezone": "Europe/Berlin", "window": {"start": "08:00", "end": "18:00", "days": list(ca.DAYS)},
          "budget_tokens": 1000, "agents": ["claude"], "quota_percent": 80, "capacity": 2}


def record(state=None):
    meta = {} if state is None else {ca.AUTOMATION_KEY: json.dumps(state)}
    return {"id": "SPEC-plan", "status": "deferred", "labels": [plans.PLAN_LABEL], "created_at": "2026-12-01T00:00:00Z",
            "metadata": meta}


def stored(policy=POLICY, paused=None, enrolments=(), version=3):
    return {"schema": 1, "version": version, "policy": policy, "paused": paused, "enrolments": list(enrolments),
            "audit": [], "updated_at": "2026-12-13T00:00:00Z"}


def enrolment(ticket="SPEC-t1", change="alpha", digest=DIGEST, plan=PLAN, revoked=None):
    return {"ticket": ticket, "change": change, "plan_commit": plan, "tasks": ["TASK-A-1"], "digest": digest,
            "policy_version": 2, "enrolled_at": "2026-12-13T00:00:00Z", "revoked_at": revoked, "revoked_reason": None}


def facts(beads, *, scopes=None, items=None, plan=PLAN, live=0, max_leads=5, now=NOW, setup=True, tokens=10,
          quota=None):
    scopes = {"SPEC-t1": {"change": "alpha", "plan_commit": PLAN, "tasks": ["TASK-A-1"], "digest": DIGEST}} \
        if scopes is None else scopes
    items = {"alpha": {"change": "alpha", "group": "eligible", "why": None}} if items is None else items
    return ca.AutomationFacts(beads=beads, scopes=scopes, queue_items=items, plan_commit=lambda name: plan,
                              live_leads=live, max_leads=max_leads, now=now,
                              setup={"ready": setup, "reason": None if setup else "no approved admission run"},
                              tokens_today=tokens, quota={"claude": 20.0} if quota is None else quota)


def check(section, name):
    return next(c for c in section["checks"] if c["check"] == name)


class Defaults(unittest.TestCase):
    def test_nothing_stored_is_disabled_and_starts_nothing(self):
        section = ca.automation_section(facts([]))
        self.assertEqual(section["state"], "enabled")
        self.assertFalse(section["policy"]["enabled"])
        self.assertIsNone(section["next"])
        self.assertIn("off", section["explanation"])
        self.assertIn("never merges", section["merges"])
        self.assertEqual(section["candidates"][0]["ticket"], "SPEC-t1")

    def test_newer_schema_fails_closed(self):
        state = dict(stored(enrolments=[enrolment()]), schema=2)
        section = ca.automation_section(facts([record(state)]))
        self.assertEqual(section["state"], "unreadable")
        self.assertIsNone(section["next"])

    def test_malformed_enrolment_fails_closed(self):
        section = ca.automation_section(facts([record(stored(enrolments=[{"ticket": "x; rm"}]))]))
        self.assertEqual(section["state"], "unreadable")


class Policy(unittest.TestCase):
    def test_a_complete_open_policy_names_the_next_start(self):
        section = ca.automation_section(facts([record(stored(enrolments=[enrolment()]))]))
        self.assertEqual(section["state"], "ready", section["checks"])
        self.assertEqual(section["next"], "SPEC-t1")
        self.assertIn("starts nothing", section["explanation"])

    def test_missing_fields_are_configuration_errors(self):
        policy = dict(ca.DEFAULT_POLICY, enabled=True)
        section = ca.automation_section(facts([record(stored(policy=policy, enrolments=[enrolment()]))]))
        self.assertEqual(section["state"], "configured")
        self.assertEqual({e["field"] for e in section["errors"]},
                         {"timezone", "window", "budget_tokens", "quota_percent", "capacity", "agents"})

    def test_capacity_above_the_lead_cap_is_an_error(self):
        section = ca.automation_section(facts([record(stored(policy=dict(POLICY, capacity=4)))], max_leads=3))
        self.assertIn("capacity", {e["field"] for e in section["errors"]})

    def test_malformed_values_are_refused_without_echo(self):
        for bad in ({"timezone": "Mars/Base"}, {"timezone": "../etc"}, {"window": {"start": "25:00", "end": "08:00"}},
                    {"window": {"start": "08:00", "end": "08:00"}}, {"window": {"start": "08:00", "end": "09:00", "days": []}},
                    {"budget_tokens": 0}, {"budget_tokens": True}, {"agents": ["claude", "claude"]},
                    {"agents": ["gpt"]}, {"quota_percent": 101}, {"capacity": 6}, {"extra": 1}, {"enabled": "yes"}):
            with self.assertRaises(ca.Refused) as caught:
                ca.check_policy(bad)
            self.assertEqual(caught.exception.code, "usage")
            self.assertNotIn("Mars", caught.exception.message)

    def test_pause_holds_starts_and_says_what_paused(self):
        paused = {"at": "2026-12-14T09:00:00Z", "reason": "release freeze"}
        section = ca.automation_section(facts([record(stored(paused=paused, enrolments=[enrolment()]))], live=1))
        self.assertEqual(section["state"], "not_paused")
        self.assertIsNone(section["next"])
        reason = check(section, "not_paused")["reason"]
        self.assertIn("release freeze", reason)
        self.assertIn("running Leads continue", reason)
        self.assertTrue(section["enrolments"][0]["eligible"])   # the enrolment itself is untouched

    def test_missing_setup_awaits_the_operator(self):
        section = ca.automation_section(facts([record(stored(enrolments=[enrolment()]))], setup=False))
        self.assertEqual(section["state"], "setup")
        self.assertIn("awaiting operator setup", section["explanation"])


class Windows(unittest.TestCase):
    WINDOW = {"start": "08:00", "end": "18:00", "days": ["mon", "tue", "wed", "thu", "fri"]}

    def test_inside_and_outside(self):
        self.assertTrue(ca.window_state(self.WINDOW, "Europe/Berlin", NOW)["open"])
        evening = datetime(2026, 12, 14, 17, 30, tzinfo=timezone.utc)   # 18:30 in Berlin
        state = ca.window_state(self.WINDOW, "Europe/Berlin", evening)
        self.assertFalse(state["open"])
        self.assertEqual(state["next_open"], "2026-12-15T07:00:00Z")

    def test_weekend_skips_to_monday(self):
        saturday = datetime(2026, 12, 19, 10, tzinfo=timezone.utc)
        state = ca.window_state(self.WINDOW, "Europe/Berlin", saturday)
        self.assertFalse(state["open"])
        self.assertEqual(state["next_open"], "2026-12-21T07:00:00Z")

    def test_the_window_follows_the_local_clock_across_dst(self):
        # 08:00 Berlin is 07:00 UTC in winter and 06:00 UTC in summer: the window moves with the clock.
        before = datetime(2026, 3, 27, 6, 30, tzinfo=timezone.utc)   # Friday 07:30 CET
        self.assertFalse(ca.window_state(self.WINDOW, "Europe/Berlin", before)["open"])
        after = datetime(2026, 3, 30, 6, 30, tzinfo=timezone.utc)    # Monday 08:30 CEST
        self.assertTrue(ca.window_state(self.WINDOW, "Europe/Berlin", after)["open"])
        self.assertEqual(ca.window_state(self.WINDOW, "Europe/Berlin", before)["next_open"], "2026-03-27T07:00:00Z")
        self.assertEqual(ca.window_state(self.WINDOW, "Europe/Berlin",
                                         datetime(2026, 3, 27, 18, tzinfo=timezone.utc))["next_open"],
                         "2026-03-30T06:00:00Z")

    def test_a_start_skipped_by_spring_forward_opens_after_the_gap(self):
        window = {"start": "02:30", "end": "04:00", "days": list(ca.DAYS)}
        night = datetime(2026, 3, 29, 0, 10, tzinfo=timezone.utc)   # 01:10 CET; 02:30 does not exist that night
        state = ca.window_state(window, "Europe/Berlin", night)
        self.assertFalse(state["open"])
        self.assertEqual(state["next_open"], "2026-03-29T01:30:00Z")   # 03:30 CEST, the first instant after the gap
        self.assertTrue(ca.window_state(window, "Europe/Berlin", datetime(2026, 3, 29, 1, 30, tzinfo=timezone.utc))["open"])

    def test_the_repeated_autumn_hour_is_inside_both_times(self):
        window = {"start": "02:00", "end": "03:00", "days": list(ca.DAYS)}
        for utc_hour in (0, 1):   # 02:xx CEST, then 02:xx CET on 25 October
            moment = datetime(2026, 10, 25, utc_hour, 30, tzinfo=timezone.utc)
            self.assertTrue(ca.window_state(window, "Europe/Berlin", moment)["open"])

    def test_an_overnight_window_belongs_to_the_day_it_opens(self):
        window = {"start": "22:00", "end": "06:00", "days": ["fri"]}
        saturday_early = datetime(2026, 12, 19, 3, tzinfo=timezone.utc)   # Sat 04:00 Berlin, opened Friday
        self.assertTrue(ca.window_state(window, "Europe/Berlin", saturday_early)["open"])
        sunday_early = datetime(2026, 12, 20, 3, tzinfo=timezone.utc)
        self.assertFalse(ca.window_state(window, "Europe/Berlin", sunday_early)["open"])

    def test_outside_the_window_names_the_opening(self):
        late = datetime(2026, 12, 14, 20, tzinfo=timezone.utc)
        section = ca.automation_section(facts([record(stored(enrolments=[enrolment()]))], now=late))
        self.assertEqual(section["state"], "window")
        self.assertIn("2026-12-15T07:00:00Z", check(section, "window")["reason"])


class Usage(unittest.TestCase):
    def test_unknown_budget_denies(self):
        section = ca.automation_section(facts([record(stored(enrolments=[enrolment()]))], tokens=None))
        self.assertEqual(section["state"], "budget")
        self.assertIn("unknown", check(section, "budget")["reason"])

    def test_spent_budget_denies(self):
        section = ca.automation_section(facts([record(stored())], tokens=1000))
        self.assertFalse(check(section, "budget")["ok"])

    def test_unknown_quota_denies_and_a_known_low_one_passes(self):
        section = ca.automation_section(facts([record(stored())], quota={"claude": None}))
        self.assertIn("unknown", check(section, "quota")["reason"])
        policy = dict(POLICY, agents=["claude", "codex"])
        section = ca.automation_section(facts([record(stored(policy=policy))], quota={"claude": 95.0, "codex": 10.0}))
        self.assertTrue(check(section, "quota")["ok"])
        section = ca.automation_section(facts([record(stored(policy=policy))], quota={"claude": 95.0, "codex": None}))
        self.assertIn("unknown (codex)", check(section, "quota")["reason"])

    def test_every_live_lead_counts_against_capacity(self):
        section = ca.automation_section(facts([record(stored(enrolments=[enrolment()]))], live=2))
        self.assertEqual(section["state"], "capacity")


class Drift(unittest.TestCase):
    def test_changed_scope_digest_drifts(self):
        scopes = {"SPEC-t1": {"change": "alpha", "plan_commit": PLAN, "tasks": ["TASK-A-1"], "digest": "e" * 64}}
        section = ca.automation_section(facts([record(stored(enrolments=[enrolment()]))], scopes=scopes))
        self.assertEqual(section["enrolments"][0]["why"]["code"], "enrolment_drift")
        self.assertIsNone(section["next"])

    def test_changed_plan_drifts(self):
        section = ca.automation_section(facts([record(stored(enrolments=[enrolment()]))], plan="b" * 40))
        self.assertIn("plan changed", section["enrolments"][0]["why"]["reason"])

    def test_withdrawn_release_and_queue_verdicts(self):
        section = ca.automation_section(facts([record(stored(enrolments=[enrolment()]))], scopes={}))
        self.assertEqual(section["enrolments"][0]["why"]["code"], "release_gone")
        items = {"alpha": {"change": "alpha", "group": "waiting",
                           "why": {"code": "dependency", "reason": "waits on beta", "action": "finish beta first"}}}
        section = ca.automation_section(facts([record(stored(enrolments=[enrolment()]))], items=items))
        self.assertEqual(section["enrolments"][0]["why"]["code"], "dependency")

    def test_revoked_enrolments_are_history(self):
        section = ca.automation_section(facts([record(stored(enrolments=[enrolment(revoked="2026-12-13T01:00:00Z")]))]))
        self.assertEqual(section["enrolments"], [])
        self.assertEqual(section["withdrawn"][0]["ticket"], "SPEC-t1")


if __name__ == "__main__":
    unittest.main()
