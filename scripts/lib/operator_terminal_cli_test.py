#!/usr/bin/env python3
"""Tests that scripts/nogg routes its shared security checks to operator_terminal."""
from __future__ import annotations

import importlib.machinery
import importlib.util
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock


_NOGG = None


def nogg():
    """Load scripts/nogg as a module, once, without starting a command."""
    global _NOGG
    if _NOGG is None:
        loader = importlib.machinery.SourceFileLoader(
            "nogg_operator_terminal_cli_test", str(Path(__file__).resolve().parents[1] / "nogg"))
        module = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
        sys.modules[loader.name] = module
        loader.exec_module(module)
        _NOGG = module
    return _NOGG


def no_call():
    raise AssertionError("the stdin refusal should happen before host facts are read")


class NoggingCallers(unittest.TestCase):
    """The CLI routes its caller proof, cgroup reader and doctor check here."""

    def setUp(self):
        # The caller proof reads the caller's supervised session; a test run from one
        # must judge these facts alone, as the clean environment of scripts/test does.
        clean = {key: value for key, value in os.environ.items() if not key.startswith("NOGG_SESSION_")}
        patcher = mock.patch.dict(os.environ, clean, clear=True)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_operator_terminal_refusal_preserves_the_stdin_reason(self):
        app = nogg()
        reason = app.operator_terminal_refusal([], stdin_tty=False, server_pids=no_call,
                                               ancestry=no_call, read_cgroup=no_call)
        self.assertIn("stdin is not a terminal", reason)

    def test_operator_terminal_predicate_accepts_a_login_terminal(self):
        app = nogg()
        facts = {"stdin_tty": True, "server_pids": lambda: [], "ancestry": lambda: [],
                 "read_cgroup": lambda: "0::/user.slice/user-1000.slice/session-3.scope\n"}
        self.assertTrue(app.operator_terminal([], **facts))

    def test_nogg_cgroup_reader_uses_the_shared_reader(self):
        app = nogg()
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            proc, systemd = root / "cgroup", root / "systemd"
            proc.write_text("0::/init.scope\n")
            self.assertIsNone(app.read_login_cgroup(proc, systemd))
            systemd.mkdir()
            self.assertEqual(app.read_login_cgroup(proc, systemd), "0::/init.scope\n")

    def test_doctor_names_a_leftover_dashboard_secret_without_fixing_it(self):
        app = nogg()
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / "repo"
            state = root / ".nogging/state/dashboard"
            state.mkdir(parents=True)
            secret = state / "secret"
            secret.write_text("old secret")
            env = {"HOME": str(Path(temp) / "home"), "XDG_CONFIG_HOME": str(Path(temp) / "config")}
            # The dashboard lines are now doctor's Console and dashboard leftover check (TASK-T3R-005),
            # which names `update`, the 4.0 way to retire it.
            warnings, notes = app.doctor_module_cli().retired_service_diagnostics(root, "repo", env)
            self.assertEqual(notes, [])
            self.assertEqual(len(warnings), 1)
            self.assertIn("dashboard secrets or service records remain", warnings[0])
            self.assertIn("`update`", warnings[0])
            self.assertTrue(secret.exists())

if __name__ == "__main__":
    unittest.main()
