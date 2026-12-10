#!/usr/bin/env python3
"""Tests of the consented dashboard service: the consent record, the audit trail, the
unit text, the enable/disable/run/status steps and the doctor lines.

Offline: a fake host stands in for `systemctl`, `loginctl` and `systemd-cat`, cgroup text
is injected, no unit is installed and no sleep runs. The one real server binds loopback
under a network-rules `Bind`, and closes before the test ends."""
from __future__ import annotations

import io, json, os, socket, stat, subprocess, sys, tempfile, threading, unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import dashboard_security as sec
import dashboard_server as server
import dashboard_service as svc

UNIT_CGROUP = "0::/user.slice/user-1000.slice/user@1000.service/app.slice/nogg-dashboard-repo.service\n"
APP_CGROUP = "0::/user.slice/user-1000.slice/user@1000.service/app.slice/run-u7.scope\n"
OPERATOR = svc.Caller(refusal=None, session=None, stdout_tty=True)


class FakeHost(svc.Host):
    """Records every command; answers `is-enabled`, `is-active` and `loginctl` from fields."""

    def __init__(self, *, systemctl=True, enabled="disabled", active="inactive", linger="no", journal=True):
        self.calls, self.inputs = [], []
        self.enabled, self.active, self.linger = enabled, active, linger
        self.present = {"systemctl": systemctl, "systemd-cat": journal, "loginctl": True}
        super().__init__(run=self._run, which=lambda name: f"/stub/{name}" if self.present.get(name) else None)

    def _run(self, argv, input=None):
        self.calls.append(list(argv))
        if argv[:3] == ["systemctl", "--user", "disable"] and getattr(self, "fail_disable", False):
            return subprocess.CompletedProcess(argv, 1, "", "Failed to connect to bus")
        if input is not None:
            self.inputs.append(input)
        out, code = "", 0
        if argv[:2] == ["systemctl", "--user"] and argv[2] == "is-enabled":
            out, code = self.enabled + "\n", 0 if self.enabled == "enabled" else 1
        elif argv[:2] == ["systemctl", "--user"] and argv[2] == "is-active":
            out, code = self.active + "\n", 0 if self.active == "active" else 3
        elif argv[0] == "loginctl":
            out = f"Linger={self.linger}\n"
        return subprocess.CompletedProcess(argv, code, out, "")

    def systemctl_calls(self):
        """The calls that change something: the `is-*` queries left out."""
        return [call[2:] for call in self.calls if call[:2] == ["systemctl", "--user"]
                and not call[2].startswith("is-")]


class Fixture(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="nogg service ")
        root = Path(self.tmp.name)
        self.workdir = root / "repo"
        self.workdir.mkdir()
        self.paths = svc.Paths(state=root / "repo/.nogging/state/dashboard", unit_dir=root / "config/systemd/user",
                               slug="repo", workdir=self.workdir, name="repo")

    def tearDown(self):
        self.tmp.cleanup()

    def consent(self, **changes):
        record = svc.consent_record("100.86.79.27", 8742, [], "2026-11-02T10:00:00Z", "/dev/pts/3")
        record.update(changes)
        svc.write_consent(self.paths.consent, record)
        return record

    def files(self):
        root = Path(self.tmp.name)
        return sorted(str(p.relative_to(root)) for p in root.rglob("*") if p.is_file() or p.is_symlink())


class Consent(Fixture):
    def test_a_round_trip(self):
        record = self.consent(allow_hosts=["dash.tailnet.example"])
        self.assertEqual(svc.read_consent(self.paths.consent), record)
        self.assertEqual(stat.S_IMODE(self.paths.consent.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(self.paths.state.stat().st_mode), 0o700)
        self.assertFalse(self.paths.consent.with_name("consent.json.new").exists())

    def refused(self):
        with self.assertRaises(svc.ServiceRefused) as caught:
            svc.read_consent(self.paths.consent)
        self.assertEqual(caught.exception.code, svc.EX_CONFIG)
        self.assertIn("nogg dashboard service enable", str(caught.exception))
        return str(caught.exception)

    def test_no_consent(self):
        self.assertIn("no consent", self.refused())

    def test_an_open_mode_is_tampered(self):
        self.consent()
        self.paths.consent.chmod(0o644)
        self.assertIn("0644", self.refused())

    def test_a_public_or_wildcard_address_is_tampered(self):
        for address in ("8.8.8.8", "0.0.0.0", "127.0.0.1", "dash.example"):
            self.consent(bind=address)
            self.assertIn("consent", self.refused(), address)

    def test_a_schema_change_is_tampered(self):
        for changes in ({"schema": "nogg.dashboard.consent/v2"}, {"port": True}, {"port": 70000},
                        {"allow_hosts": ["*.example"]}, {"tty": 7}, {"tty": "pts/3\x1b[2J"},
                        {"at": "yesterday"}):
            self.consent(**changes)
            self.refused()
        record = self.consent()
        self.paths.consent.write_text(json.dumps({**record, "token": "x"}))
        self.paths.consent.chmod(0o600)
        self.assertIn("schema", self.refused())
        self.paths.consent.write_text("{not json")
        self.refused()

    def test_a_symlink_or_an_open_directory_is_tampered(self):
        record = self.consent()
        target = Path(self.tmp.name) / "elsewhere.json"
        target.write_text(json.dumps(record))
        target.chmod(0o600)
        self.paths.consent.unlink()
        self.paths.consent.symlink_to(target)
        self.refused()
        self.paths.consent.unlink()
        self.consent()
        self.paths.state.chmod(0o755)
        self.assertIn("0700", self.refused())


class Enable(Fixture):
    def enable(self, caller=OPERATOR, host=None, address="100.86.79.27", typed=None, **kwargs):
        host = host or FakeHost()
        out = io.StringIO()
        typed = address if typed is None else typed
        result = svc.enable(self.paths, host, caller, address=address, port=8742, allow_hosts=kwargs.get("hosts", []),
                            confirm=lambda: (typed + "\n", "/dev/pts/3"), out=out)
        return result, host, out.getvalue()

    def test_the_operator_enables_the_service(self):
        record, host, output = self.enable(host=FakeHost(linger="no"))
        self.assertEqual(svc.read_consent(self.paths.consent), record)
        self.assertEqual(record["tty"], "/dev/pts/3")
        self.assertEqual(host.systemctl_calls(), [["daemon-reload"], ["enable", "--now", "nogg-dashboard-repo.service"]])
        self.assertIn("ExecStart=", self.paths.unit_path.read_text())
        rows = [json.loads(line) for line in self.paths.audit.read_text().splitlines()]
        self.assertEqual([(r["event"], r["bind"], r["port"], r["tty"]) for r in rows],
                         [("consent", "100.86.79.27", 8742, "/dev/pts/3")])
        secret = self.paths.secret.read_text().strip()
        self.assertTrue(secret)
        for text in (self.paths.unit_path.read_text(), self.paths.consent.read_text(), output,
                     json.dumps(host.calls), "".join(host.inputs)):
            self.assertTrue(secret not in text, "the secret reached a written or printed text")
        self.assertIn("lingering is off", output)
        self.assertIn("NOTE: this is plain HTTP", output)


    def assert_nothing(self, host):
        self.assertEqual(self.files(), [])
        self.assertEqual(host.systemctl_calls(), [])

    def test_refusals_write_nothing_and_call_no_systemctl(self):
        cases = [
            (svc.Caller(refusal="it runs inside supervised session lead-x", stdout_tty=True), {}, "lead-x"),
            (svc.Caller(refusal="stdin is not a terminal", stdout_tty=True), {}, "stdin"),
            (svc.Caller(refusal=None, stdout_tty=False), {}, "stdout"),
            (OPERATOR, {"address": "127.0.0.1"}, "loopback"),
            (OPERATOR, {"address": "8.8.8.8"}, "8.8.8.8"),
            (OPERATOR, {"host": FakeHost(systemctl=False)}, "nogg dashboard --bind 100.86.79.27"),
            (OPERATOR, {"typed": "100.86.79.28"}, "does not match"),
        ]
        for caller, kwargs, expected in cases:
            host = kwargs.pop("host", FakeHost())
            with self.assertRaises((svc.ServiceRefused, sec.BindRefused)) as caught:
                self.enable(caller=caller, host=host, **kwargs)
            self.assertIn(expected, str(caught.exception))
            self.assert_nothing(host)


    def test_an_open_secret_or_an_unwritable_trail_records_no_consent(self):
        sec.rotate_secret(self.paths.secret)
        self.paths.secret.chmod(0o644)
        host = FakeHost()
        with self.assertRaises(svc.ServiceRefused) as caught:
            self.enable(host=host)
        self.assertIn("0644", str(caught.exception))
        self.assertFalse(self.paths.consent.exists() or self.paths.unit_path.exists())
        self.assertEqual(host.systemctl_calls(), [])
        self.paths.secret.chmod(0o600)
        self.paths.audit.mkdir()
        with self.assertRaises(svc.ServiceRefused) as caught:
            self.enable(host=host)
        self.assertIn("cannot be recorded", str(caught.exception))
        self.assertFalse(self.paths.consent.exists() or self.paths.unit_path.exists())
        self.assertEqual(host.systemctl_calls(), [])


class Disable(Fixture):
    def disable(self, caller, host=None):
        host = host or FakeHost(enabled="enabled", active="active")
        out = io.StringIO()
        return svc.disable(self.paths, host, caller, out=out), host

    def install(self):
        record, host, _ = Enable.enable(self)
        return record

    def test_the_orchestrator_switches_it_off(self):
        self.install()
        orchestrator = svc.Caller(session={"name": "nogg-orchestrator-repo", "role": "orchestrator"},
                                  refusal="it runs inside supervised session nogg-orchestrator-repo")
        changed, host = self.disable(orchestrator)
        self.assertTrue(changed)
        self.assertFalse(self.paths.unit_path.exists() or self.paths.consent.exists())
        self.assertEqual(host.systemctl_calls()[-2:], [["disable", "--now", "nogg-dashboard-repo.service"],
                                                       ["daemon-reload"]])
        last = json.loads(self.paths.audit.read_text().splitlines()[-1])
        self.assertEqual((last["event"], last["caller"]), ("revoked", "orchestrator:nogg-orchestrator-repo"))

    def test_a_lead_or_an_unproven_caller_is_refused(self):
        self.install()
        before = self.files()
        for caller in (svc.Caller(session={"name": "lead-x", "role": "lead"}, refusal="inside lead-x"),
                       svc.Caller(session_error="session made-up is not a known supervised session"),
                       svc.Caller(refusal="stdin is not a terminal")):
            with self.assertRaises(svc.ServiceRefused):
                self.disable(caller)
        self.assertEqual(self.files(), before)


class Run(Fixture):
    def run_service(self, caller=svc.Caller(), cgroup=UNIT_CGROUP):
        served, out = [], io.StringIO()
        def serve(bind, port, hosts, on_start, on_stop, audit, control):
            served.append((bind, port, hosts))
            on_start(port)
            on_stop()
        svc.run(self.paths, caller, cgroup=lambda: cgroup, serve=serve, out=out)
        return served, out.getvalue()

    def refused(self, **kwargs):
        with self.assertRaises(svc.ServiceRefused) as caught:
            self.run_service(**kwargs)
        self.assertEqual(caught.exception.code, svc.EX_CONFIG)
        return str(caught.exception)

    def test_no_consent_and_a_tampered_consent(self):
        self.assertIn("nogg dashboard service enable", self.refused())
        self.consent()
        self.paths.consent.chmod(0o644)
        self.refused()
        for address in ("8.8.8.8", "0.0.0.0"):
            self.consent(bind=address)
            self.refused()
        self.assertFalse(self.paths.control.exists())

    def test_a_start_beside_the_unit(self):
        self.consent()
        self.assertIn("app.slice/run-u7.scope", self.refused(cgroup=APP_CGROUP))
        self.assertIn("(none)", self.refused(cgroup=""))

    def test_the_service_inside_a_session(self):
        self.consent()
        message = self.refused(caller=svc.Caller(session={"name": "lead-x", "role": "lead"}))
        self.assertIn("inside a supervised session", message)
        self.refused(caller=svc.Caller(session_error="session made-up is not a known supervised session"))

    def test_it_serves_exactly_the_consent(self):
        self.consent(bind="10.0.0.5", port=9000, allow_hosts=["dash.lan"])
        served, output = self.run_service()
        self.assertEqual([(b.address, p, h) for b, p, h in served], [("10.0.0.5", 9000, ["dash.lan"])])
        rows = [json.loads(line) for line in self.paths.audit.read_text().splitlines()]
        self.assertEqual([r["event"] for r in rows], ["started", "stopped"])
        self.assertEqual((rows[0]["mode"], rows[0]["consent_at"], rows[0]["tty"]),
                         ("service", "2026-11-02T10:00:00Z", "/dev/pts/3"))
        self.assertEqual(output.splitlines(), self.paths.audit.read_text().splitlines())


class Serving(Fixture):
    """Medium: the real server on a network-rules bind of loopback, closed in the test."""

    def serve(self, on_start, service=True):
        stop, out = threading.Event(), io.StringIO()
        bind = sec.Bind("127.0.0.1", None, False)
        static = Path(self.tmp.name) / "static"
        static.mkdir(exist_ok=True)
        (static / "index.html").write_text("<!doctype html><title>t</title>")
        ports = []
        def started(port):
            ports.append(port)
            on_start(port)
            stop.set()
        server.serve(bind, 0, {}, static_dir=static, secret_path=self.paths.secret, stop=stop, stream=out,
                     service=service, on_start=started, on_stop=lambda: ports.append("stopped"))
        return out.getvalue(), ports

    def test_the_service_prints_no_token(self):
        output, ports = self.serve(lambda port: None)
        secret = self.paths.secret.read_text().strip()
        self.assertIn(f"http://127.0.0.1:{ports[0]}/", output)
        self.assertIn("nogg dashboard pair", output)
        self.assertTrue(secret not in output and "#token=" not in output, "the service printed a token")
        self.assertEqual(ports[-1], "stopped")

    def test_an_exposure_that_cannot_be_recorded_does_not_start(self):
        def fail(port):
            raise RuntimeError("audit refused")
        seen = []
        bind = sec.Bind("127.0.0.1", None, False)
        static = Path(self.tmp.name) / "static"
        static.mkdir()
        (static / "index.html").write_text("<!doctype html>")
        def started(port):
            seen.append(port)
            fail(port)
        with self.assertRaises(RuntimeError):
            server.serve(bind, 0, {}, static_dir=static, secret_path=self.paths.secret, stream=io.StringIO(),
                         on_start=started)
        import socket
        with self.assertRaises(ConnectionRefusedError):
            socket.create_connection(("127.0.0.1", seen[0]), timeout=60).close()


class Control(unittest.TestCase):
    """The control socket and `pair`, with a short socket path under /tmp. A real server binds
    loopback under the network rules; peer credentials are stubbed only at the socket boundary."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="ndc-", dir="/tmp")
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        self.paths = svc.Paths(state=root / "dashboard", unit_dir=root / "units", slug="repo", workdir=root, name="r")
        sec.ensure_secret(self.paths.secret)
        self.events, self.closers = [], []

    def start(self, audit=None, **options):
        static = Path(self.tmp.name) / "static"
        static.mkdir(exist_ok=True)
        (static / "index.html").write_text("<!doctype html>")
        watch = sec.SecretWatch(self.paths.secret, sec.read_secret(self.paths.secret))
        self.server = server.DashboardServer(sec.Bind("127.0.0.1", None, False), 0,
                                             assets=server.load_assets(static), readers={}, secret=watch,
                                             pairing=sec.PairingStore(),
                                             audit=audit or (lambda event, **f: self.events.append((event, f))))
        self.addCleanup(self.server.server_close)
        control = svc.ControlServer(self.paths.control, svc.control_answer(self.server), **options)
        self.addCleanup(control.open())
        return control

    def pair(self, caller=svc.Caller(), request=svc.control_request):
        out = io.StringIO()
        reply = svc.pair(self.paths, caller, out=out, request=request)
        return reply, out.getvalue()

    def test_the_operator_mints_a_link(self):
        self.start()
        reply, output = self.pair()
        link, expiry = output.splitlines()
        self.assertRegex(link, rf"^http://127\.0\.0\.1:{self.server.port}/#pair=[0-9a-f]{{32}}$")
        self.assertIn("expires at", expiry)
        event, fields = self.events[0]
        self.assertEqual((event, fields["caller"], fields["peer_pid"]), ("link_minted", "operator", os.getpid()))
        self.assertNotIn(link.split("=", 1)[1], repr(self.events))
        self.assertEqual(stat.S_IMODE(self.paths.control.lstat().st_mode), 0o600)

    def test_the_orchestration_agent_mints_a_link(self):
        self.start()
        orchestrator = svc.Caller(refusal="it runs inside supervised session nogg-orchestrator-r",
                                  session={"name": "nogg-orchestrator-r", "role": "orchestrator"})
        self.pair(orchestrator)
        self.assertEqual(self.events[0][1]["caller"], "orchestrator:nogg-orchestrator-r")

    def test_a_refused_caller_never_connects(self):
        self.start()
        connects = []
        callers = (svc.Caller(session={"name": "lead-x", "role": "lead"}),
                   svc.Caller(session={"name": "loop-x", "role": "loop"}),
                   svc.Caller(session_error="NOGG_SESSION_NAME=made-up names no proven session"),
                   svc.Caller(refusal="stdin is not a terminal"))
        for caller in callers:
            with self.assertRaises(svc.ServiceRefused):
                self.pair(caller, request=lambda *args: connects.append(args))
        self.assertEqual((connects, self.events), ([], []))


    def test_a_fourth_link(self):
        self.start()
        outputs = [self.pair()[1] for _ in range(4)]
        self.assertTrue(all("ended" not in output for output in outputs[:3]))
        self.assertIn("it ended 1 older open link", outputs[3])
        self.assertIn("3 open pairing links", svc.running_report(self.paths))

    def test_the_audit_trail_cannot_be_written(self):
        def broken(event, **fields):
            raise OSError("read-only")
        self.start(audit=broken)
        with self.assertRaises(svc.ServiceRefused) as caught:
            self.pair()
        self.assertIn("no link was minted", str(caught.exception))
        self.assertNotIn("#pair=", str(caught.exception))
        self.assertEqual(self.server.pairing_status()["open_links"], 0)

    def test_status_holds_no_code(self):
        self.start()
        reply, output = self.pair()
        report = svc.running_report(self.paths)
        self.assertIn(f"running on 127.0.0.1 port {self.server.port}", report)
        self.assertIn("1 open pairing link,", report)
        self.assertNotIn(output.splitlines()[0].split("=", 1)[1], report)
        self.assertTrue(svc.service_answers(self.paths))


    def test_another_user_connects(self):
        self.start(credentials=lambda connection: (4242, os.geteuid() + 1, 0))
        with self.assertRaises(svc.ServiceRefused) as caught:
            self.pair()
        self.assertRegex(str(caught.exception), "did not answer|without an answer")
        self.assertEqual((self.events, self.server.pairing_status()["open_links"]), ([], 0))

    def test_peer_credentials_are_read_in_kernel_order(self):
        left, right = socket.socketpair(socket.AF_UNIX, socket.SOCK_STREAM)
        with left, right:
            self.assertEqual(svc.peer_credentials(left), (os.getpid(), os.geteuid(), os.getegid()))


if __name__ == "__main__":
    unittest.main()
