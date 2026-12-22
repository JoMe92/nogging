"""Tests for the `nogg api` library module (TASK-AIH-003, architecture-improvements-15 Decision 4):
`nogg task-sizing` leaves it out, a missing module is named, the host reaches a replaced helper and
the attention and health reads classify a session with the one classifier."""
import ast
import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
NOGG = LIB.parent / "nogg"
sys.path.insert(0, str(LIB))


def load_nogg():
    import importlib.machinery
    import importlib.util
    loader = importlib.machinery.SourceFileLoader("nogg_api_under_test", str(NOGG))
    spec = importlib.util.spec_from_loader("nogg_api_under_test", loader)
    nogg = importlib.util.module_from_spec(spec)
    sys.modules["nogg_api_under_test"] = nogg
    loader.exec_module(nogg)
    return nogg


class TaskSizingImports(unittest.TestCase):
    def test_task_sizing_leaves_the_api_module_out(self):
        done = subprocess.run([sys.executable, "-I", "-B", "-X", "importtime", str(NOGG), "task-sizing"],
                              capture_output=True, text=True, timeout=120, stdin=subprocess.DEVNULL,
                              env={**os.environ, "NOGGING_ROOT": str(LIB.parents[1])})
        names = {line.rsplit("|", 1)[-1].strip() for line in done.stderr.splitlines() if line.startswith("import time:")}
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("commit_lines", done.stdout)
        self.assertNotIn("api_cli", names)


class MissingModule(unittest.TestCase):
    def test_api_names_the_missing_module_and_task_sizing_still_answers(self):
        with tempfile.TemporaryDirectory() as tmp:
            scripts = Path(tmp) / "scripts"
            shutil.copytree(LIB, scripts / "lib", ignore=shutil.ignore_patterns("api_cli.py", "__pycache__"))
            shutil.copy2(NOGG, scripts / "nogg")
            env = {**os.environ, "NOGGING_ROOT": str(LIB.parents[1])}
            run = lambda *argv: subprocess.run([str(scripts / "nogg"), *argv], capture_output=True, text=True,
                                               timeout=120, stdin=subprocess.DEVNULL, env=env)
            done = run("api", "version")
            self.assertEqual(done.returncode, 1, done.stderr)
            self.assertIn("scripts/lib/api_cli.py", json.loads(done.stdout)["error"]["message"])
            sized = run("task-sizing")
            self.assertEqual(sized.returncode, 0, sized.stderr)
            self.assertIn("commit_lines", sized.stdout)


class Host(unittest.TestCase):
    def test_a_replaced_nogg_helper_reaches_a_moved_read(self):
        nogg = load_nogg()
        nogg.installed_nogging_version = lambda: "9.9.9-host"
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = nogg.console_api_command("version")
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out.getvalue())["data"]["nogging_version"], "9.9.9-host")


class OneClassifier(unittest.TestCase):
    def test_attention_and_health_use_the_one_classifier(self):
        tree = ast.parse((LIB / "api_cli.py").read_text())
        fns = {fn.name: fn for fn in tree.body if isinstance(fn, ast.FunctionDef)}
        def attrs(name):
            return {node.attr for node in ast.walk(fns[name]) if isinstance(node, ast.Attribute)}
        # Health asks for the classifier; attention keeps the ticket readers', which is the same one.
        self.assertIn("console_session_classifier", attrs("console_health_data"))
        self.assertIn("console_ticket_sources", attrs("console_attention_data"))
        for name in ("console_health_data", "console_attention_data"):
            self.assertNotIn("classify_session_detail", attrs(name))
            self.assertNotIn("classify", attrs(name))
        reader_tree = ast.parse((LIB / 'console_sources_cli.py').read_text())
        sources = next(fn for fn in reader_tree.body if isinstance(fn, ast.FunctionDef) and fn.name == "console_ticket_sources")
        self.assertIn("console_session_classifier", {n.id for n in ast.walk(sources) if isinstance(n, ast.Name)})

    def test_the_classifier_queries_once_and_falls_back_to_the_record(self):
        nogg = load_nogg()
        asked = []
        nogg.tmux_sessions = lambda: asked.append(1) or {"a"}
        nogg.classify_session_detail = lambda rec, live: {"state": "running" if rec["name"] in live else "gone"}
        classify = nogg.console_session_classifier()
        self.assertEqual([classify({"name": n})["state"] for n in ("a", "b")], ["running", "gone"])
        self.assertEqual(asked, [1])
        def broken():
            raise RuntimeError("no backend")
        nogg.tmux_sessions = broken
        self.assertEqual(nogg.console_session_classifier()({"name": "a", "state": "idle"}),
                         {"state": "idle", "source": "record"})


if __name__ == "__main__":
    unittest.main()
