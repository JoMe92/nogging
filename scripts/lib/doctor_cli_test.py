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


if __name__ == "__main__":
    unittest.main()
