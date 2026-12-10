#!/usr/bin/env bash
# Tests for scripts/session-pty-recorder:
# one record and replay (HDR-004; slimmed by TASK-TSL-006): TUI I/O is captured in the
# log and the child's exit status passes through.
set -euo pipefail

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
recorder="$here/session-pty-recorder"
writer="$here/session-log-writer"

if [ ! -x "$recorder" ]; then
  echo "FAIL - $recorder is not executable" >&2
  exit 1
fi

python3 - "$recorder" "$writer" <<'PY'
from __future__ import annotations

import fcntl
import json
import os
import pty
import select
import signal
import struct
import subprocess
import sys
import tempfile
import termios
import time
from pathlib import Path

recorder_bin = sys.argv[1]
log_writer_bin = sys.argv[2]


def test_tui_io_and_exit_codes():
    with tempfile.TemporaryDirectory() as temp:
        temp_dir = Path(temp)
        log_file = temp_dir / "session.log"

        child_script = """
import sys, os
sys.stdout.write("\\x1b[32mCOLOR_OUTPUT\\x1b[0m\\n")
sys.stdout.flush()
line = sys.stdin.readline().strip()
sys.stdout.write(f"ECHO:{line}\\n")
sys.stdout.flush()
sys.exit(42)
"""
        proc = subprocess.Popen(
            [recorder_bin, str(log_file), "100000", "2", "--", sys.executable, "-c", child_script],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        stdout, stderr = proc.communicate(input="HELLO_PTY\n", timeout=10)
        assert proc.returncode == 42, f"expected exit code 42, got {proc.returncode}"
        assert "\x1b[32mCOLOR_OUTPUT\x1b[0m" in stdout
        assert "ECHO:HELLO_PTY" in stdout

        # Verify output also captured in log
        assert log_file.exists()
        log_content = log_file.read_text()
        assert "\x1b[32mCOLOR_OUTPUT\x1b[0m" in log_content
        assert "ECHO:HELLO_PTY" in log_content

        # Verify exit code 0
        proc0 = subprocess.run(
            [recorder_bin, str(log_file), "100000", "2", "--", sys.executable, "-c", "import sys; sys.exit(0)"],
            capture_output=True,
        )
        assert proc0.returncode == 0

        # Verify exit status on signal termination
        sig_script = "import os, signal; os.kill(os.getpid(), signal.SIGTERM)"
        proc_sig = subprocess.run(
            [recorder_bin, str(log_file), "100000", "2", "--", sys.executable, "-c", sig_script],
            capture_output=True,
        )
        assert proc_sig.returncode == 128 + signal.SIGTERM, f"expected {128 + signal.SIGTERM}, got {proc_sig.returncode}"

    print("ok - transparent TUI I/O and exit status pass-through")


if __name__ == "__main__":
    test_tui_io_and_exit_codes()
    print("ALL RECORDER TESTS PASSED")
PY

echo "PASS - scripts/session-pty-recorder.test.sh"
