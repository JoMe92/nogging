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


class OwnerTableTest(unittest.TestCase):
    """t3-foundation Decision 1: the owner table in the shared guard and in writer-check."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.fx = Fixture(self.tmp.name)
        self.w = (Path(self.tmp.name) / "w").resolve()
        self.v = (Path(self.tmp.name) / "v").resolve()
        for path in (self.w, self.v):
            git("-C", str(self.fx.main), "worktree", "add", "-q", "--detach", str(path))
            (path / "openspec").mkdir(exist_ok=True)
        self.guard = load(MODULE, "openspec_guard_owner")
        if str(LIB) not in sys.path:
            sys.path.insert(0, str(LIB))
        sys.modules.pop("openspec_guard", None)
        self.writer = load(LIB / "writer_check.py", "writer_check_owner")
        clean = {k: v for k, v in os.environ.items() if not k.startswith(("NOGG_", "NOGGING_", "T3CODE_"))}
        patcher = mock.patch.dict(os.environ, clean, clear=True)
        patcher.start()
        self.addCleanup(patcher.stop)

    def owned(self, kind, owner, checkout=None, **extra):
        self.fx.lock(owner_kind=kind, owner_id=owner, checkout=str(checkout or self.w), **extra)

    def decide(self, env, target_root=None, cwd=None):
        with mock.patch.dict(os.environ, env):
            protected, allowed, reason = self.guard.openspec_tool_verdict(
                str(cwd or self.w), str((target_root or self.w) / "openspec/spec.md"))
        self.assertTrue(protected)
        return allowed, reason

    def writer_refusal(self, env, root=None):
        with mock.patch.dict(os.environ, env):
            return self.writer._planning_writer_refusal(root or self.w)

    def test_thread_lock_admits_only_its_thread_in_its_checkout(self):
        self.owned("t3-thread", "A")
        self.assertEqual(self.decide({"T3CODE_THREAD_ID": "A"}), (True, None))
        self.assertIsNone(self.writer_refusal({"T3CODE_THREAD_ID": "A"}))
        for env in ({"T3CODE_THREAD_ID": "B"}, {}, {"T3CODE_THREAD_ID": "  "}):
            allowed, reason = self.decide(env)
            self.assertFalse(allowed, env)
            self.assertIn(f"t3-thread A in {self.w}", reason)
            self.assertIn("only its owner", self.writer_refusal(env))
        allowed, reason = self.decide({"T3CODE_THREAD_ID": "A"}, target_root=self.v, cwd=self.v)
        self.assertFalse(allowed)
        self.assertIn("only that checkout", reason)
        self.assertIn("but the planning lock opened", self.writer_refusal({"T3CODE_THREAD_ID": "A"}, self.v))
        self.assertFalse(self.decide({"T3CODE_THREAD_ID": "A"}, target_root=self.fx.main.resolve())[0])

    def test_terminal_lock_refuses_threads_and_sessions(self):
        self.owned("terminal", "jonas")
        self.assertEqual(self.decide({}), (True, None))
        self.assertIsNone(self.writer_refusal({}))
        self.assertFalse(self.decide({"T3CODE_THREAD_ID": "A"})[0])
        self.assertIn("only its owner", self.writer_refusal({"T3CODE_THREAD_ID": "A"}))
        env = {"NOGG_SESSION_NAME": "s", "NOGG_SESSION_ROLE": "planning"}
        self.fx.session("s", self.w)
        self.assertFalse(self.decide(env)[0])
        self.assertIn("not the planning session", self.writer_refusal(env))

    def test_lock_without_an_owner_admits_nobody(self):
        self.fx.lock(checkout=str(self.w))
        for env in ({}, {"T3CODE_THREAD_ID": "A"}):
            allowed, reason = self.decide(env)
            self.assertFalse(allowed)
            self.assertIn("run plan-end, then plan-begin", reason)
            self.assertIn("run plan-end, then plan-begin", self.writer_refusal(env))
        for record in ({"owner_kind": "t3-thread"}, {"owner_kind": "pirate", "owner_id": "x"},
                       {"owner_kind": "terminal", "owner_id": "x", "session_name": "s"},
                       {"owner_kind": "session", "owner_id": "s"}):
            self.fx.lock(checkout=str(self.w), **record)
            self.assertFalse(self.decide({})[0], record)

    def test_role_sentinel_staleness_and_host_refuse_first(self):
        self.owned("t3-thread", "A")
        allowed, reason = self.decide({"T3CODE_THREAD_ID": "A", "NOGG_SESSION_ROLE": "lead"})
        self.assertFalse(allowed)
        self.assertIn("lead session", reason)
        self.assertIn("lead session", self.writer_refusal({"T3CODE_THREAD_ID": "A", "NOGG_SESSION_ROLE": "lead"}))
        (self.fx.locks / "openspec.readonly").write_text("")
        self.assertIn("sentinel", self.decide({"T3CODE_THREAD_ID": "A"})[1])
        self.assertIn("sentinel", self.writer_refusal({"T3CODE_THREAD_ID": "A"}))
        (self.fx.locks / "openspec.readonly").unlink()
        self.owned("t3-thread", "A", age=10**6)
        self.assertIn("stale", self.decide({"T3CODE_THREAD_ID": "A"})[1])
        self.assertIn("stale", self.writer_refusal({"T3CODE_THREAD_ID": "A"}))
        self.owned("t3-thread", "A", host="elsewhere")
        self.assertFalse(self.decide({"T3CODE_THREAD_ID": "A"})[0])
        self.assertIn("another host", self.writer_refusal({"T3CODE_THREAD_ID": "A"}))

    def test_inconsistent_session_lock_admits_nobody(self):
        env = {"NOGG_SESSION_NAME": "s", "NOGG_SESSION_ROLE": "planning", "NOGG_SESSION_ROOT": str(self.fx.main)}
        context = self.fx.session("s", self.w)
        self.fx.lock(checkout=str(self.w), owner_kind="session", owner_id="s", **context)
        self.assertEqual(self.decide(env), (True, None))
        self.assertIsNone(self.writer_refusal(env))
        for contradiction in ({"owner_kind": "t3-thread", "owner_id": "A"}, {"owner_kind": "session", "owner_id": "other"},
                              {"owner_kind": "terminal", "owner_id": "jonas"}, {"owner_kind": "pirate"}):
            self.fx.lock(checkout=str(self.w), **context, **contradiction)
            allowed, reason = self.decide(env)
            self.assertFalse(allowed, contradiction)
            self.assertIn("names no owner", reason)
            self.assertIn("names no owner", self.writer_refusal(env), contradiction)

    def test_malformed_lock_admits_nobody(self):
        basic = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        for label, change in (("missing pid", {"pid": None}), ("zero pid", {"pid": 0}), ("bool pid", {"pid": True}),
                              ("blank host", {"host": " "}), ("basic-format timestamp", {"created_at": basic})):
            self.owned("t3-thread", "A")
            record = json.loads((self.fx.locks / "planning.lock").read_text())
            record.update(change)
            record = {k: v for k, v in record.items() if v is not None}
            (self.fx.locks / "planning.lock").write_text(json.dumps(record))
            allowed, reason = self.decide({"T3CODE_THREAD_ID": "A"})
            self.assertFalse(allowed, label)
            self.assertIn("malformed", reason, label)
            self.assertIn("malformed", self.writer_refusal({"T3CODE_THREAD_ID": "A"}), label)

    def test_owner_helpers(self):
        g = self.guard
        self.assertEqual(g.caller_owner({"NOGG_SESSION_NAME": "s", "T3CODE_THREAD_ID": "A"}), ("session", "s"))
        self.assertEqual(g.caller_owner({"T3CODE_THREAD_ID": " A "}), ("t3-thread", "A"))
        self.assertEqual(g.caller_owner({"T3CODE_THREAD_ID": ""}), ("terminal", None))
        self.assertEqual(g.lock_owner({"session_name": "s"}), ("session", "s"))
        self.assertIsNone(g.lock_owner({"pid": 1}))
        for label, valid in (("jonas", True), ("night-planner-2", True), ("a" * 64, True), ("a" * 65, False),
                             ("Jonas", False), ("-x", False), ("x--y", False), ("x y", False), ("", False)):
            self.assertEqual(g.owner_label_valid(label), valid, label)
        host = socket.gethostname()
        thread = {"owner_kind": "t3-thread", "owner_id": "A", "host": host}
        self.assertEqual(g.release_command(thread, True, {"T3CODE_THREAD_ID": "A"}), "nogg plan-end")
        self.assertIn("only once the lock is stale", g.release_command(thread, True, {"T3CODE_THREAD_ID": "B"}))
        self.assertEqual(g.release_command(thread, False, {}), "nogg plan-end --force")
        self.assertEqual(g.release_command({}, True, {}), "nogg plan-end, then nogg plan-begin")
        self.assertIn("session stop s", g.release_command({"session_name": "s"}, False, {}))
        # A terminal caller ends a terminal lock from its checkout or by restating the label.
        terminal = {"owner_kind": "terminal", "owner_id": "jonas", "host": host, "checkout": str(self.w)}
        self.assertTrue(g.caller_owns_lock(terminal, {}, checkout=self.w / "sub"))
        self.assertTrue(g.caller_owns_lock(terminal, {}, label="jonas"))
        self.assertFalse(g.caller_owns_lock(terminal, {}, label="bob", checkout=self.v))
        self.assertFalse(g.caller_owns_lock(terminal, {"T3CODE_THREAD_ID": "A"}, label="jonas", checkout=self.w))
        self.assertEqual(g.release_command(terminal, True, {}, checkout=self.w), "nogg plan-end")
        self.assertEqual(g.release_command(terminal, True, {}, checkout=self.v),
                         f"nogg plan-end in {self.w}, or nogg plan-end --owner jonas")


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
