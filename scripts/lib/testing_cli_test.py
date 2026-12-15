"""Small tests for the `run-quiet` and `test` command module (TASK-AIT-003): the
configuration is read through the host on every call and never copied at import,
a nightly firing decides from the host facts it is given, and `nogg` tolerates a
missing module."""
import argparse
import contextlib
import io
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import testing_cli
import testing_nightly
import testing_runs
import testing_slots
import testing_stages


class ConfigReadPerCallTest(unittest.TestCase):
    def test_the_config_is_read_on_every_call(self):
        box, calls = {"cfg": {"beads_command": "bd-one"}}, []

        def run(*argv, **_kw):
            calls.append(argv)
            return SimpleNamespace(returncode=0, stdout='[{"id": "SPEC-a", "labels": ["discovery"]}]')
        host = SimpleNamespace(config=lambda: box["cfg"], run=run, issue_id=lambda r: r["id"])
        self.assertEqual(testing_cli.test_bead_labels(host, "SPEC-a"), {"discovery"})
        box["cfg"] = {"beads_command": "bd-two"}
        testing_cli.test_bead_labels(host, "SPEC-a")
        self.assertEqual([call[0] for call in calls], ["bd-one", "bd-two"])

    def test_the_module_holds_no_configuration(self):
        for name in ("CFG", "ROOT", "TEST_STATE", "config"):
            self.assertFalse(hasattr(testing_cli, name), name)


class BeadExtrasTest(unittest.TestCase):
    def test_the_test_line_count_and_the_integrity_labels(self):
        """The `bead` stage's advice keeps its wording, and the integrity rule reads Bead
        labels through the host (a regression of the move: the reader lost its host)."""
        import testing_report
        with tempfile.TemporaryDirectory() as tmp:
            script = Path(tmp) / "check-test-integrity"
            script.write_text("#!/bin/sh\nexit 0\n")
            script.chmod(0o755)
            log = "a" * 40 + "\x1ftest: drop [SPEC-a]\x1fthe module is gone\n\x1e"
            answers = {"merge-base": "abc\n", "diff": "0\t7\tscripts/x.test.sh\n", "log": log}
            labels = []
            host = SimpleNamespace(
                root=Path(tmp), scripts_dir=Path(tmp), testing_report_module=lambda: testing_report,
                task_sizing=lambda: ({"bead_test_lines": (1, 1500)},),
                test_git=lambda *args: answers[args[0]], config=lambda: {"beads_command": "bd"},
                issue_id=lambda r: r["id"],
                run=lambda *argv, **_kw: (labels.append(argv[1:3]), SimpleNamespace(
                    returncode=0, stdout='[{"id": "SPEC-a", "labels": []}]'))[1])
            settings = {"integrity": "report", "ci": {"branch": "develop"}}
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = testing_cli.test_bead_extras(host, settings, None, "SPEC-a")
        self.assertEqual(code, 0)
        self.assertIn("test lines: 7 (task_sizing.bead_test_lines 1-1500)", out.getvalue())
        self.assertEqual(labels, [("show", "SPEC-a")])


class RegisterTest(unittest.TestCase):
    def test_the_family_registers_in_order(self):
        sub = argparse.ArgumentParser().add_subparsers(dest="command")
        self.assertEqual(tuple(testing_cli.register(sub)), testing_cli.COMMANDS)
        self.assertEqual(tuple(sub.choices), testing_cli.COMMANDS)

    def test_dispatch_ignores_another_command(self):
        self.assertFalse(testing_cli.dispatch(argparse.Namespace(command="doctor"), None, {}))


def git(*args, cwd):
    subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True,
                   env={**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
                        "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid"})


class NightlyHostFactsTest(unittest.TestCase):
    """A firing up to the deferral gate, on a temporary repository with a local origin."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        root = Path(self.dir.name)
        self.main, origin, self.state = root / "main", root / "origin.git", root / "state"
        git("init", "-q", "--bare", "-b", "develop", str(origin), cwd=root)
        git("init", "-q", "-b", "develop", str(self.main), cwd=root)
        git("commit", "-q", "--allow-empty", "-m", "init", cwd=self.main)
        git("remote", "add", "origin", str(origin), cwd=self.main)
        git("push", "-q", "origin", "develop", cwd=self.main)
        self.env = {key: os.environ.get(key) for key in ("NOGG_TEST_SLOT_ROOT",)}
        os.environ["NOGG_TEST_SLOT_ROOT"] = str(root / "slots")
        settings = testing_stages.parse_testing({"nightly": {"enabled": True}})[0]
        ci = SimpleNamespace(current=lambda *a, **k: ({"result": "absent"}, None))
        self.host = SimpleNamespace(
            testing_modules=lambda: (testing_stages, testing_runs, testing_slots),
            testing_nightly_module=lambda: testing_nightly, testing_settings=lambda: settings,
            supervised_caller=lambda _what: None, test_state=self.state, orchestrator_home=self.main,
            data_dir=lambda path: (path.mkdir(parents=True, exist_ok=True), path)[1],
            test_ci_inputs=lambda: (ci, settings["ci"], False, None, 0.0), test_ci_cache=lambda: None,
            test_ci_store=lambda _entry: None, test_nightly_record=lambda: None)

    def tearDown(self):
        for key, value in self.env.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        self.dir.cleanup()

    def fire(self, facts):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            testing_cli.test_nightly(self.host, facts=facts)
        return out.getvalue()

    def test_a_busy_host_defers_the_firing(self):
        out = self.fire(lambda: (64.0, 4, 1))
        self.assertIn("skipped: deferred:", out)
        record = testing_runs.read_records(self.state)[-1]
        self.assertEqual((record["status"], record["trigger"]), ("skipped", "nightly"))
        self.assertTrue(record["reason"].startswith("deferred:"), record["reason"])

    def test_the_host_facts_default_to_this_host(self):
        load, cores, hour = testing_cli.test_nightly_host()
        self.assertGreaterEqual(load, 0.0)
        self.assertGreaterEqual(cores, 1)
        self.assertIn(hour, range(24))


class MissingModuleTest(unittest.TestCase):
    def test_nogg_runs_without_the_module(self):
        """A copy of nogg whose scripts/lib lacks testing_cli.py lists every other command."""
        source = Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as tmp:
            bare = Path(tmp) / "scripts"
            (bare / "lib").mkdir(parents=True)
            (bare / "nogg").write_bytes((source / "nogg").read_bytes())
            (bare / "lib" / "ceremony_cli.py").write_bytes((source / "lib" / "ceremony_cli.py").read_bytes())
            result = subprocess.run([sys.executable, str(bare / "nogg"), "--help"], capture_output=True,
                                    text=True, env={**os.environ, "NOGGING_ROOT": tmp})
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("task-sizing", result.stdout)
            self.assertNotIn("run-quiet", result.stdout)
            self.assertFalse((bare / "lib" / "__pycache__").exists())


if __name__ == "__main__":
    unittest.main()
