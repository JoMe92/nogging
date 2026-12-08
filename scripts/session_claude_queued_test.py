#!/usr/bin/env python3
"""Claude Code 2.1.337 queued-message handoff remains verifiable."""
from importlib.machinery import SourceFileLoader
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
m = SourceFileLoader("session_claude_queued", str(ROOT / "scripts/nogg")).load_module()
fixtures = ROOT / "scripts/fixtures/claude-panes"
startup = (fixtures / "2.1.337-startup.txt").read_text()
queued = (fixtures / "2.1.337-busy-queued.txt").read_text()

assert m._claude_prompt_input(startup)[0] == "placeholder"
assert m._claude_queued_messages_notice(queued)
assert not m._claude_queued_messages_notice(queued.replace("esc to interrupt", "esc to cancel"))
assert not m._claude_queued_messages_notice(queued.replace("Press up to edit queued messages", "queued text"))

print("Claude Code 2.1.337 queued-message verification: ok")
