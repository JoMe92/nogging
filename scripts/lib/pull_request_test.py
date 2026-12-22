"""Tests for scripts/lib/pull_request.py, the pull request reference grammar, entry, lookup and
cache that kept commands share (t3-remove-console Decision 1). Small: `gh` is a recorded answer,
the clock is injected, the cache is a temporary directory."""
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import pull_request as pr  # noqa: E402

NOW = datetime(2026, 12, 10, 12, tzinfo=timezone.utc)
GH_ANSWER = {"url": "https://github.com/example/project/pull/482", "state": "OPEN", "isDraft": False,
             "statusCheckRollup": [{"__typename": "CheckRun", "status": "COMPLETED", "conclusion": "SUCCESS"},
                                   {"__typename": "StatusContext", "state": "SUCCESS"}]}


class Clock:
    def __init__(self):
        self.now = NOW

    def __call__(self):
        return self.now


class PullRequestTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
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

    def test_the_pr_number_from_a_signal_and_from_notes(self):
        done = {"event": "done", "excerpt": "PR #482 open"}
        self.assertEqual(pr.pr_number(done, "PR #100 earlier"), 482)
        self.assertEqual(pr.pr_number({"event": "blocked", "excerpt": "PR #9"}, "first PR #100, then PR #101"), 101)
        self.assertEqual(pr.pr_number(None, "no number here, nor PR #abc"), None)
        self.assertEqual(pr.PR_REF.findall("PR #602 open (supersedes #600), PR #12345678"), ["602"])

    def test_the_pr_and_ci_state_are_shown(self):
        entry = pr.fetch_pr(482, self.gh, None, 10)
        self.assertEqual(entry, {"number": 482, "url": "https://github.com/example/project/pull/482",
                                 "state": "open", "ci": "passing"})
        self.assertLessEqual(self.gh_calls[0][1], pr.GH_TIMEOUT)

    def test_ci_states(self):
        run = lambda **kw: {"__typename": "CheckRun", **kw}
        cases = [([], "none"), (None, "unknown"),
                 ([run(status="COMPLETED", conclusion="FAILURE")], "failing"),
                 ([run(status="IN_PROGRESS", conclusion="")], "pending"),
                 ([{"state": "PENDING"}, run(status="COMPLETED", conclusion="SUCCESS")], "pending"),
                 ([run(status="COMPLETED", conclusion="SKIPPED"), {"state": "SUCCESS"}], "passing"),
                 ([{"state": "ERROR"}], "failing")]
        for rollup, expected in cases:
            self.assertEqual(pr.ci_state(rollup), expected, rollup)
        self.assertEqual(pr.pr_state({"state": "OPEN", "isDraft": True}), "draft")
        self.assertEqual(pr.pr_state({"state": "MERGED"}), "merged")

    def test_no_gh_still_shows_the_pr_number(self):
        self.gh_answer = FileNotFoundError("gh")
        self.assertEqual(pr.fetch_pr(482, self.gh, None, 10), {"number": 482, "url": None, "state": "unknown", "ci": "unknown"})

    def test_a_non_https_url_is_dropped(self):
        for url in ("http://github.com/x/pull/1", "javascript:alert(1)", "https://", "https://a b/c",
                    "https://user:pw@host/x", 'https://host/"onmouseover=x', None, 5):
            self.gh_answer = {**GH_ANSWER, "url": url}
            self.assertIsNone(pr.fetch_pr(1, self.gh, None, 10)["url"], url)

    def test_a_pr_link_is_pinned_to_its_host_and_number(self):
        good = "https://github.com/example/project/pull/482"
        self.assertEqual(pr.safe_url(good, 482), good)
        for url in ("https://github.com/example/project/pull/483", "https://evil.example/example/project/pull/482",
                    "https://github.com.evil.example/o/r/pull/482", "https://github.com:444/o/r/pull/482",
                    "https://github.com/o/r/pull/482?x=1", "https://github.com/o/r/issues/482", "https://github.com/login"):
            self.assertIsNone(pr.safe_url(url, 482), url)
        self.assertEqual(pr.pr_host("git.corp.example"), "git.corp.example")
        for configured in (None, "", "not a host", "https://git.corp.example", "a/b"):
            self.assertEqual(pr.pr_host(configured), "github.com", configured)
        enterprise = "https://git.corp.example/o/r/pull/7"
        self.assertEqual(pr.safe_url(enterprise, 7, "git.corp.example"), enterprise)
        self.assertIsNone(pr.safe_url(enterprise, 7))

    def test_the_cache_is_used_only_in_private_directories(self):
        folder = self.base / "cache-root" / "console-pr" / "key"
        folder.parent.mkdir(parents=True, mode=0o755)
        pr.fetch_pr(1, self.gh, pr.PrCache(folder, now=self.clock), 10)
        self.assertEqual([oct(p.stat().st_mode & 0o777) for p in (folder.parent, folder)], ["0o700", "0o700"])
        # A cache directory that is a link is not used: gh is asked every time, nothing is written there.
        other = self.base / "other"
        other.mkdir(mode=0o700)
        linked = self.base / "linked-root" / "console-pr"
        linked.mkdir(parents=True, mode=0o700)
        (linked / "key").symlink_to(other)
        cache = pr.PrCache(linked / "key", now=self.clock)
        pr.fetch_pr(1, self.gh, cache, 10)
        pr.fetch_pr(1, self.gh, cache, 10)
        self.assertEqual(len(self.gh_calls), 3)
        self.assertEqual(list(other.iterdir()), [])

    def test_the_cache_lasts_120_seconds_and_keeps_a_failure(self):
        cache = lambda: pr.PrCache(self.base / "c" / "pr" / "key", now=self.clock)
        pr.fetch_pr(482, self.gh, cache(), 10)
        self.clock.now = NOW + timedelta(seconds=119)
        pr.fetch_pr(482, self.gh, cache(), 10)
        self.assertEqual(len(self.gh_calls), 1)
        self.clock.now = NOW + timedelta(seconds=121)
        self.assertEqual(pr.fetch_pr(482, self.gh, cache(), 10)["ci"], "passing")
        self.assertEqual(len(self.gh_calls), 2)
        self.gh_answer = TimeoutError("slow")
        self.assertEqual(pr.fetch_pr(7, self.gh, cache(), 10)["ci"], "unknown")
        self.clock.now += timedelta(seconds=60)
        pr.fetch_pr(7, self.gh, cache(), 10)
        self.assertEqual(len(self.gh_calls), 3)

    def test_one_deadline_bounds_every_gh_call(self):
        moment = [0.0]
        def slow(number, timeout):
            self.gh_calls.append((number, timeout))
            moment[0] += 4
            return GH_ANSWER
        found = pr.fetch_prs([1, 2, 3, 2], slow, None, budget=6, workers=1, monotonic=lambda: moment[0])
        self.assertEqual(self.gh_calls, [(1, 6), (2, 2)])
        self.assertEqual([found[n]["ci"] for n in (1, 2, 3)], ["passing", "passing", "unknown"])

    def test_the_cache_folder_is_keyed_by_the_checkout(self):
        with patch.dict(os.environ, XDG_CACHE_HOME=str(self.base)):
            first = pr.cache_for(self.base / "one", self.clock)
            second = pr.cache_for(self.base / "two", self.clock, "git.corp.example")
        self.assertEqual(first.folder.parent, self.base / "nogging/console-pr")
        self.assertNotEqual(first.folder, second.folder)
        self.assertEqual(second.host, "git.corp.example")
        self.assertFalse(first.folder.exists())

    def test_gh_pr_view_is_noninteractive_and_fails_without_gh(self):
        with self.assertRaises(RuntimeError):
            pr.gh_pr_view(self.base, 1, 5, on_path=lambda name: False)
        with patch.object(subprocess, "run") as run:
            run.return_value = subprocess.CompletedProcess([], 0, '{"state":"OPEN"}')
            self.assertEqual(pr.gh_pr_view(self.base, 23, 7, on_path=lambda name: True), {"state": "OPEN"})
            args, kwargs = run.call_args
            self.assertEqual(args[0][:4], ["gh", "pr", "view", "23"])
            self.assertEqual((kwargs["cwd"], kwargs["timeout"], kwargs["stdin"]), (self.base, 7, subprocess.DEVNULL))
            self.assertEqual(kwargs["env"]["GH_PROMPT_DISABLED"], "1")
            run.return_value = subprocess.CompletedProcess([], 1, "")
            with self.assertRaises(RuntimeError):
                pr.gh_pr_view(self.base, 23, 7, on_path=lambda name: True)


if __name__ == "__main__":
    unittest.main()
