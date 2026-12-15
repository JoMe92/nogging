#!/usr/bin/env python3
"""Small tests for the shared work one `nogg` call does once (architecture-improvements-3 Decision 3):
the session records of a directory, the secret environment values and the canonical repository state
are reused while their sources are unchanged, including changes the call makes itself."""
from __future__ import annotations

import importlib.machinery
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent


def load_nogg():
    loader = importlib.machinery.SourceFileLoader("nogg_call_cache", str(HERE.parent / "nogg"))
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
    sys.modules[loader.name] = module
    loader.exec_module(module)
    return module


NOGG = load_nogg()


def record(name, **extra):
    return {"name": name, "bead_id": "SPEC-x", "role": "lead", "state": "running", **extra}


class SessionRecordTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="nogg-records-")
        self.addCleanup(self.temp.cleanup)
        self.dir = Path(self.temp.name)
        (self.dir / "a.json").write_text(json.dumps(record("a")))
        (self.dir / "a.settings.json").write_text(json.dumps({"permissions": {}}))
        self.age(self.dir / "a.json")

    @staticmethod
    def age(path):
        """Settle a record outside the racy window, as a record written earlier would be."""
        os.utime(path, (1_700_000_000, 1_700_000_000))

    def names(self):
        return [(p.name, rec["state"]) for p, rec in NOGG.session_records(self.dir)]

    def test_records_are_read_once_while_unchanged(self):
        self.names()
        with mock.patch.object(NOGG.Path, "read_text", side_effect=AssertionError("read again")):
            self.assertEqual(self.names(), [("a.json", "running")])

    def test_a_record_written_during_the_call_is_seen(self):
        path, rec = NOGG.session_records(self.dir)[0]
        rec["state"] = "stopped"
        NOGG.write_session(path, rec)
        self.assertEqual(self.names(), [("a.json", "stopped")])

    def test_a_same_size_rewrite_inside_the_clock_step_is_seen(self):
        path = self.dir / "c.json"
        path.write_text(json.dumps(record("c", state="running")))
        self.assertIn(("c.json", "running"), self.names())
        info = path.stat()
        path.write_text(json.dumps(record("c", state="stopped")))
        os.utime(path, ns=(info.st_atime_ns, info.st_mtime_ns))
        self.assertIn(("c.json", "stopped"), self.names())

    def test_a_created_and_a_removed_record_are_seen(self):
        self.names()
        (self.dir / "b.json").write_text(json.dumps(record("b")))
        self.assertEqual(self.names(), [("a.json", "running"), ("b.json", "running")])
        (self.dir / "a.json").unlink()
        self.assertEqual(self.names(), [("b.json", "running")])

    def test_a_caller_changing_its_copy_does_not_change_the_next_read(self):
        NOGG.session_records(self.dir)[0][1]["state"] = "changed in memory"
        self.assertEqual(self.names(), [("a.json", "running")])


class SecretValueTests(unittest.TestCase):
    def test_the_list_is_rebuilt_after_an_environment_change(self):
        with mock.patch.dict(os.environ, {"NOGG_TEST_TOKEN": "first-secret-value"}):
            self.assertEqual(NOGG.redact("x first-secret-value"), "x ***REDACTED***")
            os.environ["NOGG_OTHER_SECRET"] = "added-later-value"
            self.assertEqual(NOGG.redact("added-later-value"), "***REDACTED***")
            os.environ["NOGG_TEST_TOKEN"] = "changed-secret-value"
            self.assertEqual(NOGG.redact("changed-secret-value first-secret-value"),
                             "***REDACTED*** first-secret-value")

    def test_a_plain_mapping_environment_is_still_read(self):
        with mock.patch.object(NOGG.os, "environ", {"NOGG_TEST_TOKEN": "mapping-secret-value"}):
            self.assertEqual(NOGG.redact("mapping-secret-value"), "***REDACTED***")

    def test_an_unchanged_environment_is_not_scanned_again(self):
        with mock.patch.dict(os.environ, {"NOGG_TEST_TOKEN": "steady-secret-value"}):
            NOGG.secret_values()
            with mock.patch.object(NOGG, "non_secret_name", side_effect=AssertionError("scanned")):
                self.assertIn("steady-secret-value", NOGG.secret_values())


class CanonicalStateTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="nogg-canonical-")
        self.addCleanup(self.temp.cleanup)
        self.repo = Path(self.temp.name) / "main"
        git = ["git", "-c", "user.name=T", "-c", "user.email=t@example.org"]
        subprocess.run(["git", "init", "-q", str(self.repo)], check=True)
        subprocess.run([*git, "-C", str(self.repo), "commit", "-q", "--allow-empty", "-m", "seed"], check=True)

    def test_resolved_once_and_again_after_a_worktree_is_added(self):
        first = NOGG.canonical_repository_state(self.repo)
        with mock.patch.object(NOGG.subprocess, "run", side_effect=AssertionError("git ran again")):
            self.assertEqual(NOGG.canonical_repository_state(self.repo), first)
        extra = Path(self.temp.name) / "extra"
        subprocess.run(["git", "-C", str(self.repo), "worktree", "add", "-q", "--detach", str(extra)], check=True)
        again = NOGG.canonical_repository_state(self.repo)
        self.assertIn(str(extra.resolve()), again["checkout_roots"])
        again["checkout_roots"].clear()
        self.assertTrue(NOGG.canonical_repository_state(self.repo)["checkout_roots"])


if __name__ == "__main__":
    unittest.main()
