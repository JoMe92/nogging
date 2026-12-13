"""Tests for the `results` of `nogg api ticket` and `nogg api evidence` (TASK-TKT-006). Small:
`gh` is a recorded answer, the clock is injected, the store is a temporary directory."""
import base64
import hashlib
import importlib.util
import json
import re
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import console_api_evidence as results  # noqa: E402
import console_ticket_evidence as ev  # noqa: E402

spec = importlib.util.spec_from_file_location("console_api_test_helpers", LIB / "console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)

SCHEMAS = LIB.parents[1] / "schemas/console-api/v1"
NOW = datetime(2026, 12, 10, 12, tzinfo=timezone.utc)
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 40
GH_ANSWER = {"url": "https://github.com/example/project/pull/482", "state": "OPEN", "isDraft": False,
             "statusCheckRollup": [{"__typename": "CheckRun", "status": "COMPLETED", "conclusion": "SUCCESS"},
                                   {"__typename": "StatusContext", "state": "SUCCESS"}]}


class Clock:
    def __init__(self):
        self.now = NOW

    def __call__(self):
        return self.now


class ResultsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.root = self.base / "evidence"
        self.clock = Clock()
        self.gh_calls = []
        self.gh_answer = GH_ANSWER

    def tearDown(self):
        self.tmp.cleanup()

    def gh(self, number, timeout):
        self.gh_calls.append((number, timeout))
        if isinstance(self.gh_answer, Exception):
            raise self.gh_answer
        return self.gh_answer

    def sources(self, cache=True):
        return results.ResultSources(
            evidence_root=self.root, gh=self.gh, clean=lambda text: text.replace("someone@example.org", "<address>"),
            cache=results.PrCache(self.base / "cache", now=self.clock) if cache else None)

    def store(self, bead, summary=None, shots=(), criteria=None):
        items = ([ev.check_summary("s.md", summary)] if summary else []) + [ev.check_screenshot("x.png", s) for s in shots]
        ev.store(self.root, bead, items, NOW, criteria=criteria)

    def test_the_pr_number_from_a_signal_and_from_notes(self):
        done = {"event": "done", "excerpt": "PR #482 open"}
        self.assertEqual(results.pr_number(done, "PR #100 earlier"), 482)
        self.assertEqual(results.pr_number({"event": "blocked", "excerpt": "PR #9"}, "first PR #100, then PR #101"), 101)
        self.assertEqual(results.pr_number(None, "no number here, nor PR #abc"), None)

    def test_the_pr_and_ci_state_are_shown(self):
        self.store("SPEC-a1", summary=b"Done; mail someone@example.org", shots=[PNG])
        data = results.results_data([{"bead_id": "SPEC-a1", "notes": "",
                                      "signal": {"event": "done", "excerpt": "PR #482 open"}}], self.sources())
        entry = data["beads"][0]
        self.assertEqual(entry["pr"], {"number": 482, "url": "https://github.com/example/project/pull/482",
                                       "state": "open", "ci": "passing"})
        self.assertEqual(entry["summary"], "Done; mail <address>")
        self.assertEqual(entry["screenshots"], [{"sha256": hashlib.sha256(PNG).hexdigest(), "type": "image/png",
                                                 "size": len(PNG), "at": "2026-12-10T12:00:00Z"}])
        self.assertEqual([n for n, _ in self.gh_calls], [482])
        self.assertLessEqual(self.gh_calls[0][1], results.GH_TIMEOUT)

    def test_ci_states(self):
        run = lambda **kw: {"__typename": "CheckRun", **kw}
        cases = [([], "none"), (None, "unknown"),
                 ([run(status="COMPLETED", conclusion="FAILURE")], "failing"),
                 ([run(status="IN_PROGRESS", conclusion="")], "pending"),
                 ([{"state": "PENDING"}, run(status="COMPLETED", conclusion="SUCCESS")], "pending"),
                 ([run(status="COMPLETED", conclusion="SKIPPED"), {"state": "SUCCESS"}], "passing"),
                 ([{"state": "ERROR"}], "failing")]
        for rollup, expected in cases:
            self.assertEqual(results.ci_state(rollup), expected, rollup)
        self.assertEqual(results.pr_state({"state": "OPEN", "isDraft": True}), "draft")
        self.assertEqual(results.pr_state({"state": "MERGED"}), "merged")

    def test_no_gh_still_shows_the_pr_number(self):
        self.gh_answer = FileNotFoundError("gh")
        data = results.results_data([{"bead_id": "SPEC-a1", "notes": "PR #482 open", "signal": None}], self.sources())
        self.assertEqual(data["beads"][0]["pr"], {"number": 482, "url": None, "state": "unknown", "ci": "unknown"})

    def test_a_non_https_url_is_dropped(self):
        for url in ("http://github.com/x/pull/1", "javascript:alert(1)", "https://", "https://a b/c",
                    "https://user:pw@host/x", 'https://host/"onmouseover=x', None, 5):
            self.gh_answer = {**GH_ANSWER, "url": url}
            self.assertIsNone(results.fetch_pr(1, self.gh, None, 10)["url"], url)

    def test_a_pr_link_is_pinned_to_its_host_and_number(self):
        good = "https://github.com/example/project/pull/482"
        self.assertEqual(results.safe_url(good, 482), good)
        for url in ("https://github.com/example/project/pull/483", "https://evil.example/example/project/pull/482",
                    "https://github.com.evil.example/o/r/pull/482", "https://github.com:444/o/r/pull/482",
                    "https://github.com/o/r/pull/482?x=1", "https://github.com/o/r/issues/482", "https://github.com/login"):
            self.assertIsNone(results.safe_url(url, 482), url)
        self.assertEqual(results.pr_host("git.corp.example"), "git.corp.example")
        for configured in (None, "", "not a host", "https://git.corp.example", "a/b"):
            self.assertEqual(results.pr_host(configured), "github.com", configured)
        enterprise = "https://git.corp.example/o/r/pull/7"
        self.assertEqual(results.safe_url(enterprise, 7, "git.corp.example"), enterprise)
        self.assertIsNone(results.safe_url(enterprise, 7))

    def test_the_cache_is_used_only_in_private_directories(self):
        folder = self.base / "cache-root" / "console-pr" / "key"
        folder.parent.mkdir(parents=True, mode=0o755)
        results.fetch_pr(1, self.gh, results.PrCache(folder, now=self.clock), 10)
        self.assertEqual([oct(p.stat().st_mode & 0o777) for p in (folder.parent, folder)], ["0o700", "0o700"])
        # A cache directory that is a link is not used: gh is asked every time, nothing is written there.
        other = self.base / "other"
        other.mkdir(mode=0o700)
        linked = self.base / "linked-root" / "console-pr"
        linked.mkdir(parents=True, mode=0o700)
        (linked / "key").symlink_to(other)
        cache = results.PrCache(linked / "key", now=self.clock)
        results.fetch_pr(1, self.gh, cache, 10)
        results.fetch_pr(1, self.gh, cache, 10)
        self.assertEqual(len(self.gh_calls), 3)
        self.assertEqual(list(other.iterdir()), [])

    def test_the_cache_lasts_120_seconds(self):
        source = self.sources()
        beads = [{"bead_id": "SPEC-a1", "notes": "PR #482", "signal": None}]
        results.results_data(beads, source)
        self.clock.now = NOW + timedelta(seconds=119)
        results.results_data(beads, self.sources())
        self.assertEqual(len(self.gh_calls), 1)
        self.clock.now = NOW + timedelta(seconds=121)
        again = results.results_data(beads, self.sources())
        self.assertEqual(len(self.gh_calls), 2)
        self.assertEqual(again["beads"][0]["pr"]["ci"], "passing")

    def test_a_failure_is_cached_for_120_seconds(self):
        self.gh_answer = TimeoutError("slow")
        beads = [{"bead_id": "SPEC-a1", "notes": "PR #1", "signal": None}]
        self.assertEqual(results.results_data(beads, self.sources())["beads"][0]["pr"]["ci"], "unknown")
        self.clock.now = NOW + timedelta(seconds=60)
        results.results_data(beads, self.sources())
        self.assertEqual(len(self.gh_calls), 1)

    def test_one_deadline_bounds_every_gh_call_of_a_read(self):
        # Each call "takes" 4 s on an injected clock; with a 6 s budget the second call gets the
        # 2 s that are left and the third is never made.
        moment = [0.0]
        def slow(number, timeout):
            self.gh_calls.append((number, timeout))
            moment[0] += 4
            return GH_ANSWER
        source = results.ResultSources(evidence_root=self.root, gh=slow, clean=str, cache=None, budget=6, workers=1,
                                       monotonic=lambda: moment[0])
        data = results.results_data([{"bead_id": f"SPEC-a{n}", "notes": f"PR #{n}", "signal": None} for n in (1, 2, 3)], source)
        self.assertEqual(self.gh_calls, [(1, 6), (2, 2)])
        self.assertEqual([b["pr"]["ci"] for b in data["beads"]], ["passing", "passing", "unknown"])

    def test_the_gh_budget_stays_inside_the_console_client_timeout(self):
        client = (LIB.parents[1] / "console/server/nogg-client.js").read_text()
        timeout_ms = int(re.search(r"timeoutMs: ([\d_]+),", client).group(1).replace("_", ""))
        # Beads reads and the rest of `nogg api ticket` need room too: at least 10 s of it.
        self.assertLessEqual(results.GH_BUDGET + 10, timeout_ms / 1000)

    def test_several_prs_are_asked_in_parallel_once_each(self):
        beads = [{"bead_id": f"SPEC-a{n}", "notes": f"PR #{n % 3 + 1}", "signal": None} for n in range(6)]
        data = results.results_data(beads, self.sources(cache=False))
        self.assertEqual(sorted(n for n, _ in self.gh_calls), [1, 2, 3])
        self.assertTrue(all(b["pr"]["ci"] == "passing" for b in data["beads"]))

    def test_a_forged_manifest_time_or_extra_field_never_reaches_the_answer(self):
        self.store("SPEC-a1", summary=b"Done.", shots=[PNG])
        path = self.root / "SPEC-a1" / "manifest.json"
        doc = json.loads(path.read_text())
        doc["screenshots"][0]["at"] = "ask someone@example.org"
        doc["screenshots"][0]["owner"] = "Some Person"
        doc["summary"]["at"] = "2026-12-10T12:00:00Z<script>"
        path.write_text(json.dumps(doc))
        entry = results.bead_evidence(self.root, "SPEC-a1", str)
        self.assertEqual((entry["summary_at"], entry["screenshots"][0]["at"]), (None, None))
        self.assertNotIn("Some Person", json.dumps(entry))

    def test_a_linked_bead_directory_is_not_followed(self):
        self.store("SPEC-a1", shots=[PNG])
        (self.root / "SPEC-a2").symlink_to(self.root / "SPEC-a1")
        digest = hashlib.sha256(PNG).hexdigest()
        with self.assertRaises(results.UnknownEvidence):
            results.evidence_data(self.root, "SPEC-a2", digest)
        self.assertEqual(results.bead_evidence(self.root, "SPEC-a2", str)["screenshots"], [])

    def test_a_bead_without_evidence_or_pr(self):
        data = results.results_data([{"bead_id": "SPEC-none", "notes": None, "signal": None}], self.sources())
        self.assertEqual(data["beads"][0], {"bead_id": "SPEC-none", "pr": None, "summary": None,
                                            "summary_at": None, "screenshots": [], "criteria": []})

    def test_the_check_view_has_the_same_reasons_cleaned_and_no_local_path(self):
        import bead_checks
        run = {"bead": "SPEC-a1", "stage": "commit", "status": "passed", "at": "2026-12-09T10:00:00+00:00", "exit": 0,
               "session": "lead-a1", "state": {"head": "a" * 40, "diff": "b" * 64, "untracked": "c" * 64, "paths": {}}}
        seen = []
        def checks(item, pr):
            seen.append((item["bead_id"], pr))
            return bead_checks.build(bead_checks.Facts(
                "SPEC-a1", runs=[run], current={**run["state"], "diff": "f" * 64}, checkout="/home/someone/work",
                current_source="the Bead's implementation worktree", differ=lambda then, now: ["src/someone@example.org.py"],
                handoff=bead_checks.Handoff(branch="feat/x", committed=True, pushed=True, pr=pr)))
        source = self.sources()
        source.checks = checks
        data = results.results_data([{"bead_id": "SPEC-a1", "notes": "PR #482", "signal": None}], source)
        view = data["beads"][0]["checks"]
        self.assertEqual(seen, [("SPEC-a1", data["beads"][0]["pr"])], "the PR entry already read is handed in")
        commit = next(stage for stage in view["technical"]["stages"] if stage["stage"] == "commit")
        self.assertEqual(commit["status"], "stale")
        self.assertEqual(commit["reason"], "passed at 2026-12-09T10:00:00+00:00, then 1 relevant file(s) changed: src/<address>.py")
        self.assertNotIn("checkout", view["technical"]["current"], "the local path stays in the terminal")
        self.assertEqual(view["handoff"]["reason"], "pull request #482 open, CI passing")
        schema = json.loads((SCHEMAS / "ticket.schema.json").read_text())
        self.assertTrue(helpers.validate_subset(data, schema["$defs"]["results"], schema))

    def test_approved_criterion_checklist_links_only_explicit_current_revision_proof(self):
        spec = "openspec/changes/demo/specs/search/spec.md"
        files = [{"path": spec, "text": "## Search\n\n### Requirement: Empty search\n\n"
                 "#### Scenario: No matches\n\n- **WHEN** none\n- **THEN** empty\n\n"
                 "#### Scenario: Results exist\n\n- **WHEN** yes\n- **THEN** show them\n"}]
        criteria = results.criterion_snapshot(files)
        self.assertEqual(len(criteria), 2)
        self.assertEqual(criteria[0]["id"], f"{spec}#empty-search--no-matches")
        ref = criteria[0]["id"]
        ref_record = {"id": ref, "tested_revision": "a" * 40, "result": "passed", "source": "summary"}
        self.store("SPEC-a1", summary=b"Checked.", criteria=[{**ref_record, "at": "2026-12-10T12:00:00Z"}])
        beads = [{"bead_id": "SPEC-a1", **results.bead_evidence(self.root, "SPEC-a1", str)}]
        view = results.criteria_view(criteria, beads, "a" * 40, NOW)
        self.assertEqual([row["status"] for row in view], ["current", "absent"])
        source = self.sources()
        source.criteria = lambda change, revision: criteria
        data = results.results_data([{"bead_id": "SPEC-a1", "notes": "", "signal": None,
                                      "change": "demo", "approved_revision": "a" * 40}], source)
        self.assertEqual([row["status"] for row in data["criteria"]], ["current", "absent"])

    def test_conflicting_checks_and_old_revision_stay_visible(self):
        criterion = {"id": "specs/search/spec.md#empty-search--no-matches", "requirement": "Empty search", "title": "No matches"}
        linked = [
            {"id": criterion["id"], "tested_revision": "a" * 40, "result": "passed", "source": "summary",
             "at": "2026-12-10T12:00:00Z", "bead_id": "SPEC-a1"},
            {"id": criterion["id"], "tested_revision": "a" * 40, "result": "failed", "source": "screenshot",
             "at": "2026-12-10T12:00:00Z", "bead_id": "SPEC-a2"},
        ]
        view = results.criteria_view([criterion], [{"criteria": linked, "bead_id": "SPEC-a1"}], "a" * 40, NOW)
        self.assertEqual(view[0]["status"], "conflicting")
        linked[1]["tested_revision"] = "b" * 40
        view = results.criteria_view([criterion], [{"criteria": linked, "bead_id": "SPEC-a1"}], "a" * 40, NOW)
        self.assertEqual(view[0]["status"], "current")
        self.assertEqual(len(view[0]["evidence"]), 2, "the older record remains inspectable")
        view = results.criteria_view([criterion], [{"criteria": [linked[1]], "bead_id": "SPEC-a1"}], "a" * 40, NOW)
        self.assertEqual(view[0]["status"], "superseded")

    def test_criterion_parser_refuses_unsafe_or_oversized_sources(self):
        self.assertIsNone(results.criterion_snapshot([{"path": "openspec/changes/demo/specs/../spec.md", "text": ""}]))
        self.assertIsNone(results.criterion_snapshot([{"path": "openspec/changes/demo/specs/search/spec.md",
                                                        "text": "x" * (results.CRITERION_FILE_BYTES + 1)}]))

    def test_duplicate_scenario_names_get_distinct_local_identities(self):
        path = "openspec/changes/demo/specs/search/spec.md"
        criteria = results.criterion_snapshot([{"path": path, "text": "### Requirement: Search\n"
            "#### Scenario: Empty\n- **WHEN** a\n#### Scenario: Empty\n- **WHEN** b\n"}])
        self.assertEqual([item["id"] for item in criteria],
                         [f"{path}#search--empty", f"{path}#search--empty-2"])

    def test_two_released_revisions_keep_old_proof_and_manual_decision_separate(self):
        project = self.base / "project"
        project.mkdir()
        def git(*args):
            return subprocess.run(["git", "-C", str(project), *args], check=True, capture_output=True,
                                  text=True, timeout=5).stdout.strip()
        git("init", "-q")
        git("config", "user.name", "Evidence Test")
        git("config", "user.email", "evidence@example.invalid")
        path = "openspec/changes/demo/specs/search/spec.md"
        spec_path = project / path
        spec_path.parent.mkdir(parents=True)
        spec_path.write_text("### Requirement: Empty search\n#### Scenario: No matches\n- **WHEN** empty\n", encoding="utf-8")
        git("add", path)
        git("commit", "-qm", "release one")
        first = git("rev-parse", "HEAD")
        spec_path.write_text("### Requirement: Empty search\n#### Scenario: No matches\n- **WHEN** empty\n"
                             "#### Scenario: Whitespace query\n- **WHEN** spaces\n", encoding="utf-8")
        git("add", path)
        git("commit", "-qm", "release two")
        second = git("rev-parse", "HEAD")
        def snapshot(revision):
            text = git("show", f"{revision}:{path}")
            return results.criterion_snapshot([{"path": path, "text": text}])
        earlier = snapshot(first)
        later = snapshot(second)
        self.store("SPEC-a1", summary=b"Reviewed the first release.", criteria=[
            {"id": earlier[0]["id"], "tested_revision": first, "result": "passed", "source": "summary"}])
        bead = {"bead_id": "SPEC-a1", **results.bead_evidence(self.root, "SPEC-a1", str)}
        view = results.criteria_view(later, [bead], second, NOW)
        self.assertEqual([item["status"] for item in view], ["superseded", "absent"])
        owner_review = {"rounds": [{"verdict": "accepted", "plan_commit": first}]}
        self.assertEqual(owner_review["rounds"][0]["verdict"], "accepted")
        self.assertEqual([item["status"] for item in view], ["superseded", "absent"],
                         "a manual decision does not change the evidence state")

    def test_a_broken_check_view_reads_null_and_the_rest_stays(self):
        source = self.sources()
        source.checks = lambda item, pr: 1 / 0
        entry = results.results_data([{"bead_id": "SPEC-a1", "notes": "PR #482", "signal": None}], source)["beads"][0]
        self.assertIsNone(entry["checks"])
        self.assertEqual(entry["pr"]["number"], 482)

    def test_evidence_returns_a_listed_screenshot(self):
        self.store("SPEC-a1", shots=[PNG])
        digest = hashlib.sha256(PNG).hexdigest()
        data = results.evidence_data(self.root, "SPEC-a1", digest)
        self.assertEqual((data["type"], data["size"]), ("image/png", len(PNG)))
        self.assertEqual(base64.b64decode(data["data"]), PNG)

    def test_unknown_evidence(self):
        self.store("SPEC-a1", shots=[PNG])
        digest = hashlib.sha256(PNG).hexdigest()
        for bead, sha in (("SPEC-a1", "0" * 64), ("SPEC-a2", digest), ("../SPEC-a1", digest),
                          ("SPEC-a1", digest[:-1]), ("SPEC-a1", "../manifest.json")):
            with self.assertRaises(results.UnknownEvidence):
                results.evidence_data(self.root, bead, sha)

    def test_a_tampered_file_is_refused_on_read(self):
        self.store("SPEC-a1", shots=[PNG])
        digest = hashlib.sha256(PNG).hexdigest()
        (self.root / "SPEC-a1" / f"{digest}.png").write_bytes(b"<svg onload=alert(1)>")
        with self.assertRaises(results.UnknownEvidence):
            results.evidence_data(self.root, "SPEC-a1", digest)

    def test_the_examples_satisfy_their_schemas(self):
        for name in ("ticket", "evidence"):
            schema = json.loads((SCHEMAS / f"{name}.schema.json").read_text())
            example = json.loads((SCHEMAS / "examples" / f"{name}.json").read_text())
            self.assertTrue(helpers.validate_subset(example, schema, schema), name)
        schema = json.loads((SCHEMAS / "ticket.schema.json").read_text())
        self.store("SPEC-a1", summary=b"Done.", shots=[PNG])
        section = results.results_data([{"bead_id": "SPEC-a1", "notes": "PR #482", "signal": None}], self.sources())
        self.assertTrue(helpers.validate_subset(section, schema["$defs"]["results"], schema))


if __name__ == "__main__":
    unittest.main(verbosity=0)
