#!/usr/bin/env bash
# Session log writer (TASK-HHB-008), slimmed by TASK-TSL-006 to one UTF-8 split and one
# rotation: a 3 MiB no-LF stream stays bounded, and rotation never splits a character.
set -euo pipefail

# Clean inherited environment per Decision 1
for v in $(compgen -v NOGG_ 2>/dev/null || true); do unset "$v"; done
for v in $(compgen -v HERDR_ 2>/dev/null || true); do unset "$v"; done
unset TMUX NOGGING_ROOT

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
writer="$repo_root/scripts/session-log-writer"
nogg="$repo_root/scripts/nogg"

python3 - "$repo_root" "$writer" "$nogg" <<'PY'
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

repo_root = Path(sys.argv[1]).resolve()
writer_bin = Path(sys.argv[2]).resolve()
nogg_bin = Path(sys.argv[3]).resolve()


def test_3mib_bound_and_rotation():
    with tempfile.TemporaryDirectory(prefix="test-rot-") as tmp:
        log_file = Path(tmp) / "rot.log"
        one_mib = 1024 * 1024
        three_mib = 3 * one_mib
        depth = 2

        # 3 MiB stream without a single newline (all 'A')
        # Use a generator pattern of non-newline bytes
        pattern = b"0123456789abcdef" * (three_mib // 16)
        assert len(pattern) == three_mib
        assert b"\n" not in pattern

        proc = subprocess.Popen(
            [str(writer_bin), str(log_file), str(one_mib), str(depth)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )

        # Feed 3 MiB in chunks to writer
        chunk_size = 64 * 1024
        for offset in range(0, three_mib, chunk_size):
            proc.stdin.write(pattern[offset:offset + chunk_size])
        proc.stdin.close()

        assert proc.wait(timeout=10) == 0

        # Inspect resulting files
        assert log_file.exists(), "active log must exist"
        rot1 = log_file.with_name(f"{log_file.name}.1")
        rot2 = log_file.with_name(f"{log_file.name}.2")
        rot3 = log_file.with_name(f"{log_file.name}.3")

        assert rot1.exists(), "rot.log.1 must exist"
        assert rot2.exists(), "rot.log.2 must exist"
        assert not rot3.exists(), "rot.log.3 must not exist per depth=2"

        # Every generation must be <= max_bytes
        for p in (log_file, rot1, rot2):
            size = p.stat().st_size
            assert size <= one_mib, f"{p.name} exceeded 1 MiB bound: {size} bytes"
            assert size == one_mib, f"{p.name} expected exact 1 MiB generation: {size} bytes"

        # Content ordering:
        # rot2 was generated first (bytes 0..1MiB)
        # rot1 was generated second (bytes 1MiB..2MiB)
        # active log was generated third (bytes 2MiB..3MiB)
        assert rot2.read_bytes() == pattern[0:one_mib]
        assert rot1.read_bytes() == pattern[one_mib:2 * one_mib]
        assert log_file.read_bytes() == pattern[2 * one_mib:3 * one_mib]

    print("ok - 3 MiB no-LF stream with 1 MiB limit: bounded generations and depth respected")


def _run_writer(log_file, max_bytes, depth, chunks):
    proc = subprocess.Popen([str(writer_bin), str(log_file), str(max_bytes), str(depth)],
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    for chunk in chunks:
        proc.stdin.write(chunk)
        proc.stdin.flush()
        time.sleep(0.002)  # keep reads separate so a character can straddle two reads
    proc.stdin.close()
    assert proc.wait(timeout=10) == 0, proc.stderr.read()


def _generations(log_file, depth):
    return [log_file.with_name(f"{log_file.name}.{i}") for i in range(depth, 0, -1)] + [log_file]


def test_rotation_never_splits_utf8_character():
    text = ("a\u00e9\u20ac\U0001F600\u2588" * 40 + "\n").encode("utf-8")  # 1-4 byte characters
    max_bytes, split = 7, 3  # a character straddles both a read and a rotation
    with tempfile.TemporaryDirectory(prefix="test-utf8-") as tmp:
        log_file = Path(tmp) / "u.log"
        depth = len(text) + 5
        _run_writer(log_file, max_bytes, depth, [text[i:i + split] for i in range(0, len(text), split)])
        pieces = [p.read_bytes() for p in _generations(log_file, depth) if p.exists()]
        for piece in pieces:
            assert len(piece) <= max_bytes, f"generation over bound: {len(piece)} > {max_bytes}"
            piece.decode("utf-8")  # strict: raises if a character was split
        assert b"".join(pieces) == text, "content lost"
    print("ok - rotation never splits a UTF-8 character and loses no bytes")


if __name__ == "__main__":
    test_3mib_bound_and_rotation()
    test_rotation_never_splits_utf8_character()
    print("All session-log-writer tests passed.")
PY
