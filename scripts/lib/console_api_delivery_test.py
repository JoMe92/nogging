"""Tests for `nogg api delivery` (TASK-CKP-004). Pure: `gh` is a recorded fake, time is injected."""
import importlib.util
import json
import os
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
import console_api_delivery as view  # noqa: E402
import console_api_evidence as evidence  # noqa: E402

spec = importlib.util.spec_from_file_location("console_api_test_helpers", LIB / "console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)

NOW = datetime(2026, 12, 11, 12, tzinfo=timezone.utc)
SCHEMAS = LIB.parents[1] / "schemas/console-api/v1"


def ago(hours):
    return (NOW - timedelta(hours=hours)).isoformat().replace("+00:00", "Z")


def pull(number, title, conclusion="SUCCESS", state="OPEN", branch=None, **extra):
    row = {"number": number, "title": title, "headRefName": branch or f"fix/branch-{number}", "baseRefName": "develop",
           "isDraft": False, "state": state, "url": f"https://github.com/o/r/pull/{number}", "updatedAt": ago(number % 7),
           "mergedAt": ago(number % 7) if state == "MERGED" else None,
           "statusCheckRollup": [{"status": "COMPLETED", "conclusion": conclusion}]}
    row.update(extra)
    return row


def record(stage, status="passed", hours=5, wait=0.0):
    return {"stage": stage, "status": status, "at": ago(hours), "wait_seconds": wait}


class Facts:
    """Mutable facts behind one `DeliverySources`, with a clock the test moves."""

    def __init__(self):
        self.folder = tempfile.mkdtemp(prefix="cdelivery.")
        self.clock = NOW
        self.rows = [pull(11, "fix(loop): keep the slot [SPEC-ab12]", "FAILURE"), pull(12, "docs: words", "SUCCESS", branch="docs/spec-cd34-words")]
        self.runs = [{"status": "completed", "conclusion": "success", "createdAt": ago(2), "headSha": "1a2b3c4d5e6f"}]
        self.records = [record("changed"), record("commit", "failed", wait=12.5)]
        self.sync = {"ahead": 0, "behind": 2}
        self.calls = []
        self.gh_down = False

    def close(self):
        shutil.rmtree(self.folder, True)

    def now(self):
        return self.clock

    def gh(self, name, rows):
        def call(timeout):
            self.calls.append((name, timeout))
            if self.gh_down:
                raise RuntimeError("gh is not installed")
            return rows()
        return call

    def sources(self, cache=True):
        return view.DeliverySources(
            gh_pulls=self.gh("pr", lambda: self.rows), gh_runs=self.gh("run", lambda: self.runs),
            tests=lambda: self.records, sync=lambda: self.sync, clean=lambda text: text.strip(),
            cache=evidence.PrCache(Path(self.folder) / "a" / "b", now=self.now) if cache else None, now=self.now)

    def read(self, **kw):
        return view.delivery_data(self.sources(**kw))

    def gh_calls(self):
        return [name for name, _ in self.calls]


class FactsCase(unittest.TestCase):
    def setUp(self):
        self.facts = Facts()
        self.addCleanup(self.facts.close)


class PullRequestTests(FactsCase):
    def test_open_pull_requests_with_their_checks(self):
        sections = self.facts.read()["sections"]
        pulls = sections["pulls"]
        self.assertEqual((pulls["state"], pulls["total"]), ("ok", 2))
        by_number = {item["number"]: item for item in pulls["items"]}
        self.assertEqual((by_number[11]["ci"], by_number[11]["bead"]), ("failing", "SPEC-ab12"))
        self.assertEqual((by_number[12]["ci"], by_number[12]["bead"]), ("passing", "SPEC-cd34"), "the Bead token also comes from the branch")
        self.assertEqual(by_number[11]["url"], "https://github.com/o/r/pull/11")
        self.assertEqual(by_number[11]["title"], "fix(loop): keep the slot [SPEC-ab12]")

    def test_a_branch_never_invents_a_bead(self):
        self.facts.rows = [pull(11, "fix: one [SPEC-ab12]"), pull(12, "chore: two", branch="chore/ckp-004-delivery")]
        items = {i["number"]: i for i in self.facts.read()["sections"]["pulls"]["items"]}
        self.assertIsNone(items[12]["bead"])

    def test_recent_merges_are_the_last_ten(self):
        self.facts.rows = [pull(n, f"feat: change {n} [SPEC-m{n:02d}]", state="MERGED", mergedAt=ago(n)) for n in range(1, 16)]
        self.facts.rows[3]["mergedAt"] = ago(0.5)
        merged = self.facts.read()["sections"]["merged"]["items"]
        self.assertEqual(len(merged), 10)
        self.assertEqual(merged[0]["number"], 4, "newest merge first")
        self.assertNotIn("ci", merged[0])

    def test_closed_and_other_base_pull_requests_are_left_out(self):
        self.facts.rows = [pull(1, "x", state="CLOSED"), pull(2, "y", baseRefName="main"), pull(3, "z")]
        sections = self.facts.read()["sections"]
        self.assertEqual([i["number"] for i in sections["pulls"]["items"]], [3])
        self.assertEqual(sections["merged"]["items"], [])

    def test_a_link_to_another_host_is_refused(self):
        self.facts.rows = [pull(11, "a", url="https://evil.example/o/r/pull/11"), pull(12, "b", url="https://github.com/o/r/pull/99"),
                           pull(13, "c", url="http://github.com/o/r/pull/13"), pull(14, "d", url="https://github.com/o/r/issues/14")]
        for item in self.facts.read()["sections"]["pulls"]["items"]:
            self.assertIsNone(item["url"], item)

    def test_the_configured_host_is_the_one_allowed(self):
        self.facts.rows = [pull(11, "a", url="https://git.example.org/o/r/pull/11")]
        sources = self.facts.sources()
        sources.host = "git.example.org"
        doc = view.delivery_data(sources)
        self.assertEqual(doc["pr_host"], "git.example.org")
        self.assertEqual(doc["sections"]["pulls"]["items"][0]["url"], "https://git.example.org/o/r/pull/11")

    def test_no_author_or_address_leaves(self):
        self.facts.rows = [pull(11, "fix: mail [SPEC-ab12]", author={"login": "someone", "name": "Some Person"},
                                headRepositoryOwner={"login": "someone"})]
        raw = json.dumps(self.facts.read())
        self.assertNotIn("Some Person", raw)
        self.assertNotIn("someone", raw)

    def test_a_hostile_branch_is_dropped(self):
        self.facts.rows = [pull(11, "t", branch="x y‮<img>")]
        self.assertIsNone(self.facts.read()["sections"]["pulls"]["items"][0]["branch"])


class DevelopTests(FactsCase):
    def test_the_latest_commit_decides_develop_ci(self):
        self.facts.runs = [
            {"status": "completed", "conclusion": "success", "createdAt": ago(6), "headSha": "aaaaaaa1111"},
            {"status": "completed", "conclusion": "success", "createdAt": ago(1), "headSha": "bbbbbbb2222"},
            {"status": "completed", "conclusion": "failure", "createdAt": ago(1.2), "headSha": "bbbbbbb2222"},
        ]
        ci = self.facts.read()["sections"]["develop_ci"]
        self.assertEqual((ci["ci"], ci["commit"], ci["runs"]), ("failing", "bbbbbbb", 2))

    def test_a_run_in_progress_is_pending_and_no_run_is_none(self):
        self.facts.runs = [{"status": "in_progress", "conclusion": None, "createdAt": ago(0.1), "headSha": "ccccccc3333"}]
        self.assertEqual(self.facts.read(cache=False)["sections"]["develop_ci"]["ci"], "pending")
        self.facts.runs = []
        self.assertEqual(self.facts.read(cache=False)["sections"]["develop_ci"]["ci"], "none")


class TrendTests(FactsCase):
    def test_runs_failures_and_slot_waits_per_stage(self):
        self.facts.records = [record("changed", wait=0.2), record("changed", "failed", hours=30, wait=40.0),
                              record("commit", wait=3.0), record("changed", hours=24 * 9, wait=99.0),
                              record("changed", "skipped"), {"stage": "full"}]
        tests = self.facts.read()["sections"]["tests"]
        self.assertEqual((tests["runs"], tests["failures"], tests["days"]), (3, 1, 7))
        changed, commit = tests["stages"]
        self.assertEqual((changed["stage"], changed["runs"], changed["failures"], changed["waited_runs"]), ("changed", 2, 1, 1))
        self.assertEqual((changed["wait_seconds_total"], changed["wait_seconds_max"]), (40.2, 40.0))
        self.assertEqual((commit["stage"], commit["wait_seconds_total"]), ("commit", 3.0))
        self.assertEqual(sum(day["runs"] for day in tests["daily"]), 3)

    def test_no_run_is_an_empty_trend_not_an_error(self):
        self.facts.records = []
        tests = self.facts.read()["sections"]["tests"]
        self.assertEqual((tests["state"], tests["runs"], tests["stages"], tests["daily"]), ("ok", 0, [], []))


class SourceTests(FactsCase):
    def test_one_failing_source_does_not_fail_the_page(self):
        self.facts.gh_down = True
        doc = self.facts.read()
        sections = doc["sections"]
        for name in ("pulls", "merged", "develop_ci"):
            self.assertEqual(sections[name], {"state": "unavailable", "error": "gh_unavailable"})
        self.assertEqual(sections["tests"]["state"], "ok")
        self.assertEqual(sections["sync"], {"state": "ok", "ahead": 0, "behind": 2})

    def test_gh_failing_for_runs_only_keeps_the_pull_requests(self):
        sources = self.facts.sources()
        sources.gh_runs = lambda timeout: (_ for _ in ()).throw(RuntimeError("no runs"))
        sections = view.delivery_data(sources)["sections"]
        self.assertEqual(sections["pulls"]["state"], "ok")
        self.assertEqual(sections["develop_ci"], {"state": "unavailable", "error": "gh_unavailable"})

    def test_the_tests_and_sync_readers_fail_alone(self):
        sources = self.facts.sources()
        sources.tests = lambda: (_ for _ in ()).throw(OSError("raw secret text"))
        sources.sync = lambda: {"ahead": "x", "behind": 1}
        doc = view.delivery_data(sources)
        self.assertEqual(doc["sections"]["tests"], {"state": "unavailable", "error": "source_error"})
        self.assertEqual(doc["sections"]["sync"], {"state": "unavailable", "error": "source_error"})
        self.assertEqual(doc["sections"]["pulls"]["state"], "ok")
        self.assertNotIn("raw secret", json.dumps(doc))

    def test_a_list_that_is_not_a_list_is_unavailable(self):
        self.facts.rows = {"message": "rate limited"}
        sections = self.facts.read()["sections"]
        self.assertEqual(sections["pulls"], {"state": "unavailable", "error": "gh_unavailable"})
        self.assertEqual(sections["develop_ci"]["state"], "ok")


class CacheTests(FactsCase):
    def test_many_browsers_one_gh_call(self):
        for _ in range(3):
            self.facts.read()
        self.facts.clock = NOW + timedelta(seconds=40)
        self.facts.read()
        self.assertEqual(self.facts.gh_calls().count("pr"), 1, "one `gh pr list` for every read inside 60 seconds")
        self.assertEqual(self.facts.gh_calls().count("run"), 1)
        self.facts.clock = NOW + timedelta(seconds=61)
        self.facts.read()
        self.assertEqual(self.facts.gh_calls().count("pr"), 2)

    def test_gh_is_called_with_the_ten_second_timeout_at_most(self):
        self.facts.read()
        self.assertTrue(all(0 < timeout <= 10 for _, timeout in self.facts.calls), self.facts.calls)

    def test_a_missing_gh_costs_one_call_per_minute(self):
        self.facts.gh_down = True
        self.facts.read()
        self.facts.read()
        self.assertEqual(self.facts.gh_calls().count("pr"), 1)

    def test_the_cache_is_private_and_untrusted(self):
        self.facts.read()
        folder = Path(self.facts.folder) / "a" / "b"
        self.assertEqual(os.stat(folder).st_mode & 0o777, 0o700)
        path = folder / view.DOCUMENT
        self.assertEqual(os.stat(path).st_mode & 0o777, 0o600)
        doc = json.loads(path.read_text())
        doc["pulls"]["items"][0]["url"] = "https://evil.example/o/r/pull/11"
        doc["pulls"]["items"][0]["title"] = "x" * 3000
        path.write_text(json.dumps(doc))
        self.facts.calls.clear()
        self.facts.read()
        self.assertEqual(self.facts.gh_calls(), ["pr", "run"], "a cache file that does not check out is a miss")

    def test_a_link_in_a_cache_file_is_checked_again(self):
        self.facts.read()
        path = Path(self.facts.folder) / "a" / "b" / view.DOCUMENT
        doc = json.loads(path.read_text())
        doc["pulls"]["items"][0]["url"] = "https://evil.example/o/r/pull/11"
        path.write_text(json.dumps(doc))
        self.facts.calls.clear()
        items = self.facts.read()["sections"]["pulls"]["items"]
        self.assertEqual(self.facts.calls, [])
        self.assertTrue(all(item["url"] is None or item["url"].startswith("https://github.com/") for item in items))

    def test_a_symlinked_cache_file_is_not_followed(self):
        folder = Path(self.facts.folder) / "a" / "b"
        folder.mkdir(parents=True)
        os.chmod(folder, 0o700)
        target = Path(self.facts.folder) / "elsewhere.json"
        target.write_text(json.dumps({"at": NOW.isoformat(), "pulls": {"state": "ok", "items": [], "total": 0}}))
        os.symlink(target, folder / view.DOCUMENT)
        self.facts.read()
        self.assertEqual(self.facts.gh_calls().count("pr"), 1)

    def test_attention_reads_the_cache_without_filling_it(self):
        cache = self.facts.sources().cache
        with self.assertRaises(view.NotCached):
            view.cached_open_pulls(cache, self.facts.now)
        self.assertEqual(self.facts.calls, [])
        self.facts.read()
        self.facts.clock = NOW + timedelta(seconds=300)     # past the page's 60 s, inside the list's 10 minutes
        self.facts.calls.clear()
        opened = view.cached_open_pulls(cache, self.facts.now)
        self.assertEqual({p["number"] for p in opened}, {11, 12})
        self.assertEqual(self.facts.calls, [])
        self.facts.clock = NOW + timedelta(seconds=700)
        with self.assertRaises(view.NotCached):
            view.cached_open_pulls(cache, self.facts.now)


class SchemaTests(FactsCase):
    def test_the_document_satisfies_its_schema(self):
        schema = json.loads((SCHEMAS / "delivery.schema.json").read_text())
        for down in (False, True):
            self.facts.gh_down = down
            self.facts.clock += timedelta(minutes=5)
            document = api.envelope(self.facts.read(), now=lambda: NOW)
            self.assertTrue(helpers.validate_subset(document, schema, schema), document)

    def test_the_example_satisfies_its_schema(self):
        schema = json.loads((SCHEMAS / "delivery.schema.json").read_text())
        example = json.loads((SCHEMAS / "examples/delivery.json").read_text())
        self.assertTrue(helpers.validate_subset(example, schema, schema))

    def test_a_wrong_document_does_not(self):
        schema = json.loads((SCHEMAS / "delivery.schema.json").read_text())
        example = json.loads((SCHEMAS / "examples/delivery.json").read_text())
        example["data"]["sections"]["pulls"]["items"][0]["author"] = "someone"
        self.assertFalse(helpers.validate_subset(example, schema, schema))


if __name__ == "__main__":
    unittest.main()
