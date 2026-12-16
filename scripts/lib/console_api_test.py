import importlib.util
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
import unittest

MODULE = Path(__file__).with_name("console_api.py")
# console_api imports its sibling hidden_chars, also when this file is loaded by path.
if str(MODULE.parent) not in sys.path:
    sys.path.insert(0, str(MODULE.parent))
spec = importlib.util.spec_from_file_location("console_api", MODULE)
api = importlib.util.module_from_spec(spec)
spec.loader.exec_module(api)


def identity(value):
    return value


def validate_subset(value, schema, root):
    if "$ref" in schema:
        target = root
        for part in schema["$ref"].removeprefix("#/").split("/"):
            target = target[part]
        return validate_subset(value, target, root)
    if "const" in schema and value != schema["const"]:
        return False
    if "enum" in schema and value not in schema["enum"]:
        return False
    if "not" in schema and validate_subset(value, schema["not"], root):
        return False
    if "oneOf" in schema and sum(validate_subset(value, item, root) for item in schema["oneOf"]) != 1:
        return False
    expected = schema.get("type")
    if expected:
        expected = [expected] if isinstance(expected, str) else expected
        matches = {"object": isinstance(value, dict), "array": isinstance(value, list),
                   "string": isinstance(value, str), "integer": type(value) is int, "number": type(value) in (int, float),
                   "boolean": type(value) is bool, "null": value is None}
        if not any(matches.get(kind, False) for kind in expected):
            return False
    if isinstance(value, dict):
        if not set(schema.get("required", ())) <= value.keys():
            return False
        props = schema.get("properties", {})
        if schema.get("additionalProperties") is False and value.keys() - props.keys():
            return False
        return all(validate_subset(item, props[key], root) for key, item in value.items() if key in props)
    if isinstance(value, list) and "items" in schema:
        return all(validate_subset(item, schema["items"], root) for item in value)
    return True


class ConsoleApiTests(unittest.TestCase):
    def setUp(self):
        self.now = lambda: datetime(2026, 12, 8, 12, tzinfo=timezone.utc)
        self.records = [
            {"name": "lead-a", "role": "lead", "bead_id": "SPEC-1", "state": "running",
             "started_at": "2026-12-08T10:00:00Z", "agent": "codex", "backend": "tmux",
             "cwd": "/tmp/work", "command": "never expose"},
            {"name": "specialist-a", "role": "specialist:backend-engineer", "bead_id": "SPEC-1",
             "state": "running", "started_at": "2026-12-08T10:00:00Z"},
            {"name": "old", "role": "lead", "state": "stopped", "ended_at": "2026-12-07T05:00:00Z"},
        ]

    def result(self, classification=None, signals=None, unmanaged=None):
        return api.sessions_data(
            self.records,
            lambda record: (classification or {}).get(record["name"], {"state": "working", "source": "event"}),
            lambda record: (signals or {}).get(record["name"]),
            lambda names: unmanaged or [], identity, identity, self.now)

    def test_clean_removes_bidi_and_zero_width_controls(self):
        controls = "\u061c\u200b\u200e\u200f\u202e\u2066\u2069"
        self.assertEqual(api.clean("safe" + controls + "text", identity, identity), "safe text")

    def test_sessions_are_grouped_and_specialist_names_its_lead(self):
        data = self.result()
        self.assertEqual([x["name"] for x in data["groups"]["execution"]], ["lead-a", "specialist-a"])
        self.assertEqual(data["groups"]["execution"][1]["parent"], "lead-a")
        self.assertEqual(data["groups"]["orchestrator"], [])

    def test_old_sessions_are_left_out(self):
        data = self.result()
        self.assertNotIn("old", [x["name"] for group in data["groups"].values() for x in group])

    def test_only_listed_sessions_are_classified(self):
        """SPEC-oir9: a record that is dropped (ended over 24 h ago, or with no usable end
        time) is never classified, signalled or looked up in the backend."""
        records = self.records + [
            {"name": "ancient", "role": "lead", "state": "stopped", "ended_at": "2026-11-01T05:00:00Z"},
            {"name": "undated", "role": "lead", "state": "failed"},
            {"name": "recent", "role": "lead", "state": "stopped", "ended_at": "2026-12-08T09:00:00Z"}]
        classified, signalled = [], []
        data = api.sessions_data(
            records, lambda rec: classified.append(rec["name"]) or {"state": "done", "source": "record"},
            lambda rec: signalled.append(rec["name"]), lambda names: [], identity, identity, self.now)
        self.assertEqual(sorted(classified), ["lead-a", "recent", "specialist-a"])
        self.assertEqual(sorted(signalled), ["lead-a", "recent", "specialist-a"])
        self.assertEqual(len(data["groups"]["execution"]), 3)

    def test_session_snapshot_stays_fast_with_thousands_of_records(self):
        """SPEC-oir9: 2939 records, 50 listed, must build in well under the Console's 20 s limit."""
        import time
        records = [{"name": f"old-{i}", "role": "specialist:backend-engineer", "bead_id": f"SPEC-{i}",
                    "state": "stopped", "ended_at": "2026-10-01T00:00:00Z"} for i in range(2889)]
        records += [{"name": f"live-{i}", "role": "specialist:backend-engineer" if i % 2 else "lead",
                     "bead_id": f"SPEC-{i // 2}", "state": "running"} for i in range(50)]
        started = time.monotonic()
        data = api.sessions_data(records, lambda rec: {"state": "working", "source": "event"},
                                 lambda rec: None, lambda names: [], identity, identity, self.now)
        self.assertLess(time.monotonic() - started, 3)
        self.assertEqual(len(data["groups"]["execution"]), 50)

    def test_secrets_and_control_characters_never_leave(self):
        record = dict(self.records[0], exit_reason="token=abc123\nnext\x1b[31m")
        scrub = lambda value: value.replace("abc123", "***REDACTED***")
        data = api.sessions_data([record], lambda _: {"state": "failed", "source": "record"},
                                 lambda _: None, lambda _: [], identity, scrub, self.now)
        row = data["groups"]["execution"][0]
        self.assertNotIn("command", row)
        self.assertIn("***REDACTED***", row["exit_reason"])
        self.assertNotRegex(row["exit_reason"], r"[\x00-\x1f\x7f-\x9f]")

    def test_herdr_status_is_preserved(self):
        data = self.result({"lead-a": {"state": "working", "source": "herdr"}})
        row = data["groups"]["execution"][0]
        self.assertEqual((row["status"], row["status_source"]), ("working", "herdr"))

    def test_tmux_session_shows_lifecycle_event_status(self):
        data = self.result({"lead-a": {"state": "idle", "source": "event"}})
        row = data["groups"]["execution"][0]
        self.assertEqual((row["status"], row["status_source"]), ("idle", "event"))

    def test_usage_limit_keeps_its_reset_time(self):
        data = self.result({"lead-a": {"state": "limit", "source": "rollout", "until": "2026-12-08T13:00:00Z"}})
        row = data["groups"]["execution"][0]
        self.assertEqual(row["limit_reset_at"], "2026-12-08T13:00:00Z")

    def test_latest_signal_overrides_classification(self):
        data = self.result(signals={"lead-a": {"event": "blocked", "excerpt": "waiting"}})
        self.assertEqual(data["groups"]["execution"][0]["status"], "blocked")

    def test_a_resumed_lead_is_not_blocked(self):
        """A `blocked` signal older than the live event does not decide the status."""
        data = self.result({"lead-a": {"state": "working", "source": "event", "evidence_at": "2026-12-08T10:20:00Z"}},
                           {"lead-a": {"event": "blocked", "timestamp": "2026-12-08T10:00:00Z", "excerpt": "waiting"}})
        row = data["groups"]["execution"][0]
        self.assertEqual((row["status"], row["status_source"]), ("working", "event"))

    def test_a_fresh_signal_still_decides(self):
        data = self.result({"lead-a": {"state": "idle", "source": "event", "evidence_at": "2026-12-08T10:20:00Z"}},
                           {"lead-a": {"event": "done", "timestamp": "2026-12-08T10:40:00Z", "excerpt": "PR open"}})
        row = next(x for x in data["groups"]["execution"] if x["name"] == "lead-a")
        self.assertEqual((row["status"], row["status_source"]), ("done", "record"))

    def test_a_running_lead_without_a_done_signal_is_not_done(self):
        """SPEC-yxro: a running record whose backend does not answer classifies as `ended`;
        that is not completion, whatever the events hold."""
        data = self.result({"lead-a": {"state": "ended", "source": "none"}})
        row = next(x for x in data["groups"]["execution"] if x["name"] == "lead-a")
        self.assertEqual((row["lifecycle_state"], row["status"], row["status_source"]), ("running", "unknown", "record"))

    def test_a_stopped_record_still_ends_as_done(self):
        records = [dict(self.records[0], state="stopped", ended_at="2026-12-08T11:00:00Z")]
        data = api.sessions_data(records, lambda r: {"state": "ended", "source": "none"}, lambda r: None,
                                 lambda names: [], identity, identity, self.now)
        self.assertEqual(data["groups"]["execution"][0]["status"], "stopped")

    def lead_state(self, classification, signal=None, **record):
        data = api.sessions_data([dict(self.records[0], **record)], lambda r: classification, lambda r: signal,
                                 lambda names: [], identity, identity, self.now)
        return data["groups"]["execution"][0]

    def test_a_signalled_lead_still_up_is_idle(self):
        row = self.lead_state({"state": "idle", "source": "event", "evidence_at": "2026-12-08T10:20:00Z"},
                              {"event": "done", "timestamp": "2026-12-08T10:40:00Z", "excerpt": "PR open"})
        self.assertEqual((row["state"], row["status"], row["lifecycle_state"]), ("idle", "done", "running"))

    def test_a_working_lead_is_running(self):
        self.assertEqual(self.lead_state({"state": "working", "source": "event"})["state"], "running")
        self.assertEqual(self.lead_state({"state": "waiting_background", "source": "event"})["state"], "running")

    def test_a_starting_session_is_running(self):
        row = self.lead_state({"state": "unknown", "source": "pane"}, state="starting")
        self.assertEqual((row["state"], row["status"]), ("running", "unknown"))

    def test_waiting_limit_and_unknown_are_idle(self):
        for live in ("idle", "needs_input", "limit", "unknown"):
            self.assertEqual(self.lead_state({"state": live, "source": "pane"})["state"], "idle", live)

    def test_a_record_left_open_is_ended(self):
        row = self.lead_state({"state": "ended", "source": "none"})
        self.assertEqual((row["state"], row["lifecycle_state"], row["status"]), ("ended", "running", "unknown"))

    def test_a_signalled_lead_whose_process_is_gone_is_ended(self):
        row = self.lead_state({"state": "ended", "source": "none"},
                              {"event": "done", "timestamp": "2026-12-08T10:40:00Z"})
        self.assertEqual((row["state"], row["status"]), ("ended", "done"))

    def test_a_terminal_record_or_an_end_time_is_ended(self):
        for lifecycle in sorted(api.TERMINAL_LIFECYCLE):
            row = self.lead_state({"state": "working", "source": "event"}, state=lifecycle,
                                  ended_at="2026-12-08T11:00:00Z")
            self.assertEqual(row["state"], "ended", lifecycle)
        row = self.lead_state({"state": "working", "source": "event"}, ended_at="2026-12-08T11:00:00Z")
        self.assertEqual(row["state"], "ended")

    def test_the_state_rule_is_pure_and_has_three_words(self):
        self.assertEqual(api.SESSION_STATES, ("running", "idle", "ended"))
        self.assertEqual(api.session_state({"state": "running"}, None, "unknown"), "idle")
        self.assertEqual(api.session_state({}, {}, "working"), "running")

    def test_open_sessions_are_listed_before_ended_ones(self):
        records = [dict(self.records[0], name="a-ended", state="stopped", ended_at="2026-12-08T11:00:00Z"),
                   dict(self.records[0], name="z-open")]
        data = api.sessions_data(records, lambda r: {"state": "working", "source": "event"}, lambda r: None,
                                 lambda names: [], identity, identity, self.now)
        self.assertEqual([x["name"] for x in data["groups"]["execution"]], ["z-open", "a-ended"])

    def test_a_running_session_carries_its_last_output_line_read_once(self):
        reads = []
        def last_output(rec):
            reads.append(rec["name"])
            return "  editing\tfile TOKEN-SECRET  " if rec["name"] == "lead-a" else "never shown"
        records = [dict(self.records[0], name="lead-a"), dict(self.records[0], name="done-b", state="stopped",
                                                             ended_at="2026-12-08T11:00:00Z")]
        data = api.sessions_data(records, lambda r: {"state": "working", "source": "event"}, lambda r: None,
                                 lambda names: [], identity, lambda text: text.replace("TOKEN-SECRET", "[redacted]"),
                                 self.now, last_output=last_output)
        rows = {x["name"]: x for x in data["groups"]["execution"]}
        self.assertEqual(rows["lead-a"]["last_output"], "editing file [redacted]")
        self.assertNotIn("last_output", rows["done-b"])
        self.assertEqual(reads, ["lead-a"])

    def test_a_failing_last_output_reader_leaves_the_card_without_a_line(self):
        def boom(rec):
            raise OSError("log gone")
        data = api.sessions_data(self.records[:1], lambda r: {"state": "working", "source": "event"}, lambda r: None,
                                 lambda names: [], identity, identity, self.now, last_output=boom)
        self.assertIsNone(data["groups"]["execution"][0]["last_output"])

    def test_loops_are_definitions_with_a_last_and_a_next_run_and_nothing_else(self):
        entries = [{"name": "console-progress", "state": "enabled", "schedule": {"every": "30m"}, "mode": "send",
                    "target": "orchestrator", "last_outcome": "delivered", "last_run_at": "2026-12-11T19:30:05Z",
                    "next_at": "2026-12-11T20:00:00Z", "next_slot": "local text", "approved": True,
                    "tier": None, "authority": None, "prompt": "never exposed"},
                   {"name": "nightly TOKEN-SECRET", "state": "paused", "schedule": {"at": ["02:00", "14:00"]},
                    "mode": "launch", "target": "claude", "last_outcome": "-", "last_run_at": None,
                    "next_at": "not a time"}, {"state": "no name"}]
        data = api.loops_data(entries, identity, lambda text: text.replace("TOKEN-SECRET", "[redacted]"))
        self.assertEqual([x["name"] for x in data["loops"]], ["console-progress", "nightly [redacted]"])
        first, second = data["loops"]
        self.assertEqual((first["schedule"], first["last_run_at"], first["next_at"]),
                         ("every 30m", "2026-12-11T19:30:05Z", "2026-12-11T20:00:00Z"))
        self.assertEqual(set(first), {"name", "state", "schedule", "mode", "target", "last_run_at", "last_outcome", "next_at"})
        self.assertEqual((second["schedule"], second["last_run_at"], second["next_at"]), ("at 02:00, 14:00", None, None))
        self.assertIn("loops", api.VERBS)

    def test_unmanaged_agents_are_separate_and_scrubbed(self):
        data = self.result(unmanaged=[{"harness": "codex", "status": "working", "working_directory": "/tmp/agent",
                                      "terminal_title": "manual token=abc"}])
        self.assertEqual(data["unmanaged"][0]["harness"], "codex")
        self.assertEqual(data["unmanaged"][0]["working_directory"], "agent")

    def test_agents_from_another_repository_are_not_selected(self):
        workspaces = [{"workspace_id": "here", "label": "nogging"},
                      {"workspace_id": "there", "label": "other-repo"}]
        panes = [{"workspace_id": "here", "agent": "codex", "label": "manual"},
                 {"workspace_id": "there", "agent": "claude", "label": "manual-other"}]
        agents = api.unmanaged_from_workspace(workspaces, panes, "nogging", set())
        self.assertEqual([agent["harness"] for agent in agents], ["codex"])

    def test_herdr_failure_does_not_break_managed_sessions(self):
        def down(_):
            raise OSError("herdr is down")
        data = api.sessions_data(self.records[:1], lambda _: {"state": "idle", "source": "event"},
                                 lambda _: None, down, identity, identity, self.now)
        self.assertEqual(data["groups"]["execution"][0]["status"], "idle")
        self.assertEqual(data["unmanaged"], [])

    def test_caller_reports_session_proof_and_operator_verdict(self):
        data = api.caller_data({"name": "lead", "role": "lead"}, "inside pane", identity, identity)
        self.assertTrue(data["supervised"])
        self.assertFalse(data["operator_terminal"]["ok"])
        self.assertEqual(data["operator_terminal"]["reason"], "inside pane")

    def test_operator_shell_is_not_a_supervised_session(self):
        data = api.caller_data(None, None, identity, identity)
        self.assertFalse(data["supervised"])
        self.assertTrue(data["operator_terminal"]["ok"])

    ORCH = {"name": "nogg-orchestrator-repo", "role": "orchestrator", "profile": "orchestrator",
            "floor_lifted": True}

    def caller(self, session, refusal=None, proof_failed=False):
        return api.caller_data(session, refusal, identity, identity,
                               orchestrator_name="nogg-orchestrator-repo", proof_failed=proof_failed)

    def test_the_orchestration_agent_is_its_own_class(self):
        data = self.caller(dict(self.ORCH), "inside a supervised session")
        self.assertEqual(data["class"], "orchestrator")
        self.assertTrue(data["supervised"])

    def test_a_lead_is_a_session(self):
        data = self.caller({"name": "sf-lead-x", "role": "lead", "profile": "restricted"}, "inside")
        self.assertEqual(data["class"], "session")

    def test_an_orchestrator_needs_role_profile_lifted_floor_and_this_checkouts_name(self):
        for change in ({"profile": "restricted"}, {"profile": "trusted"}, {"floor_lifted": False},
                       {"floor_lifted": "true"}, {"role": "lead"}, {"name": "nogg-orchestrator-other"}):
            with self.subTest(change=change):
                self.assertEqual(self.caller({**self.ORCH, **change}, "inside")["class"], "session")
        self.assertEqual(api.caller_data(dict(self.ORCH), None, identity, identity)["class"], "session",
                         "no known orchestrator name, no orchestrator class")

    def test_an_operator_shell_at_a_login_terminal_is_the_operator(self):
        self.assertEqual(self.caller(None, None)["class"], "operator")
        self.assertEqual(self.caller(None, "not a login terminal")["class"], "unknown")

    def test_a_claimed_name_makes_no_class(self):
        # calling_session_record() failed: a session name in the environment that ancestry
        # does not confirm. Even a passing terminal test yields no operator.
        for refusal in (None, "not a login terminal"):
            data = self.caller(None, refusal, proof_failed=True)
            self.assertEqual(data["class"], "unknown")
            self.assertFalse(data["supervised"])
        data = self.caller(dict(self.ORCH), None, proof_failed=True)
        self.assertEqual(data["class"], "unknown")
        self.assertNotIn("name", data)

    def test_version_envelope_is_utc_and_versioned(self):
        data = api.envelope(api.version_data("/repo", "/repo/.nogging/state/console", "3.6.0"), now=self.now)
        self.assertEqual(data["api_version"], 1)
        self.assertEqual(data["generated_at"], "2026-12-08T12:00:00Z")
        self.assertEqual(data["data"]["supported"], [1])

    def test_version_without_a_release_or_git_metadata_stays_plain(self):
        # A packed install has no .git and records no release: the version is a string, or the
        # word "unknown", and the Console shows an unknown version as unknown, not as current.
        data = api.version_data("/repo", "/repo/.nogging/state/console", "unknown")
        self.assertEqual(data["nogging_version"], "unknown")
        self.assertEqual(set(data), {"supported", "nogging_version", "root", "console_state_dir", "notifications",
                                         "notifications_contact"})
        self.assertIs(data["notifications"], False)
        self.assertIsNone(data["notifications_contact"])

    def test_version_reports_only_a_valid_notifications_contact(self):
        contact = lambda value: api.version_data("/repo", "/repo/s", "3.6.0", notifications_contact=value)["notifications_contact"]
        self.assertEqual(contact("mailto:ops@example.org"), "mailto:ops@example.org")
        self.assertEqual(contact("https://example.org/ops"), "https://example.org/ops")
        self.assertEqual(contact("https://example.org/" + "a" * 236), "https://example.org/" + "a" * 236)
        for value in (None, "", "http://example.org", "https://user:pw@example.org/", "https://u@example.org",
                      "mailto:ops @example.org", "mailto:ops@example.org\n", "https://example.org/\x07",
                      "https://example.org/\x85", 42, ["mailto:a@b"], "https://example.org/" + "a" * 237,
                      "mailto:", "https://", "javascript:alert(1)", "MAILTO-ish"):
            self.assertIsNone(contact(value), repr(value))

    def test_version_reports_notifications_only_when_literally_true(self):
        on = lambda value: api.version_data("/repo", "/repo/s", "3.6.0", notifications=value)["notifications"]
        self.assertIs(on(True), True)
        for value in ("true", 1, None, {}):
            self.assertIs(on(value), False)
        redacted = api.version_data("/repo", "/repo/s", "3.6.0 /home/someone/x", redact=lambda s: s.replace("/home/someone", "~"))
        self.assertNotIn("/home/someone", redacted["nogging_version"])

    def test_examples_satisfy_their_published_schema_subset(self):
        root = MODULE.parents[2] / "schemas/console-api/v1"
        for path in sorted((root / "examples").glob("*.json")):
            schema = json.loads((root / path.name.replace(".json", ".schema.json")).read_text())
            value = json.loads(path.read_text())
            self.assertTrue(validate_subset(value, schema, schema), path.name)

    def test_session_output_matches_the_published_schema(self):
        root = MODULE.parents[2] / "schemas/console-api/v1"
        schema = json.loads((root / "sessions.schema.json").read_text())
        value = api.envelope(self.result(), now=self.now)
        self.assertTrue(validate_subset(value, schema, schema))

    def test_session_output_matches_the_published_schema(self):
        root = MODULE.parents[2] / "schemas/console-api/v1"
        schema = json.loads((root / "sessions.schema.json").read_text())
        value = api.envelope(self.result(), now=self.now)
        self.assertTrue(validate_subset(value, schema, schema))

    def test_examples_satisfy_their_published_schema_subset(self):
        root = MODULE.parents[2] / "schemas/console-api/v1"
        for path in sorted((root / "examples").glob("*.json")):
            schema = json.loads((root / path.name.replace(".json", ".schema.json")).read_text())
            value = json.loads(path.read_text())
            self.assertTrue(validate_subset(value, schema, schema), path.name)


if __name__ == "__main__":
    unittest.main()
