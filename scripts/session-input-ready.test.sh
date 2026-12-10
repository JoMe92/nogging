#!/usr/bin/env bash
# TASK-RSI-002 (Decision 3): a hung evidence read is cut off at the startup
# deadline, and an invalid timing value refuses before anything is read or typed.
# The real readiness code runs against the tmux backend's patched transport.
set -euo pipefail
for name in $(compgen -e); do
  case "$name" in NOGG_*|NOGGING_*|HERDR_*|TMUX|TMUX_TMPDIR|TMUX_STUB_DIR|TMUX_STATEFUL_STUB) unset "$name" ;; esac
done
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
export CODEX_HOME="$scratch/codex"
python3 - "$root" "$scratch" <<'PY'
import signal, sys, time
from importlib.machinery import SourceFileLoader
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

root, scratch = Path(sys.argv[1]), Path(sys.argv[2])
m = SourceFileLoader("session_input_ready", str(root / "scripts/nogg")).load_module()
assert not m._is_legacy_mock(), "the real readiness path must run"
cfg = {**m.CFG, "session_state_dir": str(scratch / "sessions"), "session_startup_timeout_seconds": 1}
with patch.object(m, "CFG", cfg):
    m.write_session(m.sessions_dir() / "w.json", {
        "name": "w", "agent": "claude", "role": "lead", "bead_id": "SPEC-test", "state": "running",
        "started_at": m.now(), "working_dir": str(scratch), "backend": "tmux",
        "backend_ref": {"name": "w", "socket": "nogg-input-ready-unused"},
        "session_pid": 4242, "session_pid_start": "1", "session_pid_ns": "pid:[0]",
        "log_path": str(scratch / "w.log")})

calls = []
def tmux(*args, check=True, stdin=None):
    calls.append(args[0])
    if args[0] == "capture-pane":
        time.sleep(5)                       # the hung read
    return SimpleNamespace(returncode=0, stderr="",
                           stdout={"list-sessions": "w\n", "display-message": "4242\n"}.get(args[0], ""))

def refusal():
    with patch.object(m, "CFG", cfg), patch.object(m, "tmux", tmux):
        try:
            m.await_session_input_ready("w")
        except RuntimeError as exc:
            return str(exc)
    raise AssertionError("readiness succeeded")

before, started = signal.getsignal(signal.SIGALRM), time.monotonic()
value = refusal()
assert "evidence read did not finish" in value, value
assert time.monotonic() - started < 4.5 and signal.getsignal(signal.SIGALRM) is before
assert "send-keys" not in calls and "load-buffer" not in calls, calls

cfg["session_startup_timeout_seconds"] = 0
calls.clear()
value = refusal()
assert "session_startup_timeout_seconds" in value and calls == [], (value, calls)
print("session input readiness: ok")
PY
