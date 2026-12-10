#!/usr/bin/env bash
# TASK-RSI-005: a busy Codex is never queued to, and a queued message is never
# queued twice (reliable-session-input Decision 6). The REAL composer
# classification, receipt reader and submit helpers run against a stateful
# substrate and a scratch transcript; no test-mode detection is involved.
set -euo pipefail
for name in $(compgen -e); do
  case "$name" in NOGG_*|NOGGING_*|HERDR_*|TMUX|TMUX_TMPDIR|TMUX_STUB_DIR|TMUX_STATEFUL_STUB) unset "$name" ;; esac
done
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
scratch=$(mktemp -d /tmp/nogg.XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export CODEX_HOME="$scratch/codex-home"
python3 - "$root" "$scratch" <<'PY'
import contextlib, io, json, pathlib, subprocess, sys, time as real_time
from importlib.machinery import SourceFileLoader
from types import SimpleNamespace
from unittest.mock import patch

root, scratch = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
sys.path.insert(0, str(root / "scripts/lib"))
m = SourceFileLoader("codex_queue_delivery", str(root / "scripts/nogg")).load_module()
assert not m._is_legacy_mock(), "the real verification path must run, not the test-mode bypass"
fixtures = root / "scripts/fixtures/codex-queue"
AMBIGUOUS = (fixtures / "synthetic-ambiguous-failure.stderr").read_text()

THREAD = "11111111-1111-1111-1111-111111111111"
CWD = str(scratch / "work")
EMPTY = "› \x1b[2mAsk Codex to do anything\x1b[0m\n"
MSG = "Claim Bead SPEC-1 and implement\nits mapped task — “quoted”."

def rollout(thread):
    d = scratch / "codex-home/sessions/2026/10/17"
    d.mkdir(parents=True, exist_ok=True)
    path = d / f"rollout-2026-10-17T00-00-00-{thread}.jsonl"
    meta = {"type": "session_meta", "payload": {"id": thread, "cwd": CWD, "timestamp": "2026-10-17T00:00:00.000Z"}}
    path.write_text("\n".join(json.dumps(r) for r in [meta]) + "\n")
    return path

def user_record(text):
    return {"type": "response_item", "payload": {"type": "message", "role": "user",
                                                  "content": [{"type": "input_text", "text": text}]}}

def append(path, record):
    with path.open("a") as fh:
        fh.write(json.dumps(record) + "\n")

class Clock:
    def __init__(self):
        self.now, self.events = 1000.0, []
    def monotonic(self): return self.now
    def sleep(self, seconds):
        self.now += seconds
        due = [e for e in self.events if e[0] <= self.now]
        self.events = [e for e in self.events if e[0] > self.now]
        for _, fn in due: fn()
    def at(self, delay, fn): self.events.append((self.now + delay, fn))
    def __getattr__(self, name): return getattr(real_time, name)

class Pane:
    """Stateful codex substrate: the pane text is data the test scripts drive."""
    def __init__(self, text=EMPTY):
        self.pane, self.typed, self.enters, self.keys = text, [], 0, []
        self.on_enter = lambda p: None
        self.capabilities = SimpleNamespace(capture_attributes=True, agent_status=True)
    def capture(self, ref, attributes=False): return self.pane
    def send_keys(self, ref, key, check=True):
        self.keys.append(key)
        if key == "enter":
            self.enters += 1
            self.on_enter(self)
    def send_text(self, ref, text):
        self.typed.append(text)
        self.pane = f"› {text.splitlines()[0]}\n" if "\n" not in text else "› " + text.replace("\n", "\n  ") + "\n"
    def agent_status(self, ref): return "idle"

def scenario(*, queue, pane=None):
    """Run one delivery; returns (result, calls, pane, path, clock, out)."""
    clock, pane, calls = Clock(), pane or Pane(), []
    path = rollout(THREAD)
    rec = {"name": "w", "agent": "codex", "working_dir": CWD, "codex_thread_id": THREAD}
    def fake_run(*args, **kw):
        assert args[:2] == ("codex", "queue") and "--thread" in args, args
        calls.append(args)
        r = queue(clock, pane, path, args)
        if isinstance(r, BaseException): raise r
        return SimpleNamespace(returncode=r[0], stdout=r[1], stderr=r[2])
    out, result = io.StringIO(), None
    with patch.object(m, "time", clock), patch.object(m, "run", fake_run), \
         patch.object(m, "backend_for_name", return_value=(pane, {})), \
         patch.object(m, "_require_running", return_value=(None, rec)), \
         patch.object(m, "load_session", return_value=(None, rec)), \
         patch.object(m, "tmux_has_session", return_value=True), \
         patch.object(m, "_capture_backend_status", return_value="idle"), \
         contextlib.redirect_stdout(out):
        try:
            m.session_send("w", MSG)
            result = "ok"
        except RuntimeError as exc:
            result = str(exc)
    return result, calls, pane, path, clock, out.getvalue()

OK = (0, "Queued message fake-msg-id.\n", "")
def accepted_with(effect):
    def queue(clock, pane, path, args):
        effect(clock, pane, path); return OK
    return queue
def assert_unverified(result, calls, pane, enters):
    assert "accepted the queued message" in result and "not typed or queued again" in result, result
    assert f"thread {THREAD[:8]}" in result and "receipt scan:" in result, result
    assert "session nudge" in result and MSG not in result, result
    assert len(calls) == 1, calls
    assert pane.typed == [] and pane.enters == enters, (pane.typed, pane.enters)

# Busy refuses without queueing; once idle, the message is queued exactly once.
queued = accepted_with(lambda c, p, path: append(path, user_record(MSG)))
r, calls, pane, *_ = scenario(queue=queued, pane=Pane("• Working (1s • esc to interrupt)\n› \n"))
assert "Codex is busy" in r and calls == [] and pane.typed == [] and pane.enters == 0, (r, calls)
r, calls, pane, *_, out = scenario(queue=queued)
assert r == "ok" and "sent to w (codex queue)" in out and len(calls) == 1 and pane.typed == [] and pane.enters == 0, (r, out)

# Accepted but unverified fails, and nothing is typed or queued again.
r, calls, pane, *_ = scenario(queue=accepted_with(lambda *a: None))
assert_unverified(r, calls, pane, 0)
# An ambiguous queue failure is not requeued and does not fall back to the pane.
r, calls, pane, *_ = scenario(queue=lambda *a: (1, "", AMBIGUOUS))
assert "queue call timed out or failed ambiguously" in r and len(calls) == 1 and pane.typed == [] and pane.enters == 0, r
print("session Codex queue delivery: ok")
PY
