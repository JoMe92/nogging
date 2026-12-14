"""Pure tests for the Work part of ``nogg api insights`` (TASK-CDB-001)."""
import json
import os
import shutil
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import console_api_insights as insights  # noqa: E402
import console_api_test as api_helpers  # noqa: E402

NOW = datetime(2026, 12, 14, 12, tzinfo=timezone.utc)


def at(days=0, hours=0):
    return (NOW - timedelta(days=days, hours=hours)).isoformat().replace("+00:00", "Z")


class MetricTests(unittest.TestCase):
    def test_cycle_time_leaves_out_what_it_cannot_measure(self):
        beads = [
            {"status": "closed", "closed_at": at(1), "started_at": None, "created_at": at(3)},
            {"status": "closed", "closed_at": at(), "started_at": at(2), "created_at": at(3)},
            {"status": "closed", "closed_at": at(), "started_at": at(1), "created_at": at(2)},
        ]
        result = insights._duration(beads, "started_at", None)
        self.assertEqual(result["excluded"]["no_start"], 1)
        self.assertEqual(result["median_seconds"], 36 * 3600)
        self.assertEqual(result["count"], 2)

    def test_no_data_is_not_zero(self):
        result = insights.work_view([], None, NOW)
        self.assertIsNone(result["ranges"]["30d"]["cycle"]["median_seconds"])
        self.assertIsNone(result["ranges"]["30d"]["lead"]["p90_seconds"])
        self.assertEqual(result["ranges"]["30d"]["cycle"]["bins"], [])
        self.assertEqual(result["status"]["counts"], {name: 0 for name in insights.STATUSES})

    def test_even_count_median_and_nearest_rank_p90(self):
        self.assertEqual(insights.median([1, 4, 2, 3]), 2.5)
        self.assertEqual(insights.percentile(list(range(1, 11)), 0.9), 9)

    def test_beads_without_a_change_stay_visible(self):
        beads = [{"status": "closed", "closed_at": at(), "created_at": at(1), "labels": []},
                 {"status": "closed", "closed_at": at(), "created_at": at(1),
                  "labels": ["openspec:change:sample-change"]}]
        result = insights.work_view(beads, None, NOW, lambda text: text)
        rows = result["ranges"]["30d"]["by_change"]["rows"]
        self.assertEqual(rows, [{"change": "sample-change", "closed": 1}, {"change": None, "closed": 1}])

    def test_closed_events_are_internal_only_and_counts_stay_available(self):
        bead = {"status": "closed", "closed_at": at(), "labels": ["openspec:change:sample-change"]}
        closed, events = insights._closed([bead], insights.range_start("30d", NOW), None, NOW, lambda text: text)
        self.assertNotIn("events", closed)
        self.assertEqual(insights._by_change(events, True)["rows"], [{"change": "sample-change", "closed": 1}])

    def test_one_read_serves_every_range(self):
        calls = []
        source = insights.InsightsSources(
            beads=lambda: calls.append("beads") or [{"status": "open", "created_at": at(2)}],
            root_commit_at=lambda: calls.append("git") or at(30), clean=lambda text: text, now=lambda: NOW)
        data = insights.insights_data(source)
        self.assertEqual(calls, ["beads", "git"])
        self.assertEqual(set(data["work"]["ranges"]), {"30d", "90d", "all"})
        self.assertEqual(data["usage_history"]["state"], "absent")
        self.assertEqual(set(data["usage_history"]), {"state", "sources", "activity", "sessions", "tokens", "commits", "tests"})

    def test_a_late_source_shows_a_gap(self):
        floor = datetime(2026, 11, 20, tzinfo=timezone.utc)
        rows = insights._days({"2026-11-20": 1}, floor.date(), datetime(2026, 11, 1).date(),
                              datetime(2026, 11, 21).date())
        self.assertIsNone(rows[0]["value"])
        self.assertEqual(rows[19]["value"], 1)
        self.assertEqual(rows[20]["value"], 0)

    def test_closed_series_floor_is_its_first_close(self):
        beads = [{"status": "closed", "closed_at": at(10)},
                 {"status": "closed", "closed_at": at(2)}]
        closed, _ = insights._closed(beads, insights.range_start("30d", NOW), at(20) and insights.parse(at(20)), NOW, lambda text: text)
        self.assertEqual(closed["floor"], "2026-12-04T00:00:00Z")
        self.assertIsNone(closed["days"][0]["value"])

    def test_dolt_down_does_not_hide_the_git_source(self):
        def run(argv, **kwargs):
            self.assertEqual(argv[1:3], ["--readonly", "--sandbox"])
            self.assertEqual(kwargs["env"]["BEADS_DOLT_AUTO_START"], "0")
            return SimpleNamespace(returncode=1, stderr="connection refused", stdout="")
        with self.assertRaises(insights.SourceError) as error:
            insights.read_beads("bd", ".", run)
        self.assertEqual(error.exception.reason, "dolt_unreachable")
        source = insights.InsightsSources(beads=lambda: (_ for _ in ()).throw(error.exception),
                                          root_commit_at=lambda: at(20), clean=lambda text: text, now=lambda: NOW)
        doc = insights.insights_data(source)
        self.assertEqual(doc["work"]["sources"]["beads"],
                         {"state": "unavailable", "as_of": insights.stamp(NOW), "reason": "dolt_unreachable"})
        self.assertEqual(doc["work"]["sources"]["git"]["state"], "fresh")

    def test_an_answer_has_no_person_fields_and_cleans_change_text(self):
        bead = {"id": "SPEC-ab12", "status": "closed", "created_at": at(4), "started_at": at(3),
                "closed_at": at(), "labels": ["openspec:change:owned-by-person@example.org"],
                "owner": "Owner Name", "created_by": "Creator Name", "assignee": "Assignee Name"}
        source = insights.InsightsSources(beads=lambda: [bead], root_commit_at=lambda: None,
                                          clean=lambda text: text.replace("@example.org", "@<address>"), now=lambda: NOW)
        raw = json.dumps(insights.insights_data(source))
        for forbidden in ("Owner Name", "Creator Name", "Assignee Name", '"owner"', '"created_by"', '"assignee"'):
            self.assertNotIn(forbidden, raw)
        self.assertIn("owned-by-person@<address>", raw)

    def test_usage_keeps_orchestrator_hours_out_and_requested_models_separate(self):
        source = insights.InsightsSources(
            beads=lambda: [], root_commit_at=lambda: None, clean=lambda text: text, now=lambda: NOW,
            sessions=lambda: [
                {"name": "worker", "agent": "codex", "role": "lead", "state": "stopped", "started_at": at(1),
                 "ended_at": at(1, hours=-2), "requested_model": "requested-model", "selection_tier": None},
                {"name": "orchestrator", "agent": "claude", "role": "orchestrator", "state": "stopped", "started_at": at(300),
                 "ended_at": at(300, hours=-300), "requested_model": "other-model", "selection_tier": "complex"}],
            tests=lambda: [{"stage": "full", "at": at(), "seconds": 10.0, "status": "failed", "bead": "SPEC-ab12"}],
            commits=lambda: {"state": "fresh", "rows": [], "counted": 0, "total": 0, "tokenless": 0},
            tokens=lambda: ({"by_day": {NOW.date().isoformat(): {"codex": {"tokens": {"input_tokens": 9, "output_tokens": 0},
                                                                       "unknown_counters": {"input_tokens": 0, "output_tokens": 1}}}},
                             "by_model": {"observed-model": {"tokens": {"input_tokens": 9, "output_tokens": 0}}},
                             "floors": {"codex": at()}, "partial": ["codex"], "pending_batches": 1}, None))
        history = insights.insights_data(source)["usage_history"]
        self.assertEqual(history["sessions"]["hours"], 2.0)
        self.assertEqual(history["sessions"]["orchestrator_hours"], 300.0)
        requested = {agent["requested_models"][0]["model"] for agent in history["sessions"]["agents"]}
        self.assertEqual(requested, {"requested-model", "other-model"})
        self.assertEqual(list(history["tokens"]["models"]), ["observed-model"])
        self.assertTrue(history["tokens"]["days"][-1]["runtimes"][0]["unknown"])
        self.assertEqual(history["tokens"]["pending_batches"], 1)
        root = LIB.parents[1] / "schemas/console-api/v1"
        schema = json.loads((root / "insights.schema.json").read_text())
        self.assertTrue(api_helpers.validate_subset(history,
            schema["properties"]["data"]["properties"]["usage_history"], schema))


class ReaderTests(unittest.TestCase):
    def test_relative_xdg_cache_home_uses_home_cache(self):
        self.assertEqual(insights.cache_home("relative/cache", "/home/example"), Path("/home/example/.cache"))
        self.assertEqual(insights.cache_home("/var/cache/nogging", "/home/example"), Path("/var/cache/nogging"))

    def test_example_matches_the_api_schema(self):
        root = LIB.parents[1] / "schemas/console-api/v1"
        schema = json.loads((root / "insights.schema.json").read_text())
        example = json.loads((root / "examples/insights.json").read_text())
        self.assertTrue(api_helpers.validate_subset(example, schema, schema))

    def test_a_tampered_cache_file_is_rebuilt(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "repo"
            root.mkdir()
            key = __import__("hashlib").sha256(str(root.resolve()).encode()).hexdigest()[:24]
            folder = Path(tmp) / "cache" / "console-insights" / key
            folder.mkdir(parents=True, mode=0o700)
            cache_file = folder / "root.json"
            cache_file.write_text(json.dumps({"root_commit_at": at(10), "tampered": "not allowed", "at": at()}))
            cache_file.chmod(0o600)
            calls = []
            def run(argv, **kwargs):
                calls.append(argv)
                return SimpleNamespace(returncode=0, stdout="2026-01-02T03:04:05+00:00\n", stderr="")
            value = insights.root_commit_reader(root, Path(tmp) / "cache", run)
            self.assertEqual(value, "2026-01-02T03:04:05Z")
            self.assertEqual(len(calls), 1)
            self.assertEqual(set(json.loads(cache_file.read_text())), {"root_commit_at", "at"})
            self.assertEqual(cache_file.stat().st_mode & 0o777, 0o600)

    def test_root_cache_older_than_24_hours_is_rebuilt(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "repo"
            root.mkdir()
            key = __import__("hashlib").sha256(str(root.resolve()).encode()).hexdigest()[:24]
            folder = Path(tmp) / "cache" / "console-insights" / key
            folder.mkdir(parents=True, mode=0o700)
            cache_file = folder / "root.json"
            cache_file.write_text(json.dumps({"root_commit_at": at(10), "at": "2020-01-01T00:00:00Z"}))
            cache_file.chmod(0o600)
            calls = []
            def run(argv, **kwargs):
                calls.append(argv)
                return SimpleNamespace(returncode=0, stdout="2026-01-02T03:04:05+00:00\n", stderr="")
            value = insights.root_commit_reader(root, Path(tmp) / "cache", run)
            self.assertEqual(value, "2026-01-02T03:04:05Z")
            self.assertEqual(len(calls), 1)


if __name__ == "__main__":
    unittest.main()
