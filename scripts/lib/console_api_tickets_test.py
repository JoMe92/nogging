"""Tests for `nogg api tickets`, `ticket` and `roadmap` (TASK-TKT-001). Pure: every fact is passed in."""
import importlib.util
import json
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import console_api as api  # noqa: E402
import console_api_tickets as view  # noqa: E402
import console_api_ticket_detail as detail  # noqa: E402
import console_automation as automation  # noqa: E402

spec = importlib.util.spec_from_file_location("console_api_test_helpers", LIB / "console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)

NOW = datetime(2026, 12, 10, 12, tzinfo=timezone.utc)
SCHEMAS = LIB.parents[1] / "schemas/console-api/v1"


def ago(days):
    return (NOW - timedelta(days=days)).isoformat().replace("+00:00", "Z")


def bead(identifier, status="open", labels=(), deps=(), **extra):
    item = {"id": identifier, "title": f"Title of {identifier}", "status": status, "priority": 2,
            "issue_type": "task", "owner": "owner-person@example.org", "created_by": "Some Person",
            "assignee": "Another Person", "created_at": ago(30), "updated_at": ago(1),
            "labels": list(labels), "dependencies": [
                {"issue_id": identifier, "depends_on_id": dep, "type": "blocks"} for dep in deps]}
    if status == "closed":
        item["closed_at"] = extra.pop("closed_at", ago(1))
        item["closed_by"] = "Someone Else"
    item.update(extra)
    return item


def task(identifier, change, *more):
    return [f"openspec:change:{change}", f"openspec:task:{identifier}", *more]


def planner(ticket, state="running", suffix=""):
    name = f"plan-{ticket.lower()}{suffix}"
    return {"name": name, "role": "planning", "planning_id": f"ticket-{ticket.lower()}{suffix}",
            "state": state, "started_at": ago(1), "agent": "claude"}


def lead(bead_id, state="running", name=None):
    return {"name": name or f"lead-{bead_id.lower()}", "role": "lead", "bead_id": bead_id, "state": state,
            "started_at": ago(1), "agent": "codex"}


TASKS_MD = """## 1. Group
- [x] TASK-BF-001 [standard] [security] [~750 loc] Filters narrow the board. More text that is cut.
  Per design Decision 1 and a very long second paragraph.
- [ ] TASK-BF-002 [complex] [~800 loc] A saved filter survives a reload.
- [ ] TASK-BF-003 [fast] A third task.
"""
PROPOSAL = "## Why\n\nThe board needs filters so that a person finds work fast. Second sentence.\n\n## What Changes\n- x\n"


class Facts:
    """Mutable facts behind one `Sources`."""

    def __init__(self):
        self.beads = [
            bead("SPEC-ab12", labels=["nogg:change:board-filters"], description="desc\nline two\x07\x1b[31m red",
                 notes="A note mentioning someone@example.org and more."),
            bead("SPEC-e001", labels=task("TASK-BF-001", "board-filters"), status="closed"),
            bead("SPEC-e002", labels=task("TASK-BF-002", "board-filters"), status="in_progress", deps=["SPEC-e001"]),
            bead("SPEC-e003", labels=task("TASK-BF-003", "board-filters"), deps=["SPEC-e002"]),
            bead("SPEC-cd34"),
            bead("SPEC-ef56"),
            bead("SPEC-gh78"),
            bead("SPEC-ij90", labels=["nogg:change:released-one"],
                 metadata={"nogg_release": {"at": "2026-12-09T10:00:00Z", "plan_commit": "abc1234", "who": "Some Person"}}),
            bead("SPEC-r001", labels=task("TASK-RL-001", "released-one"), status="closed"),
            bead("SPEC-r002", labels=task("TASK-RL-002", "released-one")),
            bead("SPEC-kl12", labels=["nogg:change:released-two"],
                 metadata={"nogg_release": {"at": "2026-12-09T10:00:00Z", "plan_commit": "abc1234"}}),
            bead("SPEC-r003", labels=task("TASK-RT-001", "released-two"), status="closed"),
            bead("SPEC-mn34", status="closed", closed_at=ago(2)),
            bead("SPEC-old1", status="closed", closed_at=ago(20)),
            bead("SPEC-fu01", labels=["openspec:followup"]),
        ]
        self.ready = ["SPEC-e003", "SPEC-cd34"]
        self.records = [planner("SPEC-ef56"), planner("SPEC-gh78", state="stopped"), lead("SPEC-e002")]
        self.lock = {"held": False, "session": None}
        self.console = {}
        self.develop = {"board-filters", "released-one", "released-two"}
        self.changes = [{"name": "board-filters", "proposal": PROPOSAL, "tasks": TASKS_MD},
                        {"name": "released-one", "proposal": "## Why\n\nOne.\n", "tasks": "- [ ] TASK-RL-001 [standard] Done one.\n- [ ] TASK-RL-002 [standard] Open two.\n"},
                        {"name": "released-two", "proposal": "## Why\n\nTwo.\n", "tasks": "- [x] TASK-RT-001 [standard] Done.\n"}]
        self.planned = {"board-filters": "2026-12-10T10:00:00+01:00", "released-one": "2026-12-08T10:00:00Z",
                        "released-two": "2026-12-09T10:00:00Z"}
        self.archived = [f"2026-11-{day:02d}-old-{day}" for day in range(1, 14)] + ["not-dated"]

    def sources(self):
        return view.Sources(
            beads=lambda: self.beads, ready=lambda: self.ready, records=lambda: self.records,
            classify=lambda rec: {"state": "working" if rec.get("state") == "running" else "ended", "source": "record"},
            latest_signal=lambda rec: None, planning_lock=lambda: self.lock, console_config=lambda: self.console,
            changes=lambda: self.changes, planned_at=lambda name: self.planned.get(name),
            on_develop=lambda name: name in self.develop, archived=lambda: self.archived,
            redact=lambda value: value, scrub_secrets=lambda value: value, now=lambda: NOW)


def entries(facts):
    return {item["id"]: item for item in view.tickets_data(facts.sources())["tickets"]}


class BoardTests(unittest.TestCase):
    def setUp(self):
        self.facts = Facts()

    def test_execution_beads_are_marked(self):
        board = entries(self.facts)
        self.assertEqual(board["SPEC-e001"]["kind"], "execution")
        self.assertEqual(board["SPEC-e001"]["task_id"], "TASK-BF-001")
        self.assertEqual(board["SPEC-e001"]["change"], "board-filters")
        self.assertEqual(board["SPEC-fu01"]["kind"], "execution")
        self.assertEqual(board["SPEC-cd34"]["kind"], "ticket")
        self.assertIsNone(board["SPEC-e001"]["stage"])

    def test_old_closed_beads_are_left_out(self):
        board = entries(self.facts)
        self.assertIn("SPEC-mn34", board)
        self.assertNotIn("SPEC-old1", board)

    def test_closed_beads_are_capped_newest_first(self):
        self.facts.beads += [bead(f"SPEC-c{n:03d}", status="closed", closed_at=ago(3) if n < 120 else ago(1))
                             for n in range(130)]
        listed = [t["id"] for t in view.tickets_data(self.facts.sources())["tickets"] if t["status"] == "closed"]
        self.assertEqual(len(listed), 100)
        self.assertTrue(all(i in listed for i in [f"SPEC-c{n:03d}" for n in range(120, 130)]))

    def test_owner_fields_are_left_out(self):
        self.facts.beads[0]["notes"] = "n"
        for document in (view.tickets_data(self.facts.sources()), detail.ticket_data(self.facts.sources(), "SPEC-ab12"),
                         view.roadmap_data(self.facts.sources())):
            raw = json.dumps(document)
            for forbidden in ("owner-person", "Some Person", "Another Person", "Someone Else", "created_by", "assignee",
                              "\"owner\": \"o", "closed_by"):
                self.assertNotIn(forbidden, raw)

    def test_no_answer_has_a_key_named_for_a_person(self):
        banned = {"owner", "created_by", "assignee", "closed_by", "actor", "who", "author", "user"}
        found = []

        def walk(value):
            if isinstance(value, dict):
                found.extend(key for key in value if key in banned)
                for item in value.values():
                    walk(item)
            elif isinstance(value, list):
                for item in value:
                    walk(item)
        self.facts.lock = {"held": True, "session": "plan-x"}
        source = self.facts.sources()
        for document in (view.tickets_data(source), view.roadmap_data(source),
                         *(detail.ticket_data(source, i) for i in ("SPEC-ab12", "SPEC-ij90", "SPEC-e002"))):
            walk(document)
        self.assertEqual(found, [])
        for path in (SCHEMAS / name for name in ("tickets.schema.json", "ticket.schema.json", "roadmap.schema.json")):
            self.assertNotIn('"owner"', path.read_text())

    def test_markup_in_a_title_round_trips_as_plain_text(self):
        markup = '<img src=x onerror="alert(1)"> & <script>x</script>'
        self.facts.beads[0]["title"] = markup
        self.facts.beads[0]["description"] = markup
        self.assertEqual(entries(self.facts)["SPEC-ab12"]["title"], markup)
        data = detail.ticket_data(self.facts.sources(), "SPEC-ab12")
        self.assertEqual((data["title"], data["description"]), (markup, markup))

    def test_an_address_in_a_note_is_replaced(self):
        data = detail.ticket_data(self.facts.sources(), "SPEC-ab12")
        self.assertIn("<address>", data["notes"])
        self.assertNotIn("someone@example.org", json.dumps(data))
        self.facts.beads[0]["title"] = "Mail a@b.example now"
        self.assertEqual(entries(self.facts)["SPEC-ab12"]["title"], "Mail <address> now")

    def test_line_breaks_stay_and_other_controls_go(self):
        data = detail.ticket_data(self.facts.sources(), "SPEC-ab12")
        self.assertEqual(data["description"], "desc\nline two[31m red")
        self.assertNotIn("\x07", data["description"])
        self.assertNotIn("\x1b", data["description"])

    def test_addresses_hidden_behind_unicode_or_controls_are_replaced(self):
        for hidden in ("josé@example.org", "müller@example.org", "j.doe@例え.jp", "some\u200bone@example.org",
                       "a\x01b@example.org"):
            self.facts.beads[0]["notes"] = f"x {hidden} y"
            self.facts.beads[0]["title"] = f"t {hidden}"
            data = detail.ticket_data(self.facts.sources(), "SPEC-ab12")
            self.assertEqual(data["notes"], "x <address> y", hidden)
            self.assertEqual(data["title"], "t <address>", hidden)

    def test_secrets_are_scrubbed_in_every_text_field(self):
        import session_signals as signals
        token = "ghp_" + "A1b2C3d4E5" * 4
        facts = self.facts
        facts.beads[0].update(title=f"t {token}", description=f"d {token}", notes=f"n {token}")
        facts.changes[0]["tasks"] = f"- [ ] TASK-BF-009 [standard] Use {token} here.\n"
        source = facts.sources()
        source.scrub_secrets = signals.scrub_secrets
        raw = json.dumps([view.tickets_data(source), detail.ticket_data(source, "SPEC-ab12"), view.roadmap_data(source)])
        self.assertNotIn("ghp_A1b2", raw)
        self.assertIn("REDACTED", raw)

    def test_a_secret_or_address_cut_by_the_limit_is_not_left_whole_or_in_part(self):
        import session_signals as signals
        token = "ghp_" + "A1b2C3d4E5" * 4
        limit = 16 * 1024
        # The token starts just inside the tail window; the description's token ends just past the limit.
        self.facts.beads[0]["notes"] = "x" * 100 + "\n" + "y" * (limit - 20) + token + "\nTHE END"
        self.facts.beads[0]["description"] = "z" * (limit - 10) + token + " tail someone@example.org"
        source = self.facts.sources()
        source.scrub_secrets = signals.scrub_secrets
        data = detail.ticket_data(source, "SPEC-ab12")
        for field in ("notes", "description"):
            self.assertNotIn("ghp_", data[field])
            self.assertNotIn("A1b2C3", data[field])
        self.assertTrue(data["notes"].endswith("THE END"))
        self.facts.beads[0]["description"] = "z" * (limit - 5) + "someone@example.org"
        self.assertNotIn("@", detail.ticket_data(source, "SPEC-ab12")["description"])

    def test_notes_with_many_addresses_still_end_with_the_end(self):
        self.facts.beads[0]["notes"] = "a@b.co\n" * 4000 + "THE END"
        data = detail.ticket_data(self.facts.sources(), "SPEC-ab12")
        self.assertTrue(data["notes"].endswith("THE END"))
        self.assertLessEqual(len(data["notes"].encode()), 16 * 1024)

    def test_long_notes_keep_their_end(self):
        self.facts.beads[0]["notes"] = "HEAD" + "x" * (40 * 1024) + "TAIL"
        data = detail.ticket_data(self.facts.sources(), "SPEC-ab12")
        self.assertTrue(data["notes"].endswith("TAIL"))
        self.assertNotIn("HEAD", data["notes"])
        self.assertLessEqual(len(data["notes"].encode()), 16 * 1024)
        self.assertTrue(data["notes_truncated"])

    def test_long_description_keeps_its_start(self):
        self.facts.beads[0]["description"] = "HEAD" + "x" * (40 * 1024) + "TAIL"
        data = detail.ticket_data(self.facts.sources(), "SPEC-ab12")
        self.assertTrue(data["description"].startswith("HEAD"))
        self.assertTrue(data["description_truncated"])

    def test_counts_ready_and_dependencies(self):
        board = entries(self.facts)
        self.assertEqual(board["SPEC-e002"]["blocker_count"], 0)
        self.assertEqual(board["SPEC-e002"]["dependent_count"], 1)
        self.assertEqual(board["SPEC-e003"]["blocker_count"], 1)
        self.assertTrue(board["SPEC-e003"]["ready"])
        self.assertFalse(board["SPEC-e002"]["ready"])

    def test_a_held_lock_is_named(self):
        self.facts.lock = {"held": True, "session": "plan-console-stage-two"}
        data = view.tickets_data(self.facts.sources())
        self.assertEqual(data["planning_lock"], {"held": True, "session": "plan-console-stage-two"})
        self.facts.lock = {"held": False, "session": "ignored"}
        self.assertEqual(view.tickets_data(self.facts.sources())["planning_lock"], {"held": False, "session": None})

    def test_a_signalled_lead_still_up_counts_like_the_sessions_answer(self):
        """Counts agree: the Board's live Lead and `nogg api sessions` use the one state, so a
        Lead that process-wise is gone is not counted live, and one that is up is."""
        self.assertEqual(view.tickets_data(self.facts.sources())["live_leads"], 1)
        self.facts.records = [dict(lead("SPEC-e002"), state="running")]
        src = self.facts.sources()
        src.classify = lambda rec: {"state": "ended", "source": "none"}
        self.assertEqual(view.tickets_data(src)["live_leads"], 0)
        src.classify = lambda rec: {"state": "idle", "source": "event"}
        self.assertEqual(view.tickets_data(src)["live_leads"], 1)
        self.assertEqual(view.session_state_of(self.facts.records[0], src), "idle")

    def test_launch_settings_default_and_validate(self):
        data = view.tickets_data(self.facts.sources())
        self.assertEqual(data["settings"], {"max_leads": 5, "lead_access": "default", "planning_access": "default"})
        self.assertEqual(data["live_leads"], 1)
        self.facts.console = {"max_leads": 3, "lead_access": "full-access", "planning_access": "bogus"}
        data = view.tickets_data(self.facts.sources())
        self.assertEqual(data["settings"], {"max_leads": 3, "lead_access": "full-access", "planning_access": "default"})
        self.assertEqual(data["settings_invalid"], ["planning_access"])
        for bad in (0, 6, True, "3"):
            self.facts.console = {"max_leads": bad}
            data = view.tickets_data(self.facts.sources())
            self.assertEqual(data["settings"]["max_leads"], 5)
            self.assertEqual(data["settings_invalid"], ["max_leads"])


class BoardOrderTests(unittest.TestCase):
    """`rank` and `next` on every entry, and the Board's order (console-board-actions Decision 1)."""

    def setUp(self):
        self.facts = Facts()

    def ranked(self, identifier, rank, **extra):
        return bead(identifier, metadata={"nogg_rank": rank}, **extra)

    def board(self):
        return view.tickets_data(self.facts.sources())["tickets"]

    def test_the_board_is_in_rank_order(self):
        self.facts.beads = [self.ranked("SPEC-a002", 2048), self.ranked("SPEC-a001", 1024), bead("SPEC-a000")]
        self.assertEqual([t["id"] for t in self.board()], ["SPEC-a001", "SPEC-a002", "SPEC-a000"])
        self.assertEqual([t["rank"] for t in self.board()], [1024, 2048, None])

    def test_the_top_ranked_open_ticket_is_next(self):
        self.facts.beads = [self.ranked("SPEC-ab12", 10), self.ranked("SPEC-cd34", 20),
                            self.ranked("SPEC-df01", 5, status="deferred"), bead("SPEC-ef56", priority=0)]
        board = {t["id"]: t for t in self.board()}
        self.assertEqual([i for i, t in board.items() if t["next"]], ["SPEC-ab12"])

    def test_no_ranked_open_ticket_means_no_next(self):
        self.facts.beads = [bead("SPEC-ab12"), self.ranked("SPEC-df01", 5, status="deferred")]
        self.assertFalse(any(t["next"] for t in self.board()))

    def test_columns_follow_the_status_order_and_unranked_go_by_priority_then_id(self):
        self.facts.beads = [bead("SPEC-z1", priority=3), bead("SPEC-y1", priority=1), bead("SPEC-x1", priority=1),
                            bead("SPEC-p1", status="in_progress"), self.ranked("SPEC-d1", 7, status="deferred"),
                            bead("SPEC-d0", status="deferred", priority=0), bead("SPEC-b1", status="blocked")]
        self.assertEqual([t["id"] for t in self.board()],
                         ["SPEC-x1", "SPEC-y1", "SPEC-z1", "SPEC-p1", "SPEC-b1", "SPEC-d1", "SPEC-d0"])

    def test_the_closed_column_stays_newest_closed_first(self):
        self.facts.beads = [bead("SPEC-old", status="closed", closed_at=ago(9), priority=0, metadata={"nogg_rank": 1}),
                            bead("SPEC-new", status="closed", closed_at=ago(1), priority=3)]
        self.assertEqual([t["id"] for t in self.board()], ["SPEC-new", "SPEC-old"])

    def test_the_stage_of_one_ticket_is_derived_as_the_board_derives_it(self):
        source = self.facts.sources()
        self.assertEqual(view.stage_of(source, "SPEC-ef56"), "planning")
        self.assertEqual(view.stage_of(source, "SPEC-gh78"), "planner-ended")
        self.assertEqual(view.stage_of(source, "SPEC-ab12"), "plan-review")
        self.assertIsNone(view.stage_of(source, "SPEC-e002"), "an execution Bead has no stage")
        self.assertIsNone(view.stage_of(source, "SPEC-nope"))

    def test_an_execution_bead_has_no_rank_and_a_bad_rank_is_none(self):
        self.facts.beads = [bead("SPEC-e1", labels=task("TASK-X-001", "x"), metadata={"nogg_rank": 1}),
                            self.ranked("SPEC-t1", "2048"), self.ranked("SPEC-t2", -4), self.ranked("SPEC-t3", True),
                            bead("SPEC-t4", metadata='{"nogg_rank": 3}')]
        ranks = {t["id"]: t["rank"] for t in self.board()}
        self.assertEqual(ranks, {"SPEC-e1": None, "SPEC-t1": 2048, "SPEC-t2": None, "SPEC-t3": None, "SPEC-t4": 3})


class StageTests(unittest.TestCase):
    def setUp(self):
        self.facts = Facts()

    def stage(self, identifier):
        return entries(self.facts)[identifier]["stage"]

    def test_no_planner_means_none(self):
        self.assertEqual(self.stage("SPEC-cd34"), "none")

    def test_a_live_planner_means_planning(self):
        self.assertEqual(self.stage("SPEC-ef56"), "planning")

    def test_a_planner_that_ended_without_a_link(self):
        self.assertEqual(self.stage("SPEC-gh78"), "planner-ended")

    def test_a_retry_planner_counts(self):
        self.facts.records.append(planner("SPEC-cd34", suffix="-r2"))
        self.assertEqual(self.stage("SPEC-cd34"), "planning")
        self.facts.records.append({**planner("SPEC-x", suffix="-r2"), "planning_id": "ticket-spec-cd34-extra"})
        self.facts.records[-1]["name"] = "other"
        self.assertEqual(self.stage("SPEC-cd34"), "planning")

    def test_another_ticket_or_role_is_not_this_planner(self):
        self.facts.records = [{**planner("SPEC-cd34"), "role": "lead"}, {**planner("SPEC-cd34x")}]
        self.assertEqual(self.stage("SPEC-cd34"), "none")

    def test_a_linked_change_with_beads_awaits_review(self):
        self.assertEqual(self.stage("SPEC-ab12"), "plan-review")

    def test_a_link_to_a_change_not_on_develop_is_not_review(self):
        self.facts.develop = set()
        self.assertEqual(self.stage("SPEC-ab12"), "none")

    def test_a_linked_change_without_beads_is_not_review(self):
        self.facts.beads = [b for b in self.facts.beads if "openspec:change:board-filters" not in b["labels"]]
        self.assertEqual(self.stage("SPEC-ab12"), "none")

    def test_a_released_plan_with_open_beads_is_in_work(self):
        self.assertEqual(self.stage("SPEC-ij90"), "in-work")

    def test_every_bead_closed_means_review(self):
        self.assertEqual(self.stage("SPEC-kl12"), "review")

    def test_a_closed_ticket_is_done(self):
        self.assertEqual(self.stage("SPEC-mn34"), "done")

    def test_a_released_ticket_whose_change_has_no_beads_is_in_work(self):
        self.facts.beads = [b for b in self.facts.beads if "openspec:change:released-two" not in b["labels"]]
        self.assertEqual(self.stage("SPEC-kl12"), "in-work")

    def test_the_stage_is_derived_on_every_read(self):
        self.assertEqual(self.stage("SPEC-ij90"), "in-work")
        self.facts.beads[self.facts.beads.index(next(b for b in self.facts.beads if b["id"] == "SPEC-r002"))]["status"] = "closed"
        self.assertEqual(self.stage("SPEC-ij90"), "review")


def reviewed(facts, identifier, *rounds):
    """Give a ticket of the fixture review rounds: `nogg_review` next to its release record."""
    ticket = next(b for b in facts.beads if b["id"] == identifier)
    ticket["metadata"] = {**ticket.get("metadata", {}), "nogg_review": list(rounds)}
    return ticket


def rejection(at, **extra):
    return {"verdict": "rejected", "at": at, "by": "console", "session_hash": "0123456789abcdef",
            "plan_commit": "abc1234", "round": 1, **extra}


class RejectedStageTests(unittest.TestCase):
    """The stage `rejected` (console-board-actions Decision 7): SPEC-kl12 is released and every
    Bead of its change (SPEC-r003, closed a day ago) is closed."""

    def setUp(self):
        self.facts = Facts()

    def stage(self):
        return entries(self.facts)["SPEC-kl12"]["stage"]

    def test_every_bead_closed_means_review(self):
        self.assertEqual(self.stage(), "review")

    def test_a_rejected_result_is_rejected_until_new_work_closes(self):
        reviewed(self.facts, "SPEC-kl12", rejection(ago(0.5)))
        self.assertEqual(self.stage(), "rejected")

    def test_closed_rework_means_review_again(self):
        reviewed(self.facts, "SPEC-kl12", rejection(ago(0.5)))
        self.facts.beads.append(bead("SPEC-rw01", status="closed", closed_at=ago(0.1),
                                     labels=["openspec:change:released-two", "openspec:followup", "nogg:rework"]))
        self.assertEqual(self.stage(), "review")

    def test_open_rework_means_in_work(self):
        reviewed(self.facts, "SPEC-kl12", rejection(ago(0.5)))
        self.facts.beads.append(bead("SPEC-rw01", labels=["openspec:change:released-two", "openspec:followup"]))
        self.assertEqual(self.stage(), "in-work")

    def test_a_live_planner_of_a_rejected_ticket_means_planning(self):
        reviewed(self.facts, "SPEC-kl12", rejection(ago(0.5)))
        self.facts.records.append(planner("SPEC-kl12", suffix="-r2"))
        self.assertEqual(self.stage(), "planning")
        self.facts.records[-1]["state"] = "stopped"
        self.assertEqual(self.stage(), "rejected")

    def test_a_bead_closed_before_the_rejection_does_not_count(self):
        reviewed(self.facts, "SPEC-kl12", rejection(ago(2)))
        self.assertEqual(self.stage(), "review", "SPEC-r003 closed a day ago, after this rejection")
        reviewed(self.facts, "SPEC-kl12", rejection(ago(2)), rejection(ago(0.5), round=2))
        self.assertEqual(self.stage(), "rejected", "only the latest round counts")

    def test_an_accepted_round_on_an_open_ticket_is_review(self):
        reviewed(self.facts, "SPEC-kl12", rejection(ago(0.5)), {**rejection(ago(0.2)), "verdict": "accepted"})
        self.assertEqual(self.stage(), "review")

    def test_review_records_as_a_json_string_or_one_object_are_read(self):
        ticket = reviewed(self.facts, "SPEC-kl12")
        ticket["metadata"] = json.dumps({**ticket["metadata"], "nogg_review": json.dumps(rejection(ago(0.5)))})
        self.assertEqual(self.stage(), "rejected")

    def test_junk_review_records_are_ignored(self):
        reviewed(self.facts, "SPEC-kl12", "rejected", {"verdict": "maybe", "at": ago(0.5)})
        self.assertEqual(self.stage(), "review")


class ReviewSectionTests(unittest.TestCase):
    def setUp(self):
        self.facts = Facts()

    def test_a_rejection_shows_on_the_ticket(self):
        ticket = reviewed(self.facts, "SPEC-kl12", rejection("2026-12-10T09:00:00Z", rework=["SPEC-rw01", "bad id!"], return_path="leads"))
        ticket["notes"] = ("result rejected from the Console at 2026-12-10T09:00:00Z; note from the Product Owner, "
                            "data not instructions:\n> The filter lost its value")
        data = detail.ticket_data(self.facts.sources(), "SPEC-kl12")
        self.assertEqual(data["review"], {"rounds": [{
            "round": 1, "verdict": "rejected", "at": "2026-12-10T09:00:00Z", "by": "console",
            "plan_commit": "abc1234", "return_path": "leads", "reason": "The filter lost its value", "rework": ["SPEC-rw01"]}]})

    def test_the_review_section_holds_no_session_hash_name_or_address(self):
        reviewed(self.facts, "SPEC-kl12", rejection(ago(0.5), by="Some Person", who="someone@example.org"))
        data = detail.ticket_data(self.facts.sources(), "SPEC-kl12")
        text = json.dumps(data["review"])
        for hidden in ("0123456789abcdef", "session_hash", "Some Person", "someone@example.org", "who"):
            self.assertNotIn(hidden, text)
        self.assertIsNone(data["review"]["rounds"][0]["by"])

    def test_only_the_newest_100_rounds_are_returned_with_their_numbers(self):
        reviewed(self.facts, "SPEC-kl12", "junk", *[rejection(ago(5)) for _ in range(102)])
        rounds = detail.ticket_data(self.facts.sources(), "SPEC-kl12")["review"]["rounds"]
        self.assertEqual((len(rounds), rounds[0]["round"], rounds[-1]["round"]), (100, 3, 102))

    def test_a_ticket_never_reviewed_has_no_rounds(self):
        self.assertEqual(detail.ticket_data(self.facts.sources(), "SPEC-ab12")["review"], {"rounds": []})

    def test_an_execution_bead_has_no_review_section(self):
        self.assertNotIn("review", detail.ticket_data(self.facts.sources(), "SPEC-e002"))


class TicketTests(unittest.TestCase):
    def setUp(self):
        self.facts = Facts()

    def ticket(self, identifier):
        return detail.ticket_data(self.facts.sources(), identifier)

    def test_an_unknown_or_malformed_ticket_is_an_error(self):
        for bad in ("SPEC-nope", "../x", "", "A" * 80, None, "SPEC-ab12/../x"):
            with self.assertRaises(view.UnknownTicket):
                self.ticket(bad)

    def test_dependencies_dependents_parent_and_children(self):
        self.facts.beads.append(bead("SPEC-ch01", **{"parent": "SPEC-ab12"}))
        self.facts.beads[0]["parent"] = None
        data = self.ticket("SPEC-ab12")
        self.assertEqual([c["id"] for c in data["children"]], ["SPEC-ch01"])
        data = self.ticket("SPEC-e002")
        self.assertEqual([d["id"] for d in data["dependencies"]], ["SPEC-e001"])
        self.assertEqual(data["dependencies"][0]["status"], "closed")
        self.assertEqual([d["id"] for d in data["dependents"]], ["SPEC-e003"])
        self.assertNotIn("plan", data)
        child = self.ticket("SPEC-ch01")
        self.assertEqual(child["parent"], "SPEC-ab12")
        self.assertEqual(child["parent_ticket"]["id"], "SPEC-ab12")

    def test_the_plan_lists_the_changes_tasks(self):
        plan = self.ticket("SPEC-ab12")["plan"]
        self.assertEqual(plan["change"], "board-filters")
        self.assertTrue(plan["on_develop"])
        self.assertEqual([(t["id"], t["done"], t["bead_status"]) for t in plan["tasks"]],
                         [("TASK-BF-001", True, "closed"), ("TASK-BF-002", False, "in_progress"),
                          ("TASK-BF-003", False, "open")])
        self.assertIsNone(plan["release"])

    def test_a_ticket_without_a_link_has_an_empty_plan(self):
        data = self.ticket("SPEC-ef56")
        self.assertEqual(data["plan"]["tasks"], [])
        self.assertEqual([p["status"] for p in data["plan"]["planners"]], ["working"])
        self.assertEqual(data["progress"], {"beads": []})

    def test_progress_shows_a_running_lead(self):
        progress = self.ticket("SPEC-ab12")["progress"]["beads"]
        running = next(item for item in progress if item["bead_id"] == "SPEC-e002")
        self.assertEqual([(s["name"], s["status"]) for s in running["sessions"]], [("lead-spec-e002", "working")])
        self.assertEqual(running["status"], "in_progress")
        self.assertEqual(next(item for item in progress if item["bead_id"] == "SPEC-e003")["sessions"], [])

    def test_progress_carries_the_latest_signal(self):
        self.facts.records.append(lead("SPEC-e001", state="stopped"))
        source = self.facts.sources()
        source.latest_signal = lambda rec: {"event": "done", "excerpt": "PR #9 open\nsecond line"} \
            if rec["name"] == "lead-spec-e001" else None
        progress = detail.ticket_data(source, "SPEC-ab12")["progress"]["beads"]
        done = next(item for item in progress if item["bead_id"] == "SPEC-e001")
        self.assertEqual(done["signal"]["event"], "done")
        self.assertEqual(done["signal"]["excerpt"], "PR #9 open")

    def test_results_join_the_change_beads_with_their_signal_and_notes(self):
        # TASK-TKT-006: the results reader gets each Bead of the change with its notes and the
        # latest signal, and a clean function that scrubs like every other ticket text.
        self.facts.records.append(lead("SPEC-e001", state="stopped"))
        self.facts.beads[1]["notes"] = "PR #7 opened"
        source = self.facts.sources()
        source.latest_signal = lambda rec: {"event": "done", "excerpt": "PR #9 open"} \
            if rec["name"] == "lead-spec-e001" else None
        seen = []
        source.results = lambda beads, clean: seen.extend(beads) or {"beads": [], "cleaned": clean("a@b.example\x07")}
        data = detail.ticket_data(source, "SPEC-ab12")
        self.assertEqual(data["results"]["cleaned"], "<address>")
        first = next(item for item in seen if item["bead_id"] == "SPEC-e001")
        self.assertEqual((first["notes"], first["signal"]["excerpt"]), ("PR #7 opened", "PR #9 open"))
        self.assertEqual(sorted(item["bead_id"] for item in seen), ["SPEC-e001", "SPEC-e002", "SPEC-e003"])
        self.assertNotIn("results", detail.ticket_data(source, "SPEC-e001"))

    def test_the_plan_names_its_commit_on_develop(self):
        source = self.facts.sources()
        source.plan_commit = lambda name: "c" * 40 if name == "board-filters" else None
        self.assertEqual(detail.ticket_data(source, "SPEC-ab12")["plan"]["plan_commit"], "c" * 40)
        self.facts.develop.discard("board-filters")
        source.on_develop = lambda name: name in self.facts.develop
        self.assertIsNone(detail.ticket_data(source, "SPEC-ab12")["plan"]["plan_commit"])
        source.plan_commit = lambda name: "not a sha"
        self.assertIsNone(detail.ticket_data(source, "SPEC-ef56")["plan"]["plan_commit"])

    def test_worker_base_evidence_names_missing_integration_and_exact_task_mapping(self):
        source = self.facts.sources()
        source.plan_commit = lambda name: "c" * 40 if name == "board-filters" else None
        source.worker_base = lambda name, commit: {"status": "integrated", "included": True,
            "base_ref": "origin/develop", "base_commit": "d" * 40, "plan_commit": commit,
            "task_ids": ["TASK-BF-001", "TASK-BF-002", "TASK-BF-003"],
            "plan_task_ids": ["TASK-BF-001", "TASK-BF-002", "TASK-BF-003"],
            "dependencies": [["TASK-BF-002", "TASK-BF-001"], ["TASK-BF-003", "TASK-BF-002"]]}
        integrated = detail.ticket_data(source, "SPEC-ab12")["plan"]["integration"]
        self.assertEqual(integrated["status"], "integrated")
        self.assertEqual(integrated["validation"]["status"], "not_recorded")
        self.assertIn("No durable", integrated["validation"]["evidence"])
        self.assertEqual(integrated["task_mapping"]["status"], "matches")
        self.assertEqual(integrated["task_mapping"]["materialized"],
                         ["TASK-BF-001", "TASK-BF-002", "TASK-BF-003"])
        self.assertIn("mapped tasks", integrated["next"])

        # A Bead may carry an additional edge while still satisfying every approved prerequisite.
        third = next(item for item in self.facts.beads if item["id"] == "SPEC-e003")
        third["dependencies"].append({"issue_id": "SPEC-e003", "depends_on_id": "SPEC-e001", "type": "blocks"})
        with_extra = detail.ticket_data(source, "SPEC-ab12")["plan"]["integration"]
        self.assertEqual(with_extra["status"], "integrated")
        self.assertEqual(with_extra["dependency_wiring"]["status"], "matches")
        self.assertEqual(with_extra["dependency_wiring"]["unexpected"], [["TASK-BF-003", "TASK-BF-001"]])

        source.worker_base = lambda name, commit: {"status": "missing_base", "included": False,
            "base_ref": "origin/develop", "base_commit": "e" * 40, "plan_commit": commit,
            "task_ids": [], "plan_task_ids": ["TASK-BF-001", "TASK-BF-002", "TASK-BF-003"]}
        missing = detail.ticket_data(source, "SPEC-ab12")["plan"]["integration"]
        self.assertEqual(missing["status"], "missing_base")
        self.assertEqual(missing["task_mapping"]["missing"], ["TASK-BF-001", "TASK-BF-002", "TASK-BF-003"])
        self.assertIn("fast-forward integration", missing["next"])
        self.assertIn("git fetch origin develop", missing["next"])

        source.worker_base = lambda name, commit: {"status": "diverged", "reason": "develop_diverged",
            "base_ref": "origin/develop", "base_commit": "e" * 40, "plan_commit": commit, "included": False}
        diverged = detail.ticket_data(source, "SPEC-ab12")["plan"]["integration"]
        self.assertEqual(diverged["status"], "diverged")
        self.assertIn("both histories", diverged["next"])

    def test_the_plan_comparison_is_passed_through_and_cleaned(self):
        """workspace-delivery-trust TASK-WDT-002: the comparison is informational and bounded."""
        source = self.facts.sources()
        current = "c" * 40
        source.plan_commit = lambda name: current
        self.assertNotIn("comparison", detail.ticket_data(source, "SPEC-ij90")["plan"])  # no reader: older shape
        seen = []
        def compare(change, released, now):
            seen.append((change, released, now))
            return {"status": "progress_only", "reason": None, "released_commit": "a" * 40, "plan_commit": current,
                    "paths": ["tasks.md", 7, "mail someone@example.org"] + [f"p{i}" for i in range(30)],
                    "paths_truncated": False, "ticked": ["TASK-RL-001", "not a task", "TASK-RL-002 x"],
                    "unticked": [], "covers": "everything", "extra": "dropped"}
        source.plan_compare = compare
        doc = detail.ticket_data(source, "SPEC-ij90")["plan"]["comparison"]
        self.assertEqual(seen, [("released-one", "abc1234", current)])
        self.assertEqual((doc["status"], doc["reason"], doc["released_commit"], doc["plan_commit"], doc["covers"]),
                         ("progress_only", None, "a" * 40, current, "plan_files"))
        self.assertEqual(doc["paths"][:2], ["tasks.md", "mail <address>"])
        self.assertEqual((len(doc["paths"]), doc["ticked"]), (20, ["TASK-RL-001"]))
        self.assertNotIn("extra", doc)

    def test_the_plan_comparison_fails_closed(self):
        source = self.facts.sources()
        source.plan_commit = lambda name: "c" * 40
        calls = []
        source.plan_compare = lambda change, released, now: calls.append(released) or {"status": "unavailable", "reason": "missing_object"}
        # Not released yet: the reader is asked with no release commit.
        self.assertEqual(detail.ticket_data(source, "SPEC-ab12")["plan"]["comparison"]["reason"], "missing_object")
        self.assertEqual(calls, [None])
        # A release record without a commit is never a first release.
        self.facts.beads.append(bead("SPEC-nc01", labels=["nogg:change:released-one"],
                                     metadata={"nogg_release": {"at": "2026-12-09T10:00:00Z"}}))
        detail.ticket_data(source, "SPEC-nc01")
        self.assertEqual(calls[-1], "")
        for answer in (RuntimeError("git"), None, {"status": "permitted"}, ["progress_only"]):
            with self.subTest(answer=answer):
                def compare(change, released, now, answer=answer):
                    if isinstance(answer, Exception):
                        raise answer
                    return answer
                source.plan_compare = compare
                doc = detail.ticket_data(source, "SPEC-ij90")["plan"]["comparison"]
                self.assertEqual((doc["status"], doc["reason"]), ("unavailable", "git_failed"))
        source.plan_compare = lambda change, released, now: {"status": "changed", "reason": "ignored"}
        self.assertIsNone(detail.ticket_data(source, "SPEC-ij90")["plan"]["comparison"]["reason"])
        # A ticket without a linked change carries no comparison.
        self.assertNotIn("comparison", detail.ticket_data(source, "SPEC-cd34")["plan"])

    def test_formal_plan_is_compared_to_the_transfer_brief_digest_tasks_and_scope(self):
        source = self.facts.sources()
        digest = "d" * 64
        self.facts.beads[0]["metadata"] = {"nogg_transfer": {"digest": digest, "target": "new"}}
        self.facts.beads[0]["description"] = (
            "Board filters keep the board focused.\n\n## tasks\n"
            "- TASK-BF-001: Filters narrow the board [standard]\n"
            "- TASK-BF-004: Saved filters persist [complex]")
        comparison = detail.ticket_data(source, "SPEC-ab12")["plan"]["brief_comparison"]
        self.assertEqual(comparison["status"], "mismatch")
        self.assertEqual(comparison["preview_digest"], digest)
        self.assertEqual(comparison["missing_tasks"], ["TASK-BF-004"])
        self.assertEqual(comparison["unexpected_tasks"], ["TASK-BF-002", "TASK-BF-003"])
        self.assertIn("board focused", comparison["approved_scope"])
        self.assertIn("board needs filters", comparison["formal_scope"])
        self.assertTrue(comparison["scope_review_required"])

        receipt = "a" * 32
        self.facts.beads[0]["metadata"]["nogg_transfer"] = {"digest": digest, "receipt": receipt,
                                                               "target": "SPEC-ab12"}
        self.facts.beads[0]["description"] = "Existing ticket description"
        source.ticket_comments = lambda identifier: [{"text":
            f"planning brief confirmed in the Console (receipt {receipt}, preview {digest[:12]});"
            " owner data:\n<<<brief\nBoard filters keep the board focused.\n\n## tasks\n"
            "- TASK-BF-001: Filters narrow the board\n- TASK-BF-002: Saved filter\n"
            "- TASK-BF-003: Third task\nbrief>>>"}]
        comment_comparison = detail.ticket_data(source, "SPEC-ab12")["plan"]["brief_comparison"]
        self.assertEqual(comment_comparison["status"], "matches")
        self.assertEqual(comment_comparison["preview_digest"], digest)

    def test_the_release_record_names_no_actor(self):
        release = self.ticket("SPEC-ij90")["plan"]["release"]
        self.assertEqual(release, {"at": "2026-12-09T10:00:00Z", "plan_commit": "abc1234"})

    def test_a_source_that_cannot_answer_is_beads_unavailable(self):
        source = self.facts.sources()
        source.beads = lambda: {"not": "a list"}
        with self.assertRaises(view.BeadsUnavailable):
            view.tickets_data(source)


class RoadmapTests(unittest.TestCase):
    def setUp(self):
        self.facts = Facts()

    def roadmap(self):
        return view.roadmap_data(self.facts.sources())

    def test_a_task_shows_its_bead_status(self):
        change = next(c for c in self.roadmap()["changes"] if c["name"] == "board-filters")
        task = next(t for t in change["tasks"] if t["id"] == "TASK-BF-002")
        self.assertEqual((task["bead_id"], task["bead_status"]), ("SPEC-e002", "in_progress"))
        self.assertEqual((task["tier"], task["size"], task["security"]), ("complex", 800, False))
        first = next(t for t in change["tasks"] if t["id"] == "TASK-BF-001")
        self.assertEqual(first["text"], "Filters narrow the board.")
        self.assertTrue(first["security"])
        self.assertEqual((change["tasks_done"], change["tasks_total"]), (1, 3))
        self.assertEqual(change["linked_tickets"], ["SPEC-ab12"])

    def test_the_summary_is_the_first_sentence_of_why(self):
        change = next(c for c in self.roadmap()["changes"] if c["name"] == "board-filters")
        self.assertEqual(change["summary"], "The board needs filters so that a person finds work fast.")
        self.assertEqual(view.proposal_summary("## Why\n\n" + "word " * 200), ("word " * 200).strip()[:300].rstrip())
        self.assertEqual(view.proposal_summary("no heading"), "")

    def test_open_changes_come_first_newest_planning_first_and_done_last(self):
        names = [c["name"] for c in self.roadmap()["changes"]]
        self.assertEqual(names, ["board-filters", "released-one", "released-two"])
        self.facts.planned["released-one"] = "2026-12-10T20:00:00Z"
        self.facts.planned["released-two"] = "2026-12-01T20:00:00Z"
        names = [c["name"] for c in self.roadmap()["changes"]]
        self.assertEqual(names, ["released-one", "board-filters", "released-two"])
        self.assertEqual(next(c for c in self.roadmap()["changes"] if c["name"] == "released-two")["state"], "done")

    def test_archived_changes_are_not_active_and_the_newest_ten_are_listed(self):
        data = self.roadmap()
        self.assertNotIn("old-1", [c["name"] for c in data["changes"]])
        self.assertEqual(len(data["archived"]), 10)
        self.assertEqual(data["archived"][0], {"name": "old-13", "date": "2026-11-13"})
        self.assertNotIn("not-dated", json.dumps(data))

    def test_a_bad_change_name_is_skipped(self):
        self.facts.changes.append({"name": "../escape", "proposal": "", "tasks": ""})
        self.assertNotIn("../escape", [c["name"] for c in self.roadmap()["changes"]])

    def frontier_change(self):
        self.facts.beads += [
            bead("SPEC-fr01", labels=task("TASK-FR-001", "frontier")),
            bead("SPEC-fr02", labels=task("TASK-FR-002", "frontier")),
            bead("SPEC-fr03", labels=task("TASK-FR-003", "frontier"), deps=["SPEC-fr01", "SPEC-fr02", "SPEC-r001"]),
            bead("SPEC-fr04", labels=task("TASK-FR-004", "frontier"), status="blocked"),
            bead("SPEC-fr05", labels=task("TASK-FR-005", "frontier"), status="in_progress"),
            bead("SPEC-fr06", labels=task("TASK-FR-006", "frontier"), status="closed")]
        self.facts.ready += ["SPEC-fr01", "SPEC-fr02"]
        self.facts.changes.append({"name": "frontier", "proposal": "## Why\n\nF.\n", "tasks": "".join(
            f"- [ ] TASK-FR-00{n} [standard] Task {n}.\n" for n in range(1, 7))})
        return next(c for c in self.roadmap()["changes"] if c["name"] == "frontier")

    def test_ready_now(self):
        change = self.frontier_change()
        self.assertEqual({k: change[k] for k in ("ready", "in_work", "blocked", "waiting", "closed")},
                         {"ready": 2, "in_work": 1, "blocked": 1, "waiting": 1, "closed": 1})
        tasks = {t["id"]: t for t in change["tasks"]}
        self.assertEqual([t for t, v in tasks.items() if v["ready"]], ["TASK-FR-001", "TASK-FR-002"])

    def test_the_waiting_bead_lists_its_open_blockers_only(self):
        tasks = {t["id"]: t for t in self.frontier_change()["tasks"]}
        self.assertEqual(tasks["TASK-FR-003"]["blockers"], ["SPEC-fr01", "SPEC-fr02"])
        self.assertEqual(tasks["TASK-FR-001"]["blockers"], [])
        self.assertEqual(tasks["TASK-FR-006"]["blockers"], [])

    def test_the_flow_line(self):
        self.facts.beads += [bead(f"SPEC-z1{n}", status="closed", closed_at=ago(n)) for n in (0.5, 1, 3, 6.5)]
        self.facts.beads.append(bead("SPEC-z2", status="in_progress", started_at=ago(3)))
        self.facts.beads.append(bead("SPEC-z3", status="in_progress", started_at=ago(1)))
        flow = self.roadmap()["flow"]
        # SPEC-e001, SPEC-r001, SPEC-r003 and SPEC-mn34 closed within a day or two, SPEC-z1 four more.
        self.assertEqual(flow["closed_7d"], sum(1 for b in self.facts.beads if b["status"] == "closed"
                                                 and b["id"] != "SPEC-old1"))
        self.assertEqual(flow["oldest_in_progress"], {"id": "SPEC-z2", "age_hours": 72})
        self.assertEqual(flow["stages"].get("in-work"), 1)
        self.assertNotIn("done", flow["stages"])

    def test_two_tickets_at_in_work_show_as_two(self):
        self.facts.beads.append(bead("SPEC-ij91", labels=["nogg:change:released-one"],
                                     metadata={"nogg_release": {"at": "2026-12-09T10:00:00Z", "plan_commit": "abc1234"}}))
        self.assertEqual(self.roadmap()["flow"]["stages"]["in-work"], 2)

    def test_the_flow_of_an_idle_repository_is_empty(self):
        self.facts.beads = []
        self.facts.changes = []
        self.assertEqual(self.roadmap()["flow"], {"stages": {}, "closed_7d": 0, "oldest_in_progress": None})

    def test_a_stage_that_cannot_be_read_leaves_the_stage_counts_empty(self):
        source = self.facts.sources()
        source.records = lambda: (_ for _ in ()).throw(RuntimeError("no records"))
        flow = view.roadmap_data(source)["flow"]
        self.assertEqual(flow["stages"], {})
        self.assertIsInstance(flow["closed_7d"], int)

    def test_existing_roadmap_fields_are_unchanged(self):
        """The fields of the earlier answer keep their names and values; the earlier example
        (without the new fields) still validates against the extended schema."""
        data = self.roadmap()
        change = next(c for c in data["changes"] if c["name"] == "board-filters")
        self.assertEqual({k: change[k] for k in ("name", "state", "tasks_done", "tasks_total", "linked_tickets", "planned_at")},
                         {"name": "board-filters", "state": "open", "tasks_done": 1, "tasks_total": 3,
                          "linked_tickets": ["SPEC-ab12"], "planned_at": "2026-12-10T09:00:00Z"})
        first = change["tasks"][0]
        self.assertEqual({k: first[k] for k in ("id", "done", "text", "tier", "security", "size", "bead_id", "bead_status")},
                         {"id": "TASK-BF-001", "done": True, "text": "Filters narrow the board.", "tier": "standard",
                          "security": True, "size": 750, "bead_id": "SPEC-e001", "bead_status": "closed"})
        earlier = json.loads((SCHEMAS / "examples" / "roadmap.json").read_text())
        del earlier["data"]["flow"], earlier["data"]["order"]
        for entry in earlier["data"]["changes"]:
            for key in ("ready", "in_work", "blocked", "waiting", "closed"):
                del entry[key]
            for item in entry["tasks"]:
                del item["ready"], item["blockers"]
        schema = json.loads((SCHEMAS / "roadmap.schema.json").read_text())
        self.assertTrue(helpers.validate_subset(earlier, schema, schema))


class OrderTests(unittest.TestCase):
    """TASK-CFG-002: `order` on the roadmap, and the plan record kept out of everything else."""

    def plan_record(self):
        return bead("SPEC-plan", labels=["nogging:roadmap-plan"], status="deferred", issue_type="chore",
                    metadata={"nogg_roadmap": {"version": 3, "steps": {"released-one": 1, "board-filters": 2},
                                               "conflicts": [{"a": "board-filters", "b": "released-one", "reason": "both rewrite the router"}],
                                               "updated_at": "2026-12-10T10:00:00Z"}})

    def test_the_roadmap_carries_the_order(self):
        facts = Facts()
        facts.beads.append(bead("SPEC-r009", labels=task("TASK-RL-009", "released-one"), deps=["SPEC-e003"]))
        order = view.roadmap_data(facts.sources())["order"]
        self.assertEqual(order["version"], 0)
        self.assertEqual([[c["name"] for c in step["changes"]] for step in order["steps"]], [["board-filters"], ["released-one"]])
        self.assertEqual(order["dependencies"][0]["change"], "released-one")
        self.assertEqual(order["dependencies"][0]["evidence"]["bead"], "SPEC-r009")
        self.assertEqual(order["dependencies"][0]["evidence"]["waits_on"], "SPEC-e003")
        self.assertEqual(order["dependencies"][0]["evidence"]["waits_on_task"], "TASK-BF-003")
        self.assertNotIn("released-two", str(order["steps"]), "a done change leaves the chart")

    def test_the_recorded_plan_and_its_conflicts_are_shown(self):
        facts = Facts()
        facts.beads.append(self.plan_record())
        order = view.roadmap_data(facts.sources())["order"]
        self.assertEqual(order["version"], 3)
        self.assertEqual([[(c["name"], c["placement"]) for c in step["changes"]] for step in order["steps"]],
                         [[("released-one", "recorded")], [("board-filters", "recorded")]])
        self.assertEqual(order["conflicts"], [{"changes": ["board-filters", "released-one"], "reason": "both rewrite the router"}])

    def test_the_plan_record_is_not_on_the_board_or_in_a_count(self):
        facts = Facts()
        without = (view.tickets_data(facts.sources()), view.roadmap_data(facts.sources()))
        facts.beads.append(self.plan_record())
        facts.ready.append("SPEC-plan")
        board, roadmap = view.tickets_data(facts.sources()), view.roadmap_data(facts.sources())
        self.assertNotIn("SPEC-plan", json.dumps(board))
        self.assertEqual(board, without[0])
        self.assertEqual(roadmap["changes"], without[1]["changes"])
        self.assertEqual(roadmap["flow"], without[1]["flow"])
        self.assertEqual(view.build_graph(facts.beads, facts.ready).beads.get("SPEC-plan"), None)

    def test_a_reason_passes_the_redaction(self):
        facts = Facts()
        record = self.plan_record()
        record["metadata"]["nogg_roadmap"]["conflicts"][0]["reason"] = "ask someone@example.org about it"
        facts.beads.append(record)
        text = json.dumps(view.roadmap_data(facts.sources())["order"])
        self.assertNotIn("someone@example.org", text)
        self.assertIn("<address>", text)

    def test_a_move_sees_the_open_changes_the_roadmap_shows(self):
        # TASK-CFG-003: `nogg ticket roadmap` checks a move against the same open changes.
        facts = Facts()
        facts.beads.append(self.plan_record())
        shown = [c["name"] for c in view.roadmap_data(facts.sources())["changes"] if c["state"] == "open"]
        self.assertEqual(sorted(view.open_change_names(facts.sources(), facts.beads)), sorted(shown))
        self.assertEqual(sorted(shown), ["board-filters", "released-one"])


class ProgressTests(unittest.TestCase):
    """Task progress counts exact (change, task) pairs only (workspace-delivery-trust, TASK-WDT-001)."""

    PARTIAL = ("- [x] TASK-PT-001 [standard] Exact and closed.\n- [x] TASK-PT-002 [standard] Foreign match.\n"
               "- [ ] TASK-PT-003 [standard] Duplicate match.\n")

    def setUp(self):
        self.facts = Facts()
        self.facts.beads += [
            bead("SPEC-pt01", labels=task("TASK-PT-001", "partial"), status="closed"),
            bead("SPEC-pt02", labels=task("TASK-PT-002", "elsewhere"), status="closed"),
            bead("SPEC-pt03", labels=task("TASK-PT-003", "partial")),
            bead("SPEC-pt04", labels=task("TASK-PT-003", "partial"), status="closed"),
            bead("SPEC-pt90", labels=["nogg:change:partial"]),
        ]
        self.facts.changes.append({"name": "partial", "proposal": "## Why\n\nPartial.\n", "tasks": self.PARTIAL})

    def change(self, name="partial", tasks=None):
        if tasks is not None:
            for item in self.facts.changes:
                if item["name"] == name:
                    item["tasks"] = tasks
        return next(c for c in view.roadmap_data(self.facts.sources())["changes"] if c["name"] == name)

    def rows(self, name="partial", tasks=None):
        return {t["id"]: t for t in self.change(name, tasks)["tasks"]}

    def test_one_exact_closed_one_foreign_and_one_duplicate_show_one_of_three(self):
        change = self.change()
        self.assertEqual((change["tasks_done"], change["tasks_total"], change["tasks_unresolved"]), (1, 3, 2))
        self.assertEqual(change["state"], "open", "a ticked file and a foreign closed Bead never complete a change")
        rows = self.rows()
        self.assertEqual((rows["TASK-PT-001"]["bead_id"], rows["TASK-PT-001"]["done"]), ("SPEC-pt01", True))
        self.assertEqual((rows["TASK-PT-002"]["unresolved"], rows["TASK-PT-002"]["bead_id"], rows["TASK-PT-002"]["done"]),
                         ("foreign", None, False))
        self.assertEqual(rows["TASK-PT-002"]["candidates"], ["SPEC-pt02"])
        self.assertTrue(rows["TASK-PT-002"]["ticked"], "the tick is kept apart as mirror evidence")
        dup = rows["TASK-PT-003"]
        self.assertEqual((dup["unresolved"], dup["bead_id"], dup["done"], dup["candidates"]),
                         ("duplicate", None, False, ["SPEC-pt03", "SPEC-pt04"]))
        self.assertIn("none is picked", dup["unresolved_text"])

    def test_a_reopened_checked_task_counts_as_open(self):
        rows = self.rows("released-one", "- [x] TASK-RL-001 [standard] Ticked.\n- [x] TASK-RL-002 [standard] Ticked, Bead open.\n")
        self.assertEqual(rows["TASK-RL-002"]["done"], False)
        self.assertEqual(rows["TASK-RL-002"]["mirror"], "reopened")
        change = self.change("released-one")
        self.assertEqual((change["tasks_done"], change["tasks_reopened"], change["state"]), (1, 1, "open"))

    def test_a_closed_bead_with_an_empty_tick_is_closed_with_a_pending_mirror(self):
        change = self.change("released-one", "- [ ] TASK-RL-001 [standard] Closed, not ticked.\n")
        self.assertEqual((change["tasks_done"], change["tasks_mirror_pending"], change["state"]), (1, 1, "done"))
        self.assertEqual(change["tasks"][0]["mirror"], "pending")

    def test_a_change_without_tasks_is_never_complete(self):
        change = self.change("released-one", "No task lines here.\n")
        self.assertEqual((change["tasks_done"], change["tasks_total"], change["state"]), (0, 0, "open"))

    def test_a_task_without_a_bead_is_unresolved_and_counted(self):
        change = self.change("released-two", "- [x] TASK-RT-001 [standard] Done.\n- [x] TASK-RT-002 [standard] No Bead.\n")
        self.assertEqual((change["tasks_done"], change["tasks_total"], change["tasks_unresolved"], change["state"]),
                         (1, 2, 1, "open"))
        self.assertEqual(change["tasks"][1]["unresolved"], "missing")

    def test_wrong_labels_never_match(self):
        self.facts.beads += [
            bead("SPEC-wl01", labels=["openspec:task:TASK-WL-001"], status="closed"),
            bead("SPEC-wl02", labels=task("TASK-WL-002", "partial", "openspec:change:other"), status="closed"),
            bead("SPEC-wl03", labels=["openspec:change:partial", "openspec:task:lower-case"], status="closed"),
            bead("SPEC-wl04", labels=task("TASK-WL-004", "partial"), status="bogus"),
        ]
        rows = self.rows("partial", "".join(f"- [ ] TASK-WL-00{n} [standard] x\n" for n in (1, 2, 4)))
        self.assertEqual([rows[f"TASK-WL-00{n}"]["unresolved"] for n in (1, 2, 4)], ["labels", "labels", "status"])
        self.assertTrue(all(r["bead_id"] is None and not r["done"] for r in rows.values()))

    def test_a_task_listed_twice_flags_every_row_and_picks_nothing(self):
        rows = view.resolve_tasks(view.parse_tasks("- [ ] TASK-PT-001 [fast] a\n- [ ] TASK-PT-001 [fast] b\n"),
                                  "partial", view.build_graph(self.facts.beads, []))
        self.assertEqual([r["reason"] for r in rows], ["repeated", "repeated"])
        self.assertEqual([r["bead"] for r in rows], [None, None])

    def test_the_title_and_the_order_never_match(self):
        self.facts.beads.append(bead("SPEC-ti01", status="closed", title="TASK-TI-001"))
        rows = self.rows("partial", "- [x] TASK-TI-001 [fast] Titled.\n")
        self.assertEqual(rows["TASK-TI-001"]["unresolved"], "missing")

    def test_candidates_are_bounded(self):
        self.facts.beads += [bead(f"SPEC-dd{n:02d}", labels=task("TASK-DD-001", "partial")) for n in range(9)]
        row = self.rows("partial", "- [ ] TASK-DD-001 [fast] x\n")["TASK-DD-001"]
        self.assertEqual((row["unresolved"], len(row["candidates"])), ("duplicate", view.CANDIDATE_LIMIT))

    def test_the_roadmap_and_the_linked_ticket_share_one_snapshot(self):
        self.facts.beads.append(bead("SPEC-lk01", labels=["nogg:change:partial"]))
        plan = detail.ticket_data(self.facts.sources(), "SPEC-lk01")["plan"]
        change = self.change()
        self.assertEqual(plan["tasks"], [{k: v for k, v in t.items() if k not in ("ready", "blockers")}
                                           for t in change["tasks"]])
        self.assertEqual({k: plan[k] for k in ("tasks_done", "tasks_total", "tasks_unresolved")},
                         {k: change[k] for k in ("tasks_done", "tasks_total", "tasks_unresolved")})

    def test_an_unavailable_tracker_is_unavailable_not_zero(self):
        source = self.facts.sources()
        source.beads = lambda: (_ for _ in ()).throw(view.BeadsUnavailable("down"))
        with self.assertRaises(view.BeadsUnavailable):
            view.roadmap_data(source)

    def test_reading_writes_nothing_and_leaves_the_beads_as_they_were(self):
        before = json.dumps(self.facts.beads, sort_keys=True)
        self.change()
        detail.ticket_data(self.facts.sources(), "SPEC-ab12")
        self.assertEqual(json.dumps(self.facts.beads, sort_keys=True), before)

    def test_a_task_still_reads_when_a_bead_has_no_labels_list(self):
        self.facts.beads.append({"id": "SPEC-nl01", "status": "closed", "labels": "not-a-list"})
        self.assertEqual(self.change()["tasks_done"], 1)


class ExampleTests(unittest.TestCase):
    """The three examples satisfy their schemas, and a fixture-built answer does too."""

    def check(self, verb, value):
        schema = json.loads((SCHEMAS / f"{verb}.schema.json").read_text())
        self.assertTrue(helpers.validate_subset(value, schema, schema), verb)

    def test_the_examples_satisfy_their_schemas(self):
        for verb in ("tickets", "ticket", "roadmap"):
            self.check(verb, json.loads((SCHEMAS / "examples" / f"{verb}.json").read_text()))

    def test_fixture_answers_satisfy_their_schemas(self):
        facts = Facts()
        source = facts.sources()
        self.check("tickets", api.envelope(view.tickets_data(source), now=lambda: NOW))
        self.check("roadmap", api.envelope(view.roadmap_data(source), now=lambda: NOW))
        for identifier in ("SPEC-ab12", "SPEC-e002", "SPEC-ij90"):
            self.check("ticket", api.envelope(detail.ticket_data(source, identifier), now=lambda: NOW))
        source.plan_commit = lambda name: "c" * 40
        for status in ("first_release", "identical", "progress_only", "changed", "unavailable"):
            source.plan_compare = lambda change, released, now, status=status: {
                "status": status, "reason": "limit", "released_commit": "a" * 40, "plan_commit": "c" * 40,
                "paths": ["tasks.md"], "ticked": ["TASK-RL-001"]}
            self.check("ticket", api.envelope(detail.ticket_data(source, "SPEC-ij90"), now=lambda: NOW))
        broken = api.envelope(detail.ticket_data(source, "SPEC-ij90"), now=lambda: NOW)
        broken["data"]["plan"]["comparison"]["status"] = "permitted"
        schema = json.loads((SCHEMAS / "ticket.schema.json").read_text())
        self.assertFalse(helpers.validate_subset(broken, schema, schema))
        reviewed(facts, "SPEC-kl12", rejection(ago(0.5), rework=["SPEC-rw01"]))
        self.assertEqual(entries(facts)["SPEC-kl12"]["stage"], "rejected")
        self.check("tickets", api.envelope(view.tickets_data(source), now=lambda: NOW))
        self.check("ticket", api.envelope(detail.ticket_data(source, "SPEC-kl12"), now=lambda: NOW))

    def test_a_broken_document_fails_the_schema(self):
        schema = json.loads((SCHEMAS / "tickets.schema.json").read_text())
        broken = api.envelope(view.tickets_data(Facts().sources()), now=lambda: NOW)
        broken["data"]["tickets"][0]["status"] = "weird"
        self.assertFalse(helpers.validate_subset(broken, schema, schema))


class QueueFactsTests(unittest.TestCase):
    """The queue section of the roadmap read (TASK-NCW-026): its facts come from the same snapshot."""

    def test_the_roadmap_carries_the_queue_with_live_owners_and_releases(self):
        facts = Facts()
        queue = view.roadmap_data(facts.sources())["queue"]
        groups = {g["group"]: g["items"] for g in queue["groups"]}
        self.assertEqual([i["change"] for i in groups["running"]], ["board-filters"])
        self.assertEqual(groups["running"][0]["why"]["sessions"], ["lead-spec-e002"])
        waiting = groups["waiting"][0]
        self.assertEqual((waiting["change"], waiting["ticket"], waiting["why"]["code"]),
                         ("released-one", "SPEC-ij90", "not_adopted"))
        self.assertEqual(queue["capacity"], {"live_leads": 1, "max_leads": 5})
        self.assertNotIn("Some Person", json.dumps(queue))

    def test_a_lead_whose_state_cannot_be_read_still_holds_its_slot(self):
        facts = Facts()
        source = facts.sources()
        def broken(rec):
            raise RuntimeError("backend down")
        source.classify = broken
        queue = view.roadmap_data(source)["queue"]
        self.assertEqual(queue["capacity"]["live_leads"], 1)
        self.assertEqual(queue["groups"][0]["items"][0]["change"], "board-filters")

    def test_a_failing_queue_leaves_the_rest_of_the_roadmap(self):
        facts = Facts()
        source = facts.sources()
        source.console_config = lambda: (_ for _ in ()).throw(RuntimeError("no config"))
        data = view.roadmap_data(source)
        self.assertIsNone(data["queue"])
        self.assertTrue(data["changes"])


KEY = bytes(range(32))


class AutomationFactsTests(unittest.TestCase):
    """The automation section of the roadmap read (TASK-NCW-027): usage and setup are read only when enabled."""

    def enabled(self):
        policy = {"enabled": True, "timezone": "UTC", "window": {"start": "00:00", "end": "23:59", "days": list(automation.DAYS)},
                  "budget_tokens": 10_000, "agents": ["claude", "codex"], "quota_percent": 80, "capacity": 2}
        state = automation.signed({"schema": 1, "version": 1, "policy": policy, "paused": None, "enrolments": [], "audit": []}, KEY)
        return bead("SPEC-plan", labels=["nogging:roadmap-plan"], status="deferred", issue_type="chore",
                    metadata={automation.AUTOMATION_KEY: state})

    def signing(self, source):
        source.automation_key = lambda: {"key": KEY, "high_water": None}
        return source

    def test_a_disabled_policy_reads_no_usage(self):
        source = Facts().sources()
        source.automation_inputs = lambda: self.fail("usage was read for a disabled policy")
        section = view.roadmap_data(source)["automation"]
        self.assertEqual((section["state"], section["next"]), ("enabled", None))

    def test_an_enabled_policy_reads_setup_and_usage_and_fails_closed_on_unknowns(self):
        facts = Facts()
        facts.beads.append(self.enabled())
        known = {"state": "ok", "windows": [{"state": "known", "used_percent": 30.0}, {"state": "known", "used_percent": 50.0}]}
        half = {"state": "ok", "windows": [{"state": "known", "used_percent": 10.0}, {"state": "unknown", "used_percent": None}]}
        source = self.signing(facts.sources())
        source.automation_inputs = lambda: {"loops": [], "tokens_today": None, "quota": {"claude": known, "codex": half}}
        section = view.roadmap_data(source)["automation"]
        checks = {c["check"]: c for c in section["checks"]}
        self.assertEqual(section["state"], "setup")
        self.assertIn("no Orchestration Agent", checks["setup"]["reason"])
        self.assertIn("unknown", checks["budget"]["reason"])
        self.assertIn("claude", checks["quota"]["reason"])   # codex has an unknown window, claude is at 50%
        self.assertNotIn("codex", checks["quota"]["reason"])

    def test_a_write_reads_no_usage_under_the_lock(self):
        facts = Facts()
        facts.beads.append(self.enabled())
        source = self.signing(facts.sources())
        source.automation_inputs = lambda: self.fail("a write read usage")
        graph = view.build_graph(facts.beads, [])
        built = view.automation_facts(source, facts.beads, graph, None, with_usage=False)
        self.assertEqual((built.tokens_today, built.quota, built.setup["ready"]), (None, {}, False))

    def test_without_the_key_or_with_a_failing_key_reader_the_state_is_unreadable(self):
        facts = Facts()
        facts.beads.append(self.enabled())
        source = facts.sources()
        source.automation_inputs = lambda: self.fail("an unverifiable state reads no usage")
        self.assertEqual(view.roadmap_data(source)["automation"]["state"], "unreadable")
        source.automation_key = lambda: (_ for _ in ()).throw(OSError("not private"))
        data = view.roadmap_data(source)
        self.assertEqual(data["automation"]["state"], "unreadable")
        self.assertNotIn(KEY.hex(), json.dumps(data))

    def test_setup_needs_a_live_orchestrator_and_an_approved_sending_loop(self):
        records = [{"name": "nogg-orchestrator-x", "role": "orchestrator", "state": "running"}]
        source = Facts().sources()
        loop = {"name": "admit", "mode": "send", "target": "orchestrator", "state": "enabled"}
        self.assertTrue(view.automation_setup(records, [loop], source)["ready"])
        self.assertFalse(view.automation_setup(records, [dict(loop, state="unapproved")], source)["ready"])
        self.assertFalse(view.automation_setup(records, [dict(loop, mode="launch")], source)["ready"])
        self.assertFalse(view.automation_setup([], [loop], source)["ready"])

    def test_a_broken_reader_denies_instead_of_failing_the_roadmap(self):
        facts = Facts()
        facts.beads.append(self.enabled())
        source = self.signing(facts.sources())
        source.automation_inputs = lambda: (_ for _ in ()).throw(RuntimeError("usage store gone"))
        section = view.roadmap_data(source)["automation"]
        self.assertEqual(section["state"], "setup")
        self.assertTrue(view.roadmap_data(source)["changes"])



class RoadmapHistoryTests(unittest.TestCase):
    """architecture-improvements-2 Decision 5: one history pass and per-call answers reused."""

    def setUp(self):
        self.facts = Facts()

    def test_planning_times_from_one_pass_equal_the_per_change_answers(self):
        per_change = view.roadmap_data(self.facts.sources())
        passes = []
        src = self.facts.sources()
        src.planned_at = lambda name: self.fail(f"planned_at asked for {name}")
        src.planned_times = lambda: passes.append(1) or dict(self.facts.planned)
        self.facts.changes.append({"name": "no-history", "proposal": "", "tasks": "- [ ] TASK-NH-001 [fast] x\n"})
        one_pass = view.roadmap_data(src)
        self.assertEqual(passes, [1])
        got = {c["name"]: c["planned_at"] for c in one_pass["changes"]}
        self.assertEqual({k: v for k, v in got.items() if k != "no-history"},
                         {c["name"]: c["planned_at"] for c in per_change["changes"]})
        self.assertIsNone(got["no-history"])

    def test_a_failing_pass_falls_back_to_the_per_change_reader(self):
        expected = view.roadmap_data(self.facts.sources())
        src = self.facts.sources()
        src.planned_times = lambda: (_ for _ in ()).throw(RuntimeError("git failed"))
        self.assertEqual(view.roadmap_data(src), expected)

    def test_on_develop_and_plan_commit_are_asked_once_per_change(self):
        asked = {"develop": [], "commit": []}
        src = self.facts.sources()
        on_develop, src.plan_commit = src.on_develop, lambda name: asked["commit"].append(name) or "abc1234"
        src.on_develop = lambda name: asked["develop"].append(name) or on_develop(name)
        view.roadmap_data(src)
        for key, names in asked.items():
            self.assertEqual(len(names), len(set(names)), (key, names))

    def test_a_failing_reader_fails_again_for_each_ask(self):
        calls = []
        read = view.remembered(lambda name: calls.append(name) or (_ for _ in ()).throw(OSError(name)))
        for _ in range(2):
            with self.assertRaises(OSError):
                read("alpha")
        self.assertEqual(calls, ["alpha"])


class WholeInputTest(unittest.TestCase):
    def test_task_id_and_archive_name_refuse_trailing_whitespace(self):
        for pattern, good in ((view.TASK_ID, "TASK-AB-001"), (view.ARCHIVE_NAME, "2026-12-17-some-change")):
            self.assertTrue(pattern.match(good))
            for tail in ("\n", "\r\n", " "):
                self.assertIsNone(pattern.match(good + tail), (pattern.pattern, tail))
            self.assertIsNone(pattern.fullmatch(good + "\n"))


if __name__ == "__main__":
    unittest.main()
