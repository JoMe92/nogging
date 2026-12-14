"""CLI routing for the retired dashboard, without starting host services."""
import contextlib
import importlib.machinery
import importlib.util
import io
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock


def load_nogg():
    script = Path(__file__).resolve().parents[1] / "nogg"
    loader = importlib.machinery.SourceFileLoader("dashboard_retired_cli", str(script))
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
    sys.modules[loader.name] = module
    loader.exec_module(module)
    return module


class RetiredDashboardCliTests(unittest.TestCase):
    def setUp(self):
        self.app = load_nogg()
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.paths = self.app.dashboard_retired_module().Paths(root / "state", root / "units", "repo")
        self.paths.state.mkdir()
        self.paths.state.chmod(0o700)
        self.paths.unit_dir.mkdir()
        self.module = self.app.dashboard_retired_module()
        self.operator = {"refusal": None, "session": None, "session_error": None}
        self.host = SimpleNamespace(has_systemctl=lambda: False,
                                    systemctl=lambda *_: self.fail("systemctl must not run"))

    def tearDown(self):
        self.tmp.cleanup()

    def run_command(self, args, *, caller=None):
        out = io.StringIO()
        with mock.patch.object(self.app, "dashboard_retired_module", return_value=self.module), \
             mock.patch.object(self.app, "dashboard_retired_paths", return_value=self.paths), \
             mock.patch.object(self.app, "dashboard_caller", return_value=caller or self.operator), \
             mock.patch.object(self.module, "Host", return_value=self.host), \
             contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            try:
                result = self.app.dashboard_command(args)
            except SystemExit as exc:
                return exc.code, out.getvalue()
        return 0, out.getvalue()

    def args(self, command=None, action=None, **flags):
        values = {"dashboard_command": command, "service_action": action,
                  "bind": "127.0.0.1", "list_binds": False, "rotate_token": False}
        values.update(flags)
        return SimpleNamespace(**values)

    def test_foreground_pair_and_enable_point_to_console_without_writes(self):
        cases = (self.args(bind="100.101.102.103"), self.args("pair"), self.args("service", "enable"))
        for args in cases:
            code, output = self.run_command(args)
            self.assertEqual(code, 2)
            self.assertEqual(len(output.splitlines()), 1)
            for pointer in ("nogg console", "#/dashboard", "Dashboard page"):
                self.assertIn(pointer, output)
            self.assertEqual(list(self.paths.state.iterdir()), [])
            self.assertFalse(self.paths.control.exists())
            self.assertFalse(self.paths.secret.exists())

    def test_retired_flags_point_to_console_without_writes(self):
        for args in (self.args(list_binds=True), self.args(rotate_token=True)):
            code, output = self.run_command(args)
            self.assertEqual(code, 2)
            self.assertIn("#/dashboard", output)
            self.assertEqual(list(self.paths.state.iterdir()), [])

    def test_service_run_refuses_with_non_restart_code(self):
        code, output = self.run_command(self.args("service", "run"))
        self.assertEqual(code, 78)
        self.assertIn("retired", output)
        self.assertEqual(list(self.paths.state.iterdir()), [])

    def test_terminal_cleanup_deletes_secret_and_consent(self):
        self.paths.secret.write_text("secret")
        self.paths.consent.write_text("consent")
        code, output = self.run_command(self.args("service", "disable"))
        self.assertEqual(code, 0)
        self.assertIn("disabled", output)
        self.assertFalse(self.paths.secret.exists())
        self.assertFalse(self.paths.consent.exists())
        self.assertEqual(self.module.json.loads(self.paths.audit.read_text())["event"], "revoked")

    def test_lead_cannot_clean_up(self):
        self.paths.secret.write_text("secret")
        caller = {"refusal": None, "session": {"role": "lead", "name": "lead-1"},
                  "session_error": None}
        code, output = self.run_command(self.args("service", "disable"), caller=caller)
        self.assertEqual(code, 1)
        self.assertIn("refusing", output)
        self.assertTrue(self.paths.secret.exists())
        self.assertFalse(self.paths.audit.exists())

    def test_status_is_read_only_without_caller_proof(self):
        code, output = self.run_command(self.args("status"), caller={"refusal": "should not be consulted"})
        self.assertEqual(code, 0)
        self.assertIn("unit:", output)
        self.assertEqual(list(self.paths.state.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
