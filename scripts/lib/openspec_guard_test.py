"""Small tests: the OpenSpec boundary module alone, and scripts/nogg's use of it (TASK-AIE-001)."""
import ast
import datetime as dt
import json
import os
import socket
import subprocess
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

LIB = Path(__file__).resolve().parent
NOGG = LIB.parent / "nogg"
MODULE = LIB / "openspec_guard.py"
MOVED = ("canonical_repository_state", "_canonical_repository_state", "_worktrees_signature",
         "pid_alive", "process_start", "pid_namespace", "planning_lock_live",
         "planning_session_context", "openspec_tool_decision", "planning_lock_owned")


def load(path, name):
    module = types.ModuleType(name)
    module.__file__ = str(path)
    sys.modules[name] = module
    exec(compile(path.read_bytes(), str(path), "exec"), module.__dict__)
    return module


def git(*args):
    subprocess.run(["git", *args], check=True, capture_output=True)


class Fixture:
    def __init__(self, tmp):
        self.main = Path(tmp) / "main"
        git("init", "-q", str(self.main))
        git("-C", str(self.main), "-c", "user.name=T", "-c", "user.email=t@example.com",
            "commit", "--allow-empty", "-qm", "fixture")
        (self.main / ".nogging/locks").mkdir(parents=True)
        (self.main / ".nogging/state/sessions").mkdir(parents=True)
        (self.main / ".nogging/config.json").write_text("{}")
        (self.main / "openspec").mkdir()
        self.locks = self.main / ".nogging/locks"

    def lock(self, age=0, **extra):
        created = dt.datetime.now(dt.timezone.utc) - dt.timedelta(seconds=age)
        record = {"pid": os.getpid(), "host": socket.gethostname(), "created_at": created.isoformat(), **extra}
        (self.locks / "planning.lock").write_text(json.dumps(record))

    def session(self, name, working_dir):
        guard = load(MODULE, "probe")
        record = {"name": name, "role": "planning", "state": "running", "session_pid": os.getpid(),
                  "session_pid_start": guard.process_start(os.getpid()), "working_dir": str(working_dir),
                  "host": socket.gethostname()}
        (self.main / f".nogging/state/sessions/{name}.json").write_text(json.dumps(record))
        return {"session_name": name, "session_root": str(self.main), "host": record["host"],
                "pid": record["session_pid"], "pid_start": record["session_pid_start"]}


class GuardModuleTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.fx = Fixture(self.tmp.name)
        self.guard = load(MODULE, "openspec_guard")
        clean = {k: v for k, v in os.environ.items() if not k.startswith(("NOGG_", "NOGGING_"))}
        clean["NOGGING_ROOT"] = str(self.fx.main)
        patcher = mock.patch.dict(os.environ, clean, clear=True)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self.tmp.cleanup)
        self.nogg = load(NOGG, "nogg_under_test")

    def decisions(self):
        main = str(self.fx.main)
        return [(m.openspec_tool_decision(main, "README.md"), m.openspec_tool_decision(main, "openspec/a.md"))
                for m in (self.guard, self.nogg)]

    def test_decisions_equal_nogg_on_each_fixture(self):
        cases = {}
        cases["no lock"] = self.decisions()
        (self.fx.locks / "openspec.readonly").write_text("")
        cases["sentinel"] = self.decisions()
        (self.fx.locks / "openspec.readonly").unlink()
        self.fx.lock(age=10**6)
        cases["stale"] = self.decisions()
        self.fx.lock(session_name="other", session_root=str(self.fx.main), pid_start="x")
        os.environ.update(NOGG_SESSION_NAME="mine", NOGG_SESSION_ROLE="planning")
        self.fx.session("mine", self.fx.main)
        cases["foreign"] = self.decisions()
        self.fx.lock(**self.fx.session("mine", self.fx.main))
        cases["own live"] = self.decisions()
        for name, (alone, nogg) in cases.items():
            self.assertEqual(alone, nogg, name)
            self.assertEqual(alone[0], (False, True), name)
        self.assertEqual({k: v[0][1] for k, v in cases.items()},
                         {"no lock": (True, False), "sentinel": (True, False), "stale": (True, False),
                          "foreign": (True, False), "own live": (True, True)})

    def test_nogg_uses_the_module_objects_and_defines_none(self):
        for name in MOVED:
            function = getattr(self.nogg, name)
            self.assertIs(function, getattr(self.nogg._OPENSPEC_GUARD, name))
            self.assertEqual(function.__code__.co_filename, str(MODULE))
        defined = {node.name for node in ast.parse(NOGG.read_text()).body if isinstance(node, ast.FunctionDef)}
        self.assertFalse(defined & set(MOVED))

    def test_module_imports_only_the_standard_library(self):
        tree = ast.parse(MODULE.read_text())
        names = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                names.update(alias.name.split(".")[0] for alias in node.names)
            elif isinstance(node, ast.ImportFrom):
                names.add(node.module.split(".")[0])
        self.assertTrue(names <= set(sys.stdlib_module_names), names)
        self.assertFalse(names & {"importlib", "marshal", "nogg_launch", "runpy", "zipimport"})
        self.assertNotIn("nogg_launch", MODULE.read_text())
        top = [type(node) for node in tree.body]
        self.assertTrue(set(top) <= {ast.Expr, ast.Import, ast.ImportFrom, ast.Assign, ast.FunctionDef}, top)

    def test_nogg_root_governs_the_moved_functions(self):
        # Every nogg call passes its ROOT, so a test that sets the loaded nogg's root governs them.
        calls = [node for node in ast.walk(ast.parse(NOGG.read_text()))
                 if isinstance(node, ast.Call) and getattr(node.func, "id", None) == "planning_session_context"]
        self.assertTrue(calls)
        for call in calls:
            self.assertEqual(getattr(call.args[0], "id", None), "ROOT", ast.dump(call))
        other = Path(self.tmp.name) / "other"
        git("-C", str(self.fx.main), "worktree", "add", "-qb", "other", str(other))
        os.environ.update(NOGG_SESSION_NAME="mine", NOGG_SESSION_ROLE="planning")
        self.fx.session("mine", other)
        self.nogg.ROOT = self.fx.main.resolve()
        with self.assertRaises(RuntimeError):
            self.nogg.planning_session_context(self.nogg.ROOT, require_workdir=True)
        self.nogg.ROOT = other.resolve()
        context = self.nogg.planning_session_context(self.nogg.ROOT, require_workdir=True)
        self.assertEqual(context["session_root"], str(self.fx.main.resolve()))


REAL_GIT = subprocess.run(["sh", "-c", "command -v git"], capture_output=True, text=True).stdout.strip()


class CanonicalStateGitCountTest(unittest.TestCase):
    """TASK-AID-005: at most three Git processes, the same state and the same refusals."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.fx = Fixture(self.tmp.name)
        self.linked = Path(self.tmp.name) / "linked"
        git("-C", str(self.fx.main), "worktree", "add", "-qb", "linked", str(self.linked))
        self.guard = load(MODULE, "openspec_guard_count")
        self.bin = Path(self.tmp.name) / "bin"
        self.bin.mkdir()
        self.log = Path(self.tmp.name) / "git.log"

    def stand_in(self, body=""):
        script = self.bin / "git"
        script.write_text(f"#!/bin/sh\necho x >> '{self.log}'\n{body}exec '{REAL_GIT}' \"$@\"\n")
        script.chmod(0o755)
        path = f"{self.bin}{os.pathsep}{os.environ['PATH']}"
        patcher = mock.patch.dict(os.environ, {"PATH": path})
        patcher.start()
        self.addCleanup(patcher.stop)

    def count(self):
        return len(self.log.read_text().splitlines()) if self.log.exists() else 0

    def expected(self, start):
        main = self.fx.main.resolve()
        top = subprocess.run(["git", "-C", str(start), "rev-parse", "--show-toplevel"],
                             capture_output=True, text=True, check=True).stdout.strip()
        return {"checkout_root": str(Path(top).resolve()), "main_checkout": str(main),
                "common_dir": str((main / ".git").resolve()),
                "checkout_roots": [str(main), str(self.linked.resolve())],
                "state_dir": str(main / ".nogging/state"), "locks_dir": str(main / ".nogging/locks"),
                "config_path": str(main / ".nogging/config.json")}

    def test_state_equals_the_individual_questions_with_at_most_three_processes(self):
        self.stand_in()
        for start in (self.fx.main, self.linked):
            before = self.count()
            state = self.guard._canonical_repository_state(start.resolve())
            self.assertLessEqual(self.count() - before, 3, start)
            self.assertEqual(state, self.expected(start))

    def test_git_echoing_path_format_gives_the_same_state(self):
        # Git 2.30 echoes the unknown option and answers the common dir relatively.
        self.stand_in('for a in "$@"; do [ "$a" = --path-format=absolute ] && echo --path-format=absolute; done\n'
                      'if [ "$1" = -C ]; then d=$2; shift 2; set -- -C "$d" $(for a in "$@"; do '
                      '[ "$a" = --path-format=absolute ] || printf "%s\\n" "$a"; done); fi\n')
        for start in (self.fx.main, self.linked):
            self.assertEqual(self.guard._canonical_repository_state(start.resolve()), self.expected(start))

    def test_unsupported_layouts_keep_their_refusals(self):
        bare = Path(self.tmp.name) / "bare.git"
        git("init", "-q", "--bare", str(bare))
        outside = Path(self.tmp.name) / "outside"
        outside.mkdir()
        cases = {bare: "canonical repository state does not support bare repositories",
                 self.fx.main / ".git": "canonical repository state requires a working checkout",
                 outside: "canonical repository state requires a supported non-bare Git checkout"}
        env = {k: v for k, v in os.environ.items()}
        env["GIT_CEILING_DIRECTORIES"] = self.tmp.name
        with mock.patch.dict(os.environ, env, clear=True):
            for start, message in cases.items():
                with self.assertRaises(RuntimeError) as caught:
                    self.guard._canonical_repository_state(start.resolve())
                self.assertEqual(str(caught.exception), message, start)

    def test_task_sizing_does_not_import_the_web_request_library(self):
        probe = ("import sys, runpy; sys.argv = [%r, 'task-sizing']\n"
                 "try:\n    runpy.run_path(%r, run_name='__main__')\nexcept SystemExit as e:\n"
                 "    assert not e.code, e.code\n"
                 "assert 'urllib.request' not in sys.modules\nprint('ok')") % (str(NOGG), str(NOGG))
        result = subprocess.run([sys.executable, "-I", "-c", probe], capture_output=True, text=True,
                                cwd=str(LIB.parent.parent))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(result.stdout.rstrip().endswith("ok"), result.stdout)


if __name__ == "__main__":
    unittest.main()
