#!/usr/bin/env bash
# Answer one current worker question (console-product-workspace TASK-NCW-024, medium): in a temporary
# repository with session records and events, `nogg api question` shows a live Lead's current question
# read-only for every other target; `nogg ticket answer` is refused for an agent caller, sends one reviewed
# answer through the verified send path (stubbed per transport: Pi inbox, Codex queue/verified pane, Claude pane), is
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

def transport(name, message, verify=False, attempt=None, hold_when_working=False, pi_inbox_required=False,
              codex_queue=True):
    """The verified send, per transport: `begin` just before the first effect, as the real one does."""
    agent = json.loads((sessions / f"{name}.json").read_text())["agent"]
    mode = os.environ.get("STUB_MODE", "ok")
    if mode == "refuse":
        raise RuntimeError(f"{name}: composer is other; nothing was typed or submitted")
    if agent == "pi":
        assert pi_inbox_required, "a Pi answer goes through its inbox only"
        attempt.record["pi_message_id"] = f"{len(SENT) + 1}-{'ab' * 4}"
    attempt.begin()
    SENT.append((name, message))
    if mode == "timeout":
        raise RuntimeError(f"{name}: Pi took message m0 but did not acknowledge it within 15s")
    if agent == "pi":
        return "pi inbox: delivered (queued): Pi runs it after the current turn"
    return "codex queue" if agent == "codex" and codex_queue else "pane"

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

sys.path.insert(0, str(Path(nogg).parent / "lib"))
from console_api_test import validate_subset  # noqa: E402
SCHEMA = json.loads((Path(nogg).parents[1] / "schemas/console-api/v1/question.schema.json").read_text())

def question(name):
    code, doc = call(lambda a: m.console_api_command("question", name), None)
    assert validate_subset(doc, SCHEMA, SCHEMA), doc   # every reading keeps the published contract
    return code, doc.get("data") or doc.get("error")

def answer_args(target, **choice):
    q = target["question"] or {}
    return SimpleNamespace(**{"verb": "answer", "ticket": None, "grant": None, "session": target["session"],
                              "instance": target["instance"], "bead": target["bead"],
                              "observation": q.get("observation"), "option": None, "text": None, **choice})

def answer(target, send=None, **choice):
    code, doc = call(m.console_ticket_command, answer_args(target, **choice), send=send)
    return code, doc.get("data") or doc.get("error")

# Options are derived from exactly the capped, cleaned excerpt the Console displays.
session("capped-options", bead="SPEC-cap")
events("capped-options", ("blocked", stamp(-4), "Choose 1. shown 2. also shown " + "x" * 300 + " 3. hidden"))
_, capped = question("capped-options")
assert len(capped["question"]["text"]) <= 300 and len(capped["question"]["options"]) == 2, capped
code, hidden = answer(capped, option=3)
assert code == 1 and hidden["code"] == "bad_field", hidden
print("ok   - options are parsed from the same capped excerpt the Console shows")

# A Codex launch without a pane capture path is read-only for free answers.
session("codex-no-pane", agent="codex", bead="SPEC-no-pane")
events("codex-no-pane", ("blocked", stamp(-3), "Choose?"))
with patch.object(m, "backend_for_name", lambda name: (SimpleNamespace(capabilities=SimpleNamespace(capture_attributes=False)), name)):
    _, no_pane = question("codex-no-pane")
    assert not no_pane["answerable"] and no_pane["reason"] == "unsupported_agent", no_pane
    code, refused = answer(no_pane, text="keep it")
assert code == 1 and refused["code"] == "not_eligible", refused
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
def herdr_transport(name, message, verify=False, attempt=None, **_kwargs):
    attempt.begin()
    herdr.send_text({"herdr_session": "nogging"}, message)
    return "pane"
with patch.object(m, "backend_for_name", lambda _name: (herdr, {"herdr_session": "nogging"})):
    _, herdr_view = question("codex-herdr")
    assert not herdr_view["answerable"] and herdr_view["reason"] == "unsupported_agent", herdr_view
    code, herdr_refusal = answer(herdr_view, send=herdr_transport, text="synthetic private answer")
assert code == 1 and herdr_refusal["code"] == "not_eligible", herdr_refusal
assert not herdr_argv and all("synthetic private answer" not in arg for argv in herdr_argv for arg in argv), herdr_argv
print("ok   - herdr refuses free answers before send-text can put text in argv")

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

# The age sweep must leave a lock held by an answer operation in place.
held = responses / ("f" * 32 + ".lock")
held.touch()
old = time.time() - 40 * 86400
os.utime(held, (old, old))
lock_fd = os.open(held, os.O_RDONLY)
fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
m.console_sweep_receipts(responses, lambda: datetime.now(timezone.utc))
assert held.exists(), "sweep removed a held lock"
os.close(lock_fd)
held.unlink()
print("ok   - receipt sweep preserves a held lock")

# A held per-receipt lock protects the receipt itself; after release the stale receipt can be swept.
issue = "e" * 32
receipt_path = responses / f"{issue}.json"
receipt_path.write_text("{}")
os.chmod(receipt_path, 0o600)
os.utime(receipt_path, (old, old))
receipt_lock = responses / f"{issue}.lock"
lock_fd = os.open(receipt_lock, os.O_RDWR | os.O_CREAT, 0o600)
fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
m.console_sweep_receipts(responses, lambda: datetime.now(timezone.utc))
assert receipt_path.exists(), "sweep removed a receipt while its issue lock was held"
os.close(lock_fd)
m.console_sweep_receipts(responses, lambda: datetime.now(timezone.utc))
assert not receipt_path.exists(), "an unlocked stale receipt was not swept"
print("ok   - receipt deletion is serialized by its issue lock")

# The scan consumes at most the configured number of directory entries, not a fully sorted snapshot.
bounded = work / "bounded-sweep"
bounded.mkdir()
bounded_paths = []
for issue in ("1" * 32, "2" * 32):
    path = bounded / f"{issue}.json"
    path.write_text("{}")
    os.utime(path, (old, old))
    bounded_paths.append(path)
first = next(bounded.iterdir())
limit = m.RESPONSES_SWEPT
m.RESPONSES_SWEPT = 1
m.console_sweep_receipts(bounded, lambda: datetime.now(timezone.utc))
m.RESPONSES_SWEPT = limit
assert not first.exists() and sum(path.exists() for path in bounded_paths) == 1, bounded_paths
print("ok   - receipt sweep bounds its directory scan")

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
    code, refused = answer(view, option=1)
    assert code == 1 and refused["code"] == "not_eligible", (name, refused)
assert not SENT and not (responses.exists() and any(responses.glob("*.json")))
print("ok   - nogg ticket answer: an unverified Pi and a dialog are read-only")

# An agent caller is refused before anything is read or sent.
session_caller = ({"name": "lead-a", "role": "lead"}, None, False)
args = SimpleNamespace(verb="answer", ticket=None, grant=None, session="lead-a", instance=q["instance"],
                       bead="SPEC-a1", observation=q["question"]["observation"], option=1, text=None)
code, doc = call(m.console_ticket_command, args, caller=session_caller)
assert code == 1 and doc["error"]["code"] == "not_allowed" and not SENT, doc

operator = contextlib.nullcontext
# The operator answers with option 1: started, one message, a private receipt without the text.
with operator():
    code, done = answer(q, option=1)
    assert code == 0 and done["result"] == "started" and done["route"] == "pane" and not done["repeat"], done
    assert len(SENT) == 1 and '"Option 1: SQLite"' in SENT[0][1] and q["question"]["observation"] in SENT[0][1], SENT
    files = list(responses.glob("*.json"))
    assert len(files) == 1 and stat.S_IMODE(files[0].stat().st_mode) == 0o600, files
    assert stat.S_IMODE(responses.stat().st_mode) == 0o700
    assert "SQLite" not in files[0].read_text(), "a receipt holds no answer text"
    # The same answer again returns the recorded outcome; another answer is refused; nothing more is sent.
    code, again = answer(q, option=1)
    assert code == 0 and again["result"] == "started" and again["repeat"], again
    code, other = answer(q, text="JSON please")
    assert code == 1 and other["code"] == "already_answered", other
    assert len(SENT) == 1, SENT
    _, view = question("lead-a")
    assert view["receipt"]["state"] == "started", view["receipt"]
    # The Lead starts a turn and the question clears: resolved, a state distinct from started.
    events("lead-a", ("turn_start", stamp(1), None))
    _, view = question("lead-a")
    assert view["question"] is None and view["receipt"]["state"] == "resolved", view
    code, late = answer(q, option=1)
    assert code == 1 and late["code"] == "stale", late
print("ok   - nogg ticket answer: one answer, a private receipt, repeat, conflict and resolution")

with operator():
    # A replacement launch claims the same Bead under the same name: the old preview is stale.
    session("lead-b", bead="SPEC-b1")
    events("lead-b", ("blocked", stamp(-3), "Ship it?"))
    _, old = question("lead-b")
    session("lead-b", bead="SPEC-b1", started="2026-12-12T11:00:00+00:00")
    _, new = question("lead-b")
    assert new["instance"] != old["instance"], (old, new)
    code, stale = answer(old, text="yes")
    assert code == 1 and stale["code"] == "stale", stale
    # The original ended; a replacement with another name holds the Bead: still stale, nothing inherited.
    LIVE.discard("lead-b")
    session("lead-b2", bead="SPEC-b1")
    events("lead-b2", ("blocked", stamp(-2), "Ship it?"))
    code, stale = answer(old, text="yes")
    assert code == 1 and stale["code"] == "stale", stale
    assert len(SENT) == 1 and not any(name.startswith("lead-b") for name, _ in SENT), SENT
    # The question changes between the check and the send: the recheck under the delivery lock refuses.
    _, fresh = question("lead-b2")
    real = transport
    def racing(name, message, **kw):
        events("lead-b2", ("turn_start", stamp(2), None))
        return real(name, message, **kw)
    code, doc = answer(fresh, send=racing, text="yes")
    assert code == 1 and doc["code"] == "stale" and len(SENT) == 1, doc
    assert not any(json.loads(f.read_text())["session"] == "lead-b2" for f in responses.glob("*.json"))
print("ok   - nogg ticket answer: a replacement or a changed question is refused as stale, nothing inherited")

with operator():
    # Pi inbox: queued is shown as queued, not as started.
    session("pi-a", agent="pi", bead="SPEC-c1", pi_inbox=True)
    events("pi-a", ("blocked", stamp(-3), "Retry? A) yes B) no"))
    _, pq = question("pi-a")
    code, queued = answer(pq, option=2)
    assert code == 0 and queued["result"] == "queued" and '"Option 2: no"' in SENT[-1][1], queued
    # A Codex free answer takes the verified pane route; the free text is not a codex argument.
    session("codex-a", agent="codex", bead="SPEC-c2")
    events("codex-a", ("blocked", stamp(-3), "Which API?"))
    _, cq = question("codex-a")
    codex_argv, pane_messages = [], []
    def codex_pane(name, message, verify=False, attempt=None, hold_when_working=False,
                   pi_inbox_required=False, codex_queue=True):
        def queue(_name, _rec, queued_message, _timing, _attempt):
            codex_argv.append(["codex", "queue", "--message", queued_message])
            _attempt.begin()
            return "submitted"
        def pane(_name, _agent, pane_message, _timing=None, attempt=None, **_kwargs):
            attempt.begin()
            pane_messages.append(pane_message)
        with patch.object(m, "load_session", lambda _name: (None, {"name": name})), \
             patch.object(m, "_codex_queue_deliver_locked", queue), \
             patch.object(m, "_deliver_pane_locked", pane), \
             patch.object(m, "_is_legacy_mock", lambda: False):
            return m._session_send_locked(name, message, "codex", verify,
                                         {"session_delivery_timeout_seconds": 1}, attempt,
                                         hold_when_working, pi_inbox_required, codex_queue)
    code, started = answer(cq, send=codex_pane, text="the v2 one")
    assert code == 0 and started["result"] == "started" and started["route"] == "pane", started
    assert pane_messages == ["[nogg console answer " + cq["question"]["observation"] + "] The Product Owner answers your blocked signal on SPEC-c2: \"the v2 one\". This answers that question only; it does not widen your task."], pane_messages
    assert not codex_argv and not any("the v2 one" in arg for argv in codex_argv for arg in argv), codex_argv
    # A typed option is agent-authored text and keeps the codex queue path.
    session("codex-option", agent="codex", bead="SPEC-c2b")
    events("codex-option", ("blocked", stamp(-3), "Which? 1. first 2. second"))
    _, co = question("codex-option")
    code, queued = answer(co, send=codex_pane, option=2)
    assert code == 0 and queued["result"] == "started" and queued["route"] == "codex queue", queued
    assert len(codex_argv) == 1 and "Option 2: second" in codex_argv[0][-1], codex_argv
    # A refusal before the first effect sends nothing and leaves no receipt: the owner may answer again.
    session("claude-r", bead="SPEC-c3")
    events("claude-r", ("blocked", stamp(-3), "Go?"))
    _, rq = question("claude-r")
    sent = len(SENT)
    os.environ["STUB_MODE"] = "refuse"
    code, refused = answer(rq, text="go")
    assert code == 1 and refused["code"] == "not_delivered" and len(SENT) == sent, refused
    assert question("claude-r")[1]["receipt"] is None
print("ok   - nogg ticket answer: Pi inbox queued, Codex queue started, a refusal leaves no receipt")

with operator():
    # Timeout after the transport took it: unknown, and a retry reconciles without sending again.
    session("pi-t", agent="pi", bead="SPEC-d1", pi_inbox=True)
    events("pi-t", ("blocked", stamp(-3), "Merge?"))
    _, tq = question("pi-t")
    os.environ["STUB_MODE"] = "timeout"
    code, unknown = answer(tq, text="merge")
    assert code == 0 and unknown["result"] == "unknown", unknown
    os.environ["STUB_MODE"] = "ok"
    sent = len(SENT)
    import session_pi_inbox  # noqa: E402
    inbox = SimpleNamespace(recheck=lambda files, msg: None, InboxFiles=lambda path: path, ID_RE=session_pi_inbox.ID_RE,
                            inbox_dir=lambda path, name: path, describe=lambda outcome: "")
    with patch.object(m, "pi_inbox_module", lambda: inbox):
        code, retry = answer(tq, text="merge")
        assert code == 0 and retry["result"] == "unknown" and retry["repeat"] and len(SENT) == sent, retry
        assert question("pi-t")[1]["receipt"]["state"] == "unknown"
        # Pi's acknowledgement turns up: the retry reports started from evidence, still without a send.
        inbox.recheck = lambda files, msg: SimpleNamespace(status="delivered", detail="started")
        code, retry = answer(tq, text="merge")
        assert code == 0 and retry["result"] == "started" and len(SENT) == sent, retry
        # Withdrawn: it never reached Pi, the receipt goes and the next answer is a fresh send.
        session("pi-w", agent="pi", bead="SPEC-d2", pi_inbox=True)
        events("pi-w", ("blocked", stamp(-3), "Rebase?"))
        _, wq = question("pi-w")
        os.environ["STUB_MODE"] = "timeout"
        answer(wq, text="rebase")
        os.environ["STUB_MODE"] = "ok"
        inbox.recheck = lambda files, msg: SimpleNamespace(status="withdrawn", detail=None)
        code, gone = answer(wq, text="rebase")
        assert code == 1 and gone["code"] == "not_delivered", gone
        code, fresh = answer(wq, text="rebase")
        assert code == 0 and fresh["result"] == "queued" and not fresh["repeat"], fresh
    # A Claude timeout stays unknown: a later turn may have another cause, and nothing is sent again.
    session("claude-t", bead="SPEC-d3")
    events("claude-t", ("blocked", stamp(-3), "Deploy?"))
    _, kq = question("claude-t")
    os.environ["STUB_MODE"] = "timeout"
    answer(kq, text="deploy")
    os.environ["STUB_MODE"] = "ok"
    sent = len(SENT)
    code, retry = answer(kq, text="deploy")
    assert code == 0 and retry["result"] == "unknown" and retry["repeat"], retry
    events("claude-t", ("turn_start", stamp(3), None))
    assert question("claude-t")[1]["receipt"]["state"] == "unknown"
    code, late = answer(kq, text="deploy")
    assert code == 1 and late["code"] == "stale", late
    assert len(SENT) == sent
    # A planted or corrupt receipt is never read as another session's state and never becomes a send.
    files = sorted(responses.glob("*.json"))
    junk = responses / ("f" * 32 + ".json")
    junk.write_text("{}")
    os.chmod(junk, 0o644)
    assert question("claude-t")[1]["receipt"]["state"] == "unknown", "another file does not hide this receipt"
    junk.unlink()
    import console_decision  # noqa: E402
    session("claude-c", bead="SPEC-d4")
    events("claude-c", ("blocked", stamp(-3), "Corrupt?"))
    _, xq = question("claude-c")
    planted = responses / f"{console_decision.issue_key(xq)}.json"
    fd = os.open(planted, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    os.write(fd, b'{"state": "bogus"}')
    os.close(fd)
    code, corrupt = answer(xq, text="go")
    assert code == 1 and corrupt["code"] == "source_error" and len(SENT) == sent, corrupt
print("ok   - nogg ticket answer: timeout is unknown; a retry reconciles from evidence and never resends")

with operator():
    # Two answers to one question at the same moment: the issue lock lets exactly one send.
    session("lead-c", bead="SPEC-e1")
    events("lead-c", ("blocked", stamp(-3), "Now?"))
    _, cq2 = question("lead-c")
    slow = transport
    def slower(name, message, **kw):
        time.sleep(0.3)
        return slow(name, message, **kw)
    sent, out = len(SENT), io.StringIO()
    with stubs(send=slower), contextlib.redirect_stdout(out):
        threads = [threading.Thread(target=m.console_ticket_command, args=(answer_args(cq2, text="now"),))
                   for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
    results = [json.loads(line)["data"] for line in out.getvalue().splitlines()]
    assert len(SENT) == sent + 1, SENT[sent:]
    assert sorted(doc["repeat"] for doc in results) == [False, True], results
print("ok   - nogg ticket answer: a concurrent duplicate answer goes out once")

# The Console's path: an unknown caller with a single-use grant that holds the whole target.
grants = work / ".nogging/state/console/grants"
grants.mkdir(mode=0o700, parents=True, exist_ok=True)
os.chmod(grants.parent, 0o700)
unknown = (None, None, True)   # a failed session proof is class `unknown`, never the operator

def grant(gid, params):
    now = datetime.now(timezone.utc)
    fd = os.open(grants / f"{gid}.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    os.write(fd, json.dumps({"action": "ticket.answer", "ticket": None, "params": params, "created_at": now.isoformat(),
                             "expires_at": (now + timedelta(seconds=120)).isoformat(), "action_id": "a" * 32,
                             "session_hash": "b" * 16}).encode())
    os.close(fd)

session("lead-g", bead="SPEC-g1")
events("lead-g", ("blocked", stamp(-3), "Proceed? 1. yes 2. no"))
_, gq = question("lead-g")
target = {"session": "lead-g", "instance": gq["instance"], "bead": "SPEC-g1",
          "observation": gq["question"]["observation"]}
grant("1" * 32, {"session": "lead-g", "kind": "option", "option": 1})
bare = SimpleNamespace(verb="answer", ticket=None, grant="1" * 32, session=None, instance=None, bead=None,
                       observation=None, option=None, text=None)
sent = len(SENT)
code, doc = call(m.console_ticket_command, bare, caller=unknown)
assert code == 1 and doc["error"]["code"] == "bad_grant" and len(SENT) == sent, doc
code, doc = call(m.console_ticket_command, bare, caller=unknown)   # used up: a second use finds nothing
assert code == 1 and doc["error"]["code"] == "bad_grant", doc
grant("2" * 32, {**target, "kind": "option", "option": 2})
code, doc = call(m.console_ticket_command, SimpleNamespace(**{**vars(bare), "grant": "2" * 32}), caller=unknown)
assert code == 0 and doc["data"]["result"] == "started" and '"Option 2: no"' in SENT[-1][1], doc
code, doc = call(m.console_ticket_command, SimpleNamespace(**{**vars(bare), "grant": None}), caller=unknown)
assert code == 1 and doc["error"]["code"] == "not_allowed", doc
print("ok   - nogg ticket answer: a Console grant must name its whole target and is used once")

# The real send routes: the answer's recheck runs before each route's first effect, so a question that
# changed while the send waited for the delivery lock reaches no transport.
import console_decision as cdm  # noqa: E402
effects = []
def refusing():
    raise cdm.Refused("stale", "the question changed; nothing was sent")
def attempt():
    return m._AnswerAttempt(responses, "e" * 32, {"state": "pending"}, refusing)
timing = {"session_delivery_timeout_seconds": 1.0, "session_submit_verify_delay_seconds": 0.01,
          "session_submit_delay_seconds": 0.01}
pi_stub = SimpleNamespace(ensure_inbox=lambda inbox: None, InboxFiles=lambda inbox: inbox, earlier_outcomes=lambda files: [],
                          new_message_id=lambda clock: "1-abababab",
                          write_message=lambda *a, **k: effects.append("pi write"))
codex_stub = SimpleNamespace(snapshot_source=lambda path, tid: {}, persistable_source=lambda snap: None)
with patch.object(m, "pi_inbox_module", lambda: pi_stub), \
     patch.object(m, "_pi_inbox_state", lambda name: ("inbox", {}, "ready", None)), \
     patch.object(m, "codex_delivery_module", lambda: codex_stub), \
     patch.object(m, "resolve_codex_thread_id", lambda rec: "thread-1"), \
     patch.object(m, "_codex_rollout_path", lambda tid, cwd: None), \
     patch.object(m, "_wait_for_codex_idle_before_queue", lambda *a: None), \
     patch.object(m, "_codex_queue_invoke", lambda *a: effects.append("codex queue") or "accepted"), \
     patch.object(m, "load_session", lambda name: (None, {"name": name})), \
     patch.object(m, "_target_hold", lambda name: None), \
     patch.object(m, "_capture_backend_status", lambda name: "idle"), \
     patch.object(m, "_is_legacy_mock", lambda: False), \
     patch.object(m, "typed_ledger", lambda name, store=None: {"entries": []}), \
     patch.object(m, "_write_typed_ledger", lambda name, ledger: None), \
     patch.object(m, "_is_orchestrator", lambda name: False), \
     patch.object(m, "_delivery_composer_state", lambda *a, **k: "empty"), \
     patch.object(m, "session_action", lambda *a, **k: effects.append(f"pane {a[1]}")), \
     patch.object(m, "_submit_pane_input", lambda *a, **k: effects.append("pane submit")):
    for agent in ("pi", "codex", "claude"):
        try:
            m._session_send_locked("lead-x", "the answer", agent, True, timing, attempt(), True, agent == "pi")
        except cdm.Refused as refused:
            assert refused.code == "stale", (agent, refused)
        else:
            raise AssertionError(f"{agent}: the send went on after a refusing recheck")
assert effects == [], effects
assert not (responses / ("e" * 32 + ".json")).exists(), "a refused recheck writes no receipt"
print("ok   - the Pi inbox, Codex queue and pane routes recheck before their first effect")
PY
)
