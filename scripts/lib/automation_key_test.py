"""Tests for the automation signing key and its high-water mark (security review of #714, small)."""
import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import automation_key as ak  # noqa: E402


class KeyTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.dir = self.root / "automation"

    def tearDown(self):
        self.tmp.cleanup()

    def test_a_read_never_creates_the_key(self):
        self.assertIsNone(ak.load_key(self.dir, create=False))
        self.assertFalse(self.dir.exists())

    def test_the_first_write_creates_a_private_key_that_is_reused(self):
        key = ak.load_key(self.dir, create=True)
        self.assertEqual(len(key), 32)
        self.assertEqual(stat.S_IMODE(os.stat(self.dir).st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(os.stat(self.dir / ak.KEY_FILE).st_mode), 0o600)
        self.assertEqual(ak.load_key(self.dir, create=True), key)
        self.assertEqual(ak.load_key(self.dir, create=False), key)

    def test_a_key_readable_by_others_a_link_or_a_malformed_key_is_refused(self):
        ak.load_key(self.dir, create=True)
        path = self.dir / ak.KEY_FILE
        os.chmod(path, 0o644)
        with self.assertRaises(ak.KeyError_):
            ak.load_key(self.dir, create=False)
        os.chmod(path, 0o600)
        path.write_text("not hex\n")
        with self.assertRaises(ak.KeyError_):
            ak.load_key(self.dir, create=False)
        path.unlink()
        target = self.root / "elsewhere"
        target.write_text("a" * 64)
        os.chmod(target, 0o600)
        path.symlink_to(target)
        with self.assertRaises(OSError):   # O_NOFOLLOW refuses the link
            ak.load_key(self.dir, create=False)
        os.chmod(self.dir, 0o755)
        with self.assertRaises(ak.KeyError_):
            ak.load_key(self.dir, create=True)

    def test_another_users_key_is_refused(self):
        ak.load_key(self.dir, create=True)
        with self.assertRaises(ak.KeyError_):
            ak.load_key(self.dir, create=False, uid=os.getuid() + 1)

    def test_the_high_water_mark_round_trips_and_fails_closed(self):
        self.assertIsNone(ak.read_high_water(self.dir))
        ak.write_high_water(self.dir, 7, "b" * 64)
        self.assertEqual(ak.read_high_water(self.dir), {"version": 7, "digest": "b" * 64})
        self.assertEqual(stat.S_IMODE(os.stat(self.dir / ak.HIGH_WATER_FILE).st_mode), 0o600)
        (self.dir / ak.HIGH_WATER_FILE).write_text('{"version": "7"}')
        self.assertTrue(ak.read_high_water(self.dir)["unreadable"])


if __name__ == "__main__":
    unittest.main()
