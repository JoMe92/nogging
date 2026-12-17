"""Tests for the `nogg ticket` write gate and the single-use grant (TASK-TKT-003).

Small: the class, the grant directory and the clock are passed in; nothing outside a
temporary directory is touched.
"""
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import console_ticket_grants as grants  # noqa: E402

NOW = datetime(2026, 12, 10, 12, tzinfo=timezone.utc)
GRANT = "0123456789abcdef0123456789abcdef"


def stamp(moment):
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


class GrantDir:
    """A private grant directory with helpers to write grants the way the Console does."""

    def __init__(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / "grants"
        self.path.mkdir(mode=0o700)
        os.chmod(self.path, 0o700)

    def write(self, grant_id=GRANT, *, action="ticket.plan", ticket="SPEC-ab12", plan_commit=None,
              created=NOW, ttl=120, mode=0o600, raw=None, params=None):
        doc = {"action": action, "ticket": ticket, "created_at": stamp(created),
               "expires_at": stamp(created + timedelta(seconds=ttl)), "action_id": "a1",
               "session_hash": "h1"}
        if plan_commit is not None:
            doc["plan_commit"] = plan_commit
        if params is not None:
            doc["params"] = params
        path = self.path / f"{grant_id}.json"
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as handle:
            handle.write(raw if raw is not None else json.dumps(doc))
        os.chmod(path, mode)
        return path

    def claim(self, grant_id=GRANT, *, action="ticket.plan", ticket="SPEC-ab12", plan_commit=None, at=NOW):
        return grants.claim_grant(self.path, grant_id, action=action, ticket=ticket,
                                  plan_commit=plan_commit, now=lambda: at)

    def leftovers(self):
        return sorted(p.name for p in self.path.iterdir())

    def close(self):
        self.tmp.cleanup()


class GateTest(unittest.TestCase):
    def refused(self, code, call):
        with self.assertRaises(grants.GateRefused) as caught:
            call()
        self.assertEqual(caught.exception.code, code, caught.exception.message)
        return caught.exception

    def test_a_lead_cannot_release_a_ticket(self):
        claimed = []
        error = self.refused("not_allowed", lambda: grants.check_gate(
            "release", "session", ticket="SPEC-ab12", record={"role": "lead"}, grant_id=GRANT,
            claim=lambda: claimed.append(1)))
        self.assertEqual(error.document()["class"], "session")
        self.assertEqual(claimed, [], "a refused class never touches the grant")

    def test_the_operator_needs_no_grant(self):
        self.assertEqual(grants.check_gate("plan", "operator", ticket="SPEC-ab12"), "operator")
        self.assertEqual(grants.check_gate("release", "operator", ticket="SPEC-ab12"), "operator")
        self.assertEqual(grants.check_gate("link", "operator", ticket="SPEC-ab12"), "operator")

    def test_the_service_class_needs_a_grant(self):
        error = self.refused("not_allowed", lambda: grants.check_gate("plan", "unknown", ticket="SPEC-ab12"))
        self.assertEqual(error.document()["class"], "unknown")
        claimed = []
        self.assertEqual(grants.check_gate("plan", "unknown", ticket="SPEC-ab12", grant_id=GRANT,
                                           claim=lambda: claimed.append(1)), "grant")
        self.assertEqual(claimed, [1])

    def test_the_orchestrator_and_a_missing_class_are_refused_even_with_a_grant(self):
        for klass, shown in (("orchestrator", "orchestrator"), ("", "unrecognised"), (None, "unrecognised"),
                             ("root", "unrecognised")):
            for verb in ("plan", "release", "link", "move", "order"):
                error = self.refused("not_allowed", lambda: grants.check_gate(
                    verb, klass, ticket="SPEC-ab12", grant_id=GRANT, claim=lambda: self.fail("claimed")))
                self.assertEqual(error.document()["class"], shown)

    def test_move_and_order_need_the_operator_or_a_grant(self):
        for verb in ("move", "order"):
            self.assertEqual(grants.check_gate(verb, "operator", ticket="SPEC-ab12"), "operator")
            self.refused("not_allowed", lambda: grants.check_gate(verb, "unknown", ticket="SPEC-ab12"))
            self.refused("not_allowed", lambda: grants.check_gate(
                verb, "session", ticket="SPEC-ab12", record={"role": "planning", "planning_id": "ticket-spec-ab12"},
                grant_id=GRANT, claim=lambda: self.fail("claimed")))
            self.assertEqual(grants.check_gate(verb, "unknown", ticket="SPEC-ab12", grant_id=GRANT, claim=lambda: None),
                             "grant")

    def test_the_service_class_cannot_link(self):
        self.refused("not_allowed", lambda: grants.check_gate("link", "unknown", ticket="SPEC-ab12", grant_id=GRANT))

    def test_only_the_tickets_own_planner_links(self):
        # A planning id is kebab case, so `nogg ticket plan SPEC-ab12` launches `ticket-spec-ab12`.
        own = {"role": "planning", "planning_id": "ticket-spec-ab12"}
        retry = {"role": "planning", "planning_id": "ticket-spec-ab12-r2"}
        self.assertEqual(grants.check_gate("link", "session", ticket="SPEC-ab12", record=own), "planner")
        self.assertEqual(grants.check_gate("link", "session", ticket="SPEC-ab12", record=retry), "planner")
        for record in ({"role": "planning", "planning_id": "ticket-spec-cd34"},
                       {"role": "planning", "planning_id": "ticket-spec-ab12x"},
                       {"role": "planning", "planning_id": "ticket-spec-ab12-r0"},
                       {"role": "planning", "planning_id": "ticket-spec-ab12-r2-x"},
                       {"role": "lead", "planning_id": "ticket-spec-ab12"}, None):
            self.refused("not_allowed", lambda: grants.check_gate("link", "session", ticket="SPEC-ab12", record=record))

    def test_create_follows_the_gate_rows(self):
        # console-board-actions Decision 8: the operator, or the service class with a grant.
        self.assertEqual(grants.check_gate("create", "operator", ticket=None), "operator")
        claimed = []
        self.assertEqual(grants.check_gate("create", "unknown", ticket=None, grant_id=GRANT,
                                           claim=lambda: claimed.append(1)), "grant")
        self.assertEqual(claimed, [1])
        error = self.refused("not_allowed", lambda: grants.check_gate("create", "unknown", ticket=None))
        self.assertEqual(error.document()["class"], "unknown")
        for klass in ("session", "orchestrator", None):
            self.refused("not_allowed", lambda: grants.check_gate(
                "create", klass, ticket=None, record={"role": "lead"}, grant_id=GRANT,
                claim=lambda: self.fail("claimed")))
        self.refused("usage", lambda: grants.check_gate("create", "operator", ticket="SPEC-ab12"))

    def test_the_orchestrator_cannot_request_a_settings_change(self):
        # console-settings-and-polish Decision 3: the gate rows of `create`, on no ticket.
        error = self.refused("not_allowed", lambda: grants.check_gate(
            "settings", "orchestrator", ticket=None, grant_id=GRANT, claim=lambda: self.fail("claimed")))
        self.assertEqual(error.document()["class"], "orchestrator")

    def test_settings_follows_the_gate_rows(self):
        self.assertEqual(grants.check_gate("settings", "operator", ticket=None), "operator")
        claimed = []
        self.assertEqual(grants.check_gate("settings", "unknown", ticket=None, grant_id=GRANT,
                                           claim=lambda: claimed.append(1)), "grant")
        self.assertEqual(claimed, [1])
        self.refused("not_allowed", lambda: grants.check_gate("settings", "unknown", ticket=None))
        for klass in ("session", None, "root"):
            self.refused("not_allowed", lambda: grants.check_gate(
                "settings", klass, ticket=None, record={"role": "lead"}, grant_id=GRANT,
                claim=lambda: self.fail("claimed")))
        self.refused("usage", lambda: grants.check_gate("settings", "operator", ticket="SPEC-ab12"))

    def test_the_orchestrator_cannot_reorder_the_roadmap(self):
        # console-flow-and-graph Decision 6: refused even with a grant, and the grant is never touched.
        error = self.refused("not_allowed", lambda: grants.check_gate(
            "roadmap", "orchestrator", ticket=None, record={"role": "orchestrator"}, grant_id=GRANT,
            claim=lambda: self.fail("claimed")))
        self.assertEqual(error.document()["class"], "orchestrator")

    def test_a_lead_cannot_reorder_the_roadmap(self):
        for record in ({"role": "lead"}, {"role": "planning", "planning_id": "ticket-spec-ab12"}, {"role": "specialist:architect"}):
            error = self.refused("not_allowed", lambda: grants.check_gate(
                "roadmap", "session", ticket=None, record=record, grant_id=GRANT, claim=lambda: self.fail("claimed")))
            self.assertEqual(error.document()["class"], "session")

    def test_roadmap_follows_the_gate_rows(self):
        self.assertEqual(grants.check_gate("roadmap", "operator", ticket=None), "operator")
        claimed = []
        self.assertEqual(grants.check_gate("roadmap", "unknown", ticket=None, grant_id=GRANT,
                                           claim=lambda: claimed.append(1)), "grant")
        self.assertEqual(claimed, [1])
        self.assertEqual(self.refused("not_allowed", lambda: grants.check_gate("roadmap", "unknown", ticket=None))
                         .document()["class"], "unknown")
        for klass in (None, "root"):
            self.refused("not_allowed", lambda: grants.check_gate(
                "roadmap", klass, ticket=None, grant_id=GRANT, claim=lambda: self.fail("claimed")))
        self.refused("usage", lambda: grants.check_gate("roadmap", "operator", ticket="SPEC-ab12"))

    def test_a_malformed_ticket_id_is_refused_before_the_class(self):
        for ticket in ("../x", "", "x" * 65, "a b"):
            self.refused("unknown_ticket", lambda: grants.check_gate("plan", "operator", ticket=ticket))


class GrantTest(unittest.TestCase):
    def setUp(self):
        self.dir = GrantDir()
        self.addCleanup(self.dir.close)

    def refused(self, call):
        with self.assertRaises(grants.GateRefused) as caught:
            call()
        self.assertEqual(caught.exception.code, "bad_grant", caught.exception.message)

    def test_a_grant_id_with_trailing_whitespace_is_refused_before_any_path(self):
        self.dir.write()
        for tail in ("\n", " ", "\t", "\r"):
            with self.subTest(tail=repr(tail)):
                self.refused(lambda: self.dir.claim(GRANT + tail))
        self.assertEqual(self.dir.leftovers(), [f"{GRANT}.json"])

    def test_plan_commit_and_ticket_patterns_need_the_whole_input(self):
        for pattern, good in ((grants.GRANT_ID, GRANT), (grants.PLAN_COMMIT, "abc1234"), (grants.BEAD_ID, "SPEC-ab12")):
            self.assertTrue(pattern.match(good))
            for tail in ("\n", " ", "\t", "\r"):
                self.assertIsNone(pattern.match(good + tail), (pattern.pattern, tail))

    def test_a_grant_works_once(self):
        self.dir.write()
        self.assertEqual(self.dir.claim()["ticket"], "SPEC-ab12")
        self.assertEqual(self.dir.leftovers(), [])
        self.refused(self.dir.claim)

    def test_an_expired_grant_is_refused(self):
        self.dir.write()
        self.refused(lambda: self.dir.claim(at=NOW + timedelta(seconds=121)))
        self.assertEqual(self.dir.leftovers(), [], "the file is gone")

    def test_a_grant_is_good_until_its_expiry(self):
        self.dir.write()
        self.assertEqual(self.dir.claim(at=NOW + timedelta(seconds=119))["action"], "ticket.plan")

    def test_a_longer_expiry_field_does_not_extend_a_grant(self):
        self.dir.write(ttl=3600)
        self.refused(lambda: self.dir.claim(at=NOW + timedelta(seconds=121)))

    def test_a_grant_from_the_future_is_refused(self):
        self.dir.write(created=NOW + timedelta(seconds=60))
        self.refused(self.dir.claim)

    def test_a_grant_for_another_ticket_is_refused(self):
        self.dir.write()
        self.refused(lambda: self.dir.claim(ticket="SPEC-cd34"))
        self.assertEqual(self.dir.leftovers(), [], "a refused grant is used up too")

    def test_a_grant_for_another_action_is_refused(self):
        self.dir.write(action="ticket.release", plan_commit="abc1234")
        self.refused(lambda: self.dir.claim(action="ticket.plan"))

    def test_a_planner_turn_grant_may_name_its_client(self):
        turn = {"chat": "c", "request": "r", "provider": "p", "model": "m", "thinking": "high", "message_sha256": "d"}
        for params in (turn, {**turn, "runtime": "claude"}):
            self.dir.write(action="planner.turn", ticket=None, params=params)
            self.assertEqual(self.dir.claim(action="planner.turn", ticket=None)["params"], params)
        for params in ({k: v for k, v in turn.items() if k != "model"}, {**turn, "runtime": "claude", "tools": "x"}):
            self.dir.write(action="planner.turn", ticket=None, params=params)
            self.refused(lambda: self.dir.claim(action="planner.turn", ticket=None))

    def test_public_research_grant_is_query_bound_and_has_no_other_fields(self):
        params = {"chat": "c" * 32, "query_sha256": "d" * 64}
        self.dir.write(action="planner.research", ticket=None, params=params)
        self.assertEqual(self.dir.claim(action="planner.research", ticket=None)["params"], params)
        for bad in ({"chat": "c" * 32}, {**params, "url": "https://example.org"}):
            self.dir.write(action="planner.research", ticket=None, params=bad)
            self.refused(lambda: self.dir.claim(action="planner.research", ticket=None))

    def test_a_release_grant_names_the_plan_commit(self):
        self.dir.write(action="ticket.release", plan_commit="abc1234")
        self.assertEqual(self.dir.claim(action="ticket.release", plan_commit="abc1234")["plan_commit"], "abc1234")
        self.dir.write(action="ticket.release", plan_commit="abc1234")
        self.refused(lambda: self.dir.claim(action="ticket.release", plan_commit="def5678"))

    def test_a_release_grant_cannot_be_replayed_without_its_commit(self):
        # A grant made for a release of one plan commit is refused when the call names no
        # commit, and a release grant without a commit is refused for a call that names one.
        self.dir.write(action="ticket.release", plan_commit="abc1234")
        self.refused(lambda: self.dir.claim(action="ticket.release", plan_commit=None))
        self.assertEqual(self.dir.leftovers(), [], "the refused grant is used up")
        self.refused(lambda: self.dir.claim(action="ticket.release", plan_commit="abc1234"))
        self.dir.write(action="ticket.release")
        self.refused(lambda: self.dir.claim(action="ticket.release", plan_commit="abc1234"))

    def test_check_grant_refuses_a_release_grant_and_call_without_a_plan_commit(self):
        # Both sides null used to compare equal: the grant bound no plan commit at all.
        doc = {"action": "ticket.release", "ticket": "SPEC-ab12", "plan_commit": None,
               "params": {"tasks": ["TASK-BF-001"], "access": "default", "max_leads": 3},
               "created_at": NOW.isoformat(), "expires_at": (NOW + timedelta(seconds=120)).isoformat()}
        for grant in (doc, {key: value for key, value in doc.items() if key != "plan_commit"}):
            with self.assertRaises(grants.GateRefused) as caught:
                grants.check_grant(grant, action="ticket.release", ticket="SPEC-ab12", plan_commit=None, now=NOW)
            self.assertEqual(caught.exception.code, "bad_grant")
            self.assertIn("names the plan commit", caught.exception.message)
        # The same grant with its plan commit, called with it, passes.
        grants.check_grant({**doc, "plan_commit": "abc1234"}, action="ticket.release", ticket="SPEC-ab12",
                           plan_commit="abc1234", now=NOW)

    def test_a_symlinked_grant_is_refused(self):
        target = self.dir.write("f" * 32)
        os.symlink(target, self.dir.path / f"{GRANT}.json")
        self.refused(self.dir.claim)
        self.assertTrue(target.exists(), "the link target is never claimed")

    def test_a_foreign_mode_grant_is_refused(self):
        self.dir.write(mode=0o644)
        self.refused(self.dir.claim)

    def test_a_grant_of_another_user_is_refused(self):
        self.dir.write()
        self.refused(lambda: grants.claim_grant(self.dir.path, GRANT, action="ticket.plan", ticket="SPEC-ab12",
                                                plan_commit=None, now=lambda: NOW, uid=os.getuid() + 1))

    def test_an_open_grant_directory_is_refused(self):
        self.dir.write()
        os.chmod(self.dir.path, 0o755)
        self.refused(self.dir.claim)

    def test_a_malformed_grant_is_refused(self):
        for grant_id in ("../../secret", "0123", GRANT.upper(), GRANT + "0", ""):
            self.refused(lambda: self.dir.claim(grant_id))
        for raw in ("{", "[]", '{"action": "ticket.plan", "ticket": "SPEC-ab12"}', "x" * 5000):
            self.dir.write(raw=raw)
            self.refused(self.dir.claim)
            self.assertEqual(self.dir.leftovers(), [])

    def test_a_grant_as_the_console_writes_it_is_accepted(self):
        # Byte for byte what console/server/grants.js writeGrant() writes (JSON.stringify,
        # Date.prototype.toISOString with its `.000Z`, no plan_commit key for a plan).
        for action, commit, extra in (("ticket.plan", None, ""), ("ticket.release", "abc1234", '"plan_commit":"abc1234",')):
            raw = ('{"action":"%s","ticket":"SPEC-ab12",%s"created_at":"2026-12-10T12:00:00.000Z",'
                   '"expires_at":"2026-12-10T12:02:00.000Z","action_id":"%s","session_hash":"0123456789abcdef"}'
                   % (action, extra, "a" * 32))
            self.dir.write(raw=raw)
            doc = self.dir.claim(action=action, plan_commit=commit, at=NOW + timedelta(seconds=30))
            self.assertEqual(doc["action"], action)

    def test_a_create_grant_carries_its_fields_and_no_ticket(self):
        params = {"title": "Dark mode", "description": "x" * 8192, "type": "feature", "priority": 1, "key": "k" * 36}
        self.dir.write(action="ticket.create", ticket=None, params=params)
        self.assertEqual(self.dir.claim(action="ticket.create", ticket=None)["params"], params)
        self.dir.write(action="ticket.create", ticket="SPEC-ab12", params=params)
        self.refused(lambda: self.dir.claim(action="ticket.create", ticket=None))

    def test_a_settings_grant_carries_only_its_own_fields(self):
        params = {"tier": "complex", "agent": "codex", "model": "gpt-6-luna", "effort": "table",
                  "start_lead": True, "key": "k" * 36}
        self.dir.write(action="ticket.settings", ticket=None, params=params)
        self.assertEqual(self.dir.claim(action="ticket.settings", ticket=None)["params"], params)
        self.dir.write(action="ticket.settings", ticket=None, params={**params, "title": "x"})
        self.refused(lambda: self.dir.claim(action="ticket.settings", ticket=None))
        with self.assertRaises(grants.GateRefused) as caught:
            grants.bind_params({"params": params}, {"model": "gpt-6-other"})
        self.assertEqual(caught.exception.code, "bad_grant")

    def test_the_grants_fields_bind_the_roadmap_move(self):
        params = {"change": "board-filters", "placement": "join", "step": 2, "version": 7}
        self.dir.write(action="ticket.roadmap", ticket=None, params=params)
        doc = self.dir.claim(action="ticket.roadmap", ticket=None)
        self.assertEqual(doc["params"], params)
        # The command line may repeat a field only with the grant's value; it cannot name another move.
        self.assertEqual(grants.bind_params(doc, {}), params)
        self.assertEqual(grants.bind_params(doc, {"change": "board-filters", "placement": "join", "step": "2", "version": "7"}), params)
        for given in ({"change": "other"}, {"placement": "before"}, {"step": "3"}, {"version": "8"}, {"ticket": "SPEC-ab12"}):
            with self.assertRaises(grants.GateRefused, msg=given) as caught:
                grants.bind_params(doc, given)
            self.assertEqual(caught.exception.code, "bad_grant")
        # A grant made for another action, for a ticket, with a foreign field or without every field is refused.
        for action, ticket, fields in (("ticket.order", None, params), ("ticket.roadmap", "SPEC-ab12", params),
                                       ("ticket.roadmap", None, {**params, "key": "k" * 36}),
                                       ("ticket.roadmap", None, {"change": "x", "placement": "join", "step": 1})):
            self.dir.write(action=action, ticket=ticket, params=fields)
            self.refused(lambda: self.dir.claim(action="ticket.roadmap", ticket=None))
            self.assertEqual(self.dir.leftovers(), [], "a refused grant is gone as well")

    def test_a_grant_over_32_kib_is_refused(self):
        self.dir.write(action="ticket.create", ticket=None, params={"title": "t", "description": "x" * (32 * 1024)})
        self.refused(lambda: self.dir.claim(action="ticket.create", ticket=None))
        self.assertEqual(self.dir.leftovers(), [])

    def test_a_grant_with_fields_of_another_action_is_refused(self):
        self.dir.write(action="ticket.create", ticket=None, params={"title": "t", "to": "closed"})
        self.refused(lambda: self.dir.claim(action="ticket.create", ticket=None))
        self.dir.write(params={"title": "t"})
        self.refused(self.dir.claim)

    def test_a_create_grant_cannot_carry_other_text(self):
        grant = {"params": {"title": "Dark mode", "type": "feature", "priority": 1, "key": "k" * 36}}
        with self.assertRaises(grants.GateRefused) as caught:
            grants.bind_params(grant, {"title": "Other"})
        self.assertEqual(caught.exception.code, "bad_grant")
        self.assertEqual(grants.bind_params(grant, {"title": "Dark mode", "priority": "1"}), grant["params"])
        with self.assertRaises(grants.GateRefused):
            grants.bind_params(grant, {"description": "not in the grant"})
        self.assertEqual(grants.bind_params(None, {"title": "x"}), {"title": "x"})

    def test_a_missing_grant_directory_is_refused(self):
        self.refused(lambda: grants.claim_grant(self.dir.path / "absent", GRANT, action="ticket.plan",
                                                ticket="SPEC-ab12", plan_commit=None, now=lambda: NOW))


if __name__ == "__main__":
    unittest.main()
