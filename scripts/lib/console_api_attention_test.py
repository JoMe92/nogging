"""Tests for `nogg api attention` (TASK-CKP-001). Pure: every fact is passed in."""
import importlib.util
import json
import shutil
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import console_api as api  # noqa: E402
import console_api_attention as view  # noqa: E402
import console_api_delivery as delivery  # noqa: E402
import console_api_evidence as evidence  # noqa: E402
import console_api_tickets as tickets  # noqa: E402

spec = importlib.util.spec_from_file_location("console_api_test_helpers", LIB / "console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)

NOW = datetime(2026, 12, 11, 12, tzinfo=timezone.utc)
SCHEMAS = LIB.parents[1] / "schemas/console-api/v1"


def ago(hours):
    return (NOW - timedelta(hours=hours)).isoformat().replace("+00:00", "Z")


def bead(identifier, status="open", labels=(), **extra):
    item = {"id": identifier, "title": f"Title of {identifier}", "status": status, "priority": 2,
            "issue_type": "task", "owner": "owner-person@example.org", "created_by": "Some Person",
            "created_at": ago(500), "updated_at": ago(5), "labels": list(labels)}
    item.update(extra)
    return item


def pull(number, title, conclusion, state="OPEN"):
    return {"number": number, "title": title, "headRefName": f"fix/branch-{number}", "baseRefName": "develop", "isDraft": False,
            "state": state, "url": f"https://github.com/o/r/pull/{number}", "updatedAt": ago(3), "mergedAt": None,
            "statusCheckRollup": [{"status": "COMPLETED", "conclusion": conclusion}]}


def session(name, role="lead", state="running", **extra):
    return {"name": name, "role": role, "state": state, "started_at": ago(10), "agent": "claude", **extra}


def planner(ticket, state="running", ended=None):
    return {"name": f"plan-{ticket.lower()}", "role": "planning", "planning_id": f"ticket-{ticket.lower()}",
            "state": state, "started_at": ago(50), "ended_at": ended, "agent": "claude"}


UNSIGNED = "# Acceptance\n\nSigned-off-by:\n"
SIGNED = "# Acceptance\n\nSigned-off-by: Someone\n"


class Facts:
    """Mutable facts behind one `AttentionSources`."""

    def __init__(self):
        self.beads = []
        self.records = []
        self.states = {}       # session name -> classification
        self.signals = {}      # session name -> signal
        self.changes = [{"name": "board-filters", "proposal": "", "tasks": ""}]
        self.planned = {"board-filters": ago(30)}
        self.develop = {"board-filters"}
        self.reports = []
        self.diverge = {"ahead": 0, "behind": 0}
        self.pulls = []        # the open pull requests of the delivery cache
        self.calls = []

    def sources(self):
        def classify(rec):
            return self.states.get(rec["name"], {"state": "working", "source": "record"})

        base = tickets.Sources(
            beads=lambda: self.beads, ready=lambda: [], records=lambda: self.records, classify=classify,
            latest_signal=lambda rec: self.signals.get(rec["name"]), planning_lock=lambda: {"held": False},
            console_config=lambda: {}, changes=lambda: self.changes, planned_at=lambda name: self.planned.get(name),
            on_develop=lambda name: name in self.develop, archived=lambda: [],
            redact=lambda value: value, scrub_secrets=lambda value: value, now=lambda: NOW)
        return view.AttentionSources(tickets=base, acceptance=lambda: self.reports,
                                     sync=lambda: self.diverge, ci=lambda: self.pulls, now=lambda: NOW)

    def read(self):
        return view.attention_data(self.sources())

    def kinds(self):
        return [(item["kind"], item["ref"]) for item in self.read()["items"]]


class SessionTests(unittest.TestCase):
    def setUp(self):
        self.facts = Facts()

    def test_a_session_waiting_for_input_comes_first(self):
        self.facts.records = [session("sf-lead-a", bead_id="SPEC-a1")]
        self.facts.states["sf-lead-a"] = {"state": "needs_input", "source": "event", "evidence_at": ago(2)}
        self.facts.beads = [bead("SPEC-bb", status="blocked")]
        data = self.facts.read()
        self.assertEqual([(i["kind"], i["level"]) for i in data["items"]],
                         [("session-needs-input", "act"), ("bead-blocked", "watch")])
        first = data["items"][0]
        self.assertEqual(first["target"], {"kind": "console", "href": "#/session/sf-lead-a"})
        self.assertEqual(first["since"], ago(2))
        self.assertIn("SPEC-a1", first["title"])

    def test_a_blocked_signal_is_current_until_newer_evidence(self):
        self.facts.records = [session("sf-lead-b")]
        self.facts.signals["sf-lead-b"] = {"event": "blocked", "timestamp": ago(6), "excerpt": "need a decision\nmore"}
        self.assertEqual(self.facts.kinds(), [("session-blocked", "sf-lead-b")])
        self.assertEqual(self.facts.read()["items"][0]["detail"], "need a decision")
        self.facts.states["sf-lead-b"] = {"state": "working", "source": "event", "evidence_at": ago(1)}
        self.assertEqual(self.facts.kinds(), [], "a resumed Lead is working, not blocked")

    def test_a_limit_is_watch_with_its_reset(self):
        self.facts.records = [session("sf-lead-c")]
        self.facts.states["sf-lead-c"] = {"state": "limit", "source": "event", "until": "2026-12-11T15:00:00Z"}
        item = self.facts.read()["items"][0]
        self.assertEqual((item["kind"], item["level"]), ("session-limit", "watch"))
        self.assertEqual(item["detail"], "Resets at 2026-12-11T15:00:00Z")

    def test_an_old_ended_session_is_not_listed_but_a_recent_blocked_one_is(self):
        self.facts.records = [session("old", state="stopped", ended_at=ago(60)),
                              session("recent", state="stopped", ended_at=ago(2))]
        for name in ("old", "recent"):
            self.facts.signals[name] = {"event": "blocked", "timestamp": ago(3)}
        self.facts.states["old"] = self.facts.states["recent"] = {"state": "ended", "source": "none"}
        self.assertEqual(self.facts.kinds(), [("session-blocked", "recent")])

    def test_an_ended_session_does_not_wait_for_input(self):
        self.facts.records = [session("gone", state="stopped", ended_at=ago(1))]
        self.facts.states["gone"] = {"state": "needs_input", "source": "event"}
        self.assertEqual(self.facts.kinds(), [])


class TicketTests(unittest.TestCase):
    def setUp(self):
        self.facts = Facts()

    def test_a_plan_waits_for_release(self):
        self.facts.beads = [bead("SPEC-t1", labels=["nogg:change:board-filters"]),
                            bead("SPEC-e1", labels=["openspec:change:board-filters", "openspec:task:TASK-BF-001"])]
        data = self.facts.read()
        item = data["items"][0]
        self.assertEqual((item["kind"], item["level"], item["ref"]), ("plan-awaits-release", "act", "SPEC-t1"))
        self.assertEqual(item["target"]["href"], "#/ticket/SPEC-t1")
        self.assertEqual(item["since"], ago(30))

    def test_an_item_disappears_with_its_fact(self):
        self.facts.beads = [bead("SPEC-t1", labels=["nogg:change:board-filters"],
                                 metadata={"nogg_release": {"at": ago(20), "plan_commit": "abc1234"}}),
                            bead("SPEC-e1", status="closed", closed_at=ago(4),
                                 labels=["openspec:change:board-filters", "openspec:task:TASK-BF-001"])]
        item = self.facts.read()["items"][0]
        self.assertEqual((item["kind"], item["since"]), ("result-awaits-review", ago(4)))
        self.facts.beads[0]["status"] = "closed"   # accepted: the ticket is done
        self.assertEqual(self.facts.kinds(), [])

    def test_a_planner_that_ended_is_watch(self):
        self.facts.beads = [bead("SPEC-t2")]
        self.facts.records = [planner("SPEC-t2", state="stopped", ended=ago(8))]
        item = self.facts.read()["items"][0]
        self.assertEqual((item["kind"], item["level"], item["since"]), ("planner-ended", "watch", ago(8)))

    def test_a_ticket_with_no_planner_waits_for_nothing(self):
        self.facts.beads = [bead("SPEC-t3")]
        self.assertEqual(self.facts.kinds(), [])


class BeadTests(unittest.TestCase):
    def test_blocked_beads_with_and_without_the_discovery_label(self):
        facts = Facts()
        facts.beads = [bead("SPEC-d1", status="blocked", labels=["discovery"], updated_at=ago(9)),
                       bead("SPEC-d2", status="blocked", updated_at=ago(20)), bead("SPEC-d3", status="open")]
        self.assertEqual([(i["kind"], i["level"]) for i in facts.read()["items"]],
                         [("discovery-blocking", "act"), ("bead-blocked", "watch")])


class AcceptanceTests(unittest.TestCase):
    def test_an_unsigned_report_of_an_active_change_is_listed_and_the_archived_one_is_not(self):
        facts = Facts()
        facts.reports = [{"file": "2026-12-12-board-filters.md", "text": UNSIGNED},
                         {"file": "2026-11-01-archived-change.md", "text": UNSIGNED},
                         {"file": "2026-12-01-board-filters.md", "text": SIGNED},
                         {"file": "notes.md", "text": UNSIGNED}]
        data = facts.read()
        self.assertEqual([(i["kind"], i["ref"]) for i in data["items"]],
                         [("acceptance-unsigned", "2026-12-12-board-filters.md")])
        self.assertEqual(data["items"][0]["level"], "watch")

    def test_a_report_without_a_sign_off_line_is_not_unsigned(self):
        self.assertFalse(view.is_unsigned("# no line"))
        self.assertTrue(view.is_unsigned("Signed-off-by:   \n"))
        self.assertFalse(view.is_unsigned("Signed-off-by: A\n"))


class DevelopTests(unittest.TestCase):
    def test_a_diverged_develop_is_reported_with_both_numbers(self):
        facts = Facts()
        facts.diverge = {"ahead": 4, "behind": 19}
        item = facts.read()["items"][0]
        self.assertEqual(item["kind"], "develop-diverged")
        self.assertIn("4 commits ahead", item["title"])
        self.assertIn("19 commits behind", item["title"])

    def test_only_ahead_or_only_behind_is_not_diverged(self):
        facts = Facts()
        for state in ({"ahead": 3, "behind": 0}, {"ahead": 0, "behind": 3}, {"ahead": 0, "behind": 0}):
            facts.diverge = state
            self.assertEqual(facts.kinds(), [])


class PullRequestTests(unittest.TestCase):
    """`ci-failing` (TASK-CKP-004): read from the delivery cache, with no `gh` call of its own."""

    def setUp(self):
        self.folder = tempfile.mkdtemp(prefix="cattn.")
        self.addCleanup(shutil.rmtree, self.folder, True)
        self.calls = []
        self.rows = [pull(7, "fix(loop): keep the slot [SPEC-ab12]", "FAILURE"), pull(8, "docs: words [SPEC-cd34]", "SUCCESS")]

    def gh(self, name):
        def call(timeout):
            self.calls.append(name)
            if name == "pr":
                return self.rows
            return []
        return call

    def delivery_sources(self):
        return delivery.DeliverySources(
            gh_pulls=self.gh("pr"), gh_runs=self.gh("run"), tests=lambda: [], sync=lambda: {"ahead": 0, "behind": 0},
            clean=lambda text: text, cache=evidence.PrCache(Path(self.folder) / "a" / "b", now=lambda: NOW), now=lambda: NOW)

    def attention(self, facts):
        sources = facts.sources()
        sources.ci = lambda: delivery.cached_open_pulls(evidence.PrCache(Path(self.folder) / "a" / "b", now=lambda: NOW), lambda: NOW)
        return view.attention_data(sources)

    def test_a_failing_pull_request_needs_the_product_owner(self):
        delivery.delivery_data(self.delivery_sources())      # the Delivery page's read fills the cache
        self.calls.clear()
        data = self.attention(Facts())
        self.assertEqual(self.calls, [], "the attention read made no gh call")
        self.assertEqual([(i["kind"], i["level"], i["ref"]) for i in data["items"]], [("ci-failing", "act", "pr-7")])
        item = data["items"][0]
        self.assertEqual(item["target"], {"kind": "pull_request", "href": "https://github.com/o/r/pull/7"})
        self.assertIn("#7", item["title"])
        self.assertEqual(data["sections"]["ci"], {"state": "ok"})
        self.assertEqual((data["act"], data["total"]), (1, 1))

    def test_a_fixed_pull_request_disappears(self):
        delivery.delivery_data(self.delivery_sources())
        self.rows = [pull(7, "fix(loop): keep the slot [SPEC-ab12]", "SUCCESS")]
        later = self.delivery_sources()
        later.now = lambda: NOW + timedelta(seconds=61)
        later.cache.now = later.now
        delivery.delivery_data(later)
        self.assertEqual(self.attention(Facts())["items"], [])

    def test_nothing_cached_is_said_in_the_section(self):
        data = self.attention(Facts())
        self.assertEqual(data["sections"]["ci"], {"state": "unavailable", "error": "not_read"})
        self.assertEqual(self.calls, [])

    def test_a_failed_fill_is_gh_unavailable(self):
        sources = self.delivery_sources()
        sources.gh_pulls = lambda timeout: (_ for _ in ()).throw(RuntimeError("gh is not installed"))
        delivery.delivery_data(sources)
        self.assertEqual(self.attention(Facts())["sections"]["ci"], {"state": "unavailable", "error": "gh_unavailable"})


class ListTests(unittest.TestCase):
    def test_the_list_is_capped_with_the_total(self):
        facts = Facts()
        facts.beads = [bead(f"SPEC-b{n:03d}", status="blocked", updated_at=ago(n + 1)) for n in range(110)] + \
                      [bead(f"SPEC-x{n:03d}", status="blocked", labels=["discovery"]) for n in range(30)]
        data = facts.read()
        self.assertEqual((len(data["items"]), data["total"], data["act"], data["watch"]), (100, 140, 30, 110))
        self.assertTrue(all(i["level"] == "act" for i in data["items"][:30]), "act items come first")

    def test_nothing_waits(self):
        data = Facts().read()
        self.assertEqual((data["items"], data["total"], data["act"], data["watch"]), ([], 0, 0, 0))
        self.assertTrue(all(s["state"] == "ok" for s in data["sections"].values()))

    def test_act_before_watch_then_oldest_first(self):
        facts = Facts()
        facts.beads = [bead("SPEC-w1", status="blocked", updated_at=ago(40)),
                       bead("SPEC-w2", status="blocked", updated_at=ago(80)),
                       bead("SPEC-a1", status="blocked", labels=["discovery"], updated_at=ago(1))]
        self.assertEqual([i["ref"] for i in facts.read()["items"]], ["SPEC-a1", "SPEC-w2", "SPEC-w1"])

    def test_one_failing_source_leaves_the_other_sections(self):
        facts = Facts()
        facts.diverge = {"ahead": 1, "behind": 1}
        facts.beads = [bead("SPEC-b1", status="blocked")]
        sources = facts.sources()

        def broken():
            raise OSError("no refs")

        sources.sync = broken
        sources.acceptance = lambda: (_ for _ in ()).throw(RuntimeError("raw secret text"))
        data = view.attention_data(sources)
        self.assertEqual(data["sections"]["sync"], {"state": "unavailable", "error": "source_error"})
        self.assertEqual(data["sections"]["acceptance"], {"state": "unavailable", "error": "source_error"})
        self.assertEqual(data["sections"]["beads"], {"state": "ok"})
        self.assertEqual([i["kind"] for i in data["items"]], ["bead-blocked"])
        self.assertNotIn("raw secret", json.dumps(data))

    def test_unreachable_beads_mark_both_bead_sections(self):
        facts = Facts()
        facts.records = [session("sf-lead-a")]
        facts.states["sf-lead-a"] = {"state": "needs_input", "source": "event"}
        sources = facts.sources()
        calls = []

        def down():
            calls.append(1)
            raise tickets.BeadsUnavailable("down")

        sources.tickets.beads = down
        data = view.attention_data(sources)
        self.assertEqual(data["sections"]["tickets"], {"state": "unavailable", "error": "beads_unavailable"})
        self.assertEqual(data["sections"]["beads"], {"state": "unavailable", "error": "beads_unavailable"})
        self.assertEqual(len(calls), 1, "Beads are asked once")
        self.assertEqual([i["kind"] for i in data["items"]], ["session-needs-input"])

    def test_no_address_or_name_leaves(self):
        facts = Facts()
        facts.beads = [bead("SPEC-b1", status="blocked", title="mail owner-person@example.org")]
        raw = json.dumps(facts.read())
        self.assertNotIn("owner-person", raw)
        self.assertNotIn("Some Person", raw)

    def test_the_document_satisfies_its_schema(self):
        facts = Facts()
        facts.records = [session("sf-lead-a", bead_id="SPEC-a1")]
        facts.states["sf-lead-a"] = {"state": "needs_input", "source": "event"}
        facts.diverge = {"ahead": 2, "behind": 3}
        facts.beads = [bead("SPEC-b1", status="blocked")]
        document = api.envelope(facts.read(), now=lambda: NOW)
        schema = json.loads((SCHEMAS / "attention.schema.json").read_text())
        self.assertTrue(helpers.validate_subset(document, schema, schema))

    def test_the_example_satisfies_its_schema(self):
        schema = json.loads((SCHEMAS / "attention.schema.json").read_text())
        example = json.loads((SCHEMAS / "examples/attention.json").read_text())
        self.assertTrue(helpers.validate_subset(example, schema, schema))


class InboxFieldTests(unittest.TestCase):
    """TASK-NCW-023: every item carries what the Inbox needs to triage it."""

    def setUp(self):
        self.facts = Facts()

    def items(self):
        return {(i["kind"], i["ref"]): i for i in self.facts.read()["items"]}

    def test_each_kind_has_a_group_a_source_a_risk_and_a_safe_path(self):
        self.assertEqual(set(view.META), set(view.LEVEL_OF), "every kind is described")
        for kind, row in view.META.items():
            group, source, risk, impact, explanation, recommendation, label, page, instruction = row
            self.assertIn(group, view.GROUPS, kind)
            self.assertIn(source, view.SECTIONS, kind)
            self.assertIn(risk, view.RISKS, kind)
            self.assertTrue(all((impact, explanation, recommendation, label)), kind)
            self.assertTrue(page or instruction, f"{kind} names a way forward")

    def test_a_blocked_session_is_an_owner_decision_with_its_bead_and_instance(self):
        self.facts.records = [session("sf-lead-b", bead_id="SPEC-b1")]
        self.facts.signals["sf-lead-b"] = {"event": "blocked", "timestamp": ago(6), "excerpt": "need a decision"}
        item = self.items()[("session-blocked", "sf-lead-b")]
        self.assertEqual((item["group"], item["source"], item["risk"]), ("decision", "sessions", "high"))
        self.assertEqual(item["instance"], ago(10), "the worker instance is its start time")
        self.assertEqual(item["observation"], ago(6), "the evidence is the signal")
        self.assertEqual(item["affected"], [{"label": "SPEC-b1", "href": "#/ticket/SPEC-b1"}])
        self.assertEqual(item["resolution"]["target"], item["target"])

    def test_a_replacement_session_is_another_instance_with_its_own_observation(self):
        self.facts.records = [session("sf-lead-b", bead_id="SPEC-b1")]
        self.facts.signals["sf-lead-b"] = {"event": "blocked", "timestamp": ago(6), "excerpt": "first"}
        first = self.items()[("session-blocked", "sf-lead-b")]
        self.facts.records = [dict(session("sf-lead-b", bead_id="SPEC-b1"), started_at=ago(2))]
        self.facts.signals["sf-lead-b"] = {"event": "blocked", "timestamp": ago(1), "excerpt": "second"}
        second = self.items()[("session-blocked", "sf-lead-b")]
        self.assertNotEqual((first["instance"], first["observation"]), (second["instance"], second["observation"]))

    def test_an_access_problem_is_an_operational_problem_with_an_operator_instruction(self):
        self.facts.records = [session("sf-lead-c")]
        self.facts.signals["sf-lead-c"] = {"event": "blocked", "timestamp": ago(3), "excerpt": "push failed: token expired"}
        item = self.items()[("session-blocked", "sf-lead-c")]
        self.assertEqual(item["group"], "problem")
        self.assertIsNone(item["resolution"]["target"], "a credential is not fixed in the Console")
        self.assertEqual(item["resolution"]["instruction"], "./scripts/nogg doctor")
        self.assertIn("Never type a credential", item["recommendation"])

    def test_quota_discovery_and_ci_link_to_their_own_pages(self):
        self.facts.records = [session("sf-lead-d")]
        self.facts.states["sf-lead-d"] = {"state": "working", "source": "event"}
        self.facts.beads = [bead("SPEC-d1", status="blocked", labels=["discovery"])]
        self.facts.pulls = [{"number": 7, "title": "fix(x): y [SPEC-d1]", "ci": "failing", "url": "https://github.com/o/r/pull/7",
                             "updated_at": ago(1)}]
        items = self.items()
        self.assertEqual(items[("discovery-blocking", "SPEC-d1")]["resolution"]["target"]["href"], "#/cockpit/discoveries")
        ci = items[("ci-failing", "pr-7")]
        self.assertEqual(ci["resolution"]["target"]["href"], "#/cockpit/delivery")
        self.assertEqual(ci["affected"], [{"label": "SPEC-d1", "href": "#/ticket/SPEC-d1"}])
        self.assertEqual(ci["group"], "problem")

    def test_a_pull_request_naming_no_bead_affects_nothing_known(self):
        self.facts.pulls = [{"number": 8, "title": "docs: typo [not a bead id!]", "ci": "failing", "url": "https://github.com/o/r/pull/8"}]
        self.assertEqual(self.items()[("ci-failing", "pr-8")]["affected"], [])

    def test_develop_divergence_is_observed_by_its_counts(self):
        self.facts.diverge = {"ahead": 1, "behind": 2}
        first = self.items()[("develop-diverged", "develop")]
        self.facts.diverge = {"ahead": 1, "behind": 3}
        second = self.items()[("develop-diverged", "develop")]
        self.assertEqual((first["observation"], second["observation"]), ("1/2", "1/3"))
        self.assertEqual(first["resolution"], {"label": "Operator instruction", "target": None, "instruction": "./scripts/nogg doctor"})

    def test_the_same_object_instance_and_observation_is_listed_once(self):
        first = view._item("bead-blocked", "SPEC-x", "SPEC-x: blocked", None, "#/ticket/SPEC-x")
        again = dict(first)
        newer = view._item("bead-blocked", "SPEC-x", "SPEC-x: blocked", NOW, "#/ticket/SPEC-x")
        self.assertEqual(view.dedupe([first, again, newer]), [first, newer])


if __name__ == "__main__":
    unittest.main()
