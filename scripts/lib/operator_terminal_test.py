#!/usr/bin/env python3
"""Small tests for the shared operator-terminal proof and secret mode check."""
from __future__ import annotations

import tempfile
import os
import unittest
from pathlib import Path

import operator_terminal as terminal


LOGIN = "0::/user.slice/user-1000.slice/session-3.scope\n"
SHARED = ("tmux server -L nogging", 500, "9001")


def no_call():
    raise AssertionError("a later fact was read after an earlier condition failed")


class OperatorTerminal(unittest.TestCase):
    """The conditions are decided only from injected facts."""

    def refusal(self, **facts):
        given = {"session_problem": None, "stdin_tty": True, "servers": lambda: [SHARED],
                 "ancestry": lambda: [(400, "7"), (300, "6")], "cgroup": lambda: LOGIN}
        given.update(facts)
        return terminal.terminal_refusal(**given)

    def test_the_operator_in_their_own_tmux(self):
        self.assertIsNone(self.refusal())

    def test_a_pane_on_the_shared_session_server(self):
        reason = self.refusal(ancestry=lambda: [(510, "8"), (500, "9001"), (300, "6")])
        self.assertIn("shared Nogging session server", reason)
        self.assertIn("tmux server -L nogging", reason)

    def test_a_reused_server_pid_is_not_the_server(self):
        self.assertIsNone(self.refusal(ancestry=lambda: [(500, "1234")]))

    def test_a_server_of_unknown_start_matches_by_pid(self):
        self.assertIsNotNone(self.refusal(servers=lambda: [("herdr server", 500, None)],
                                          ancestry=lambda: [(500, "1")]))

    def test_a_server_that_cannot_be_identified_fails_closed(self):
        reason = self.refusal(servers=lambda: "the tmux server -L nogging is unknown from this process")
        self.assertIn("cannot tell", reason)

    def test_a_systemd_run_pseudo_terminal_is_refused(self):
        path = "/user.slice/user-1000.slice/user@1000.service/app.slice/run-u12.scope"
        reason = self.refusal(cgroup=lambda: f"0::{path}\n")
        self.assertIn(path, reason)
        self.assertIn("logind session scope", reason)
        self.assertIn("systemd-run --user --pty", reason)

    def test_a_proven_or_unproven_session_fails_first(self):
        reason = self.refusal(session_problem="session made-up is not a known supervised session",
                              stdin_tty=False, servers=no_call, ancestry=no_call, cgroup=no_call)
        self.assertIn("made-up", reason)

    def test_stdin_without_a_terminal_reads_no_later_fact(self):
        reason = self.refusal(stdin_tty=False, servers=no_call, ancestry=no_call, cgroup=no_call)
        self.assertIn("stdin is not a terminal", reason)

    def test_an_app_slice_cgroup(self):
        path = "/user.slice/user-1000.slice/user@1000.service/app.slice/run-u12.scope"
        reason = self.refusal(cgroup=lambda: f"0::{path}\n")
        self.assertIn(path, reason)
        self.assertIn("logind session scope", reason)
        spawned = "/user.slice/user-1000.slice/user@1000.service/app.slice/tmux-spawn-1f.scope"
        self.assertIn("tmux", self.refusal(cgroup=lambda: f"0::{spawned}\n"))

    def test_an_unreadable_cgroup_fails(self):
        self.assertIn("(none)", self.refusal(cgroup=lambda: ""))

    def test_a_host_without_cgroups_skips_the_condition(self):
        self.assertIsNone(self.refusal(cgroup=lambda: None))

    def test_the_cgroup_reader_skips_only_a_host_without_systemd(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            proc, systemd = root / "cgroup", root / "systemd"
            proc.write_text("0::/init.scope\n")
            self.assertIsNone(terminal.read_login_cgroup(proc, systemd))
            systemd.mkdir()
            self.assertEqual(terminal.read_login_cgroup(proc, systemd), "0::/init.scope\n")
            systemd.rmdir()
            proc.write_text("0::/user.slice/user-1000.slice/user@1000.service/app.slice/x.scope\n")
            self.assertIsNotNone(terminal.read_login_cgroup(proc, systemd))

    def test_the_secret_mode_check_accepts_0600_and_names_0644(self):
        with tempfile.TemporaryDirectory() as temp:
            secret = Path(temp) / "secret"
            secret.write_text("secret")
            secret.chmod(0o600)
            self.assertIsNone(terminal.mode_problem(secret))
            secret.chmod(0o644)
            problem = terminal.mode_problem(secret)
            self.assertIn("0644", problem)
            self.assertIn("0600", problem)

    def test_a_cgroup_v1_host_reads_the_systemd_line(self):
        v1 = "12:cpu,cpuacct:/user.slice\n1:name=systemd:/user.slice/user-1000.slice/session-c2.scope\n0::/\n"
        self.assertIsNone(self.refusal(cgroup=lambda: v1))
        self.assertEqual(terminal.systemd_cgroup(v1), "/user.slice/user-1000.slice/session-c2.scope")

    def test_a_session_scope_must_be_the_last_part(self):
        self.assertFalse(terminal.login_scope("/user.slice/session-3.scope/app.slice/x.scope"))
        self.assertFalse(terminal.login_scope("/user.slice/xsession-3.scope"))
        self.assertTrue(terminal.login_scope("/user.slice/user-1000.slice/session-3.scope/"))

    def test_the_message_names_the_way_forward(self):
        message = terminal.terminal_refusal_message("10.0.0.5", "stdin is not a terminal")
        for part in ("refusing --bind 10.0.0.5 outside an operator terminal", "stdin is not a terminal",
                     "nogg dashboard service enable", "ssh -t"):
            self.assertIn(part, message)

    def test_mode_problem_is_silent_when_unused_or_safe(self):
        with tempfile.TemporaryDirectory() as temp:
            secret = Path(temp) / "secret"
            self.assertIsNone(terminal.mode_problem(secret))
            secret.write_text("secret")
            secret.chmod(0o600)
            self.assertIsNone(terminal.mode_problem(secret))
            secret.chmod(0o640)
            self.assertIn("0640", terminal.mode_problem(secret))


class HostFacts(unittest.TestCase):
    """The systemd cgroup reader keeps the host's skip and fail-closed rules."""

    def test_the_cgroup_reader(self):
        with tempfile.TemporaryDirectory() as temp:
            proc, systemd = Path(temp) / "cgroup", Path(temp) / "systemd"
            read = lambda: terminal.read_login_cgroup(proc, systemd)
            self.assertIsNone(read())
            proc.write_text("0::/init.scope\n")
            self.assertIsNone(read())
            systemd.mkdir()
            self.assertEqual(read(), "0::/init.scope\n")
            systemd.rmdir()
            proc.write_text("0::/user.slice/user-1000.slice/user@1000.service/app.slice/x.scope\n")
            self.assertIsNotNone(read())
            if os.geteuid() != 0:
                proc.chmod(0)
                self.assertEqual(read(), "")


if __name__ == "__main__":
    unittest.main()
