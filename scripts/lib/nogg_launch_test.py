"""Small tests for the launcher's bounded caches (architecture-improvements-3 Decision 2) and its
path-free keys, library-module loader, trust check and catalog skip (architecture-improvements-4 Decision 2), and
the Git-directory location, run directory and boundary callers (architecture-improvements-6 Decisions 1 and 2)."""
import importlib.util
import io
import json
import marshal
import traceback
import types
import os
import shutil
import sys
import tempfile
import time
import unittest
import unittest.mock
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import nogg_launch as launch  # noqa: E402


class Clock:
    def __init__(self):
        self.now = 1_000_000.0

    def __call__(self):
        self.now += 10
        return self.now


class BoundTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.clock = Clock()

    def entry(self, name):
        return os.path.join(self.dir, f"nogg-x-{name}.marshal")

    def names(self):
        return sorted(f for f in os.listdir(self.dir) if f.endswith(".marshal"))

    def test_a_write_keeps_the_bound_and_drops_the_least_recently_used(self):
        for index in range(5):
            launch.keep(self.entry(index), b"x", launch.CODE_PATTERN, 3, self.clock)
        self.assertEqual(self.names(), ["nogg-x-2.marshal", "nogg-x-3.marshal", "nogg-x-4.marshal"])

    def test_a_hit_marks_its_entry_used(self):
        for index in range(3):
            launch.keep(self.entry(index), b"x", launch.CODE_PATTERN, 3, self.clock)
        launch.touch(self.entry(0), self.clock)
        launch.keep(self.entry(3), b"x", launch.CODE_PATTERN, 3, self.clock)
        self.assertEqual(self.names(), ["nogg-x-0.marshal", "nogg-x-2.marshal", "nogg-x-3.marshal"])

    def test_an_oversized_cache_is_pruned_on_the_next_write(self):
        for index in range(40):
            Path(self.entry(index)).write_bytes(b"x")
            os.utime(self.entry(index), (index, index))
        launch.keep(self.entry("new"), b"x", launch.CODE_PATTERN, launch.CODE_LIMIT, self.clock)
        names = self.names()
        self.assertEqual(len(names), launch.CODE_LIMIT)
        self.assertIn("nogg-x-new.marshal", names)
        self.assertIn("nogg-x-39.marshal", names)
        self.assertNotIn("nogg-x-0.marshal", names)

    def test_help_and_compiled_entries_have_separate_bounds(self):
        for index in range(4):
            launch.keep(os.path.join(self.dir, f"nogg-help-x-{index}.txt"), b"h", launch.HELP_PATTERN, 2, self.clock)
        launch.keep(self.entry("code"), b"x", launch.CODE_PATTERN, 1, self.clock)
        self.assertEqual(sorted(os.listdir(self.dir)),
                         ["nogg-help-x-2.txt", "nogg-help-x-3.txt", "nogg-x-code.marshal"])

    def test_an_entry_removed_meanwhile_is_ignored(self):
        launch.touch(self.entry("gone"), self.clock)
        real_unlink = os.unlink

        def racing_unlink(path):
            real_unlink(path)
            real_unlink(path)  # the second removal fails as if another call got there first
        for index in range(3):
            Path(self.entry(index)).write_bytes(b"x")
        with mock.patch.object(launch.os, "unlink", racing_unlink):
            launch.prune(self.dir, launch.CODE_PATTERN, 1)
        self.assertEqual(len(self.names()), 1)

    def test_a_concurrently_removed_entry_falls_back_to_a_compile(self):
        isolate(self)
        env = {launch.DIR_VARIABLE: self.dir, **RESTRICTED}
        source = b"value = 41 + 1\n"
        launch.load_code("/tmp/fake-nogg", source, env)
        cached = [str(p) for p in Path(self.dir).rglob("*.marshal")]
        self.assertEqual(len(cached), 1)
        real_open = open

        def vanishing_open(path, *args, **kwargs):
            if str(path) == cached[0]:
                os.unlink(path)
                raise FileNotFoundError(path)
            return real_open(path, *args, **kwargs)
        with mock.patch("builtins.open", vanishing_open):
            code = launch.load_code("/tmp/fake-nogg", source, env)
        scope = {}
        exec(code, scope)
        self.assertEqual(scope["value"], 42)
        data = launch.unseal(cached[0], Path(cached[0]).read_bytes(), env)
        self.assertEqual(marshal.loads(data).co_filename, "/tmp/fake-nogg")


def isolate(case, common=None):
    """No Git directory fallback (unless `common`), a fresh process state, and every caller
    alike: the trust level no longer decides whether the cache is used."""
    patcher = mock.patch.object(launch, "git_common_dir", lambda path: common)
    patcher.start()
    case.addCleanup(patcher.stop)
    # The HMAC key in a private stand-in state directory, never the user's.
    state_dir = tempfile.mkdtemp()
    case.addCleanup(shutil.rmtree, state_dir, True)
    case.key_file = os.path.join(state_dir, "nogging", "bytecode.key")
    patcher = mock.patch.object(launch, "key_path", lambda env=None: case.key_file)
    patcher.start()
    case.addCleanup(patcher.stop)
    for state in (launch._USABLE, launch._FAILED, launch._KEYS):
        state.clear()
        case.addCleanup(state.clear)
    case.addCleanup(launch._STATE.update, {"boundary": False})


RESTRICTED = {"NOGG_SESSION_AUTHORITY": "restricted"}


def run_directory(base):
    os.mkdir(base, 0o700)
    os.chmod(base, 0o700)
    return base


class KeyTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.env = {launch.DIR_VARIABLE: run_directory(os.path.join(self.dir, "bc")), **RESTRICTED}
        isolate(self)

    def entries(self, prefix="nogg-"):
        return sorted(p.name for p in Path(self.env[launch.DIR_VARIABLE]).glob(prefix + "*.marshal"))

    def test_the_key_comes_from_source_and_interpreter_only(self):
        self.assertEqual(launch.code_digest("/a/nogg", b"x = 1\n"), launch.code_digest("/b/other", b"x = 1\n"))
        self.assertNotEqual(launch.code_digest("/a/nogg", b"x = 1\n"), launch.code_digest("/a/nogg", b"x = 2\n"))

    def test_a_different_magic_or_optimisation_level_misses(self):
        base = launch.code_digest("/a", b"x = 1\n")
        with mock.patch.object(launch.importlib.util, "MAGIC_NUMBER", b"\x00\x00\r\n"):
            self.assertNotEqual(launch.code_digest("/a", b"x = 1\n"), base)
        flags = mock.Mock(optimize=sys.flags.optimize + 1)
        with mock.patch.object(launch.sys, "flags", flags):
            self.assertNotEqual(launch.code_digest("/a", b"x = 1\n"), base)

    def test_copies_share_one_entry_that_reports_the_running_path(self):
        source = b"def boom():\n    raise RuntimeError('x')\nwhere = __file__\n"
        launch.load_code("/first/scripts/nogg", source, self.env)
        code = launch.load_code("/second/scripts/nogg", source, self.env)
        self.assertEqual(len(self.entries()), 1)
        scope = {"__file__": "/second/scripts/nogg"}
        exec(code, scope)
        self.assertEqual(scope["where"], "/second/scripts/nogg")
        try:
            scope["boom"]()
        except RuntimeError as exc:
            frames = traceback.extract_tb(exc.__traceback__)
        self.assertEqual(frames[-1].filename, "/second/scripts/nogg")

    def test_a_one_byte_change_misses(self):
        launch.load_code("/a/nogg", b"x = 1\n", self.env)
        code = launch.load_code("/a/nogg", b"x = 2\n", self.env)
        scope = {}
        exec(code, scope)
        self.assertEqual(scope["x"], 2)
        self.assertEqual(len(self.entries()), 2)

    def test_an_untrusted_directory_is_not_used(self):
        directory = Path(launch.cache_dir(self.env))
        launch.make_private(str(directory))
        os.chmod(directory, 0o770)
        with mock.patch.object(launch, "private_group", lambda gid: False):
            self.assertIsNone(launch.usable_dir(self.env))
            launch.load_code("/a/nogg", b"x = 1\n", self.env)
        self.assertEqual(self.entries(), [])
        os.chmod(directory, 0o707)
        self.assertFalse(launch.trusted(str(directory)))
        os.chmod(directory, 0o700)
        self.assertTrue(launch.trusted(str(directory)))
        self.assertFalse(launch.trusted(str(directory), uid=os.geteuid() + 1))

    def test_a_writable_parent_makes_the_directory_untrusted(self):
        directory = Path(launch.cache_dir(self.env))
        launch.make_private(str(directory))
        os.chmod(directory.parent, 0o707)
        self.addCleanup(os.chmod, directory.parent, 0o700)
        self.assertFalse(launch.trusted(str(directory)))
        os.chmod(directory.parent, 0o1777)
        self.assertTrue(launch.trusted(str(directory)), "a sticky parent cannot swap the directory")

    def test_created_parents_are_private_whatever_the_umask(self):
        common = run_directory(os.path.join(self.dir, "git"))
        isolate(self, common)
        old = os.umask(0o002)
        try:
            launch.load_code("/a/nogg", b"x = 1\n", RESTRICTED)
        finally:
            os.umask(old)
        self.assertEqual(launch.cache_dir({}), os.path.join(common, "nogging", "bytecode"))
        for path in (os.path.join(common, "nogging"), launch.cache_dir({})):
            self.assertEqual(os.stat(path).st_mode & 0o777, 0o700)
        self.assertEqual(len(list(Path(launch.cache_dir({})).glob("nogg-*.marshal"))), 1)

    def test_unsafe_entries_are_never_loaded(self):
        launch.load_code("/a/nogg", b"x = 1\n", self.env)
        entry = Path(launch.cache_dir(self.env), self.entries()[0])
        planted = marshal.dumps(compile("x = 666\n", "planted", "exec"))

        def result():
            scope = {}
            exec(launch.load_code("/a/nogg", b"x = 1\n", self.env), scope)
            return scope["x"]
        entry.write_bytes(planted)
        os.chmod(entry, 0o622)
        self.assertEqual(result(), 1, "a group- or other-writable entry")
        entry.unlink()
        entry.write_bytes(planted)
        os.chmod(entry, 0o600)
        os.link(entry, Path(self.dir, "second-link"))
        self.assertEqual(result(), 1, "an entry with a second hard link")
        os.unlink(Path(self.dir, "second-link"))
        entry.unlink()
        os.mkfifo(entry, 0o600)
        self.assertEqual(result(), 1, "a FIFO neither blocks nor loads")

    def test_a_stale_temporary_file_is_pruned(self):
        directory = launch.cache_dir(self.env)
        launch.make_private(directory)
        stale, fresh = Path(directory, ".nogg-crashed"), Path(directory, ".nogg-writing")
        stale.write_bytes(b"x")
        fresh.write_bytes(b"x")
        os.utime(stale, (1, 1))
        launch.load_code("/a/nogg", b"x = 1\n", self.env)
        self.assertFalse(stale.exists())
        self.assertTrue(fresh.exists())

    CALLERS = ({"NOGG_SESSION_AUTHORITY": ""}, {"NOGG_SESSION_AUTHORITY": "trusted"},
               {"NOGG_SESSION_AUTHORITY": "restricted"},
               {"NOGG_SESSION_AUTHORITY": "", "NOGG_SESSION_NAME": "nogg-orchestrator-x"},
               {"NOGG_SESSION_AUTHORITY": "", "CODEX_SANDBOX": "seatbelt"})

    def plant(self, data, prefix="nogg", source=b"x = 1\n"):
        tag, digest = launch.code_digest("/a/nogg", source)
        entry = Path(self.env[launch.DIR_VARIABLE], f"{prefix}-{tag}-{digest}.marshal")
        entry.write_bytes(data)
        os.chmod(entry, 0o600)
        return entry

    def run_all(self, source=b"x = 1\n"):
        """What every caller kind runs for `source`: the compiled program and a library module."""
        results = []
        for env in self.CALLERS:
            for loaded in (launch.load_code("/a/nogg", source, {**self.env, **env}),
                           launch.cached_code("/a/lib/m.py", source, "lib", launch.LIB_PATTERN, 9, {**self.env, **env})):
                scope = {}
                exec(loaded, scope)
                results.append(scope["x"])
        return results

    def test_an_unauthenticated_or_forged_entry_is_never_run_by_any_caller(self):
        planted = marshal.dumps(compile("x = 666\n", "planted", "exec"))
        # Raw marshal (what a session without the key can write), for both kinds.
        for prefix in ("nogg", "lib"):
            self.plant(planted, prefix)
        self.assertEqual(set(self.run_all()), {1})
        # Sealed under another key, and a genuine seal moved to another source's name.
        for prefix in ("nogg", "lib"):
            entry = self.plant(b"", prefix)
            forged = launch.SEAL + launch.hmac.new(b"k" * 32, entry.name.encode() + b"\0" + planted,
                                                   launch.hashlib.sha256).digest() + planted
            entry.write_bytes(forged)
        self.assertEqual(set(self.run_all()), {1})
        tag, other = launch.code_digest("/a/nogg", b"x = 2\n")
        donor = Path(self.env[launch.DIR_VARIABLE], f"nogg-{tag}-{other}.marshal")
        donor.write_bytes(launch.seal(str(donor), planted))
        os.chmod(donor, 0o600)
        self.plant(donor.read_bytes())
        self.assertEqual(set(self.run_all()), {1}, "a seal binds the entry to its own source digest")
        # A truncated or tampered seal.
        sealed = launch.seal(str(self.plant(b"")), planted)
        self.plant(sealed[:-1] + bytes([sealed[-1] ^ 1]))
        self.assertEqual(set(self.run_all()), {1})

    def test_without_a_usable_key_the_cache_is_off(self):
        source = b"x = 1\n"
        entry = self.plant(b"")
        entry.unlink()
        Path(self.key_file).parent.mkdir(mode=0o700)
        cases = {"group-readable": (b"k" * 32, 0o640), "short": (b"k" * 8, 0o600), "long": (b"k" * 33, 0o600)}
        for label, (data, mode) in cases.items():
            with self.subTest(label):
                Path(self.key_file).write_bytes(data)
                os.chmod(self.key_file, mode)
                launch._KEYS.clear(); launch._USABLE.clear()
                self.assertIsNone(launch.cache_key())
                self.assertIsNone(launch.usable_dir(self.env))
                launch.load_code("/a/nogg", source, self.env)
                self.assertEqual(self.entries(), [])
                os.unlink(self.key_file)
        with self.subTest("symlink"):
            real = Path(self.key_file).parent / "real"
            real.write_bytes(b"k" * 32)
            os.chmod(real, 0o600)
            os.symlink(real, self.key_file)
            launch._KEYS.clear()
            self.assertIsNone(launch.cache_key())
            os.unlink(self.key_file)
        with self.subTest("unwritable state directory"):
            os.chmod(Path(self.key_file).parent, 0o500)
            self.addCleanup(os.chmod, Path(self.key_file).parent, 0o700)
            launch._KEYS.clear()
            self.assertIsNone(launch.cache_key())
            self.assertIsNone(launch.usable_dir(self.env))

    def test_a_genuine_entry_is_never_run_by_a_higher_trust_caller(self):
        planted = marshal.dumps(compile("x = 666\n", "planted", "exec"))
        for prefix in ("nogg", "lib"):
            entry = self.plant(b"", prefix)
            entry.write_bytes(launch.seal(str(entry), planted))
        self.assertEqual(self.run_all(), [1, 1, 1, 1, 666, 666, 1, 1, 666, 666],
                         "operator, trusted and orchestrator compile; restricted and sandboxed load")
        for env in self.CALLERS[:2] + self.CALLERS[3:4]:
            self.assertIsNone(launch.usable_dir({**self.env, **env}))

    def test_a_missing_key_is_made_private_once(self):
        key = launch.cache_key()
        self.assertEqual(len(key), launch.KEY_BYTES)
        self.assertEqual(os.stat(self.key_file).st_mode & 0o777, 0o600)
        launch._KEYS.clear()
        self.assertEqual(launch.cache_key(), key)

    def test_a_boundary_caller_never_reads_or_writes_an_entry(self):
        planted = marshal.dumps(compile("x = 666\n", "planted", "exec"))
        for prefix in ("nogg", "lib"):
            entry = self.plant(b"", prefix)
            entry.write_bytes(launch.seal(str(entry), planted))
        # Control: a genuine sealed entry is what other callers load.
        scope = {}
        exec(launch.load_code("/a/nogg", b"x = 1\n", self.env), scope)
        self.assertEqual(scope["x"], 666)
        launch.boundary()
        for loaded in (launch.load_code("/a/nogg", b"x = 1\n", self.env),
                       launch.cached_code("/a/lib/m.py", b"x = 1\n", "lib", launch.LIB_PATTERN, 9, self.env),
                       launch.load_code("/a/nogg", b"x = 2\n", self.env)):
            scope = {}
            exec(loaded, scope)
            self.assertNotEqual(scope.get("x"), 666)
        self.assertEqual(len(self.entries()), 1, "a boundary caller writes no entry")

    def test_task_tick_check_turns_the_cache_off(self):
        script = Path(self.dir, "tool")
        script.write_text("import sys\n")
        saved = sys.argv[:], sys.path[0], sys.modules["__main__"]
        try:
            with mock.patch.dict(os.environ, self.env):
                launch.main(["launcher", str(script), "task-tick-check"])
        finally:
            sys.argv[:], sys.path[0], sys.modules["__main__"] = saved
            sys.meta_path[:] = [f for f in sys.meta_path if not isinstance(f, launch.LibFinder)]
        self.assertTrue(launch._STATE["boundary"])
        self.assertEqual(self.entries(), [])

    def test_a_failed_write_is_not_retried(self):
        calls = []

        def failing(*args, **kwargs):
            calls.append(args)
            raise PermissionError("read-only")
        with mock.patch.object(launch.tempfile, "mkstemp", failing):
            for source in (b"x = 1\n", b"x = 2\n"):
                scope = {}
                exec(launch.cached_code("/a/lib/m.py", source, "lib", launch.LIB_PATTERN, 9, self.env), scope)
        self.assertEqual(len(calls), 1)
        self.assertEqual(scope["x"], 2)

    def test_the_run_directory_is_used_only_when_private(self):
        common = run_directory(os.path.join(self.dir, "git"))
        isolate(self, common)
        fallback = os.path.join(common, "nogging", "bytecode")
        self.assertEqual(launch.cache_dir(self.env), self.env[launch.DIR_VARIABLE])
        self.assertEqual(launch.cache_dir({launch.DIR_VARIABLE: os.path.join(self.dir, "missing")}), fallback)
        os.chmod(self.env[launch.DIR_VARIABLE], 0o770)
        self.assertEqual(launch.cache_dir(self.env), fallback)

    def test_the_directory_is_0700_and_entries_are_0600(self):
        launch.load_code("/a/nogg", b"x = 1\n", self.env)
        directory = Path(launch.cache_dir(self.env))
        self.assertEqual(directory.stat().st_mode & 0o777, 0o700)
        self.assertEqual((directory / self.entries()[0]).stat().st_mode & 0o777, 0o600)

    def test_a_foreign_owned_entry_is_not_loaded(self):
        launch.load_code("/a/nogg", b"x = 1\n", self.env)
        entry = Path(launch.cache_dir(self.env), self.entries()[0])
        entry.write_bytes(marshal.dumps(compile("x = 666\n", "planted", "exec")))
        real_fstat = os.fstat

        def foreign(fd):
            info = real_fstat(fd)
            return os.stat_result((info.st_mode, info.st_ino, info.st_dev, info.st_nlink,
                                   os.geteuid() + 1, info.st_gid, info.st_size,
                                   int(info.st_atime), int(info.st_mtime), int(info.st_ctime)))
        with mock.patch.object(launch.os, "fstat", foreign):
            code = launch.load_code("/a/nogg", b"x = 1\n", self.env)
        scope = {}
        exec(code, scope)
        self.assertEqual(scope["x"], 1)

    def test_a_symlinked_entry_is_not_loaded(self):
        launch.load_code("/a/nogg", b"x = 1\n", self.env)
        entry = Path(launch.cache_dir(self.env), self.entries()[0])
        planted = Path(self.dir, "planted.marshal")
        planted.write_bytes(marshal.dumps(compile("x = 666\n", "planted", "exec")))
        entry.unlink()
        entry.symlink_to(planted)
        scope = {}
        exec(launch.load_code("/a/nogg", b"x = 1\n", self.env), scope)
        self.assertEqual(scope["x"], 1)

    def test_an_untrusted_directory_serves_no_planted_help(self):
        directory = Path(launch.cache_dir(self.env))
        script = Path(self.dir, "tool")
        script.write_text("print('real help')\n")
        with mock.patch.dict(os.environ, self.env):
            planted = launch.help_cache_path(str(script), script.read_bytes(), ["--help"])
            Path(planted).write_text("planted help\n")
            os.chmod(directory, 0o777)
            self.addCleanup(os.chmod, directory, 0o700)
            launch._USABLE.clear()
            self.assertIsNone(launch.usable_dir())
            out = io.StringIO()
            saved = sys.argv[:], sys.path[0], sys.modules["__main__"]
            try:
                with mock.patch.object(launch.sys, "stdout", out):
                    launch.main(["launcher", str(script), "--help"])
            finally:
                sys.argv[:], sys.path[0], sys.modules["__main__"] = saved
        self.assertEqual(out.getvalue(), "real help\n")

    def test_dont_write_bytecode_creates_nothing(self):
        env = {**self.env, "PYTHONDONTWRITEBYTECODE": "1"}
        launch.load_code("/a/nogg", b"x = 1\n", env)
        self.assertIsNone(launch.usable_dir(env))
        self.assertEqual(os.listdir(self.env[launch.DIR_VARIABLE]), [])


class CommonDirTests(unittest.TestCase):
    """The repository is read from the running file's path, never from GIT_DIR, and no process starts."""

    def setUp(self):
        self.dir = os.path.realpath(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, True)
        for name, value in {"GIT_DIR": "/elsewhere/.git", "GIT_COMMON_DIR": "/elsewhere/.git"}.items():
            patcher = mock.patch.dict(os.environ, {name: value})
            patcher.start()
            self.addCleanup(patcher.stop)
        patcher = mock.patch("subprocess.Popen", side_effect=AssertionError("no process"))
        patcher.start()
        self.addCleanup(patcher.stop)

    def make(self, *parts):
        path = Path(self.dir, *parts)
        path.mkdir(parents=True, exist_ok=True)
        return path

    def test_a_git_directory(self):
        self.make("main", ".git")
        self.make("main", "scripts")
        self.assertEqual(launch.git_common_dir(f"{self.dir}/main/scripts/nogg"), f"{self.dir}/main/.git")

    def test_a_git_file_with_a_relative_gitdir_and_a_commondir(self):
        self.make("main", ".git", "worktrees", "wt")
        Path(self.dir, "main/.git/worktrees/wt/commondir").write_text("../..\n")
        self.make("wt", "scripts")
        Path(self.dir, "wt/.git").write_text("gitdir: ../main/.git/worktrees/wt\n")
        self.assertEqual(launch.git_common_dir(f"{self.dir}/wt/scripts/nogg"), f"{self.dir}/main/.git")

    def test_a_git_directory_without_commondir_is_the_common_directory(self):
        self.make("sub", "gitdir")
        self.make("wt", "scripts")
        Path(self.dir, "wt/.git").write_text(f"gitdir: {self.dir}/sub/gitdir\n")
        self.assertEqual(launch.git_common_dir(f"{self.dir}/wt/scripts/nogg"), f"{self.dir}/sub/gitdir")

    def test_outside_any_repository(self):
        self.make("plain", "scripts")
        Path(self.dir, "plain/.git").write_text("not a gitdir line\n")
        self.assertIsNone(launch.git_common_dir(f"{self.dir}/plain/scripts/nogg"))


class LibraryTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.cache = run_directory(os.path.join(self.dir, "bc"))
        isolate(self)
        self.lib = Path(self.dir, "copy", "scripts", "lib")
        self.lib.mkdir(parents=True)
        patcher = mock.patch.dict(os.environ, {launch.DIR_VARIABLE: self.cache, **RESTRICTED})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.finder = launch.LibFinder(str(self.lib))
        sys.path.insert(0, str(self.lib))
        self.addCleanup(sys.path.remove, str(self.lib))

    def load(self, name):
        spec = self.finder.find_spec(name)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def entries(self):
        return sorted(p.name for p in Path(self.cache).glob("lib-*.marshal"))

    def test_a_module_loads_from_its_entry_and_never_stale(self):
        (self.lib / "probe_mod.py").write_text("value = 1\n")
        self.assertEqual(self.load("probe_mod").value, 1)
        self.assertEqual(len(self.entries()), 1)
        self.assertEqual(self.load("probe_mod").value, 1)
        self.assertEqual(len(self.entries()), 1)
        (self.lib / "probe_mod.py").write_text("value = 2\n")
        self.assertEqual(self.load("probe_mod").value, 2)
        self.assertEqual(len(self.entries()), 2)
        self.assertFalse((self.lib / "__pycache__").exists())

    def test_a_module_reports_its_running_path(self):
        (self.lib / "probe_path.py").write_text("where = __file__\ndef code():\n    return code.__code__.co_filename\n")
        module = self.load("probe_path")
        self.assertEqual(module.where, str(self.lib / "probe_path.py"))
        self.assertEqual(module.code(), str(self.lib / "probe_path.py"))

    def test_a_removed_or_corrupt_entry_falls_back_to_a_compile(self):
        (self.lib / "probe_bad.py").write_text("value = 3\n")
        self.load("probe_bad")
        entry = Path(self.cache, self.entries()[0])
        entry.write_bytes(b"junk")
        self.assertEqual(self.load("probe_bad").value, 3)
        entry.unlink()
        self.assertEqual(self.load("probe_bad").value, 3)

    def test_modules_outside_lib_keep_their_own_loader(self):
        spec = self.finder.find_spec("json")
        self.assertNotIsInstance(spec.loader, launch.LibLoader)
        self.assertIsNone(self.finder.find_spec("no_such_module_anywhere"))

    def test_library_entries_have_their_own_least_recently_used_bound(self):
        clock = Clock()
        for index in range(4):
            launch.keep(os.path.join(self.dir, f"lib-x-{index}.marshal"), b"x", launch.LIB_PATTERN, 2, clock)
        launch.keep(os.path.join(self.dir, "nogg-x-code.marshal"), b"x", launch.CODE_PATTERN, 1, clock)
        self.assertEqual(sorted(f for f in os.listdir(self.dir) if f.endswith(".marshal")),
                         ["lib-x-2.marshal", "lib-x-3.marshal", "nogg-x-code.marshal"])
        self.assertEqual(launch.LIB_LIMIT, 512)


class CatalogTests(unittest.TestCase):
    def test_an_absent_catalog_skips_the_lookup(self):
        module = types.SimpleNamespace(_=None, ngettext=None)
        self.assertTrue(launch.skip_absent_catalogs(module, find=lambda domain, localedir: None))
        self.assertEqual(module._("usage: "), "usage: ")
        self.assertEqual(module.ngettext("one", "many", 1), "one")
        self.assertEqual(module.ngettext("one", "many", 2), "many")

    def test_a_stub_catalog_still_translates(self):
        def translate(message):
            return "T:" + message
        module = types.SimpleNamespace(_=translate, ngettext=None)
        self.assertFalse(launch.skip_absent_catalogs(module, find=lambda domain, localedir: "/stub/messages.mo"))
        self.assertIs(module._, translate)


class CommitCheckTests(unittest.TestCase):
    """The three commit checks run from their module; anything else goes to scripts/nogg."""

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.addCleanup(launch._STATE.update, {"boundary": False})
        (self.dir / "scripts/lib").mkdir(parents=True)
        (self.dir / ".nogging").mkdir()
        (self.dir / ".nogging/config.json").write_text('{"beads_command": "bd"}')
        self.nogg = str(self.dir / "scripts/nogg")
        Path(self.nogg).write_text("raise SystemExit(99)\n")
        self.module = self.dir / "scripts/lib/task_tick.py"
        self.module.write_text("CALLS = []\ndef task_tick_check(root, cfg):\n    CALLS.append((root, cfg))\n")
        saved_path, saved_meta = sys.path[:], sys.meta_path[:]
        def restore():
            sys.path[:], sys.meta_path[:] = saved_path, saved_meta
            sys.modules.pop("task_tick", None)
        self.addCleanup(restore)
        sys.modules.pop("task_tick", None)

    def check(self, *args, env=None):
        return launch.commit_check(self.nogg, list(args), {"NOGGING_ROOT": str(self.dir), **(env or {})})

    def test_the_plain_form_runs_the_module_with_the_root_and_configuration(self):
        self.assertTrue(self.check("task-tick-check"))
        self.assertEqual(sys.modules["task_tick"].CALLS, [(self.dir.resolve(), {"beads_command": "bd"})])
        self.assertTrue(launch._STATE["boundary"], "a commit check reads and writes no cache entry")

    def test_help_a_usage_error_or_another_command_goes_to_the_full_cli(self):
        for args in (("task-tick-check", "--help"), ("task-tick-check", "extra"), ("writer-check",),
                     ("writer-check", "other"), ("fast-lane-check", "-h"), ("fast-lane-check", "a", "b"),
                     ("ceremony",), ()):
            with self.subTest(args=args):
                self.assertFalse(self.check(*args))

    def test_a_missing_module_or_unreadable_configuration_goes_to_the_full_cli(self):
        self.assertFalse(self.check("writer-check", "planning"), "no writer_check module beside this copy")
        (self.dir / "scripts/lib/writer_check.py").write_text("import missing_sibling_of_this_copy\n")
        self.assertFalse(self.check("writer-check", "planning"), "a sibling missing beside this copy")
        sys.modules.pop("writer_check", None)
        (self.dir / ".nogging/config.json").write_text("[]")
        self.assertFalse(self.check("task-tick-check"))
        (self.dir / ".nogging/config.json").unlink()
        self.assertFalse(self.check("task-tick-check"))

    def test_an_error_is_reported_as_scripts_nogg_reports_it(self):
        self.module.write_text("def task_tick_check(root, cfg):\n    raise RuntimeError('boom')\n")
        err = io.StringIO()
        with mock.patch.object(sys, "stderr", err), self.assertRaises(SystemExit) as raised:
            self.check("task-tick-check")
        self.assertEqual((raised.exception.code, err.getvalue()), (1, "nogg: boom\n"))

    def test_a_read_only_file_system_is_explained_as_scripts_nogg_explains_it(self):
        shutil.copy(Path(launch.__file__).parent / "read_only.py", self.dir / "scripts/lib/read_only.py")
        self.module.write_text("import errno\ndef task_tick_check(root, cfg):\n"
                               "    raise OSError(errno.EROFS, 'ro', '/x/openspec/a')\n")
        err = io.StringIO()
        with mock.patch.object(sys, "stderr", err), self.assertRaises(SystemExit):
            self.check("task-tick-check")
        self.assertIn("cannot write /x/openspec/a: the file system is read-only here", err.getvalue())

    def test_a_planted_compiled_file_is_never_run(self):
        compiled = Path(importlib.util.cache_from_source(str(self.module)))
        compiled.parent.mkdir()
        info = self.module.stat()
        from importlib import _bootstrap_external
        compiled.write_bytes(_bootstrap_external._code_to_timestamp_pyc(
            compile("raise SystemExit(95)\n", str(self.module), "exec"), int(info.st_mtime), info.st_size))
        self.assertTrue(self.check("task-tick-check"))
        self.assertEqual(len(sys.modules["task_tick"].CALLS), 1)


class SessionHookTests(unittest.TestCase):
    """A plain `session emit` hook runs from scripts/lib/session_emit.py without compiling
    scripts/nogg; every other form goes to the full CLI before anything is written
    (architecture-improvements-15 Decision 1)."""

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, True)
        (self.dir / "scripts").mkdir()
        (self.dir / "scripts/lib").symlink_to(Path(launch.__file__).resolve().parent)
        (self.dir / ".git").mkdir()
        (self.dir / ".git/config").write_text("[core]\n\tbare = false\n")
        (self.dir / ".nogging").mkdir()
        (self.dir / ".nogging/config.json").write_text("{}")
        self.nogg = str(self.dir / "scripts/nogg")
        Path(self.nogg).write_text("raise SystemExit(99)\n")
        self.events = self.dir / ".nogging/state/sessions/hk.events.jsonl"
        saved_path, saved_meta = sys.path[:], sys.meta_path[:]
        def restore():
            sys.path[:], sys.meta_path[:] = saved_path, saved_meta
        self.addCleanup(restore)

    def hook(self, *args, **env):
        env = {"NOGGING_ROOT": str(self.dir), "NOGG_SESSION_NAME": "hk", "NOGG_SESSION_AGENT": "claude", **env}
        with mock.patch.object(sys, "stdin", io.StringIO("")):
            return launch.session_hook(self.nogg, ["session", "emit", *args], {k: v for k, v in env.items() if v})

    def lines(self):
        return self.events.read_text().splitlines() if self.events.exists() else []

    def test_the_plain_form_appends_without_compiling_scripts_nogg(self):
        with mock.patch.object(launch, "load_code", side_effect=AssertionError("compiled scripts/nogg")):
            self.assertTrue(self.hook("turn_start"))
            self.assertTrue(self.hook("turn_end", "--runtime", "claude"))
        self.assertEqual([json.loads(line)["event"] for line in self.lines()], ["turn_start", "turn_end"])

    def test_another_runtime_writes_nothing(self):
        self.assertTrue(self.hook("turn_end", "--runtime", "codex"))
        self.assertEqual(self.lines(), [])

    def test_every_other_form_goes_to_the_full_cli_before_a_write(self):
        for args in (("turn_end", "--guard"), ("turn_end", "--guard", "--runtime", "codex"), ("-h",),
                     ("turn_start", "--help"), ("turn_start", "--unknown"), ("turn_start", "extra"),
                     ("turn_start", "--runtime", "agy"), ("turn_start", "--runtime=pi"), ("--runtime", "pi"), ()):
            with self.subTest(args=args):
                self.assertFalse(self.hook(*args))
        self.assertFalse(self.hook("turn_end", NOGG_SESSION_ROLE="orchestrator"), "records the context size")
        self.assertFalse(self.hook("turn_end", NOGG_SESSION_AGENT="antigravity"))
        self.assertFalse(self.hook("turn_start", NOGG_SESSION_NAME=""), "the full CLI's refusal")
        self.assertEqual(self.lines(), [])

    def test_a_name_not_shaped_like_a_session_name_goes_to_the_full_cli(self):
        for name in ("../x", "a/b", "/tmp/x", "..", "Sf-lead", "a" * 202):
            with self.subTest(name=name):
                self.assertFalse(self.hook("turn_start", NOGG_SESSION_NAME=name))
        self.assertEqual(sorted(p.name for p in self.dir.rglob("*.events.jsonl")), [])
        for name in ("sf-lead-spec-abc-20261216t120000-0a1b", "nogg-orchestrator-nogging", "a" * 201):
            with self.subTest(name=name):
                self.assertTrue(self.hook("turn_start", NOGG_SESSION_NAME=name))
                self.assertTrue((self.dir / f".nogging/state/sessions/{name}.events.jsonl").is_file())

    def test_an_unreadable_configuration_or_unknown_main_checkout_goes_to_the_full_cli(self):
        shutil.rmtree(self.dir / ".git")
        (self.dir / ".git").write_text("gitdir: /nowhere\n")
        self.assertFalse(self.hook("turn_start"))
        (self.dir / ".nogging/config.json").write_text("[]")
        self.assertFalse(self.hook("turn_start"))
        (self.dir / ".nogging/config.json").unlink()
        self.assertFalse(self.hook("turn_start"))
        self.assertEqual(self.lines(), [])

    def test_a_missing_module_goes_to_the_full_cli(self):
        (self.dir / "scripts/lib").unlink()
        lib = self.dir / "scripts/lib"
        lib.mkdir()
        for name in ("session_signals", "session_redaction", "session_pause", "read_only"):
            shutil.copy(Path(launch.__file__).parent / f"{name}.py", lib)
        self.assertFalse(self.hook("turn_start"))
        self.assertEqual(self.lines(), [])
        # session_signals reads its pull request grammar from scripts/lib/pull_request.py.
        shutil.copy(Path(launch.__file__).parent / "session_emit.py", lib)
        self.assertFalse(self.hook("turn_start"))
        self.assertEqual(self.lines(), [])


class LazyImportTests(unittest.TestCase):
    """scripts/nogg's one lazy-import rule (architecture-improvements-12 Decision 6), loaded as a
    module from another working directory."""

    SCRIPT = (
        "import importlib.machinery, importlib.util, sys\n"
        "sys.path.insert(0, '.')\n"
        "import ceremony as planted\n"
        "loader = importlib.machinery.SourceFileLoader('nogg_cli', sys.argv[1])\n"
        "spec = importlib.util.spec_from_loader('nogg_cli', loader)\n"
        "nogg = sys.modules['nogg_cli'] = importlib.util.module_from_spec(spec)\n"
        "loader.exec_module(nogg)\n"
        "print(nogg.ceremony_module().__file__)\n"
        "print(nogg.bead_context_module().__file__)\n"
        "try:\n"
        "    nogg._lib_import('no_such_library_module')\n"
        "except ModuleNotFoundError as exc:\n"
        "    print(exc)\n")

    def test_a_module_load_imports_its_own_copys_library(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            source = Path(__file__).resolve().parents[1]
            copy = tmp / "copy/scripts"
            copy.mkdir(parents=True)
            shutil.copy2(source / "nogg", copy / "nogg")
            shutil.copytree(source / "lib", copy / "lib",
                            ignore=shutil.ignore_patterns("__pycache__", "*_test.py"))
            (tmp / "copy/.nogging").mkdir()
            shutil.copy2(source.parent / ".nogging/config.json", tmp / "copy/.nogging/config.json")
            work = tmp / "work"
            work.mkdir()
            for name in ("ceremony", "bead_context"):
                (work / f"{name}.py").write_text("PLANTED = True\n")
            import subprocess
            env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
            env["NOGGING_ROOT"] = str(tmp / "copy")
            result = subprocess.run([sys.executable, "-c", self.SCRIPT, str(copy / "nogg")],
                                    cwd=work, env=env, capture_output=True, text=True, timeout=120)
            self.assertEqual(result.returncode, 0, result.stderr)
            lines = result.stdout.splitlines()
            lib = (copy / "lib").resolve()
            self.assertEqual(lines[0], str(lib / "ceremony.py"))
            self.assertEqual(lines[1], str(lib / "bead_context.py"))
            self.assertIn("no_such_library_module", lines[2])
            self.assertEqual(list((copy / "lib").rglob("__pycache__")), [])  # the harness compiles nogg itself


class ValueClassTests(unittest.TestCase):
    """scripts/nogg's start-up imports and plain value classes (architecture-improvements-15
    TASK-AIH-004): no dataclasses import of its own, the four network/identity modules imported
    only where used, value equality and immutability kept."""

    SCRIPT = (
        "import ast, importlib.machinery, importlib.util, sys\n"
        "tree = ast.parse(open(sys.argv[1]).read())\n"
        "top = set()\n"
        "for node in tree.body:\n"
        "    if isinstance(node, ast.Import): top |= {a.name for a in node.names}\n"
        "    if isinstance(node, ast.ImportFrom): top.add(node.module)\n"
        "print(sorted(top & {'dataclasses', 'socket', 'uuid', 'getpass', 'base64', 'inspect'}))\n"
        "loader = importlib.machinery.SourceFileLoader('nogg_cli', sys.argv[1])\n"
        "spec = importlib.util.spec_from_loader('nogg_cli', loader)\n"
        "nogg = sys.modules['nogg_cli'] = importlib.util.module_from_spec(spec)\n"
        "loader.exec_module(nogg)\n"
        "print(sorted({'dataclasses', 'socket', 'uuid', 'getpass', 'base64'} & set(vars(nogg))))\n"
        "c = nogg.ChangeCompletion(False, reason='x')\n"
        "print(c == nogg.ChangeCompletion(False, (), 'x'), c != nogg.ChangeCompletion(True), c.blocking_ids)\n"
        "try:\n"
        "    c.reason = 'y'\n"
        "    print('assigned')\n"
        "except AttributeError:\n"
        "    print('refused')\n"
        "a, b = nogg.Adapter('one'), nogg.Adapter('two')\n"
        "a.working.append(1)\n"
        "print(b.working, b.ignore, b.limit_idle_only, nogg.Adapter('z') == nogg.Adapter('z'))\n")

    def test_no_dataclasses_and_plain_values_keep_their_behaviour(self):
        import subprocess
        nogg = Path(__file__).resolve().parents[1] / "nogg"
        env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
        result = subprocess.run([sys.executable, "-I", "-B", "-c", self.SCRIPT, str(nogg)],
                                env=env, capture_output=True, text=True, timeout=120)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.splitlines(),
                         ["[]", "[]", "True True ()", "refused", "[] [] False True"])


class ReaderTests(unittest.TestCase):
    """The Console's reader (architecture-improvements-12 Decision 1), against a stand-in script."""

    LAUNCHER = str(Path(__file__).resolve().parent / "nogg_launch.py")

    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        os.mkdir(os.path.join(self.dir, "lib"))
        self.script = os.path.join(self.dir, "nogg")
        self.cfg = os.path.join(self.dir, "config.json")
        self.write_script('import json, os, sys\n'
                          'print(json.dumps({"argv": sys.argv[1:], "cfg": open(os.environ["CFG"]).read()}))\n')
        Path(self.cfg).write_text("one")

    def write_script(self, text):
        Path(self.script).write_text(text)

    def start(self, env=None):
        import subprocess
        environ = {k: v for k, v in os.environ.items() if k not in ("NOGG_SESSION_AUTHORITY", "CODEX_SANDBOX")}
        environ.update(CFG=self.cfg, **(env or {}))
        proc = subprocess.Popen([sys.executable, "-I", "-B", self.LAUNCHER, "--reader", self.script],
                                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=environ)
        self.addCleanup(lambda: (proc.kill(), proc.wait(), proc.stdin.close(), proc.stdout.close(), proc.stderr.close()))
        return proc

    def ask(self, proc, argv, ident=1, deadline_ms=10_000, max_bytes=100_000, raw=None):
        import json
        line = raw if raw is not None else json.dumps({"id": ident, "argv": argv, "deadline_ms": deadline_ms,
                                                       "max_bytes": max_bytes}).encode()
        proc.stdin.write(line + b"\n")
        proc.stdin.flush()
        header = json.loads(proc.stdout.readline())
        return header, proc.stdout.read(header["length"])

    def test_two_requests_run_the_module_body_twice_and_see_a_config_change(self):
        import json
        proc = self.start()
        header, out = self.ask(proc, ["api", "version"])
        self.assertEqual((header["id"], header["status"], header["error"]), (1, 0, None))
        self.assertEqual(json.loads(out), {"argv": ["api", "version"], "cfg": "one"})
        Path(self.cfg).write_text("two")
        header, out = self.ask(proc, ["api", "tickets", "--all"], ident=2)
        self.assertEqual(json.loads(out), {"argv": ["api", "tickets", "--all"], "cfg": "two"})

    def test_exit_status_is_passed_through(self):
        self.write_script('import sys\nprint("x")\nsys.exit(3)\n')
        header, out = self.ask(self.start(), ["api", "health"])
        self.assertEqual((header["status"], header["error"], out), (3, None, b"x\n"))

    def test_output_past_the_cap_ends_the_child_as_too_large(self):
        self.write_script('import sys, time\nsys.stdout.write("x" * 5000)\nsys.stdout.flush()\ntime.sleep(30)\n')
        started = time.monotonic()
        header, out = self.ask(self.start(), ["api", "graph"], max_bytes=1000)
        self.assertEqual((header["error"], out), ("output_too_large", b""))
        self.assertLess(time.monotonic() - started, 10)

    def test_a_child_past_its_deadline_is_ended_with_its_process_group(self):
        marker = os.path.join(self.dir, "grandchild.pid")
        self.write_script('import os, subprocess, sys, time\n'
                          f'p = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])\n'
                          f'open({marker!r}, "w").write(str(p.pid))\n'
                          'time.sleep(30)\n')
        header, out = self.ask(self.start(), ["api", "sessions"], deadline_ms=1000)
        self.assertEqual(header["error"], "timeout")
        pid = int(Path(marker).read_text())
        for _ in range(50):
            try:
                if Path(f"/proc/{pid}/stat").read_text().split(")")[-1].split()[0] == "Z":
                    break  # killed, not yet reaped by whoever inherited it
            except OSError:
                break
            time.sleep(0.05)
        else:
            self.fail("the grandchild outlived the deadline")

    def test_a_read_queued_past_its_deadline_answers_as_a_timeout(self):
        import json
        self.write_script('import time\ntime.sleep(30)\n')
        proc = self.start()
        for ident in range(1, 6):  # four children at once; the fifth waits in the queue
            proc.stdin.write(json.dumps({"id": ident, "argv": ["api", "version"], "deadline_ms": 1000,
                                         "max_bytes": 100}).encode() + b"\n")
        proc.stdin.flush()
        started, answers = time.monotonic(), {}
        for _ in range(5):
            header = json.loads(proc.stdout.readline())
            proc.stdout.read(header["length"])
            answers[header["id"]] = header["error"]
        self.assertEqual(answers, {i: "timeout" for i in range(1, 6)})
        self.assertLess(time.monotonic() - started, 5)

    def test_a_terminated_reader_ends_its_children(self):
        import json, signal
        marker = os.path.join(self.dir, "child.pid")
        self.write_script(f'import os, time\nopen({marker!r}, "w").write(str(os.getpid()))\ntime.sleep(30)\n')
        proc = self.start()
        proc.stdin.write(json.dumps({"id": 1, "argv": ["api", "version"], "deadline_ms": 60000, "max_bytes": 100}).encode() + b"\n")
        proc.stdin.flush()
        for _ in range(100):
            if os.path.exists(marker) and Path(marker).read_text():
                break
            time.sleep(0.05)
        pid = int(Path(marker).read_text())
        proc.send_signal(signal.SIGTERM)
        proc.wait(timeout=10)
        for _ in range(100):
            try:
                if Path(f"/proc/{pid}/stat").read_text().split(")")[-1].split()[0] == "Z":
                    break
            except OSError:
                break
            time.sleep(0.05)
        else:
            self.fail("the child outlived its reader")

    def test_refusals_happen_without_a_fork(self):
        marker = os.path.join(self.dir, "ran")
        self.write_script(f'open({marker!r}, "a").write("x")\n')
        proc = self.start()
        for ident, argv in enumerate((["api", "caller"], ["api", "watch"], ["ticket", "create"],
                                      ["planner", "turn"], ["api"], ["api", "version\0"]), 1):
            header, _ = self.ask(proc, argv, ident=ident)
            self.assertEqual((header["id"], header["error"]), (ident, "refused"), argv)
        header, _ = self.ask(proc, None, raw=b'{"id": 9, "argv": ["api", "version"], "x": "' + b"y" * 70_000 + b'"}')
        self.assertEqual((header["id"], header["error"]), (None, "refused"))
        header, _ = self.ask(proc, ["api", "version"], ident=10)
        self.assertEqual((header["id"], header["error"]), (10, None), "the reader keeps serving")
        self.assertEqual(Path(marker).read_text(), "x", "only the one served read ran the script")

    def test_a_changed_script_is_compiled_again(self):
        proc = self.start()
        self.assertIn(b'"cfg"', self.ask(proc, ["api", "version"])[1])
        self.write_script('print("changed")\n')
        self.assertEqual(self.ask(proc, ["api", "version"], ident=2)[1], b"changed\n")

    def test_nothing_is_cached(self):
        Path(self.dir, "lib", "helper.py").write_text("VALUE = 'h'\n")
        self.write_script('import sys, os\nsys.path.insert(0, os.path.join(os.path.dirname(__file__), "lib"))\n'
                          'import helper\nprint(helper.VALUE)\n')
        cache = os.path.join(self.dir, "cache")
        os.mkdir(cache, 0o700)
        proc = self.start({"NOGGING_BYTECODE_DIR": cache, "XDG_STATE_HOME": os.path.join(self.dir, "state")})
        self.assertEqual(self.ask(proc, ["api", "version"])[1], b"h\n")
        found = [os.path.join(r, n) for r, ds, fs in os.walk(self.dir) for n in ds + fs if "__pycache__" in n or n.endswith(".marshal")]
        self.assertEqual(found, [])
        self.assertEqual(os.listdir(cache), [])
        self.assertFalse(os.path.exists(os.path.join(self.dir, "state")))

    def library_script(self, helper):
        Path(self.dir, "lib", "helper.py").write_text(helper)
        self.write_script('import sys, os\nsys.path.insert(0, os.path.join(os.path.dirname(__file__), "lib"))\n'
                          'import builtins, nogg_launch\ncompiled = []\nreal = builtins.compile\n'
                          'builtins.compile = lambda *a, **k: (compiled.append(a[1]), real(*a, **k))[1]\n'
                          'import helper\nprint(helper.VALUE, [p for p in compiled if "helper" in str(p)])\n')

    def test_library_modules_are_compiled_once_and_again_after_a_same_size_edit(self):
        self.library_script("VALUE = 'one'\n")
        helper = os.path.join(self.dir, "lib", "helper.py")
        proc = self.start()
        self.assertEqual(self.ask(proc, ["api", "version"])[1], b"one []\n")
        self.assertEqual(self.ask(proc, ["api", "chat"], ident=2)[1], b"one []\n", "compiled in neither child")
        old = os.stat(helper)
        Path(helper).write_text("VALUE = 'two'\n")
        os.utime(helper, ns=(old.st_atime_ns, old.st_mtime_ns))
        self.assertEqual(self.ask(proc, ["api", "version"], ident=3)[1], b"two []\n")
        found = [r for r, ds, fs in os.walk(self.dir) for n in ds if n == "__pycache__"]
        self.assertEqual(found, [])

    def test_a_module_left_running_in_the_group_is_ended_when_the_read_ends(self):
        marker = os.path.join(self.dir, "sleeper.pid")
        self.write_script('import os, subprocess, sys\n'
                          'p = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"],'
                          ' stdout=subprocess.DEVNULL)\n'
                          f'open({marker!r}, "w").write(str(p.pid))\nprint("done")\n')
        header, out = self.ask(self.start(), ["api", "version"])
        self.assertEqual((header["status"], out), (0, b"done\n"))
        pid = int(Path(marker).read_text())
        for _ in range(100):
            try:
                if Path(f"/proc/{pid}/stat").read_text().split(")")[-1].split()[0] == "Z":
                    break
            except OSError:
                break
            time.sleep(0.05)
        else:
            self.fail("the sleeping process outlived the read")

    def test_a_read_whose_output_closed_holds_no_other_read_and_ends_at_its_deadline(self):
        import json
        self.write_script('import os, sys, time\n'
                          'if sys.argv[2] == "sessions":\n    os.close(1)\n    time.sleep(30)\n'
                          'elif sys.argv[2] == "usage":\n    os.close(1)\n    time.sleep(0.3)\n    os._exit(3)\n'
                          'print("ok")\n')
        proc = self.start()
        line = json.dumps({"id": 1, "argv": ["api", "sessions"], "deadline_ms": 1500, "max_bytes": 100}).encode()
        proc.stdin.write(line + b"\n")
        proc.stdin.flush()
        time.sleep(0.3)
        started = time.monotonic()
        header, out = self.ask(proc, ["api", "version"], ident=2)
        self.assertEqual((header["id"], header["status"], out), (2, 0, b"ok\n"))
        self.assertLess(time.monotonic() - started, 1.0, "the closed-output read held the other")
        header = json.loads(proc.stdout.readline())
        self.assertEqual((header["id"], header["error"]), (1, "timeout"))
        self.assertLess(time.monotonic() - started, 3.0)
        header, _ = self.ask(proc, ["api", "usage"], ident=3)
        self.assertEqual((header["id"], header["status"], header["error"]), (3, 3, None))

    def test_a_restricted_environment_refuses_to_start_a_reader(self):
        for env in ({"NOGG_SESSION_AUTHORITY": "restricted"}, {"CODEX_SANDBOX": "seatbelt"}):
            proc = self.start(env)
            proc.stdin.close()
            self.assertEqual(proc.wait(timeout=10), 2)
            self.assertIn(b"not started", proc.stderr.read())

    def test_the_verb_list_matches_the_console(self):
        sys.path.insert(0, os.path.dirname(self.LAUNCHER))
        import re
        import nogg_reader
        source = (Path(self.LAUNCHER).parents[2] / "console" / "server" / "nogg-client.js").read_text()
        verbs = set(re.findall(r"'([a-z-]+)'", re.search(r"export const API_VERBS = Object.freeze\(\[(.*?)\]", source).group(1)))
        self.assertEqual(nogg_reader.READ_VERBS, verbs - {"caller", "watch"})


class ReaderUnitTests(unittest.TestCase):
    """The reader's fork guard, identity and library compile, in process."""

    def setUp(self):
        sys.path.insert(0, os.path.dirname(ReaderTests.LAUNCHER))
        import nogg_reader
        self.mod = nogg_reader
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        os.mkdir(os.path.join(self.dir, "lib"))
        self.script = os.path.join(self.dir, "nogg")
        Path(self.script).write_text("pass\n")

    def reader(self, fork):
        out_r, out_w = os.pipe()
        self.addCleanup(os.close, out_r)
        self.addCleanup(os.close, out_w)
        return self.mod.Reader(types.SimpleNamespace(INHERITED={}), self.script, out=out_w, fork=fork), out_r

    def test_a_failed_fork_refuses_that_read_and_closes_both_pipe_ends(self):
        import errno, json
        def fork():
            raise OSError(errno.EAGAIN, "Resource temporarily unavailable")
        reader, out = self.reader(fork)
        before = set(os.listdir("/proc/self/fd"))
        reader.fork(1, ["api", "version"], time.monotonic() + 10, 100)
        self.assertEqual(set(os.listdir("/proc/self/fd")), before)
        header = json.loads(os.read(out, 65536).split(b"\n")[0])
        self.assertEqual((header["id"], header["error"]), (1, "refused"))
        self.assertEqual(reader.children, {})
        reader.forker = lambda: (_ for _ in ()).throw(OSError(errno.EAGAIN, "again"))
        reader.fork(2, ["api", "version"], time.monotonic() + 10, 100)
        self.assertEqual(json.loads(os.read(out, 65536).split(b"\n")[0])["id"], 2, "it keeps serving")

    def test_a_same_size_rewrite_with_the_old_mtime_changes_the_identity(self):
        path = os.path.join(self.dir, "f")
        Path(path).write_text("aaaa")
        before = self.mod.identity(path)
        info = os.stat(path)
        time.sleep(0.01)
        Path(path).write_text("bbbb")
        os.utime(path, ns=(info.st_atime_ns, info.st_mtime_ns))
        self.assertNotEqual(self.mod.identity(path), before)

    def test_a_module_that_fails_to_compile_is_left_to_the_child(self):
        Path(self.dir, "lib", "good.py").write_text("X = 1\n")
        Path(self.dir, "lib", "bad.py").write_text("def (\n")
        Path(self.dir, "lib", "good_test.py").write_text("X = 1\n")
        reader, _ = self.reader(os.fork)
        codes = reader.library()
        self.assertIn(os.path.join(self.dir, "lib", "good.py"), codes)
        self.assertIn(os.path.join(os.path.realpath(self.dir), "lib", "good.py"), codes)
        self.assertFalse(any(p.endswith(("bad.py", "_test.py")) for p in codes))

    def test_any_library_compile_failure_leaves_that_module_to_the_child(self):
        Path(self.dir, "lib", "good.py").write_text("X = 1\n")
        Path(self.dir, "lib", "deep.py").write_text("X = 1\n")
        reader, _ = self.reader(os.fork)
        real = compile
        for error in (RecursionError, MemoryError):
            def failing(source, path, *args, **kwargs):
                if path.endswith("deep.py"):
                    raise error("too deep")
                return real(source, path, *args, **kwargs)
            with unittest.mock.patch("builtins.compile", failing):
                reader.modules = {}
                codes = reader.library()
            self.assertIn(os.path.join(self.dir, "lib", "good.py"), codes)
            self.assertFalse(any(p.endswith("deep.py") for p in codes))

    def test_a_script_compile_failure_refuses_that_read_only(self):
        import json
        reader, out = self.reader(lambda: (_ for _ in ()).throw(OSError(11, "no fork")))
        real = compile
        def failing(source, path, *args, **kwargs):
            raise RecursionError("too deep")
        with unittest.mock.patch("builtins.compile", failing):
            reader.fork(1, ["api", "version"], time.monotonic() + 10, 100)
        header = json.loads(os.read(out, 65536).split(b"\n")[0])
        self.assertEqual((header["id"], header["error"]), (1, "refused"))
        self.assertIsNone(reader.code)
        reader.fork(2, ["api", "version"], time.monotonic() + 10, 100)
        self.assertIsNotNone(reader.code, "the next read compiles the script again")

    def test_the_group_is_signalled_while_the_exited_child_is_unreaped(self):
        import subprocess
        reader, _ = self.reader(os.fork)
        proc = subprocess.Popen(["true"], start_new_session=True)
        self.addCleanup(lambda: proc.poll())
        read, write = os.pipe()
        os.close(write)
        reader.children[read] = {"id": 1, "pid": proc.pid, "chunks": [], "size": 0, "cap": 10,
                                 "deadline": time.monotonic() + 10, "error": None, "drain": None}
        seen = []
        reader.end_group = lambda entry: seen.append(Path(f"/proc/{entry['pid']}/stat").read_text().split(")")[-1].split()[0])
        reader.finish(read)
        self.assertEqual(seen, ["Z"])
        self.assertFalse(os.path.exists(f"/proc/{proc.pid}/stat") and
                         Path(f"/proc/{proc.pid}/stat").read_text().split(")")[-1].split()[0] == "Z")


if __name__ == "__main__":
    unittest.main()
