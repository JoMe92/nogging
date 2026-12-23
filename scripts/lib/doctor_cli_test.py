"""Small tests for the `doctor` module (TASK-AID-003): only `doctor` loads it, `nogg`
fails naming it when it is missing while every other command still answers, and a
replaced `nogg` helper reaches a moved diagnostic through the host."""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(HERE))

import doctor_cli

# Runs scripts/nogg as `__main__` and reports on stderr whether doctor_cli was loaded.
PROBE = ("import atexit, runpy, sys\n"
         "atexit.register(lambda: print('doctor_cli ' + ('loaded' if 'doctor_cli' in sys.modules"
         " else 'absent'), file=sys.stderr))\n"
         "sys.argv = sys.argv[1:]\n"
         "runpy.run_path(sys.argv[0], run_name='__main__')\n")


def nogg_run(nogg, *args):
    env = {**os.environ, "NOGGING_ROOT": str(REPO), "PYTHONDONTWRITEBYTECODE": "1"}
    return subprocess.run([sys.executable, "-c", PROBE, str(nogg), *args],
                          capture_output=True, text=True, env=env, timeout=120)


class LoadTest(unittest.TestCase):
    def test_task_sizing_leaves_the_doctor_module_out(self):
        out = nogg_run(HERE.parent / "nogg", "task-sizing")
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("doctor_cli absent", out.stderr)

    def test_the_module_holds_no_configuration(self):
        for name in ("CFG", "ROOT", "ORCHESTRATOR_HOME", "TEST_STATE"):
            self.assertFalse(hasattr(doctor_cli, name), name)


class MissingModuleTest(unittest.TestCase):
    def test_doctor_names_the_missing_module_and_other_commands_answer(self):
        with tempfile.TemporaryDirectory() as tmp:
            scripts = Path(tmp) / "scripts"
            shutil.copytree(HERE, scripts / "lib",
                            ignore=shutil.ignore_patterns("doctor_cli.py", "__pycache__", "*_test.py"))
            shutil.copy(HERE.parent / "nogg", scripts / "nogg")
            sizing = nogg_run(scripts / "nogg", "task-sizing")
            self.assertEqual(sizing.returncode, 0, sizing.stderr)
            self.assertTrue(sizing.stdout.strip())
            doctor = nogg_run(scripts / "nogg", "doctor")
            self.assertEqual(doctor.returncode, 1)
            self.assertIn("scripts/lib/doctor_cli.py is not installed", doctor.stderr)


class HostTest(unittest.TestCase):
    def test_a_replaced_nogg_helper_reaches_a_moved_diagnostic(self):
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / ".nogging").mkdir()
            (Path(tmp) / ".nogging/config.json").write_text("{}\n")
            os.environ["NOGGING_ROOT"] = tmp
            try:
                nogg = SourceFileLoader("nogg_doctor_host", str(HERE.parent / "nogg")).load_module()
            finally:
                os.environ.pop("NOGGING_ROOT", None)
            paused = Path(tmp) / "pause.json"

            class Pause:
                @staticmethod
                def read(path, moment):
                    return {"path": path}, None
                is_due = staticmethod(lambda state, moment: False)
                is_active = staticmethod(lambda state, moment: True)
                until_text = staticmethod(lambda state: f"read from {state['path'].name}")
            nogg.pause_module = lambda: Pause
            nogg.pause_path = lambda: paused
            module = nogg.doctor_module_cli()
            self.assertEqual(module.pause_diagnostics(nogg.DOCTOR_HOST),
                             ([], ["paused until read from pause.json"]))


class RetiredServiceTest(unittest.TestCase):
    """TASK-T3R-005: a Console or dashboard leftover of this checkout is reported, nothing else
    is, and nothing is changed. Every path is under a temporary HOME."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)
        self.root = self.tmp / "src" / "repo"
        (self.root / ".nogging/state").mkdir(parents=True)
        self.units = self.tmp / "config/systemd/user"
        self.units.mkdir(parents=True)
        self.env = {"HOME": str(self.tmp / "home"), "XDG_CONFIG_HOME": str(self.tmp / "config")}

    def diagnose(self):
        return doctor_cli.retired_service_diagnostics(self.root, "repo", self.env)

    def test_nothing_installed_reports_nothing(self):
        self.assertEqual(self.diagnose(), ([], []))

    def test_a_unit_of_this_checkout_is_a_warning_naming_update(self):
        unit = self.units / "nogg-console-repo.service"
        unit.write_text(f"[Service]\nWorkingDirectory={self.root}\n")
        warnings, notes = self.diagnose()
        self.assertEqual(len(warnings), 1)
        self.assertIn("nogg-console-repo.service", warnings[0])
        self.assertIn("`update`", warnings[0])
        self.assertTrue(unit.exists())

    def test_another_checkouts_unit_with_the_same_slug_is_not_reported(self):
        other = self.tmp / "elsewhere/repo"
        other.mkdir(parents=True)
        (self.units / "nogg-dashboard-repo.service").write_text(f"[Service]\nWorkingDirectory={other}\n")
        self.assertEqual(self.diagnose(), ([], []))

    def test_a_unit_naming_a_directory_that_is_gone_warns_of_a_moved_checkout(self):
        gone = self.tmp / "old-place/repo"
        unit = self.units / "nogg-console-repo.service"
        unit.write_text(f"[Service]\nWorkingDirectory={gone}\n")
        warnings, _notes = self.diagnose()
        self.assertEqual(len(warnings), 1)
        self.assertIn("may have been moved", warnings[0])
        self.assertIn(str(gone), warnings[0])
        self.assertIn("systemctl --user disable --now nogg-console-repo.service", warnings[0])
        self.assertTrue(unit.exists())

    def test_secrets_warn_and_kept_files_are_a_note(self):
        state = self.root / ".nogging/state/dashboard"
        state.mkdir()
        (state / "secret").write_text("s")
        (state / "audit.jsonl").write_text("{}\n")
        warnings, notes = self.diagnose()
        self.assertEqual(len(warnings), 1)
        self.assertIn("dashboard secrets or service records remain", warnings[0])
        self.assertEqual(len(notes), 1)
        self.assertIn("keeps 1 file(s)", notes[0])
        self.assertIn("`update`", notes[0])

    def test_a_linked_state_directory_is_not_followed(self):
        other = self.tmp / "other"
        other.mkdir()
        (other / "secret").write_text("s")
        (self.root / ".nogging/state/console").symlink_to(other)
        warnings, notes = self.diagnose()
        self.assertEqual(warnings, [])
        self.assertEqual(len(notes), 1)
        self.assertIn("is or lies behind a link", notes[0])

    def test_state_behind_a_linked_parent_is_not_followed(self):
        other = self.tmp / "other"
        (other / "console").mkdir(parents=True)
        (other / "console/secret").write_text("s")
        shutil.rmtree(self.root / ".nogging/state")
        (self.root / ".nogging/state").symlink_to(other)
        warnings, notes = self.diagnose()
        self.assertEqual(warnings, [])
        self.assertTrue(any("lies behind a link" in note for note in notes))


if __name__ == "__main__":
    unittest.main()
