"""Pure cleanup and exposure diagnostics for the retired dashboard."""
import io
import json
import socket
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

import dashboard_retired as retired


class FakeHost:
    def __init__(self, *, enabled="disabled", active="inactive", available=True, disable=0,
                 disable_stderr="fake failure", on_disable=None):
        self.enabled, self.active, self.available, self.disable = enabled, active, available, disable
        self.disable_stderr = disable_stderr
        self.on_disable = on_disable
        self.calls = []

    def has_systemctl(self):
        return self.available

    def systemctl(self, *args):
        self.calls.append(args)
        if args[0] == "is-enabled":
            value = self.enabled
        elif args[0] == "is-active":
            value = self.active
        else:
            value = ""
        if args[0] == "disable" and self.on_disable:
            self.on_disable()
        code = self.disable if args[0] == "disable" else (0 if value in ("enabled", "active") else 3)
        stderr = self.disable_stderr if args[0] == "disable" and code else ""
        return SimpleNamespace(stdout=value, stderr=stderr, returncode=code)


class RetiredDashboardTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.paths = retired.Paths(root / "state", root / "units", "repo")
        self.paths.state.mkdir()
        self.paths.state.chmod(0o700)
        self.paths.unit_dir.mkdir()
        self.host = FakeHost()
        self.operator = {"refusal": None, "session": None, "session_error": None}

    def tearDown(self):
        self.tmp.cleanup()

    def put(self, path, text="leftover"):
        path.write_text(text)
        return path

    def disable(self, *, probe=lambda _path: False, caller=None):
        out = io.StringIO()
        result = retired.disable(self.paths, self.host, caller or self.operator,
                                 out=out, stale_probe=probe)
        return result, out.getvalue()

    def test_terminal_cleanup_deletes_secret_without_unit_and_is_idempotent(self):
        self.put(self.paths.secret)
        changed, output = self.disable()
        self.assertTrue(changed)
        self.assertFalse(self.paths.secret.exists())
        self.assertIn("disabled", output)
        trail = self.paths.audit.read_text()
        self.assertEqual(json.loads(trail), {"at": json.loads(trail)["at"],
                                             "event": "revoked", "caller": "operator"})
        before = self.paths.audit.stat().st_mtime_ns, trail
        changed, output = self.disable()
        self.assertFalse(changed)
        self.assertEqual((self.paths.audit.stat().st_mtime_ns, self.paths.audit.read_text()), before)
        self.assertIn("nothing to change", output)

    def test_audit_refuses_an_open_state_directory(self):
        self.paths.state.chmod(0o755)
        with self.assertRaisesRegex(OSError, "mode 0700"):
            retired.audit_append(self.paths.audit, "revoked", {"caller": "operator"})
        self.assertFalse(self.paths.audit.exists())

    def test_orchestrator_is_allowed_and_lead_is_refused_before_changes(self):
        self.put(self.paths.secret)
        self.put(self.paths.consent)
        caller = {"session": {"role": "lead", "name": "lead-1"}, "session_error": None}
        with self.assertRaises(retired.Refused):
            self.disable(caller=caller)
        self.assertTrue(self.paths.secret.exists())
        self.assertTrue(self.paths.consent.exists())
        self.assertFalse(self.paths.audit.exists())
        caller["session"] = {"role": "orchestrator", "name": "orch-1"}
        self.assertTrue(self.disable(caller=caller)[0])
        self.assertEqual(json.loads(self.paths.audit.read_text())['caller'], 'orchestrator:orch-1')

    def test_unit_cleanup_stops_deletes_and_audits(self):
        self.put(self.paths.unit_path)
        self.put(self.paths.secret)
        self.put(self.paths.consent)
        control = self.paths.control
        stale = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        stale.bind(str(control))
        stale.close()
        self.host.enabled = "enabled"
        changed, _ = self.disable(probe=lambda _path: True)
        self.assertTrue(changed)
        self.assertEqual(self.host.calls, [("is-enabled", self.paths.unit_name),
                                          ("is-active", self.paths.unit_name),
                                          ("disable", "--now", self.paths.unit_name),
                                          ("daemon-reload",)])
        for path in (self.paths.unit_path, self.paths.secret, self.paths.consent, control):
            self.assertFalse(path.exists())
        self.assertEqual(json.loads(self.paths.audit.read_text())['event'], 'revoked')

    def test_unit_disable_failure_does_not_remove_credentials(self):
        self.put(self.paths.unit_path)
        self.put(self.paths.secret)
        self.host.enabled = "enabled"
        self.host.disable = 1
        with self.assertRaisesRegex(retired.Refused, "fake failure"):
            self.disable()
        self.assertTrue(self.paths.unit_path.exists())
        self.assertTrue(self.paths.secret.exists())
        self.assertFalse(self.paths.audit.exists())

    def test_active_unit_missing_from_disk_is_revoked_when_systemctl_reports_not_found(self):
        self.put(self.paths.secret)
        self.put(self.paths.consent)
        control = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        control.bind(str(self.paths.control))
        control.close()
        self.host.active = "active"
        self.host.disable = 1
        self.host.disable_stderr = f"Failed to disable {self.paths.unit_name}: Unit does not exist."
        changed, _ = self.disable(probe=retired.stale_control_socket)
        self.assertTrue(changed)
        self.assertEqual(self.host.calls, [("is-enabled", self.paths.unit_name),
                                          ("is-active", self.paths.unit_name),
                                          ("disable", "--now", self.paths.unit_name),
                                          ("daemon-reload",)])
        self.assertFalse(self.paths.secret.exists())
        self.assertFalse(self.paths.consent.exists())
        self.assertFalse(self.paths.control.exists())
        self.assertTrue(self.paths.audit.exists())

    def test_stopping_old_unit_removes_the_control_socket_it_leaves_stale(self):
        listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        listener.bind(str(self.paths.control))
        listener.listen()
        self.addCleanup(listener.close)
        self.put(self.paths.unit_path)
        self.host.enabled = "enabled"
        self.host.on_disable = listener.close
        self.assertTrue(self.disable(probe=retired.stale_control_socket)[0])
        self.assertFalse(self.paths.control.exists())

    def test_doctor_warns_for_unit_or_answering_socket(self):
        self.put(self.paths.unit_path)
        warnings, notes = retired.doctor_lines(self.paths, self.host, probe=lambda _path: False)
        self.assertIn("WARN", warnings[0])
        self.assertIn("nogg dashboard service disable", warnings[0])
        self.assertEqual(notes, [])
        self.paths.unit_path.unlink()
        warnings, notes = retired.doctor_lines(self.paths, self.host, probe=lambda _path: True)
        self.assertIn("WARN", warnings[0])
        self.assertEqual(notes, [])

    def test_doctor_warns_for_credentials_but_ignores_audit_only(self):
        self.put(self.paths.secret)
        warnings, notes = retired.doctor_lines(self.paths, self.host, probe=lambda _path: False)
        self.assertIn("WARN", warnings[0])
        self.assertIn("nogg dashboard service disable", warnings[0])
        self.assertEqual(notes, [])
        self.paths.secret.unlink()
        self.put(self.paths.consent)
        warnings, notes = retired.doctor_lines(self.paths, self.host, probe=lambda _path: False)
        self.assertIn("WARN", warnings[0])
        self.assertEqual(notes, [])
        self.paths.consent.unlink()
        self.put(self.paths.audit, '{"event":"revoked"}\n')
        self.assertEqual(retired.doctor_lines(self.paths, self.host, probe=lambda _path: False), ([], []))

    def test_status_is_read_only_for_every_caller(self):
        before = sorted(path.name for path in self.paths.state.iterdir())
        output = io.StringIO()
        retired.status(self.paths, self.host, out=output, probe=lambda _path: False)
        self.assertIn("consent: no exposure", output.getvalue())
        self.assertEqual(sorted(path.name for path in self.paths.state.iterdir()), before)

if __name__ == "__main__":
    unittest.main()
