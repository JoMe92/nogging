"""Tests for `nogg api watch` (TASK-CON-004): the read-only herdr client."""
import importlib.util
import json
import os
from pathlib import Path
import queue
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from datetime import datetime, timezone

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True
import console_api as api  # noqa: E402
import console_api_watch as watch  # noqa: E402

_spec = importlib.util.spec_from_file_location("console_api_test_helpers", HERE / "console_api_test.py")
_helpers = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_helpers)
validate_subset = _helpers.validate_subset
WATCH_SCHEMA = json.loads((ROOT / "schemas/console-api/v1/watch.schema.json").read_text())
HERDR = ROOT / "scripts/fixtures/herdr/bin/herdr"
CONTROL = ROOT / "scripts/fixtures/herdr/bin/herdr-stub-control"
NOW = lambda: datetime(2026, 12, 8, 12, tzinfo=timezone.utc)


class StreamAndSocketSmallTests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="cw", dir="/tmp"))
        self.addCleanup(shutil.rmtree, self.dir, True)

    def serve(self, reply_lines, *, mode=0o600):
        path = str(self.dir / "s.sock")
        server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        server.bind(path)
        os.chmod(path, mode)
        server.listen(1)
        self.addCleanup(server.close)

        def run():
            conn, _ = server.accept()
            with conn:
                conn.makefile("rb").readline()
                for line in reply_lines:
                    conn.sendall(line)
                time.sleep(0.2)
        threading.Thread(target=run, daemon=True).start()
        info = os.lstat(path)
        return path, {"dev": info.st_dev, "ino": info.st_ino, "ctime_ns": info.st_ctime_ns}

    def test_socket_checks(self):
        path, receipt = self.serve([])
        watch.check_socket(path, receipt)
        with self.assertRaisesRegex(watch.HerdrUnavailable, "receipt"):
            watch.check_socket(path, dict(receipt, ino=receipt["ino"] + 1))
        with self.assertRaisesRegex(watch.HerdrUnavailable, "receipt"):
            watch.check_socket(path, None)
        link = self.dir / "link.sock"
        link.symlink_to(path)
        with self.assertRaisesRegex(watch.HerdrUnavailable, "symlink"):
            watch.check_socket(str(link), receipt)
        os.chmod(path, 0o660)
        with self.assertRaisesRegex(watch.HerdrUnavailable, "0600"):
            watch.check_socket(path, receipt)
        with self.assertRaisesRegex(watch.HerdrUnavailable, "108"):
            watch.check_socket("/" + "x" * 120, receipt)
        with self.assertRaisesRegex(watch.HerdrUnavailable, "unavailable"):
            watch.check_socket(str(self.dir / "missing.sock"), receipt)

    def test_frames_after_the_reply_are_read_and_eof_is_lost(self):
        path, receipt = self.serve([b'{"id":"nogg-api-watch","result":{"type":"subscription_started"}}\n'
                                    b'{"event":"pane.agent_status_changed","data":{"pane_id":"w1:p1"}}\n'])
        stream = watch.HerdrEventStream(path, receipt, timeout=2)
        stream.open(watch.subscriptions(["w1:p1"]))
        frames = stream.frames()
        self.assertEqual(watch.event_name(frames[0]), "pane.agent_status_changed")
        with self.assertRaises(watch.StreamLost):
            for _ in range(3):
                stream.frames()
        stream.close()

    def test_a_rejection_is_reported(self):
        path, receipt = self.serve([b'{"id":"nogg-api-watch","error":{"code":"pane_not_found","message":"pane w1:p9 not found"}}\n'])
        stream = watch.HerdrEventStream(path, receipt, timeout=2)
        with self.assertRaises(watch.SubscriptionRejected) as caught:
            stream.open(watch.subscriptions(["w1:p9"]))
        self.assertEqual(caught.exception.code, "pane_not_found")

    def test_an_oversized_frame_is_lost(self):
        path, receipt = self.serve([b'{"id":"nogg-api-watch","result":{"type":"subscription_started"}}\n',
                                    b"x" * 4096])
        stream = watch.HerdrEventStream(path, receipt, timeout=2, max_frame=1024)
        with self.assertRaisesRegex(watch.StreamLost, "size cap"):
            stream.open([])  # the reply and the frame may share one read
            for _ in range(5):
                stream.frames()

    def test_a_malformed_frame_is_lost(self):
        path, receipt = self.serve([b'{"id":"nogg-api-watch","result":{"type":"subscription_started"}}\n', b"not json\n"])
        stream = watch.HerdrEventStream(path, receipt, timeout=2)
        with self.assertRaisesRegex(watch.StreamLost, "malformed"):
            stream.open([])  # the reply and the frame may share one read
            for _ in range(5):
                stream.frames()


if __name__ == "__main__":
    unittest.main()
