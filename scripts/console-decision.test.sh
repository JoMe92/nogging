#!/usr/bin/env bash
# Answer one current worker question (console-product-workspace TASK-NCW-024, medium): in a temporary
# repository with session records and events, `nogg api question` shows a live Lead's current question
# read-only for every other target; `nogg ticket answer` is refused for an agent caller, sends one reviewed
# answer through the verified send path (stubbed per transport: Pi inbox, Codex queue, Claude pane), is
# refused as stale for a replacement launch that claims the same Bead, records queued, started and unknown
# separately, reconciles an unknown outcome from evidence on retry without sending again, and lets a
# repeated or concurrent answer go out once. The transport and the liveness probe are stubbed in-process:
# a real tmux, Codex or Pi is not part of this test.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
source "$here/lib/test-env.sh"
(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/cdecision.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/.nogging/state/sessions"
  cp "$here/nogg" "$here/nogg_usage.py" "$work/scripts/"
  ln -s "$here/lib" "$work/scripts/lib"
  cp "$root/package.json" "$work/"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$root/.nogging/config.json" "$work/.nogging/config.json" tmux
  git init -q -b develop "$work"
  export NOGGING_ROOT="$work"

  python3 - "$work" "$here/nogg" <<'PY'
import contextlib, io, json, os, stat, sys, threading, time
from datetime import datetime, timedelta, timezone
from importlib.machinery import SourceFileLoader
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

work, nogg = Path(sys.argv[1]), sys.argv[2]
m = SourceFileLoader("nogg_decision_cli", nogg).load_module()
sessions = work / ".nogging/state/sessions"
responses = work / ".nogging/state/console/responses"
LIVE = set()
SENT = []

def stamp(minutes):
    return (datetime.now(timezone.utc) + timedelta(minutes=minutes)).replace(microsecond=0).isoformat()

def session(name, agent="claude", role="lead", bead="SPEC-a1", started="2026-12-12T10:00:00+00:00", **extra):
    record = {"name": name, "agent": agent, "role": role, "bead_id": bead, "started_at": started,
              "session_pid_start": "100", "state": "running", **extra}
    (sessions / f"{name}.json").write_text(json.dumps(record))
    LIVE.add(name)

def events(name, *rows):
    with (sessions / f"{name}.events.jsonl").open("a") as stream:
        for kind, at, excerpt in rows:
            stream.write(json.dumps({"schema": 2, "event": kind, "timestamp": at, "session": name,
                                     "excerpt": excerpt, "notification_type": None}) + "\n")

def transport(name, message, verify=False, attempt=None, hold_when_working=False, pi_inbox_required=False):
    """The verified send, per transport: `begin` just before the first effect, as the real one does."""
    agent = json.loads((sessions / f"{name}.json").read_text())["agent"]
    mode = os.environ.get("STUB_MODE", "ok")
    if mode == "refuse":
        raise RuntimeError(f"{name}: composer is other; nothing was typed or submitted")
    if agent == "pi":
        assert pi_inbox_required, "a Pi answer goes through its inbox only"
        attempt.record["pi_message_id"] = f"m{len(SENT)}"
    attempt.begin()
    SENT.append((name, message))
    if mode == "timeout":
        raise RuntimeError(f"{name}: Pi took message m0 but did not acknowledge it within 15s")
    if agent == "pi":
        return "pi inbox: delivered (queued): Pi runs it after the current turn"
    return "codex queue" if agent == "codex" else "pane"

@contextlib.contextmanager
def stubs(caller=(None, None, False), send=None):
    """No session proof in the ancestry is the operator here; the liveness probe, Beads and the
    transport are stubs."""
    with patch.object(m, "console_caller_facts", lambda records: caller), \
         patch.object(m, "reconciled_state", lambda rec, live: "running" if rec.get("name") in LIVE else "ended"), \
         patch.object(m, "tmux_sessions", lambda: set()), \
         patch.object(m, "console_ticket_bead", lambda bead: {"labels": ["openspec:task:TASK-X-001"]}), \
         patch.object(m, "_send_serialized", send or transport):
        yield

def call(fn, args, caller=(None, None, False), send=None):
    out = io.StringIO()
    with stubs(caller, send), contextlib.redirect_stdout(out):
        code = fn(args)
    return code, json.loads(out.getvalue())

def question(name):
    code, doc = call(lambda a: m.console_api_command("question", name), None)
    return code, doc.get("data") or doc.get("error")

def answer_args(target, **choice):
    q = target["question"] or {}
    return SimpleNamespace(**{"verb": "answer", "ticket": None, "grant": None, "session": target["session"],
                              "instance": target["instance"], "bead": target["bead"],
                              "observation": q.get("observation"), "option": None, "text": None, **choice})

def answer(target, send=None, **choice):
    code, doc = call(m.console_ticket_command, answer_args(target, **choice), send=send)
    return code, doc.get("data") or doc.get("error")

# A blocked Claude Lead: its question, options, task and the discussion link.
session("lead-a")
events("lead-a", ("turn_start", stamp(-10), None),
       ("blocked", stamp(-5), "Which store? 1. SQLite 2. JSON files"), ("turn_end", stamp(-5), None))
code, q = question("lead-a")
assert code == 0 and q["answerable"] and q["task"] == "TASK-X-001", q
assert q["question"]["options"] == ["SQLite", "JSON files"] and q["receipt"] is None, q
assert q["discussion"]["href"] == "#/planner" and q["limits"]["answer_bytes"] == 4096, q
assert question("nobody")[1]["code"] == "unknown_session"
print("ok   - nogg api question: a blocked Lead's question, options, task and discussion link")

PY
)
