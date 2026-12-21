"""Small tests for the Planner set-up module (architecture-improvement-verb-groups TASK-AVG-005):
the two login probes, run against stub executables in a temporary directory. A Codex login file
counts only as a private regular file of the caller; `logged_in` needs `Logged in using ChatGPT`
and exit status zero; the Claude probe keeps four named facts. The planner_seconds bounds and a
missing module naming itself are pinned too."""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import console_planner_cli as cli


def stub(directory, name, body):
    path = Path(directory) / name
    path.write_text("#!/bin/sh\n" + body + "\n")
    path.chmod(0o755)
    return str(path)


class CodexAuthFacts(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.home = Path(self.tmp) / "codex-home"
        self.home.mkdir()
        self.env = mock.patch.dict(os.environ, {"CODEX_HOME": str(self.home)})
        self.env.start()
        self.codex = stub(self.tmp, "codex", 'echo "Logged in using ChatGPT (alice@example.com)"')

    def tearDown(self):
        self.env.stop()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def auth(self, mode):
        path = self.home / "auth.json"
        path.write_text('{"tokens": "secret"}')
        path.chmod(mode)
        return str(path)

    def test_mode_0600_is_returned(self):
        path = self.auth(0o600)
        facts = cli.codex_auth_facts(self.codex)
        self.assertEqual(facts, {"logged_in": True, "account": "chatgpt", "auth_file": path})

    def test_group_or_world_readable_is_refused(self):
        for mode in (0o644, 0o620, 0o640, 0o604):
            with self.subTest(mode=oct(mode)):
                self.auth(mode)
                self.assertIsNone(cli.codex_auth_facts(self.codex)["auth_file"])

    def test_symlink_is_refused(self):
        target = Path(self.tmp) / "elsewhere.json"
        target.write_text("{}")
        target.chmod(0o600)
        (self.home / "auth.json").symlink_to(target)
        self.assertIsNone(cli.codex_auth_facts(self.codex)["auth_file"])

    def test_missing_file(self):
        self.assertIsNone(cli.codex_auth_facts(self.codex)["auth_file"])

    def test_no_account_data_leaves(self):
        self.auth(0o600)
        facts = cli.codex_auth_facts(self.codex)
        self.assertNotIn("alice", repr(facts))

    def test_logged_out(self):
        codex = stub(self.tmp, "codex-out", 'echo "Not logged in"; exit 1')
        self.assertEqual(cli.codex_auth_facts(codex), {"logged_in": False, "account": None})

    def test_api_key_login_is_not_chatgpt(self):
        codex = stub(self.tmp, "codex-key", 'echo "Logged in using an API key"')
        facts = cli.codex_auth_facts(codex)
        self.assertFalse(facts["logged_in"])
        self.assertIsNone(facts["account"])

    def test_chatgpt_line_with_failure_status_is_logged_out(self):
        codex = stub(self.tmp, "codex-fail", 'echo "Logged in using ChatGPT"; exit 2')
        self.assertEqual(cli.codex_auth_facts(codex), {"logged_in": False, "account": None})

    def test_unrunnable(self):
        self.assertEqual(cli.codex_auth_facts(os.path.join(self.tmp, "absent")),
                         {"logged_in": False, "account": None})


class ClaudeAuthFacts(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def probe(self, body):
        return cli.claude_auth_facts(stub(self.tmp, "claude", body))

    def test_keeps_four_facts(self):
        facts = self.probe("""cat <<'J'
{"loggedIn": true, "authMethod": "claude.ai", "apiProvider": "firstParty",
 "email": "alice@example.com", "orgName": "Acme", "projectsDirectory": "/home/a/.claude/projects"}
J""")
        self.assertEqual(facts, {"logged_in": True, "method": "claude.ai", "provider": "firstParty",
                                 "projects_dir": "/home/a/.claude/projects"})

    def test_relative_projects_directory_is_dropped(self):
        facts = self.probe("""echo '{"loggedIn": false, "projectsDirectory": "rel/projects"}'""")
        self.assertEqual(facts, {"logged_in": False, "method": None, "provider": None, "projects_dir": None})

    def test_not_an_object(self):
        self.assertEqual(self.probe("echo '[1, 2]'"), {})
        self.assertEqual(self.probe("echo 'not json'"), {})

    def test_failure_status_reads_as_signed_out(self):
        self.assertEqual(self.probe("""echo '{"loggedIn": true}'; exit 1"""),
                         {"logged_in": False, "method": None, "provider": None, "projects_dir": None})

    def test_timeout(self):
        with mock.patch.object(cli.subprocess, "run", side_effect=subprocess.TimeoutExpired("claude", 10)):
            self.assertEqual(cli.claude_auth_facts("claude"), {})


class PlannerSeconds(unittest.TestCase):
    def test_bounds(self):
        self.assertEqual(cli.planner_seconds({"k": 30}, "k", 600), 30.0)
        for bad in (0, 3601, True, "30", 1.5, None):
            with self.subTest(value=bad):
                self.assertEqual(cli.planner_seconds({"k": bad}, "k", 600), 600.0)


class MissingModule(unittest.TestCase):
    def test_launcher_names_the_module(self):
        with tempfile.TemporaryDirectory() as tmp:
            scripts = Path(tmp) / "scripts"
            (scripts / "lib").mkdir(parents=True)
            (Path(tmp) / ".nogging").mkdir()
            (Path(tmp) / ".nogging/config.json").write_text("{}\n")
            shutil.copy(HERE.parent / "nogg", scripts / "nogg")
            probe = ("import sys; from importlib.machinery import SourceFileLoader as L; "
                     "m = L('n', sys.argv[1]).load_module()\n"
                     "try: m.planner_pi_module()\n"
                     "except RuntimeError as e: print(e)")
            env = {**os.environ, "NOGGING_ROOT": tmp, "PYTHONDONTWRITEBYTECODE": "1"}
            done = subprocess.run([sys.executable, "-c", probe, str(scripts / "nogg")],
                                  capture_output=True, text=True, env=env, timeout=60)
        self.assertIn("scripts/lib/console_planner_cli.py is not installed", done.stdout, done.stderr)


class DelegateEqualsModule(unittest.TestCase):
    """TASK-AVG-006: each planner verb gives the same refusal through scripts/nogg's delegate as
    through the module, and a missing module fails `nogg planner` naming itself."""
    @classmethod
    def setUpClass(cls):
        from importlib.machinery import SourceFileLoader
        cls.nogg = SourceFileLoader("nogg_planner_delegate", str(HERE.parent / "nogg")).load_module()

    def args(self, verb, **extra):
        import argparse
        base = dict(verb=verb, grant=None, preview=False, path=None, start=1, count=50, change=None,
                    commit=None, search=None)
        base.update(extra)
        return argparse.Namespace(**base)

    def run_both(self, args, stdin=b""):
        import io
        outs = []
        for call in (lambda: self.nogg.console_planner_command(args),
                     lambda: cli.console_planner_command(self.nogg.WORKTREE_HOST, args)):
            out = io.StringIO()
            fake_in = mock.Mock(); fake_in.buffer = io.BytesIO(stdin); fake_in.fileno = lambda: 0
            with mock.patch.object(sys, "stdout", out), mock.patch.object(sys, "stdin", fake_in), \
                 mock.patch.object(self.nogg, "console_caller_facts", return_value=(None, None, False)), \
                 mock.patch.object(self.nogg, "session_records", return_value=[]):
                code = call()
            text = out.getvalue()
            outs.append((code, re.sub(r'"(generated_at|now)": "[^"]*"', '"T"', text)))
        return outs

    def test_web_search_without_grant_is_refused_alike(self):
        first, second = self.run_both(self.args("web-search"))
        self.assertEqual(first, second)
        self.assertEqual(first[0], 1)
        self.assertIn("not_allowed", first[1])

    def test_source_bad_change_is_refused_alike(self):
        first, second = self.run_both(self.args("source", change="Bad Name!"))
        self.assertEqual(first, second)
        self.assertEqual(first[0], 1)
        self.assertIn("bad_path", first[1])

    def test_missing_module_names_itself_for_planner(self):
        with mock.patch.object(self.nogg, "_lib_import", side_effect=ModuleNotFoundError(name="console_planner_cli")):
            with self.assertRaises(RuntimeError) as caught:
                self.nogg.console_planner_command(self.args("capabilities"))
        self.assertIn("scripts/lib/console_planner_cli.py is not installed", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
