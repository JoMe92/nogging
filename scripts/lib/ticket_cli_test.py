"""Tests for the `nogg ticket` library module (TASK-AIG-005, architecture-improvements-14):
`nogg task-sizing` loads neither the module nor `concurrent.futures` and `urllib.parse`."""
import os
import subprocess
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
NOGG = LIB.parent / "nogg"


def loaded_modules(*argv):
    """The modules a `python3 -I -X importtime scripts/nogg <argv>` run imports, and its exit code."""
    done = subprocess.run([sys.executable, "-I", "-B", "-X", "importtime", str(NOGG), *argv],
                          capture_output=True, text=True, timeout=120, stdin=subprocess.DEVNULL,
                          env={**os.environ, "NOGGING_ROOT": str(LIB.parents[1])})
    names = {line.rsplit("|", 1)[-1].strip() for line in done.stderr.splitlines() if line.startswith("import time:")}
    return names, done.returncode, done.stdout


class TaskSizingImports(unittest.TestCase):
    def test_task_sizing_leaves_the_lazy_modules_out(self):
        names, code, out = loaded_modules("task-sizing")
        self.assertEqual(code, 0)
        self.assertIn("commit_lines", out)
        for name in ("concurrent.futures", "urllib.parse"):
            self.assertNotIn(name, names)


if __name__ == "__main__":
    unittest.main()
