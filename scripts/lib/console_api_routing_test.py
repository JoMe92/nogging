"""Tests for `nogg api routing`'s pure builder (TASK-CON-007)."""
import json
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import agent_routing  # noqa: E402
import console_api as api  # noqa: E402
import console_api_routing as view  # noqa: E402

TIERS = ("routine", "standard", "complex")
EFFORTS = {"claude": ("low", "medium", "high", "xhigh"), "codex": ("low", "medium", "high")}
NOW = lambda: datetime(2026, 12, 8, 12, tzinfo=timezone.utc)  # noqa: E731


def identity(value):
    return value


def build(routing=None, errors=(), exists=False, entries=None, records=(), location="/repo/.nogging/agent-routing.json",
          settings_beads=None):
    return view.routing_data(
        routing=routing, errors=list(errors), exists=exists, display_path=".nogging/agent-routing.json",
        location=location, default_harness="claude", default_backend="tmux", model_entries=entries,
        records=records, redact=identity, scrub_secrets=identity, settings_beads=settings_beads)


def settings_bead(identifier, status="open", mark=None, labels=("nogg:settings",)):
    mark = mark if mark is not None else {"tier": "routine", "agent": "claude", "model": None, "effort": "low"}
    return {"id": identifier, "status": status, "labels": list(labels), "metadata": {"nogg_settings": mark},
            "owner": "someone@example.org", "description": "not shown"}


def load(text):
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "agent-routing.json"
        path.write_text(text)
        routing, errors = agent_routing.load_routing(
            path, main_checkout=tmp, validate_model=lambda value, origin: None,
            efforts_by_agent=EFFORTS, tiers=TIERS)
        return routing, errors, str(path)


class RoutingViewTests(unittest.TestCase):
    def test_no_routing_file(self):
        data = build()
        self.assertEqual(data["routing_file"], {"status": "absent", "path": None, "error": None})
        self.assertEqual(data["roles"], {})
        self.assertEqual((data["default_harness"], data["default_backend"]), ("claude", "tmux"))

    def test_valid_routing_file_lists_entries_in_order(self):
        routing, errors, _ = load(json.dumps({"schema_version": 1, "roles": {"lead": [
            {"agent": "codex", "backend": "herdr", "tiers": ["standard"], "note": "first"},
            {"agent": "agy", "models": {"complex": {"model": "gemini-3.8-pro"}}}]}}))
        self.assertEqual(errors, [])
        data = build(routing, exists=True)
        self.assertEqual(data["routing_file"]["status"], "present")
        agents = [entry["agent"] for entry in data["roles"]["lead"]]
        self.assertEqual(agents, ["codex", "antigravity"])
        self.assertEqual(data["roles"]["lead"][0]["tiers"], ["standard"])
        self.assertEqual(data["roles"]["lead"][1]["models"], {"complex": {"model": "gemini-3.8-pro"}})

    def test_invalid_routing_file_is_shown_not_fatal(self):
        routing, errors, location = load("{not json")
        self.assertTrue(errors)
        data = build(routing, errors, exists=True, location=location, entries=[
            {"agent": "claude", "tier": "standard", "model": "m", "effort": "high",
             "effort_source": "table", "table_effort": "high"}])
        self.assertEqual(data["routing_file"]["status"], "invalid")
        self.assertIn(".nogging/agent-routing.json", data["routing_file"]["error"])
        self.assertNotIn(location, data["routing_file"]["error"])
        self.assertEqual(data["roles"], {})
        self.assertEqual(data["models"]["claude"]["standard"]["model"], "m")

    def test_override_source_is_marked(self):
        data = build(entries=[
            {"agent": "claude", "tier": "complex", "model": "opus", "effort": "high",
             "effort_source": "project", "table_effort": "xhigh"},
            {"agent": "codex", "tier": "complex", "model": "sol", "effort": "low",
             "effort_source": "table", "table_effort": "low"}])
        self.assertEqual(data["models"]["claude"]["complex"]["effort_source"], "project")
        self.assertEqual(data["models"]["claude"]["complex"]["table_effort"], "xhigh")
        self.assertEqual(data["models"]["codex"]["complex"]["effort_source"], "table")

    def test_model_override_is_reported_with_its_source(self):
        data = build(entries=[
            {"agent": "claude", "tier": "standard", "model": "claude-sonnet-5-5", "model_source": "project",
             "table_model": "claude-opus-5-5", "effort": "high", "effort_source": "table", "table_effort": "high"},
            {"agent": "codex", "tier": "standard", "model": "sol", "model_source": "table", "table_model": None,
             "effort": "low", "effort_source": "table", "table_effort": "low"}])
        cell = data["models"]["claude"]["standard"]
        self.assertEqual((cell["model"], cell["model_source"], cell["table_model"]),
                         ("claude-sonnet-5-5", "project", "claude-opus-5-5"))
        plain = data["models"]["codex"]["standard"]
        self.assertEqual(plain["model_source"], "table")
        self.assertNotIn("table_model", plain)

    def test_missing_model_table_leaves_the_rest(self):
        data = build(entries=None)
        self.assertEqual(data["models"], {})
        self.assertEqual(data["routing_file"]["status"], "absent")

    def test_only_running_sessions_are_listed(self):
        records = [
            {"name": "b-lead", "agent": "codex", "state": "running", "requested_model": "gpt-6-luna",
             "selection_tier": "standard", "profile": "restricted", "cwd": "/secret/path", "command": "x"},
            {"name": "a-orch", "state": "idle", "floor_lifted": True, "profile": "restricted"},
            {"name": "gone", "state": "stopped", "agent": "claude"},
        ]
        data = build(records=records)
        self.assertEqual([s["name"] for s in data["sessions"]], ["a-orch", "b-lead"])
        self.assertEqual(data["sessions"][0]["profile_label"], "FULL-ACCESS")
        self.assertEqual(data["sessions"][0]["harness"], "claude")
        self.assertEqual(set(data["sessions"][1]), {"name", "harness", "model", "tier", "profile_label"})

    def test_secrets_and_controls_never_leave(self):
        records = [{"name": "s\x1b[31m", "agent": "claude", "state": "running", "requested_model": "tok-SECRET"}]
        data = view.routing_data(
            routing=None, errors=[], exists=False, display_path="p", location="/l", default_harness="claude",
            default_backend="tmux", model_entries=None, records=records,
            redact=identity, scrub_secrets=lambda text: text.replace("SECRET", "[redacted]"))
        self.assertEqual(data["sessions"][0]["model"], "tok-[redacted]")
        self.assertNotIn("\x1b", data["sessions"][0]["name"])

    def test_pending_settings_requests_are_listed(self):
        records = [{"name": "lead-spec-st01", "role": "lead", "bead_id": "SPEC-st01", "state": "running"},
                   {"name": "old-lead", "role": "lead", "bead_id": "SPEC-st02", "state": "stopped"}]
        beads = [settings_bead("SPEC-st01"),
                 settings_bead("SPEC-st02", status="in_progress",
                               mark={"tier": "complex", "agent": "codex", "model": "gpt-6-luna", "effort": None}),
                 settings_bead("SPEC-st03", status="closed"), settings_bead("SPEC-st04", labels=()),
                 {**settings_bead("SPEC-st05"), "metadata": json.dumps({"nogg_settings": {"tier": "standard"}})}]
        data = build(records=records, settings_beads=beads)
        self.assertEqual(data["pending_settings"][0], {"id": "SPEC-st01", "tier": "routine", "agent": "claude",
                                                       "model": None, "effort": "low", "status": "open",
                                                       "lead": "lead-spec-st01"})
        self.assertEqual([item["id"] for item in data["pending_settings"]], ["SPEC-st01", "SPEC-st02", "SPEC-st05"])
        self.assertIsNone(data["pending_settings"][1]["lead"])
        self.assertEqual(data["pending_settings"][2]["tier"], "standard")

    def test_unread_settings_beads_are_not_an_empty_list(self):
        self.assertIsNone(build()["pending_settings"])
        self.assertEqual(build(settings_beads=[])["pending_settings"], [])

    def test_document_and_example_satisfy_the_schema(self):
        from console_api_test import validate_subset
        root = LIB.parents[1] / "schemas/console-api/v1"
        schema = json.loads((root / "routing.schema.json").read_text())
        routing, _, _ = load(json.dumps({"schema_version": 1, "roles": {"lead": [{"agent": "claude"}]}}))
        value = api.envelope(build(routing, exists=True, records=[{"name": "n", "state": "running"}]), now=NOW)
        self.assertTrue(validate_subset(value, schema, schema))
        value = api.envelope(build(routing, exists=True, settings_beads=[settings_bead("SPEC-st01")]), now=NOW)
        self.assertTrue(validate_subset(value, schema, schema))
        example = json.loads((root / "examples/routing.json").read_text())
        self.assertTrue(validate_subset(example, schema, schema))


if __name__ == "__main__":
    unittest.main()
