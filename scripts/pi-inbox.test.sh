#!/usr/bin/env bash
# TASK-PIH-006: messages to a supervised Pi session go through its own inbox and
# are acknowledged (pi-harness-parity design Decisions 7, 14 and 16).
#
# 1. Small (Node): the lifecycle extension's inbox, readiness marker, ledger and
#    reload behaviour, through scripts/pi-inbox.test.mjs with a fake `pi`.
# 2. Small (Python, pure): the wait, withdraw and taken-without-acknowledgement
#    decisions, scripts/lib/session_pi_inbox_test.py.
# 3. Contract (Node and Python, a temporary inbox): nogg's writer and reader
#    against the real extension's reader, and the marker's process identity
#    against nogg's own reading of it.
# 4. Medium (temporary session store, stub tmux backend recording pane input, a
#    fake extension answering the inbox): `session kickoff`, `send` and `nudge`.
#
# Offline: no real Pi, model, network, Dolt, bd, shared tmux or herdr server.
# A Node step that cannot strip TypeScript types prints a SKIP line, and fails
# under CI, where it must run.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/home" "$work/cache" "$work/pi-agent" "$work/pi-sessions" "$work/tmp"
fail=0
node_cmd=()

# --- small (Node): the extension ---------------------------------------------
extension="$root/.pi/extensions/nogging-lifecycle.ts"
node_skip() {
  if [[ -n "${CI:-}" ]]; then echo "FAIL - the Pi inbox extension tests cannot run under CI: $1"; fail=1
  else echo "SKIP - Pi inbox extension tests: $1"; fi
}
if ! command -v node >/dev/null 2>&1; then
  node_skip "node is not installed"
else
  printf 'const x: number = 1;\nif (x !== 1) process.exit(1);\n' > "$work/probe.ts"
  strip_flag=()
  if node "$work/probe.ts" >/dev/null 2>&1; then :
  elif node --experimental-strip-types "$work/probe.ts" >/dev/null 2>&1; then strip_flag=(--experimental-strip-types)
  else strip_flag=(none); fi
  if [[ ${strip_flag[0]:-} == none ]]; then
    node_skip "node cannot strip TypeScript types"
  elif node_cmd=(node ${strip_flag[@]+"${strip_flag[@]}"}) && HOME="$work/home" XDG_CACHE_HOME="$work/cache" PI_CODING_AGENT_DIR="$work/pi-agent" \
      PI_CODING_AGENT_SESSION_DIR="$work/pi-sessions" TMPDIR="$work/tmp" \
      PI_LIFECYCLE_EXTENSION="$extension" NODE_NO_WARNINGS=1 \
      node ${strip_flag[@]+"${strip_flag[@]}"} --test "$root/scripts/pi-inbox.test.mjs" >"$work/node.out" 2>&1; then
    echo "ok   - Pi inbox extension (node --test)"
  else
    cat "$work/node.out"
    echo "FAIL - Pi inbox extension (node --test)"; fail=1
  fi
fi

# --- small (Python): the decisions ------------------------------------------
if python3 "$root/scripts/lib/session_pi_inbox_test.py" >"$work/unit.out" 2>&1; then
  echo "ok   - Pi inbox decisions (session_pi_inbox_test.py)"
else
  cat "$work/unit.out"; echo "FAIL - Pi inbox decisions"; fail=1
fi

# --- contract: nogg's writer and reader against the real extension's reader ---
if [[ ${#node_cmd[@]} -gt 0 ]]; then
  cat >"$work/contract.mjs" <<'JS'
// The extension's real reader, with Pi's acceptance simulated: each submitted
// message reaches the input path and starts a run.
import path from "node:path";
const mod = await import(process.env.PI_LIFECYCLE_EXTENSION);
const dir = process.argv[2];
const inbox = mod.openInbox({
  dir,
  marker: path.join(dir, "ready.json"),
  submit: (text) => setImmediate(() => {
    inbox.observeInput(text, "extension", undefined);
    inbox.observeRunStart(text);
  }),
});
mod.writeReadyMarker(dir, { getSessionId: () => "sid-c", getSessionFile: () => null });
process.stdout.write("ready\n");
setTimeout(() => process.exit(0), 30000);
JS
  if HOME="$work/home" XDG_CACHE_HOME="$work/cache" TMPDIR="$work/tmp" NODE_NO_WARNINGS=1 \
      PI_LIFECYCLE_EXTENSION="$extension" python3 - "$root" "$work" "${node_cmd[@]}" <<'PY_CONTRACT'
import os, subprocess, sys, time
from importlib.machinery import SourceFileLoader
from pathlib import Path

sys.dont_write_bytecode = True
root, work, node = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3:]
m = SourceFileLoader("pi_inbox_contract", str(root / "scripts/nogg")).load_module()
mod = m.pi_inbox_module()
failures = []
def check(desc, cond, detail=""):
    print(("ok   - " if cond else "FAIL - ") + desc + ("" if cond else f": {detail}"))
    if not cond:
        failures.append(desc)

(work / "contract").mkdir()
inbox = mod.ensure_inbox(work / "contract" / "c.pi-inbox")
record = {"started_at": m.now(), "session_pid": os.getpid(),
          "session_pid_start": m.process_start(os.getpid()), "pi_session_id": "sid-c"}
reader = subprocess.Popen([*node, str(work / "contract.mjs"), str(inbox)], stdout=subprocess.PIPE, text=True)
try:
    check("the extension's reader starts", reader.stdout.readline().strip() == "ready")
    marker = mod.read_marker(inbox)
    check("the marker's start time is nogg's reading of that process",
          marker.get("pid") == reader.pid and marker.get("start_time") == m.process_start(reader.pid), marker)
    verdict = mod.judge_marker(marker, record, alive=m.pid_alive, start_of=m.process_start,
                               pid_ns=m.pid_namespace(), parent_of=mod.process_parent,
                               age=mod.marker_age(inbox))
    check("nogg trusts the marker of the session's own reader", verdict == ("ready", None), verdict)
    files = mod.InboxFiles(inbox)
    for text in ("first contract message", "second, ünïcödé"):
        msg_id = mod.new_message_id(time.time)
        mod.write_message(inbox, msg_id, text, wait=10)
        outcome = mod.await_outcome(files, msg_id, 10, clock=time.monotonic, sleep=time.sleep, interval=0.05)
        check(f"a message nogg writes is taken and acknowledged ({text})",
              outcome == mod.Outcome("delivered", "started"), outcome)
    expired = mod.new_message_id(time.time)
    mod.write_message(inbox, expired, "too late", wait=-60)
    outcome = mod.await_outcome(files, expired, 10, clock=time.monotonic, sleep=time.sleep, interval=0.05)
    check("an expired message is refused by the extension's reader",
          outcome.status == "rejected" and outcome.detail.startswith("expired"), outcome)
    check("nothing is left behind", sorted(os.listdir(inbox)) == ["ledger.json", "ready.json"],
          sorted(os.listdir(inbox)))
finally:
    reader.kill()
    reader.wait()
sys.exit(1 if failures else 0)
PY_CONTRACT
  then
    echo "ok   - Pi inbox contract (nogg against the extension)"
  else
    echo "FAIL - Pi inbox contract (nogg against the extension)"; fail=1
  fi
fi

# --- contract (SPEC-vomy): a Pi inside its own PID namespace, as the OpenSpec
# fence runs it, is judged from the launching namespace under its host PID ---
if [[ ${#node_cmd[@]} -gt 0 ]] && ! unshare --user --map-root-user --pid --fork --mount-proc true >/dev/null 2>&1; then
  echo "SKIP - fenced Pi readiness contract: this host denies Linux user and PID namespaces"
elif [[ ${#node_cmd[@]} -gt 0 ]]; then
  cat >"$work/fenced.mjs" <<'JS'
// The extension's real marker writer, run as PID 1 of a fresh PID namespace.
const mod = await import(process.env.PI_LIFECYCLE_EXTENSION);
mod.writeReadyMarker(process.argv[2], { getSessionId: () => "sid-f", getSessionFile: () => "/s/sid-f.jsonl" });
process.stdout.write(`ready ${process.pid}\n`);
setTimeout(() => process.exit(0), 30000);
JS
  if HOME="$work/home" XDG_CACHE_HOME="$work/cache" TMPDIR="$work/tmp" NODE_NO_WARNINGS=1 \
      PI_LIFECYCLE_EXTENSION="$extension" python3 - "$root" "$work" "${node_cmd[@]}" <<'PY_FENCED'
import os, subprocess, sys
from importlib.machinery import SourceFileLoader
from pathlib import Path
from unittest.mock import patch

sys.dont_write_bytecode = True
root, work, node = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3:]
m = SourceFileLoader("pi_inbox_fenced", str(root / "scripts/nogg")).load_module()
mod = m.pi_inbox_module()
failures = []
def check(desc, cond, detail=""):
    print(("ok   - " if cond else "FAIL - ") + desc + ("" if cond else f": {detail}"))
    if not cond:
        failures.append(desc)

name = "sf-lead-fenced"
store = work / "fenced-store"
store.mkdir()
record_path = store / f"{name}.json"
inbox = mod.ensure_inbox(mod.inbox_dir(record_path, name))
# This test process stands in for the session's pane: the fence is its child.
record = {"name": name, "agent": "pi", "started_at": m.now(), "pi_session_id": "sid-f",
          "session_pid": os.getpid(), "session_pid_start": m.process_start(os.getpid()),
          "session_pid_ns": m.pid_namespace()}
fence = subprocess.Popen(["unshare", "--user", "--map-root-user", "--pid", "--fork", "--kill-child=KILL", "--mount-proc",
                          *node, str(work / "fenced.mjs"), str(inbox)], stdout=subprocess.PIPE, text=True)
try:
    with patch.object(m, "load_session", lambda wanted: (record_path, record)):
        check("the fenced Pi writes its marker", fence.stdout.readline().strip() == "ready 1")
        marker = mod.read_marker(inbox)
        check("its marker names its fence's PID namespace, not this one",
              marker.get("pid") == 1 and marker.get("pid_ns") not in (None, m.pid_namespace()), marker)
        state, why = m._pi_inbox_state(name)[2:]
        check("nogg judges the fenced session's own live Pi ready", (state, why) == ("ready", None), why)
        verdict = m.pi_record_reported_file(name, record_path, record)
        check("nogg records the session file the fenced Pi reports",
              verdict == ("match", "/s/sid-f.jsonl") and record.get("pi_session_file") == "/s/sid-f.jsonl",
              (verdict, record.get("pi_session_file")))
        host_pid = mod.locate_in_namespace(1, marker["pid_ns"])
        check("the fenced Pi is found under its host PID", host_pid not in (None, 1), host_pid)
        # Killed by its host PID, Pi is reaped by its fence, which then exits.
        os.kill(host_pid, 9)
        fence.wait(timeout=10)
        state, why = m._pi_inbox_state(name)[2:]
        check("once the fence is gone its marker is stale: its process is gone",
              state == "stale" and "its process is gone" in (why or ""), (state, why))
        verdict = m.pi_record_reported_file(name, record_path, record)
        check("nor does it prove the session's identity any longer", verdict[0] == "absent", verdict)
finally:
    if fence.poll() is None:
        fence.kill()
        fence.wait()
sys.exit(1 if failures else 0)
PY_FENCED
  then
    echo "ok   - fenced Pi readiness contract (nogg across the fence's PID namespace)"
  else
    echo "FAIL - fenced Pi readiness contract (nogg across the fence's PID namespace)"; fail=1
  fi
fi

# --- medium (Python): kickoff, send and nudge against a fake extension --------
for name in $(compgen -e); do
  case "$name" in TMUX|TMUX_TMPDIR|TMUX_STUB_DIR|TMUX_STATEFUL_STUB|HERDR_*) unset "$name" ;; esac
done
if python3 - "$root" "$work" <<'PY_MEDIUM'
import io, json, os, re, subprocess, sys, time
from contextlib import redirect_stderr, redirect_stdout
from importlib.machinery import SourceFileLoader
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.dont_write_bytecode = True
root, work = Path(sys.argv[1]), Path(sys.argv[2])
m = SourceFileLoader("pi_inbox_medium", str(root / "scripts/nogg")).load_module()
assert not m._is_legacy_mock(), "the real delivery path must run"
failures = []
def check(desc, cond, detail=""):
    print(("ok   - " if cond else "FAIL - ") + desc + ("" if cond else f": {detail}"))
    if not cond:
        failures.append(desc)

class Clock:
    def __init__(self):
        self.now, self.hooks = 0.0, []
    def monotonic(self): return self.now
    def time(self): return 1_800_000_000 + self.now
    def sleep(self, seconds):
        self.now += max(seconds, 0)
        for hook in self.hooks:
            hook(self.now)

class Pane:
    """The tmux pane: whatever is typed or keyed into it."""
    def __init__(self): self.typed, self.keys = [], []

def tmux_transport(pane):
    names = {"Enter": "enter", "C-u": "ctrl+u", "BSpace": "backspace", "Escape": "escape", "C-c": "ctrl+c"}
    buffers = {}
    def tmux(*args, check=True, stdin=None):
        ok = SimpleNamespace(returncode=0, stdout="", stderr="")
        op = args[0]
        if op == "list-sessions": return SimpleNamespace(returncode=0, stdout="w\n", stderr="")
        if op in ("has-session", "delete-buffer"): return ok
        if op == "capture-pane": return SimpleNamespace(returncode=0, stdout="pi\n", stderr="")
        if op == "display-message": return SimpleNamespace(returncode=0, stdout=f"{os.getpid()}\n", stderr="")
        if op == "load-buffer": buffers[args[2]] = stdin; return ok
        if op == "paste-buffer": pane.typed.append(buffers.pop(args[args.index("-b") + 1])); return ok
        if op == "send-keys": pane.keys.append(names.get(args[-1], args[-1])); return ok
        raise AssertionError(args)
    return tmux

MESSAGE_RE = re.compile(r"^(\d+-[0-9a-f]+)\.msg\.json$")

class FakeExtension:
    """The lifecycle extension's side of the inbox, stepped by the fake clock:
    `answer` takes and acknowledges, `never` takes nothing, `silent` takes and
    never acknowledges. It notes any message that arrives before its marker."""
    def __init__(self, inbox, mode="answer", ready_after=0.0, status="started", marker=None):
        self.inbox, self.mode, self.ready_after, self.status = inbox, mode, ready_after, status
        self.marker, self.ready, self.delivered, self.early = marker, False, [], []
        self.messages = []   # each message as written, for its fields
    def write(self, name, data):
        path = self.inbox / name
        path.write_text(json.dumps(data))
        os.chmod(path, 0o600)
    def ledger(self, msg_id, state):
        path = self.inbox / "ledger.json"
        entries = json.loads(path.read_text())["entries"] if path.exists() else []
        entries = [e for e in entries if e["id"] != msg_id] + [{"id": msg_id, "state": state}]
        self.write("ledger.json", {"version": 1, "entries": entries})
    def ack(self, msg_id, status):
        self.write(f"{msg_id}.ack.json", {"id": msg_id, "status": status})
        self.ledger(msg_id, status)
    def step(self, now):
        if not self.ready and now >= self.ready_after:
            self.write("ready.json", self.marker or marker_for())
            self.ready = True
        for name in sorted(os.listdir(self.inbox)):
            found = MESSAGE_RE.match(name)
            if not found:
                continue
            if not self.ready:
                self.early.append(name)
            if self.mode == "never":
                continue
            msg_id = found.group(1)
            taken = self.inbox / f"{msg_id}.msg.taken"
            os.rename(self.inbox / name, taken)
            self.messages.append(json.loads(taken.read_text()))
            self.delivered.append(self.messages[-1]["text"])
            self.ledger(msg_id, "taken")
            if self.mode == "answer":
                self.ack(msg_id, self.status)
            taken.unlink()

def marker_for(**change):
    pid = os.getpid()
    marker = {"protocol": 1, "pid": pid, "start_time": m.process_start(pid), "pid_ns": m.pid_namespace(),
              "pi_session_id": "sid-1", "session_file": "/s/sid-1.jsonl",
              "written_at": m.now().replace("+00:00", "Z")}
    marker.update(change)
    return marker

class World:
    count = 0
    def __init__(self, pi_inbox=True, session_pid=None, **extension):
        World.count += 1
        self.dir = work / f"world-{World.count}"
        self.clock, self.pane = Clock(), Pane()
        self.cfg = {**m.CFG, "session_state_dir": str(self.dir / "sessions")}
        self.log = self.dir / "w.log"
        rec = {"name": "w", "agent": "pi", "role": "lead", "bead_id": "SPEC-test", "state": "running",
               "started_at": m.now(), "working_dir": str(self.dir), "backend": "tmux",
               "backend_ref": {"name": "w", "socket": "nogg-pi-inbox-unused"},
               # The launched process: the test process, which the markers name.
               "session_pid": session_pid or os.getpid(),
               "session_pid_start": m.process_start(session_pid or os.getpid()),
               "session_pid_ns": m.pid_namespace(),
               "log_path": str(self.log), "pi_session_id": "sid-1"}
        if pi_inbox:
            rec["pi_inbox"] = 1
        self.path = self.dir / "sessions" / "w.json"
        with patch.object(m, "CFG", self.cfg):
            m.write_session(m.sessions_dir() / "w.json", rec)
        self.log.write_text("")
        self.inbox = m.pi_inbox_module().ensure_inbox(self.dir / "sessions" / "w.pi-inbox")
        self.ext = FakeExtension(self.inbox, **extension) if extension.get("mode") else None
        if self.ext:
            self.clock.hooks.append(self.ext.step)
            if self.ext.ready_after <= 0:
                self.ext.step(0)   # ready before the command runs
    def record(self): return json.loads(self.path.read_text())
    def run(self, fn, *args, **kwargs):
        clock = SimpleNamespace(monotonic=self.clock.monotonic, sleep=self.clock.sleep, time=self.clock.time)
        out, err = io.StringIO(), io.StringIO()
        with patch.object(m, "CFG", self.cfg), patch.object(m, "time", clock), \
             patch.object(m, "bead_change", return_value="pi-harness-parity"), \
             patch.object(m, "tmux", tmux_transport(self.pane)), redirect_stdout(out), redirect_stderr(err):
            try:
                result = ("ok", fn("w", *args, **kwargs))
            except RuntimeError as exc:
                result = ("error", str(exc))
        return result, out.getvalue(), err.getvalue()
    def messages_left(self): return [n for n in os.listdir(self.inbox) if MESSAGE_RE.match(n)]
    def untouched_pane(self): return self.pane.typed == [] and self.pane.keys == []

KICKOFF = m._compose_kickoff_message("SPEC-test", "pi-harness-parity")
SECRET = "the operator instruction text"

def no_text_leaked(world, *outputs, text=SECRET):
    stored = world.path.read_text() + world.log.read_text()
    return text not in stored and all(text not in o for o in outputs if o)

# A kickoff to a Pi session is verified.
w = World(mode="answer")
(r, out, err) = w.run(m.session_kickoff)
kd = w.record().get("kickoff_delivery") or {}
check("A kickoff to a Pi session is verified", r == ("ok", "delivered") and w.ext.delivered == [KICKOFF], (r, err))
check("kickoff reports delivered (started)", "sent to w: delivered (started)" in out, out)
check("kickoff records the acknowledgement, never the text",
      kd.get("status") == "submitted" and kd.get("pi_ack") == "started" and kd.get("pi_message_id")
      and KICKOFF not in w.path.read_text(), kd)
check("kickoff types nothing into the pane", w.untouched_pane(), (w.pane.typed, w.pane.keys))
expires = w.ext.messages[0].get("expires_at")
check("the message expires shortly after the sender's bound",
      isinstance(expires, int) and time.time() + 1 < expires / 1000 < time.time() + 120, w.ext.messages)
(r, out, err) = w.run(m.session_kickoff)
check("a confirmed kickoff is not sent again", r == ("ok", "noop") and len(w.ext.delivered) == 1, (r, w.ext.delivered))

# Kickoff waits for readiness.
w = World(mode="answer", ready_after=6.0)
(r, out, err) = w.run(m.session_kickoff)
check("kickoff waits for readiness", r == ("ok", "delivered") and w.clock.now >= 6.0 and w.ext.early == [],
      (r, w.clock.now, w.ext.early, err))
check("kickoff records the marker as its readiness source", w.record().get("input_ready_source") == "pi-marker",
      w.record().get("input_ready_source"))

# An untaken message is withdrawn.
w = World(mode="never")
(r, out, err) = w.run(m.session_send, SECRET)
check("An untaken message is withdrawn", r[0] == "error" and "unverified" in r[1] and "withdrawn" in r[1]
      and w.messages_left() == [] and w.untouched_pane(), (r, w.messages_left()))
check("message text never reaches the record, the log or the report", no_text_leaked(w, out, err, r[1]))
w2 = World(mode="never")
(r, out, err) = w2.run(m.session_kickoff)
check("a withdrawn kickoff leaves no delivery record", r[0] == "error" and "kickoff_delivery" not in w2.record(),
      (r, w2.record().get("kickoff_delivery")))
w2.ext.mode = "answer"
(r, out, err) = w2.run(m.session_kickoff)
check("the next kickoff after a withdrawal is sent fresh", r == ("ok", "delivered") and w2.ext.delivered == [KICKOFF], r)

# An interrupted sender withdraws its message.
def interrupt_once_written(world):
    def hook(_now):
        if world.messages_left():
            raise KeyboardInterrupt
    world.clock.hooks.append(hook)
for command in (m.session_send, m.session_kickoff):
    w = World(mode="never")
    interrupt_once_written(w)
    try:
        w.run(command, *([SECRET] if command is m.session_send else []))
        interrupted = False
    except KeyboardInterrupt:
        interrupted = True
    check(f"An interrupted sender withdraws its message ({command.__name__})",
          interrupted and w.messages_left() == [] and "kickoff_delivery" not in w.record()
          and w.untouched_pane(), (interrupted, w.messages_left(), w.record().get("kickoff_delivery")))

# A forged acknowledgement beside a waiting message proves nothing.
w = World(mode="never")
def forge(_now, world=w):
    for name in world.messages_left():
        world.ext.write(name.replace(".msg.json", ".ack.json"), {"id": name.split(".")[0], "status": "started"})
w.clock.hooks.append(forge)
(r, out, err) = w.run(m.session_send, SECRET)
check("A forged acknowledgement while the message waits is not delivery",
      r[0] == "error" and "withdrawn" in r[1] and "delivered" not in out and w.messages_left() == []
      and w.untouched_pane(), (r, out))

# A record whose name leaves the sessions directory removes nothing outside it.
victim = work / "victim.pi-inbox"
victim.mkdir()
(victim / "keep").write_text("x")
m._remove_pi_inbox(work / "sessions" / "x.json", {"agent": "pi", "name": "../victim"})
check("A traversing session name removes no inbox outside the sessions directory", (victim / "keep").exists())

# A message is never delivered twice.
w = World(mode="silent")
(r, out, err) = w.run(m.session_send, SECRET)
check("A message is never delivered twice", r[0] == "error" and "taken, no acknowledgement" in r[1]
      and w.ext.delivered == [SECRET] and w.messages_left() == [] and w.untouched_pane(), (r, w.ext.delivered))
check("a taken message's text is not reported", no_text_leaked(w, out, err, r[1]))
taken_id = re.search(r"message (\d+-[0-9a-f]+)", r[1]).group(1)
# After a restart the extension reports it unknown; the next delivery names it.
w.ext.ack(taken_id, "unknown")
w.ext.mode = "answer"
(r, out, err) = w.run(m.session_send, "next instruction")
check("the next delivery report names the earlier message delivery unknown",
      r[0] == "ok" and f"earlier message {taken_id}: delivery unknown" in err and w.ext.delivered == [SECRET, "next instruction"],
      (r, err))

# A recheck uses the acknowledgement.
w = World(mode="silent")
(r, out, err) = w.run(m.session_kickoff)
kd = w.record().get("kickoff_delivery") or {}
check("an unacknowledged kickoff stays unverified", r[0] == "error" and kd.get("status") == "unverified"
      and kd.get("pi_message_id"), (r, kd))
w.ext.ack(kd["pi_message_id"], "started")
(r, out, err) = w.run(m.session_kickoff)
check("a recheck uses the acknowledgement", r == ("ok", "delivered") and "kickoff delivery confirmed" in out
      and w.ext.delivered == [KICKOFF] and w.record()["kickoff_delivery"]["status"] == "submitted"
      and w.untouched_pane(), (r, out, w.ext.delivered))

# A queued message says so; nudge --message goes through the inbox.
w = World(mode="answer", status="queued")
(r, out, err) = w.run(m.session_nudge, "keep going")
check("A queued message says so (nudge --message)", r[0] == "ok" and "nudged w: delivered (queued)" in out
      and "aborted" in out and w.untouched_pane(), (r, out))
(r, out, err) = w.run(m.session_nudge)
check("a bare Pi nudge still refuses", r[0] == "ok" and "nothing to nudge" in out and len(w.ext.delivered) == 1, (r, out))

# An older Pi payload keeps the pane path.
w = World(pi_inbox=False)
(r, out, err) = w.run(m.session_send, "typed as before")
check("An older Pi payload keeps the pane path", r[0] == "ok" and w.pane.typed == ["typed as before"]
      and w.pane.keys == ["enter"] and "sent to w (unverified)" in out, (r, out, w.pane.typed))
w = World(pi_inbox=False)
(r, out, err) = w.run(m.session_kickoff)
check("an older Pi payload's kickoff keeps the pane path", r == ("ok", "delivered") and w.pane.typed == [KICKOFF]
      and w.clock.now < 1, (r, w.pane.typed))

# A stale readiness marker is not trusted.
dead = subprocess.Popen(["true"]); dead.wait()
stale = {"its process is gone": marker_for(pid=dead.pid),
         "start time differs": marker_for(start_time="1"),
         "another Pi session": marker_for(pi_session_id="sid-2"),
         "predates": marker_for(written_at="2000-01-01T00:00:00.000Z")}
def stopped_refreshing(world):
    old = time.time() - 60
    os.utime(world.inbox / "ready.json", (old, old))
other = subprocess.Popen(["sleep", "30"])   # not an ancestor of the marker's process
stale = {**{words: dict(marker=marker) for words, marker in stale.items()},
         "not the session's own Pi": dict(session_pid=other.pid),
         "stopped refreshing": dict(after=stopped_refreshing)}
for words, setup in stale.items():
    after = setup.pop("after", None)
    w = World(mode="answer", **setup)
    if after:
        after(w)
    (r, out, err) = w.run(m.session_send, "after a crash")
    check(f"A stale readiness marker is not trusted ({words})",
          r[0] == "ok" and "stale" in err and words in err and w.ext.delivered == []
          and w.pane.typed == ["after a crash"], (r, err, w.ext.delivered))
other.kill(); other.wait()
w = World(mode="answer", marker=marker_for(pid=dead.pid))
(r, out, err) = w.run(m.session_kickoff)
check("kickoff never uses a stale marker or the pane", r[0] == "error" and "not ready for input" in r[1]
      and "stale" in r[1] and w.untouched_pane() and w.messages_left() == [], (r, w.pane.typed))

sys.exit(1 if failures else 0)
PY_MEDIUM
then
  echo "ok   - Pi inbox delivery (medium)"
else
  echo "FAIL - Pi inbox delivery (medium)"; fail=1
fi

[[ $fail -eq 0 ]] && echo "all pi-inbox checks passed"
exit "$fail"
