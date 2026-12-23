#!/usr/bin/env bash
# Read one current worker question (console-product-workspace TASK-NCW-024, medium): in a temporary
# repository with session records and events, `nogg api question` shows a live Lead's current question
# read-only: its options, task and discussion link, and why an unverified Pi, a dialog, a Codex launch
# without a pane capture path or a herdr pane is not answerable. The liveness probe is stubbed
# in-process: a real tmux, Codex or Pi is not part of this test. (The write side, `nogg ticket answer`,
# left with the Console in TASK-T3R-008.)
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
import contextlib, fcntl, io, json, os, stat, sys, threading, time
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

@contextlib.contextmanager
def stubs(caller=(None, None, False)):
    """No session proof in the ancestry is the operator here; the liveness probe and Beads are stubs."""
    with patch.object(m, "console_caller_facts", lambda records: caller), \
         patch.object(m, "reconciled_state", lambda rec, live: "running" if rec.get("name") in LIVE else "ended"), \
         patch.object(m, "tmux_sessions", lambda: set()), \
         patch.object(m, "console_ticket_bead", lambda bead: {"labels": ["openspec:task:TASK-X-001"]}):
        yield

def call(fn, args, caller=(None, None, False)):
    out = io.StringIO()
    with stubs(caller), contextlib.redirect_stdout(out):
        code = fn(args)
    return code, json.loads(out.getvalue())

sys.path.insert(0, str(Path(nogg).parent / "lib"))
from console_api_test import validate_subset  # noqa: E402
SCHEMA = json.loads((Path(nogg).parents[1] / "schemas/console-api/v1/question.schema.json").read_text())

def question(name):
    code, doc = call(lambda a: m.console_api_command("question", name), None)
    assert validate_subset(doc, SCHEMA, SCHEMA), doc   # every reading keeps the published contract
    return code, doc.get("data") or doc.get("error")

# Options are derived from exactly the capped, cleaned excerpt the Console displays.
session("capped-options", bead="SPEC-cap")
events("capped-options", ("blocked", stamp(-4), "Choose 1. shown 2. also shown " + "x" * 300 + " 3. hidden"))
_, capped = question("capped-options")
assert len(capped["question"]["text"]) <= 300 and len(capped["question"]["options"]) == 2, capped
print("ok   - options are parsed from the same capped excerpt the Console shows")

# A Codex launch without a pane capture path is read-only for free answers.
session("codex-no-pane", agent="codex", bead="SPEC-no-pane")
events("codex-no-pane", ("blocked", stamp(-3), "Choose?"))
with patch.object(m, "backend_for_name", lambda name: (SimpleNamespace(capabilities=SimpleNamespace(capture_attributes=False)), name)):
    _, no_pane = question("codex-no-pane")
    assert not no_pane["answerable"] and no_pane["reason"] == "unsupported_agent", no_pane
print("ok   - a Codex target without a verified pane is read-only")

# Herdr can capture a pane but its send-text CLI puts text in argv, so free answers must stop before it.
from session_backend_herdr import HerdrBackend
herdr_argv = []
def herdr_run(*argv, **kwargs):
    herdr_argv.append(list(argv))
    return SimpleNamespace(returncode=0, stdout="", stderr="")
herdr = HerdrBackend({"session_herdr_command": "herdr", "session_repository_root": str(work)}, herdr_run)
herdr._target = lambda _ref: "pane-1"
assert herdr.capabilities.capture_attributes and not herdr.capabilities.send_text_from_stdin
session("codex-herdr", agent="codex", bead="SPEC-herdr", backend="herdr")
events("codex-herdr", ("blocked", stamp(-3), "Choose?"))
with patch.object(m, "backend_for_name", lambda _name: (herdr, {"herdr_session": "nogging"})):
    _, herdr_view = question("codex-herdr")
    assert not herdr_view["answerable"] and herdr_view["reason"] == "unsupported_agent", herdr_view
assert not herdr_argv, herdr_argv
print("ok   - herdr is read-only for free answers: its send-text CLI would put text in argv")

# More than the old filename scan limit: the newest attempt wins even when its key sorts last.
import console_decision as decision
session("receipt-many", bead="SPEC-receipts")
events("receipt-many", ("blocked", stamp(-3), "Proceed?"))
_, many = question("receipt-many")
responses.mkdir(mode=0o700, parents=True, exist_ok=True)
prefix = decision.launch_key(many["session"], many["instance"])
for index in range(61):
    issue = prefix + f"{index:016x}"
    path = responses / f"{issue}.json"
    attempted = "2026-12-12T12:30:00+02:00" if index == 60 else f"2026-12-12T10:{index:02d}:00+00:00"
    path.write_text(json.dumps({"session": many["session"], "instance": many["instance"],
                                "attempted_at": attempted, "state": "started", "digest": str(index)}))
    os.chmod(path, 0o600)
_, latest = question("receipt-many")
assert latest["receipt"]["digest"] == "59", latest["receipt"]
print("ok   - receipt selection compares attempt time across all launch receipts")
for path in responses.glob(f"{prefix}*.json"):
    path.unlink()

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

# Role restrictions and unsupported targets stay read-only.
session("pi-pane", agent="pi", bead="SPEC-a3")
events("pi-pane", ("blocked", stamp(-4), "Help?"))
session("dialog-a", bead="SPEC-a4")
events("dialog-a", ("needs_input", stamp(-4), "Allow Bash?"))
# The full matrix of reasons is console_decision_test.py's; here the two only nogg can show end to end.
for name, reason in (("pi-pane", "unsupported_agent"), ("dialog-a", "dialog_question")):
    _, view = question(name)
    assert not view["answerable"] and view["reason"] == reason, (name, view)
print("ok   - nogg api question: an unverified Pi and a dialog are read-only")
PY
)
