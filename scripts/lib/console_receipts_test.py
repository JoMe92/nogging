"""Tests for the private answer receipt store (TASK-NCW-024, small)."""
import os
import stat
import sys
import tempfile
import threading
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import console_receipts as store  # noqa: E402

ISSUE = "0" * 32


class Store(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = store.private_dir(Path(self.tmp.name) / "responses")

    def tearDown(self):
        self.tmp.cleanup()

    def test_round_trip_is_private(self):
        self.assertIsNone(store.read(self.dir, ISSUE))
        store.write(self.dir, ISSUE, {"state": "pending"})
        self.assertEqual(store.read(self.dir, ISSUE), {"state": "pending"})
        self.assertEqual(stat.S_IMODE((self.dir / f"{ISSUE}.json").stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(self.dir.stat().st_mode), 0o700)
        store.remove(self.dir, ISSUE)
        store.remove(self.dir, ISSUE)
        self.assertIsNone(store.read(self.dir, ISSUE))

    def test_links_open_files_and_junk_are_refused(self):
        target = Path(self.tmp.name) / "elsewhere.json"
        target.write_text("{}")
        os.symlink(target, self.dir / f"{ISSUE}.json")
        with self.assertRaises(store.StoreError):
            store.read(self.dir, ISSUE)
        os.unlink(self.dir / f"{ISSUE}.json")
        path = self.dir / f"{ISSUE}.json"
        path.write_text("{}")
        os.chmod(path, 0o644)
        with self.assertRaises(store.StoreError):
            store.read(self.dir, ISSUE)
        os.chmod(path, 0o600)
        path.write_text("[1]")
        with self.assertRaises(store.StoreError):
            store.read(self.dir, ISSUE)
        for bad in ("../x", "A" * 32, ""):
            with self.assertRaises(store.StoreError):
                store.read(self.dir, bad)

    def test_size_limit(self):
        with self.assertRaises(store.StoreError):
            store.write(self.dir, ISSUE, {"x": "a" * store.RECEIPT_BYTES})
        self.assertEqual(list(self.dir.glob("*.tmp")), [])

    def test_hold_serialises_and_is_bounded(self):
        order = []
        with store.hold(self.dir, ISSUE):
            waiter = threading.Thread(target=lambda: (store.hold(self.dir, ISSUE).__enter__(), order.append("second")))
            waiter.start()
            waiter.join(0.2)
            order.append("first")
            with self.assertRaises(store.StoreError):
                with store.hold(self.dir, ISSUE, seconds=0.1):
                    pass
        waiter.join(2)
        self.assertEqual(order, ["first", "second"])


if __name__ == "__main__":
    unittest.main()
