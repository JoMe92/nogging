#!/usr/bin/env python3
"""Claude Code 2.1.337 queued-message handoff remains verifiable."""
from importlib.machinery import SourceFileLoader
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
m = SourceFileLoader("session_claude_queued", str(ROOT / "scripts/nogg")).load_module()
fixtures = ROOT / "scripts/fixtures/claude-panes"
startup = (fixtures / "2.1.337-startup.txt").read_text()
queued = (fixtures / "2.1.337-busy-queued.txt").read_text()

assert m._claude_prompt_input(startup)[0] == "placeholder"
assert m._claude_queued_messages_notice(queued)
assert not m._claude_queued_messages_notice(queued.replace("esc to interrupt", "esc to cancel"))
assert not m._claude_queued_messages_notice(queued.replace("Press up to edit queued messages", "queued text"))

# Herdr can leave its agent status unchanged while the busy Claude UI replaces
# the submitted composer with the queue notice. Only a previously verified
# pending message permits that exact state to confirm submission.
backend = SimpleNamespace(capabilities=SimpleNamespace(capture_attributes=True))
with patch.object(m, "backend_for_name", return_value=(backend, {})), \
     patch.object(m, "session_action", return_value="idle"), \
     patch.object(m, "session_pane_text", return_value=queued):
    assert m._submission_observation("fixture", "claude", "the sent kickoff", "idle", True) == "submitted"
    assert m._submission_observation("fixture", "claude", "the sent kickoff", "idle", False) != "submitted"

# A superficially similar prompt without the active busy marker is ambiguous.
ambiguous = queued.replace("esc to interrupt", "esc to cancel")
with patch.object(m, "backend_for_name", return_value=(backend, {})), \
     patch.object(m, "session_action", return_value="idle"), \
     patch.object(m, "session_pane_text", return_value=ambiguous):
    assert m._submission_observation("fixture", "claude", "the sent kickoff", "idle", True) != "submitted"

print("Claude Code 2.1.337 queued-message verification: ok")
