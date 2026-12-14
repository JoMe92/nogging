"""Pure tests for ``nogg api work-record <id>`` (TASK-CDB-003)."""
import json
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import console_api_work_record as wr  # noqa: E402
from console_api_test import validate_subset  # noqa: E402

NOW = datetime(2026, 12, 14, 12, tzinfo=timezone.utc)
ID = "SPEC-ab12"


def commit(sha, at, subject, prod=10, test=5):
    return {"sha": sha * 40, "at": at, "subject": subject, "beads": [ID], "production_lines": prod, "test_lines": test}


def sources(**over):
    calls = []

    def recorded(name, value):
        def reader():
            calls.append(name)
            if isinstance(value, Exception):
                raise value
            return value
        return reader
    base = {"commits": [], "sessions": [], "tokens": None, "tests": []}
    base.update(over)
    src = wr.WorkRecordSources(**{name: recorded(name, value) for name, value in base.items()},
                               clean=lambda text: text, now=lambda: NOW)
    return src, calls


class WorkRecordTests(unittest.TestCase):
    def test_an_execution_bead_shows_its_commits(self):
        src, _ = sources(commits=[commit("c", 1765700000, "third [SPEC-ab12]", 3, 0),
                                  commit("a", 1765500000, "first [SPEC-ab12]", 100, 40),
                                  commit("b", 1765600000, "second [SPEC-ab12]", 20, 10)])
        block = wr.work_record_data(ID, src)["commits"]
        self.assertEqual(block["state"], "fresh")
        self.assertEqual([item["subject"] for item in block["items"]],
                         ["first [SPEC-ab12]", "second [SPEC-ab12]", "third [SPEC-ab12]"])
        self.assertEqual(block["totals"], {"commits": 3, "production_lines": 123, "test_lines": 50})

    def test_an_address_in_a_subject_is_replaced(self):
        src, _ = sources(commits=[commit("a", 1765500000, "fix by someone@example.org [SPEC-ab12]")])
        subject = wr.work_record_data(ID, src)["commits"]["items"][0]["subject"]
        self.assertEqual(subject, "fix by <address> [SPEC-ab12]")

    def test_a_bead_without_usage(self):
        src, _ = sources(sessions=[{"name": "lead-1", "bead_id": ID, "state": "stopped",
                                    "started_at": "2026-12-14T09:00:00Z", "ended_at": "2026-12-14T10:00:00Z"}])
        data = wr.work_record_data(ID, src)
        self.assertEqual(len(data["sessions"]["items"]), 1)
        self.assertEqual(data["tokens"]["usage"], "no_usage_event")
        self.assertIsNone(data["tokens"]["tokens"])

    def test_known_tokens_are_figures(self):
        src, _ = sources(tokens={"events": 2, "tokens": {"total_tokens": 900}, "unknown_counters": {"total_tokens": 1}})
        block = wr.work_record_data(ID, src)["tokens"]
        self.assertEqual((block["usage"], block["tokens"], block["unknown"]), ("known", {"total_tokens": 900}, True))

    def test_a_busy_token_store_is_stale_not_zero(self):
        src, _ = sources(tokens=wr.Busy())
        block = wr.work_record_data(ID, src)["tokens"]
        self.assertEqual((block["state"], block["reason"], block["tokens"]), ("stale", "busy", None))

    def test_work_from_another_host(self):
        src, _ = sources(sessions=[{"name": "lead-x", "bead_id": "SPEC-other", "state": "stopped"}])
        block = wr.work_record_data(ID, src)["sessions"]
        self.assertEqual((block["state"], block["items"], block["host_local"]), ("absent", [], True))

    def test_the_duration_words(self):
        running = {"name": "a", "state": "running", "started_at": "2026-12-14T11:00:00Z"}
        ended = {"name": "b", "state": "stopped", "started_at": "2026-12-14T10:00:00Z", "ended_at": "2026-12-14T10:30:00Z"}
        lost = {"name": "c", "state": "stopped", "started_at": "2026-12-14T10:00:00Z"}
        self.assertEqual(wr.duration(running, NOW), (3600, "Running"))
        self.assertEqual(wr.duration(ended, NOW), (1800, None))
        self.assertEqual(wr.duration(lost, NOW), (None, "Not recorded"))
        self.assertEqual(wr.duration({"name": "d"}, NOW), (None, "Not recorded"))

    def test_sessions_carry_only_allow_listed_fields(self):
        src, _ = sources(sessions=[{"name": "lead-1", "bead_id": ID, "state": "running", "started_at": "2026-12-14T11:00:00Z",
                                    "command": "secret argv", "working_dir": "/home/x", "host": "box", "pid": 9}])
        item = wr.work_record_data(ID, src)["sessions"]["items"][0]
        self.assertFalse({"command", "working_dir", "host", "pid", "bead_id"} & item.keys())
        self.assertEqual(item["duration_word"], "Running")

    def test_test_seconds_per_stage_with_run_count(self):
        records = [{"bead": ID, "stage": "changed", "status": "passed", "seconds": 10},
                   {"bead": ID, "stage": "changed", "status": "failed", "seconds": 5.5},
                   {"bead": ID, "stage": "commit", "status": "skipped", "seconds": 3},
                   {"bead": "SPEC-other", "stage": "bead", "status": "passed", "seconds": 99}]
        block = wr.work_record_data(ID, sources(tests=records)[0])["tests"]
        self.assertEqual(block["stages"], [{"stage": "changed", "seconds": 15.5, "runs": 2}])

    def test_one_failing_source_leaves_the_others(self):
        src, _ = sources(commits=wr.SourceError("git_unavailable"), tests=RuntimeError("boom /home/x"))
        data = wr.work_record_data(ID, src)
        self.assertEqual((data["commits"]["state"], data["commits"]["reason"], data["commits"]["totals"]),
                         ("unavailable", "git_unavailable", None))
        self.assertEqual(data["tests"]["reason"], "error")
        self.assertNotIn("/home/x", json.dumps(data))
        self.assertEqual(data["sessions"]["state"], "absent")

    def test_a_malformed_id(self):
        for bad in ("../x", "-rf", "", ".x", "a/b", "x" * 65, None):
            src, calls = sources()
            with self.assertRaises(wr.UnknownTicket):
                wr.work_record_data(bad, src)
            self.assertEqual(calls, [], bad)

    def test_the_answer_satisfies_its_schema(self):
        root = LIB.parents[1] / "schemas/console-api/v1"
        schema = json.loads((root / "work-record.schema.json").read_text())
        src, _ = sources(commits=[commit("a", 1765500000, "x [SPEC-ab12]")], tokens=wr.Busy(),
                         sessions=[{"name": "s", "bead_id": ID, "state": "running", "started_at": "2026-12-14T11:00:00Z"}])
        document = {"api_version": 1, "generated_at": "2026-12-14T12:00:00Z", "data": wr.work_record_data(ID, src)}
        self.assertTrue(validate_subset(document, schema, schema))
        example = json.loads((root / "examples/work-record.json").read_text())
        self.assertTrue(validate_subset(example, schema, schema))


class ReaderTests(unittest.TestCase):
    class Cache:
        class Absent(Exception):
            pass

        class SourceError(Exception):
            pass

    def test_commits_come_from_the_shared_cache_for_this_bead_only(self):
        rows = [commit("a", "2026-12-13T10:00:00Z", "x"), {**commit("b", "2026-12-13T11:00:00Z", "y"), "beads": ["SPEC-zz"]}]
        found = wr.commits_from_insights(lambda: {"rows": rows, "counted": 2, "total": 2}, self.Cache, ID)
        self.assertEqual([c["sha"][0] for c in found["rows"]], ["a"])

    def test_a_partial_count_says_how_far_it_got(self):
        found = wr.commits_from_insights(lambda: {"rows": [commit("a", 1, "x")], "counted": 1200, "total": 3400}, self.Cache, ID)
        block = wr.work_record_data(ID, sources(commits=found)[0])["commits"]
        self.assertEqual((block["state"], block["counted"], block["total"]), ("partial", 1200, 3400))

    def test_git_that_cannot_answer_is_unavailable(self):
        def broken():
            raise self.Cache.SourceError()
        with self.assertRaises(wr.SourceError):
            wr.commits_from_insights(broken, self.Cache, ID)

    def test_tokens_from_the_cached_reduction(self):
        snapshot = {"by_bead": {ID: {"tokens": {"total_tokens": 5}, "unknown_counters": {}}}}
        self.assertEqual(wr.tokens_from_insights(lambda: (snapshot, None), ID)["tokens"], {"total_tokens": 5})
        self.assertIsNone(wr.tokens_from_insights(lambda: (snapshot, None), "SPEC-none"))
        with self.assertRaises(wr.Absent):
            wr.tokens_from_insights(lambda: (None, "absent"), ID)

    def test_a_busy_store_serves_cached_figures_as_stale(self):
        snapshot = {"by_bead": {ID: {"tokens": {"total_tokens": 5}, "unknown_counters": {}}}}
        src, _ = sources(tokens=None)
        src.tokens = lambda: wr.tokens_from_insights(lambda: (snapshot, "busy"), ID)
        block = wr.work_record_data(ID, src)["tokens"]
        self.assertEqual((block["state"], block["reason"], block["tokens"]), ("stale", "busy", {"total_tokens": 5}))


if __name__ == "__main__":
    unittest.main()
