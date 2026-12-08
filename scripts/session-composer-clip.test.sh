#!/usr/bin/env bash
# Regression for #203: Claude's composer clips the HEAD of a long input (only the
# last visual rows stay visible), so delivery verification must recognise a visibly
# clipped view of the operation's own message and still refuse foreign text. The
# real composer classification and submit verification run against a stateful
# substrate; no test-mode bypass is involved.
set -euo pipefail
for name in $(compgen -e); do
  case "$name" in NOGG_*|NOGGING_*|HERDR_*|TMUX|TMUX_TMPDIR|TMUX_STUB_DIR|TMUX_STATEFUL_STUB) unset "$name" ;; esac
done
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python3 - "$root" <<'PY'
import sys
from importlib.machinery import SourceFileLoader
from types import SimpleNamespace
from unittest.mock import patch
from pathlib import Path

m = SourceFileLoader("composer_clip", f"{sys.argv[1]}/scripts/nogg").load_module()
assert not m._is_legacy_mock(), "the real verification path must run"
R = "─" * 30
EMPTY_CLAUDE, EMPTY_AGY = f"{R}\n❯ \n{R}\n", f"{R}\n> \n{R}\n"

ROWS = [f"Step {i:02d}: carry out the mapped task slice {i} and record evidence for it" for i in range(1, 15)]
assert len(ROWS) > 10
MSG = "\n".join(ROWS)

def claude_box(rows):
    return f"{R}\n❯ {rows[0]}\n" + "".join(f"  {r}\n" for r in rows[1:]) + f"{R}\n"
def agy_box(rows):
    return f"{R}\n> {rows[0]}\n" + "".join(f"  {r}\n" for r in rows[1:]) + f"{R}\n"

class Clock:
    now = 0.0
    def monotonic(self): return self.now
    def sleep(self, seconds): self.now += seconds

class Substrate:
    def __init__(self, attributes, agent, visible_rows, swallow=0, never=False):
        self.capabilities = SimpleNamespace(capture_attributes=attributes, agent_status=True)
        self.agent, self.visible, self.swallow, self.never = agent, visible_rows, swallow, never
        self.box = claude_box if agent == "claude" else agy_box
        self.empty = EMPTY_CLAUDE if agent == "claude" else EMPTY_AGY
        self.pane, self.typed, self.enters = self.empty, [], 0
    def capture(self, ref, attributes=False): return self.pane
    def send_text(self, ref, text):
        self.typed.append(text)
        self.pane = self.box(self.visible)       # head scrolled out of the composer
    def send_keys(self, ref, key, check=True):
        if key == "enter":
            self.enters += 1
            if not self.never and self.enters > self.swallow:
                self.pane = self.empty
    def agent_status(self, ref): return "idle"

def deliver(sub, agent, message=MSG):
    clock = Clock()
    rec = {"name": "w", "agent": agent}
    try:
        with patch.object(m, "time", SimpleNamespace(monotonic=clock.monotonic, sleep=clock.sleep, time=clock.monotonic)), \
             patch.object(m, "backend_for_name", return_value=(sub, {})):
            m._deliver_pane_locked("w", agent, message, baseline_status="idle")
        return "ok"
    except RuntimeError as exc:
        return str(exc)

# The visible height depends on the pane (7 rows in the archive-planner failure,
# Claude Code 2.1.302 at 120 columns), so several heights must all be recognised.
for visible_rows in (8, 7, 5):
    tail = ROWS[-visible_rows:]
    for attributes in (True, False):
        # The fixture itself must be a clipped suffix of the message.
        probe = m._claude_prompt_box_text(claude_box(tail))
        assert MSG.endswith(probe.replace("\n  ", "\n").strip()) and len(probe) < len(MSG)

        # A clipped long Claude input is this operation's own message: one Enter, no retype.
        sub = Substrate(attributes, "claude", tail)
        assert deliver(sub, "claude") == "ok" and sub.enters == 1 and sub.typed == [MSG], (visible_rows, attributes, sub.enters)

        # A swallowed first Enter is retried once while the clipped text is still pending.
        sub = Substrate(attributes, "claude", tail, swallow=1)
        assert deliver(sub, "claude") == "ok" and sub.enters == 2 and sub.typed == [MSG], (visible_rows, attributes, sub.enters)

        # Never submitted: fails after exactly one retry, never claiming success.
        sub = Substrate(attributes, "claude", tail, never=True)
        result = deliver(sub, "claude")
        assert result != "ok" and sub.enters == 2 and sub.typed == [MSG], (visible_rows, attributes, result, sub.enters)

        # Foreign text of the same height is refused before any Enter.
        foreign = [f"Operator draft row {i:02d}: unrelated words that are not the kickoff" for i in range(visible_rows)]
        sub = Substrate(attributes, "claude", foreign)
        result = deliver(sub, "claude")
        assert "did not hold exactly the message" in result and sub.enters == 0, (visible_rows, attributes, result)

        # A tall box whose rows start with foreign text is not a suffix either.
        sub = Substrate(attributes, "claude", ["Operator note first"] + tail[1:])
        result = deliver(sub, "claude")
        assert "did not hold exactly the message" in result and sub.enters == 0, (visible_rows, attributes, result)

    # Antigravity's framed composer is checked through the same plain-box classification.
    sub = Substrate(False, "antigravity", tail)
    assert deliver(sub, "antigravity") == "ok" and sub.enters == 1 and sub.typed == [MSG]
    sub = Substrate(False, "antigravity", tail, never=True)
    assert deliver(sub, "antigravity") != "ok" and sub.enters == 2
    sub = Substrate(False, "antigravity", [f"Foreign row {i:02d} not from the kickoff text at all" for i in range(visible_rows)])
    assert "did not hold exactly the message" in deliver(sub, "antigravity") and sub.enters == 0

# A tail too short to be identifying (under 40 characters) is never accepted as clipping.
short_msg = "\n".join(ROWS[:-1] + ["ok, thanks"])
sub = Substrate(True, "claude", ["ok, thanks"])
assert "did not hold exactly the message" in deliver(sub, "claude", short_msg) and sub.enters == 0

# Unit boundaries of the matcher.
assert m._composer_text_matches(MSG, MSG)
assert not m._composer_text_matches("short tail", "a long message with a short tail")

# Claude Code 2.1.337's idle composer can omit both the `❯` marker and the
# closing rule. This fixture contains only the composer and footer; its text is
# invented, never copied from a live pane.
single_rule = Path(sys.argv[1] + "/scripts/fixtures/claude-panes/2.1.337-single-rule-input.txt").read_text()
assert m._claude_prompt_box_text(single_rule) == "Invented scheduled status check"
assert m._claude_prompt_input(single_rule) == ("input", "Invented scheduled status check")
empty_single_rule = R + "\n\n  ⏵⏵ bypass permissions on (shift+tab to cycle) · ← for agents\n"
assert m._claude_prompt_input(empty_single_rule) == ("empty", "")
assert m._claude_prompt_input(R + "\nInvented text\nunknown footer\n")[0] == "unknown"
single_rule_substrate = Substrate(True, "claude", [])
with patch.object(m, "backend_for_name", return_value=(single_rule_substrate, {})), \
     patch.object(m, "session_pane_text", return_value=single_rule):
    assert m._delivery_composer_state("w", "claude", "Invented scheduled status check") == "pending"
    assert m._delivery_composer_state("w", "claude", "different invented text") == "other"
print("session composer clip: ok")
PY
