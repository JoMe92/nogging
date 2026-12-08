#!/usr/bin/env bash
# TASK-RSI-006 (Decision 7): kickoff is idempotent per launch, and a crash
# between typing and the outcome leaves a pending record that is never replayed.
# The real readiness, composer and delivery code runs against the real tmux
# backend through its patched transport, with a fake monotonic clock.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-agents.sh"; use_agent_stubs
for name in $(compgen -e); do
  case "$name" in NOGG_*|NOGGING_*|HERDR_*|TMUX|TMUX_TMPDIR|TMUX_STUB_DIR|TMUX_STATEFUL_STUB) unset "$name" ;; esac
done
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
export CODEX_HOME="$scratch/codex"
python3 - "$root" "$scratch" <<'PY'
import hashlib, io, json, re, sys, textwrap
from contextlib import redirect_stderr, redirect_stdout
from importlib.machinery import SourceFileLoader
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

root, scratch = Path(sys.argv[1]), Path(sys.argv[2])
m = SourceFileLoader("session_kickoff_delivery", str(root / "scripts/nogg")).load_module()
assert not m._is_legacy_mock(), "the real readiness and delivery path must run"
CLAUDE = root / "scripts/fixtures/claude-panes"
CLAUDE_READY = (CLAUDE / "startup-ready.txt").read_text()
RULE = "\x1b[38;5;244m" + "─" * 80
OSC_RE = re.compile(r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)")
def plain(text): return m._ANSI_RE.sub("", OSC_RE.sub("", text))


# --- stateful runtime behind the real backend classes ------------------------
class Clock:
    def __init__(self): self.now = 0.0
    def monotonic(self): return self.now
    def sleep(self, seconds): self.now += max(seconds, 0)
    def time(self): return 1_800_000_000 + self.now

def with_composer(pane, text):
    """Render typed `text` into the pane's composer like Claude does."""
    rows = textwrap.wrap(text, 70) or [""]
    lines = pane.splitlines()
    rules = [i for i, ln in enumerate(lines) if m._PROMPT_RULE_RE.match(m._ANSI_RE.sub("", ln))]
    body = ["\x1b[39m❯\xa0" + rows[0]] + ["  " + r for r in rows[1:]]
    return "\n".join(lines[:rules[-2] + 1] + body + lines[rules[-1]:]) + "\n"

AFTER_SUBMIT = f"{RULE}\n\x1b[39m❯\xa0\n{RULE}\n  ⏵⏵ bypass permissions on · esc to interrupt\n"
PANE_ROWS = 40

class Clock:
    def __init__(self): self.now = 0.0
    def monotonic(self): return self.now
    def sleep(self, seconds): self.now += max(seconds, 0)
    def time(self): return 1_800_000_000 + self.now

class Runtime:
    """One Claude pane: typing and submission."""
    def __init__(self):
        self.text, self.submitted, self.typed, self.keys = None, False, [], []
    def capture(self, attributes):
        pane = AFTER_SUBMIT if self.submitted else CLAUDE_READY
        if not self.submitted and self.text is not None:
            pane = with_composer(pane, self.text)
        rows = pane.rstrip("\n").split("\n")
        pane = "\n".join(rows + [""] * (PANE_ROWS - len(rows))) + "\n"   # capture-pane lists every row
        return pane if attributes else plain(pane)
    def type(self, text):
        self.typed.append(text)
        self.text = (self.text or "") + text
    def key(self, key):
        self.keys.append(key)
        if key == "enter" and self.text:
            self.submitted = True
        elif key in ("ctrl+u", "backspace"):
            self.text = None

def ok(stdout=""): return SimpleNamespace(returncode=0, stdout=stdout, stderr="")

def tmux_transport(rt):
    """The tmux command transport (`scripts/nogg`'s `tmux`) for one pane."""
    names = {"Enter": "enter", "C-u": "ctrl+u", "BSpace": "backspace", "Escape": "escape", "C-c": "ctrl+c"}
    buffers = {}
    def tmux(*args, check=True, stdin=None):
        op = args[0]
        if op == "list-sessions": return ok("w\n")
        if op == "has-session": return ok()
        if op == "capture-pane": return ok(rt.capture("-e" in args))
        if op == "display-message": return ok("4242\n")
        if op == "load-buffer": buffers[args[2]] = stdin; return ok()
        if op == "paste-buffer": rt.type(buffers.pop(args[args.index("-b") + 1])); return ok()
        if op == "delete-buffer": return ok()
        if op == "send-keys": rt.key(names[args[-1]]); return ok()
        raise AssertionError(args)
    return tmux

class World:
    """A session record plus its runtime, wired into scripts/nogg."""
    count = 0
    def __init__(self):
        World.count += 1
        self.clock, self.rt = Clock(), Runtime()
        self.dir = scratch / f"world-{World.count}"
        self.cfg = {**m.CFG, "session_state_dir": str(self.dir / "sessions")}
        log_path = self.dir / "w.log"
        rec = {"name": "w", "agent": "claude", "role": "lead", "bead_id": "SPEC-test", "state": "running",
               "started_at": m.now(), "working_dir": str(self.dir), "backend": "tmux",
               "backend_ref": {"name": "w", "socket": "nogg-kickoff-unused"},
               "session_pid": 4242, "session_pid_start": "1", "session_pid_ns": "pid:[0]",
               "log_path": str(log_path)}
        self.path = self.dir / "sessions" / "w.json"
        with patch.object(m, "CFG", self.cfg):
            m.write_session(m.sessions_dir() / "w.json", rec)
        log_path.write_text("")
    def record(self): return json.loads(self.path.read_text())
    def run(self, fn, *args):
        clock = SimpleNamespace(monotonic=self.clock.monotonic, sleep=self.clock.sleep, time=self.clock.time)
        with patch.object(m, "CFG", self.cfg), patch.object(m, "time", clock), \
             patch.object(m, "bead_change", return_value="reliable-session-input"), \
             patch.object(m, "tmux", tmux_transport(self.rt)), \
             redirect_stderr(io.StringIO()), redirect_stdout(io.StringIO()):
            try:
                return ("ok", fn("w", *args))
            except RuntimeError as exc:
                return ("error", str(exc))


KICKOFF = m._compose_kickoff_message("SPEC-test", "reliable-session-input")

def digest(text): return hashlib.sha256(text.encode()).hexdigest()
def delivery(world): return world.record().get("kickoff_delivery")

def assert_delivered(world, message=KICKOFF, status="submitted"):
    """The record holds identity, never the instruction; kickoff_sent_at follows success only."""
    rec, kd = world.record(), world.record().get("kickoff_delivery")
    assert kd and kd["status"] == status and kd["message_sha256"] == digest(message), kd
    assert kd["launch"] == m._launch_identity(rec) and kd["at"], kd
    assert message not in world.path.read_text(), "the plaintext instruction must never be stored"
    assert bool(rec.get("kickoff_sent_at")) == (status == "submitted"), (status, rec.get("kickoff_sent_at"))

def enters(world): return [k for k in world.rt.keys if k == "enter"]

# Delivered once and verified; a confirmed repeat is a no-op.
w = World()
assert w.run(m.session_kickoff) == ("ok", "delivered")
assert w.rt.typed == [KICKOFF] and len(enters(w)) == 1
assert_delivered(w)
assert w.run(m.session_kickoff) == ("ok", "noop")
assert len(w.rt.typed) == 1 and len(enters(w)) == 1

# A crash between pending and the outcome leaves the record pending, and a repeat treats it like unverified.
w = World()
with patch.object(m, "CFG", w.cfg):
    m._write_kickoff_delivery("w", {"message_sha256": digest(KICKOFF), "launch": m._launch_identity(w.record()),
                                     "status": "pending", "at": m.now()})
outcome, value = w.run(m.session_kickoff)
assert outcome == "error" and "already attempted (pending)" in value and not w.rt.typed, value
assert delivery(w)["status"] == "unverified"

print("session kickoff delivery: ok")
PY
