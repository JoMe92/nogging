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
KEY = bytes(range(32))
OTHER_KEY = bytes(range(1, 33))


def record(state=None, key=KEY):
    """The plan record holding `state`, signed under `key` as nogg writes it (key None: stored unsigned)."""
    if state is not None and key is not None:
        state = ca.signed(state, key)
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
          quota=None, key=KEY, high_water=None):
    scopes = {"SPEC-t1": {"change": "alpha", "plan_commit": PLAN, "tasks": ["TASK-A-1"], "digest": DIGEST}} \
        if scopes is None else scopes
    items = {"alpha": {"change": "alpha", "group": "eligible", "why": None}} if items is None else items
    return ca.AutomationFacts(beads=beads, scopes=scopes, queue_items=items, plan_commit=lambda name: plan,
                              live_leads=live, max_leads=max_leads, now=now,
                              setup={"ready": setup, "reason": None if setup else "no approved admission run"},
                              tokens_today=tokens, quota={"claude": 20.0} if quota is None else quota,
                              key=key, high_water=high_water)


def check(section, name):
    return next(c for c in section["checks"] if c["check"] == name)


class Writes:
    def __init__(self):
        self.created, self.updated, self.committed = [], [], []
        self.create = lambda doc: self.created.append(doc) or "SPEC-plan"
        self.update = lambda identifier, doc: self.updated.append((identifier, doc))

    def writes(self):
        return ca.AutomationWrites(create=self.create, update=self.update, committed=self.committed.append)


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


class Write(unittest.TestCase):
    def write(self, beads, fields, **kwargs):
        sink = Writes()
        result = ca.write_automation(facts(beads, **kwargs), fields, sink.writes(), "grant")
        return result, sink

    def test_the_first_policy_creates_the_record(self):
        result, sink = self.write([], {"op": "policy", "version": 0, "policy": POLICY})
        self.assertEqual(result["version"], 1)
        doc = sink.created[0]
        self.assertEqual(doc["policy"]["timezone"], "Europe/Berlin")
        self.assertEqual(doc["audit"][0]["via"], "grant")
        self.assertNotIn("who", json.dumps(doc))

    def test_a_stale_version_is_refused(self):
        with self.assertRaises(ca.Refused) as caught:
            self.write([record(stored())], {"op": "pause", "version": 2})
        self.assertEqual(caught.exception.code, "automation_changed")
        self.assertEqual(caught.exception.extra["version"], 3)

    def test_pause_and_resume(self):
        result, sink = self.write([record(stored())], {"op": "pause", "version": 3, "reason": "freeze"})
        doc = sink.updated[0][1]
        self.assertEqual(doc["paused"]["reason"], "freeze")
        with self.assertRaises(ca.Refused):
            self.write([record(doc)], {"op": "pause", "version": 4})
        _, sink = self.write([record(doc)], {"op": "resume", "version": 4})
        self.assertIsNone(sink.updated[0][1]["paused"])

    def test_enrol_binds_the_exact_scope_and_replaces_an_older_one(self):
        old = enrolment(digest="c" * 64)
        result, sink = self.write([record(stored(enrolments=[old]))],
                                  {"op": "enrol", "version": 3, "target": "SPEC-t1", "digest": DIGEST})
        kept = sink.updated[0][1]["enrolments"]
        self.assertEqual([e["revoked_reason"] for e in kept], ["replaced by a new enrolment", None])
        self.assertEqual(kept[1]["plan_commit"], PLAN)
        self.assertEqual(kept[1]["policy_version"], 3)

    def test_enrol_refusals(self):
        cases = [({"target": "SPEC-none", "digest": DIGEST}, {}, "not_released"),
                 ({"target": "SPEC-t1", "digest": "e" * 64}, {}, "scope_changed"),
                 ({"target": "SPEC-t1", "digest": DIGEST}, {"plan": "b" * 40}, "plan_changed")]
        for given, extra, code in cases:
            with self.assertRaises(ca.Refused) as caught:
                self.write([record(stored())], {"op": "enrol", "version": 3, **given}, **extra)
            self.assertEqual(caught.exception.code, code)
        with self.assertRaises(ca.Refused) as caught:
            self.write([record(stored(enrolments=[enrolment()]))],
                       {"op": "enrol", "version": 3, "target": "SPEC-t1", "digest": DIGEST})
        self.assertEqual(caught.exception.code, "unchanged")

    def test_withdraw_keeps_history(self):
        _, sink = self.write([record(stored(enrolments=[enrolment()]))], {"op": "withdraw", "version": 3, "target": "SPEC-t1"})
        entry = sink.updated[0][1]["enrolments"][0]
        self.assertEqual(entry["revoked_reason"], "withdrawn")
        self.assertIsNotNone(entry["revoked_at"])
        with self.assertRaises(ca.Refused) as caught:
            self.write([record(sink.updated[0][1])], {"op": "withdraw", "version": 4, "target": "SPEC-t1"})
        self.assertEqual(caught.exception.code, "not_enrolled")

    def test_fields_are_checked_first(self):
        for bad in ({"op": "merge", "version": 0}, {"op": "pause", "version": -1}, {"op": "enrol", "version": 0},
                    {"op": "enrol", "version": 0, "target": "SPEC-t1", "digest": "short"},
                    {"op": "pause", "version": 0, "reason": "x" * 201}):
            with self.assertRaises(ca.Refused) as caught:
                ca.check_fields(bad)
            self.assertEqual(caught.exception.code, "usage")

    def test_a_malformed_state_can_be_paused_or_fixed_only(self):
        beads = [record(stored(enrolments=[{"ticket": "x"}]))]
        with self.assertRaises(ca.Refused) as caught:
            self.write(beads, {"op": "withdraw", "version": 3, "target": "SPEC-t1"})
        self.assertEqual(caught.exception.code, "unreadable")
        _, sink = self.write(beads, {"op": "pause", "version": 3})
        self.assertIsNotNone(sink.updated[0][1]["paused"])

    def test_a_newer_state_is_never_overwritten(self):
        beads = [record(dict(stored(), schema=2))]
        for fields in ({"op": "pause", "version": 3}, {"op": "policy", "version": 3, "policy": POLICY}):
            with self.assertRaises(ca.Refused) as caught:
                self.write(beads, fields)
            self.assertEqual(caught.exception.code, "unreadable")



class Signature(unittest.TestCase):
    """The security review of #714: Beads metadata is writable by any `bd` user, so nogg signs what it writes."""

    def test_a_forged_unsigned_state_is_unreadable_even_with_a_copied_digest(self):
        forged = record(stored(enrolments=[enrolment()]), key=None)   # a valid policy and the release's real digest
        section = ca.automation_section(facts([forged]))
        self.assertEqual(section["state"], "unreadable")
        self.assertIsNone(section["next"])
        self.assertEqual(section["enrolments"], [])
        self.assertIn("not signed by nogg", section["explanation"])

    def test_a_tampered_or_foreign_signature_is_unreadable(self):
        doc = ca.signed(stored(policy=dict(POLICY, enabled=False), enrolments=[enrolment()]), KEY)
        doc["policy"] = POLICY   # enabled after signing
        tampered = {"id": "SPEC-plan", "status": "deferred", "labels": [plans.PLAN_LABEL],
                    "created_at": "2026-12-01T00:00:00Z", "metadata": {ca.AUTOMATION_KEY: json.dumps(doc)}}
        self.assertEqual(ca.automation_section(facts([tampered]))["state"], "unreadable")
        foreign = record(stored(enrolments=[enrolment()]), key=OTHER_KEY)
        self.assertEqual(ca.automation_section(facts([foreign]))["state"], "unreadable")
        no_key = ca.automation_section(facts([record(stored(enrolments=[enrolment()]))], key=None))
        self.assertIn("no signing key", no_key["explanation"])

    def test_a_rolled_back_signed_state_is_unreadable(self):
        older = stored(enrolments=[enrolment()], version=3)
        newer = ca.signed(stored(enrolments=[enrolment(revoked="2026-12-14T09:00:00Z")], version=4), KEY)
        mark = {"version": 4, "digest": ca.doc_digest(newer)}
        section = ca.automation_section(facts([record(older)], high_water=mark))
        self.assertEqual(section["state"], "unreadable")
        self.assertIn("rolled back", section["explanation"])
        self.assertEqual(ca.automation_section(facts([record(newer)], high_water=mark))["state"], "ready")
        same_version = ca.automation_section(facts([record(stored(version=4))], high_water=mark))
        self.assertEqual(same_version["state"], "unreadable")
        broken = ca.automation_section(facts([record(newer)], high_water={"unreadable": True, "version": None, "digest": None}))
        self.assertEqual(broken["state"], "unreadable")

    def test_writes_are_signed_and_committed(self):
        sink = Writes()
        ca.write_automation(facts([]), {"op": "policy", "version": 0, "policy": POLICY}, sink.writes(), "grant")
        doc = sink.created[0]
        self.assertEqual(doc["signature"], ca.signature(doc, KEY))
        self.assertEqual(sink.committed, [doc])
        self.assertEqual(ca.read_automation([record(doc, key=None)], KEY).unreadable, None)
        with self.assertRaises(ca.Refused) as caught:
            ca.write_automation(facts([], key=None), {"op": "pause", "version": 0}, Writes().writes(), "grant")
        self.assertEqual(caught.exception.code, "no_key")

    def test_a_repair_over_a_forged_state_never_signs_its_enrolments(self):
        forged = record(stored(enrolments=[enrolment()], paused=None), key=None)
        sink = Writes()
        ca.write_automation(facts([forged]), {"op": "policy", "version": 3, "policy": POLICY}, sink.writes(), "operator")
        doc = sink.updated[0][1]
        self.assertEqual((doc["enrolments"], doc["version"], len(doc["audit"])), ([], 4, 1))
        self.assertEqual(ca.automation_section(facts([record(doc, key=None)]))["enrolments"], [])
        with self.assertRaises(ca.Refused) as caught:
            ca.write_automation(facts([forged]), {"op": "withdraw", "version": 3, "target": "SPEC-t1"}, Writes().writes(), "grant")
        self.assertEqual(caught.exception.code, "unreadable")


class Revocation(unittest.TestCase):
    def test_a_malformed_revocation_never_reactivates_an_enrolment(self):
        for revoked_at, reason in (("not a time", "withdrawn"), ("2026-13-45T99:00:00Z", None), (None, "withdrawn"), (17, None)):
            entry = dict(enrolment(), revoked_at=revoked_at, revoked_reason=reason)
            section = ca.automation_section(facts([record(stored(enrolments=[entry]))]))
            self.assertEqual(section["state"], "unreadable", (revoked_at, reason))
            self.assertEqual(section["enrolments"], [])
            self.assertIsNone(section["next"])


class PauseReason(unittest.TestCase):
    def test_control_zero_width_and_bidi_characters_are_refused(self):
        for code in (0x00, 0x07, 0x1B, 0x7F, 0x85, 0x9F, 0x00AD, 0x061C, 0x180E, 0x200B, 0x200F, 0x2028,
                     0x2029, 0x202A, 0x202E, 0x2060, 0x2064, 0x2066, 0x2067, 0x2068, 0x2069, 0xFEFF, 0xE0001):
            with self.assertRaises(ca.Refused) as caught:
                ca.check_fields({"op": "pause", "version": 0, "reason": f"freeze{chr(code)}now"})
            self.assertEqual(caught.exception.code, "usage", hex(code))
        self.assertEqual(ca.check_fields({"op": "pause", "version": 0, "reason": "Release freeze: Grüße"})["reason"],
                         "Release freeze: Grüße")


class BudgetDay(unittest.TestCase):
    def test_the_budget_says_it_counts_per_utc_day(self):
        reason = check(ca.automation_section(facts([record(stored())], tokens=1000)), "budget")
        self.assertIn("per UTC day", reason["reason"])
        self.assertIn("00:00 UTC", reason["action"])

if __name__ == "__main__":
    unittest.main()
