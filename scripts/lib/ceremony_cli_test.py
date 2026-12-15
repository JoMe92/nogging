"""Small tests for the ceremony command family module and the help-cache key
(TASK-AIR-006): the configuration is read through the host on every call, never
copied at import, and the help cache key changes when any help-defining module
changes."""
import argparse
import contextlib
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import ceremony
import ceremony_cli
import nogg_launch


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


class HelpCacheKeyTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        root = Path(self.dir.name)
        (root / "lib").mkdir()
        self.nogg = root / "nogg"
        self.nogg.write_text("print('help')\n")
        self.module = root / "lib" / "family_cli.py"
        self.module.write_text("HELP = 'one'\n")
        # The launcher's private run directory (nogg_launch.run_dir): this copy is in no repository.
        (root / "cache").mkdir(mode=0o700)
        (root / "state").mkdir(mode=0o700)
        # A restricted caller (the only one that uses the cache) with a stand-in key directory.
        self.env = {"NOGGING_BYTECODE_DIR": str(root / "cache"), "NOGG_SESSION_AUTHORITY": "restricted",
                    "XDG_STATE_HOME": str(root / "state")}

    def tearDown(self):
        self.dir.cleanup()

    def key(self):
        return nogg_launch.help_cache_path(str(self.nogg), self.nogg.read_bytes(), ["--help"], self.env)

    def test_the_key_changes_with_a_help_defining_module(self):
        before = self.key()
        self.assertEqual(before, self.key())
        self.module.write_text("HELP = 'two'\n")
        self.assertNotEqual(before, self.key())

    def test_the_key_changes_with_the_script(self):
        before = self.key()
        self.nogg.write_text("print('other help')\n")
        self.assertNotEqual(before, self.key())

    def test_a_new_help_defining_module_changes_the_key(self):
        before = self.key()
        (self.module.parent / "other_cli.py").write_text("")
        self.assertNotEqual(before, self.key())

    def test_the_shipped_family_is_a_help_module(self):
        nogg = Path(nogg_launch.__file__).resolve().parents[1] / "nogg"
        self.assertIn(os.path.realpath(ceremony_cli.__file__),
                      [os.path.realpath(path) for path in nogg_launch.help_modules(str(nogg))])


if __name__ == "__main__":
    unittest.main()
