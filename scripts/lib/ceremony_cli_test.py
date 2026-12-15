"""Small tests for the ceremony command family module (TASK-AIR-006):
the configuration is read through the host on every call, never copied at
import."""
import argparse
import contextlib
import io
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import ceremony
import ceremony_cli


def host_with(cfg_box, calls):
    def run(*argv, **_kw):
        calls.append(argv)
        return SimpleNamespace(stdout="SPEC-new\n")
    return SimpleNamespace(config=lambda: cfg_box["cfg"], run=run, ceremony_module=lambda: ceremony,
                           ceremony_settings=lambda: ceremony.parse(cfg_box["cfg"]))


class ConfigReadPerCallTest(unittest.TestCase):
    def test_the_config_is_read_on_every_call(self):
        box, calls = {"cfg": {"beads_command": "bd-one"}}, []
        host = host_with(box, calls)
        args = argparse.Namespace(description="fix a typo", bead="SPEC-a", kind="bug", files=1,
                                  public_interface=False, security=False, unclear=False, json=True)
        with contextlib.redirect_stdout(io.StringIO()):
            ceremony_cli.triage_cmd(args, host)
            box["cfg"] = {"beads_command": "bd-two", "ceremony": {"mode": "adaptive"}}
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                ceremony_cli.triage_cmd(args, host)
        self.assertEqual([call[0] for call in calls], ["bd-one", "bd-two"])
        self.assertIn('"mode": "adaptive"', out.getvalue())

    def test_the_module_holds_no_configuration(self):
        for name in ("CFG", "ROOT", "config"):
            self.assertFalse(hasattr(ceremony_cli, name), name)


class RegisterTest(unittest.TestCase):
    def test_the_family_registers_in_order(self):
        parser = argparse.ArgumentParser()
        sub = parser.add_subparsers(dest="command")
        parsers = ceremony_cli.register(sub)
        self.assertEqual(tuple(parsers), ceremony_cli.COMMANDS)
        self.assertEqual(tuple(sub.choices), ceremony_cli.COMMANDS)

    def test_dispatch_ignores_another_command(self):
        self.assertFalse(ceremony_cli.dispatch(argparse.Namespace(command="doctor"), None, {}))

    def test_the_lite_template_resolves_from_the_module(self):
        self.assertTrue((ceremony_cli.LITE_TEMPLATES / "proposal.md").is_file(), ceremony_cli.LITE_TEMPLATES)


if __name__ == "__main__":
    unittest.main()
