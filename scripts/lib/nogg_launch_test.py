"""Small tests for the launcher's bounded caches (architecture-improvements-3 Decision 2)."""
import marshal
import os
import shutil
import sys
import tempfile
import unittest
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
        env = {"XDG_CACHE_HOME": self.dir}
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
        self.assertEqual(marshal.loads(Path(cached[0]).read_bytes()).co_filename, "/tmp/fake-nogg")


if __name__ == "__main__":
    unittest.main()
