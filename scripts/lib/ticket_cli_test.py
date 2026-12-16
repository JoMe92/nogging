"""Tests for the `nogg ticket` library module (TASK-AIG-005, architecture-improvements-14):
`nogg task-sizing` loads neither the module nor `concurrent.futures` and `urllib.parse`."""
import json
import os
import shutil
import subprocess
import tempfile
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
        for name in ("concurrent.futures", "urllib.parse", "ticket_cli"):
            self.assertNotIn(name, names)


class MissingModule(unittest.TestCase):
    def test_ticket_names_the_missing_module_and_task_sizing_still_answers(self):
        with tempfile.TemporaryDirectory() as tmp:
            scripts = Path(tmp) / "scripts"
            shutil.copytree(LIB.parent / "lib", scripts / "lib", ignore=shutil.ignore_patterns("ticket_cli.py", "__pycache__"))
            shutil.copy2(NOGG, scripts / "nogg")
            env = {**os.environ, "NOGGING_ROOT": str(LIB.parents[1])}
            run = lambda *argv: subprocess.run([str(scripts / "nogg"), *argv], capture_output=True, text=True,
                                               timeout=120, stdin=subprocess.DEVNULL, env=env)
            done = run("ticket", "release", "SPEC-x1")
            self.assertEqual(done.returncode, 1, done.stderr)
            self.assertIn("scripts/lib/ticket_cli.py", json.loads(done.stdout)["error"]["message"])
            sized = run("task-sizing")
            self.assertEqual(sized.returncode, 0, sized.stderr)
            self.assertIn("commit_lines", sized.stdout)


class Host(unittest.TestCase):
    def test_a_replaced_nogg_helper_reaches_a_moved_verb(self):
        import importlib.machinery
        import importlib.util
        loader = importlib.machinery.SourceFileLoader("nogg_under_test", str(NOGG))
        spec = importlib.util.spec_from_loader("nogg_under_test", loader)
        nogg = importlib.util.module_from_spec(spec)
        sys.modules["nogg_under_test"] = nogg
        loader.exec_module(nogg)
        import console_ticket_board as board
        import console_ticket_grants as grants
        saved = (board.command_line_fields, grants.bind_params, board.resolve_key, board.create_ticket)
        seen = []
        try:
            board.command_line_fields = lambda args: {}
            grants.bind_params = lambda grant, fields: fields
            board.resolve_key = lambda *a: "key"
            def create(fields, **kw):
                kw["read"](["list"])
                return "created"
            board.create_ticket = create
            with tempfile.TemporaryDirectory() as tmp:
                nogg.planning_locks = lambda: Path(tmp)
                nogg._ticket_bd_json = lambda *argv: seen.append(argv) or []
                self.assertEqual(nogg.console_ticket_create(None, None, "operator", lambda: "now"), "created")
                self.assertTrue((Path(tmp) / "tickets" / "create.lock").exists())
        finally:
            board.command_line_fields, grants.bind_params, board.resolve_key, board.create_ticket = saved
        self.assertEqual(seen, [("list",)])


if __name__ == "__main__":
    unittest.main()
