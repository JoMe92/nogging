#!/usr/bin/env bash
# TASK-HSS-005: session nudge --message clears wrapped pending input row-by-row, then submits (Decision 6, N2).
set -euo pipefail
for name in $(compgen -e); do
  case "$name" in NOGG_*|NOGGING_*|HERDR_*|TMUX|TMUX_TMPDIR) unset "$name" ;; esac
done
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python3 - "$root" <<'PY'
import contextlib
import io
import pathlib
import sys
from importlib.machinery import SourceFileLoader
from types import SimpleNamespace
from unittest.mock import patch

root = pathlib.Path(sys.argv[1])
# Load scripts/nogg as nudge_clear
m = SourceFileLoader("nudge_clear", str(root / "scripts/nogg")).load_module()

# Load fixtures
fixtures_dir = root / "scripts/fixtures/claude-panes"
empty_fix = (fixtures_dir / "empty.txt").read_text()
two_row_fix = (fixtures_dir / "two-row-wrapped.txt").read_text()
one_row_fix = (fixtures_dir / "ctrl-u-cleared-one-row.txt").read_text()

# Verify classification of the derived fixtures
assert m._claude_prompt_input(two_row_fix)[0] == "input"
assert m._claude_prompt_input(one_row_fix)[0] == "input"

class StatefulSubstrate:
    def __init__(self):
        self.name = "tmux"
        self.capabilities = SimpleNamespace(capture_attributes=True, agent_status=True)
        self.pane = empty_fix
        self.actions = []
        self.text_typed = []
        self.enters_sent = 0
        self.ctrl_u_sent = 0
        self.backspace_sent = 0
        self.custom_handler = None

    def capture(self, ref, attributes=False):
        self.actions.append(("capture", attributes))
        return self.pane

    def send_keys(self, ref, key, check=True):
        self.actions.append(("send_keys", key))
        if key == "ctrl+u":
            self.ctrl_u_sent += 1
        elif key == "backspace":
            self.backspace_sent += 1
        elif key == "enter":
            self.enters_sent += 1

        if self.custom_handler:
            self.custom_handler(self, "send_keys", key)

    def send_text(self, ref, text):
        self.actions.append(("send_text", text))
        self.text_typed.append(text)
        if self.custom_handler:
            self.custom_handler(self, "send_text", text)

    def agent_status(self, ref):
        self.actions.append(("agent_status",))
        return "idle"

# Wrapped input is cleared by repeated ctrl+u, then the exact message is typed and submitted.
R = '─' * 30
sub = StatefulSubstrate()
sub.pane = two_row_fix
def handler(s, action, val):
    if action == "send_keys" and val == "ctrl+u":
        if s.pane == two_row_fix:
            s.pane = one_row_fix
        elif s.pane == one_row_fix:
            s.pane = empty_fix
    elif action == "send_text":
        s.pane = f"{R}\n❯ {val}\n{R}\n"
    elif action == "send_keys" and val == "enter":
        s.pane = empty_fix

sub.custom_handler = handler
rec = {"name": "s1", "agent": "claude"}
buf = io.StringIO()
with patch.object(m, "_require_running", return_value=(None, rec)), \
     patch.object(m, "backend_for_name", return_value=(sub, {})), \
     patch.object(m.time, "sleep"), \
     contextlib.redirect_stdout(buf):
    m.session_nudge(rec["name"], "continue with the next task")

assert "nudged s1" in buf.getvalue()
assert sub.ctrl_u_sent == 2, f"expected 2 ctrl+u, got {sub.ctrl_u_sent}"
assert sub.backspace_sent == 0
assert sub.text_typed == ["continue with the next task"]
assert sub.enters_sent >= 1

print("ok - session nudge clears wrapped input and submits")
PY
