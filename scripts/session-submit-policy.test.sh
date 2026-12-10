#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
python3 - "$root/scripts/nogg" <<'PY'
import io, sys, tempfile, threading
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("session_submit_policy", sys.argv[1]).load_module()
RULE = "────────────────────"
def pane(text="", *, dim=False):
    prefix = "\x1b[2m" if dim else ""
    suffix = "\x1b[0m" if dim else ""
    return f"{RULE}\n❯ {prefix}{text}{suffix}\n{RULE}\n"
class Clock:
    now = 0.0
    def monotonic(self): return self.now
    def sleep(self, seconds): self.now += seconds

def fixture(initial=None, *, outcome="accepted", shows=None, baseline="idle"):
    clock = Clock()
    state = {"pane": initial if initial is not None else pane(), "status": baseline,
             "actions": [], "outcome": outcome, "enters": 0}
    temp = tempfile.TemporaryDirectory()
    root = Path(temp.name)
    rec = {"name": "s", "agent": "claude", "role": "lead", "working_dir": str(root)}
    backend = SimpleNamespace(capabilities=SimpleNamespace(capture_attributes=True))
    def action(name, op, *args, **kwargs):
        state["actions"].append((op, args))
        if op == "capture":
            return state["pane"]
        if op == "agent_status": return state["status"]
        if op == "send_text":
            state["pane"] = pane(shows or args[0])
            return None
        if op == "send_keys":
            key = args[0]
            if key == "enter":
                state["enters"] += 1
                if state["outcome"] == "accepted" or (state["outcome"] == "swallow_once" and state["enters"] == 2):
                    state["pane"] = pane()
                    state["status"] = "working"
            return None
        raise AssertionError((op, args))
    timing = {"session_submit_delay_seconds": .3,
              "session_submit_verify_delay_seconds": .5,
              "session_delivery_timeout_seconds": 2.,
              "session_startup_timeout_seconds": 4.}
    patches = [
        patch.object(m, "load_session", return_value=(root / "s.json", rec)),
        patch.object(m, "tmux_has_session", return_value=True),
        patch.object(m, "tmux_sessions", return_value={"s"}),
        patch.object(m, "reconciled_state", return_value="running"),
        patch.object(m, "backend_for_name", return_value=(backend, {})),
        patch.object(m, "session_action", side_effect=action),
        patch.object(m, "sessions_dir", return_value=root),
        patch.object(m, "validate_session_timing_config", return_value=timing),
        patch.object(m.time, "monotonic", clock.monotonic),
        patch.object(m.time, "sleep", clock.sleep),
    ]
    return temp, state, clock, patches

def run_send(initial=None, message="send this\nwith two lines", **kwargs):
    temp, state, clock, patches = fixture(initial, **kwargs)
    try:
        with patches[0], patches[1], patches[2], patches[3], patches[4], patches[5], patches[6], patches[7], patches[8], patches[9], io.StringIO() as out, patch("sys.stdout", out):
            try: m.session_send("s", message)
            except Exception as exc: raise AssertionError((exc, state, clock.now)) from exc
            return state, clock
    finally: temp.cleanup()

state, clock = run_send()
assert state["enters"] == 1, state
assert clock.now >= .3, clock.now
assert [a for a in state["actions"] if a[0] == "send_text"] == [("send_text", ("send this\nwith two lines",))]
state, _ = run_send(outcome="swallow_once")
assert state["enters"] == 2, state
# A composer that clips the head of a long input shows our own message: one Enter.
rows = [f"Step {i:02d}: carry out the mapped task slice {i} and record evidence" for i in range(1, 15)]
long_message = "\n".join(rows)
state, _ = run_send(message=long_message, shows="\n  ".join(rows[-5:]))
assert state["enters"] == 1, state
# Foreign text, including a paste placeholder that was there before the send, is
# refused; a suggested placeholder alone is not input, so a bare nudge executes nothing.
for initial, call, expected in (
        (pane("unrelated prior text"), lambda: m.session_send("s", long_message), "nothing was typed or submitted"),
        (pane("[Pasted text #1]"), lambda: m.session_send("s", long_message), "nothing was typed or submitted"),
        (pane("run the tests", dim=True), lambda: m.session_nudge("s"), "nothing was submitted")):
    temp, state, _clock, patches = fixture(initial)
    try:
        with patches[0], patches[1], patches[2], patches[3], patches[4], patches[5], patches[6], patches[7], patches[8], patches[9], io.StringIO() as out, patch("sys.stdout", out):
            try: call()
            except RuntimeError as exc: result = str(exc)
            else: result = out.getvalue()
            assert expected in result, result
            assert not any(op in ("send_text", "send_keys") for op, _ in state["actions"]), state
    finally: temp.cleanup()
print("session submit policy: one Enter, one owned retry, clipped suffix, foreign text refused")
PY
