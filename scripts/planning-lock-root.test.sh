#!/usr/bin/env bash
# The planning lock, the OpenSpec sentinel and the Console ticket locks are
# found from the current ROOT at the moment of use: an in-process caller that
# points `scripts/nogg` at a fixture writes only inside that fixture, never the
# source repository's main checkout (architecture-improvements-7 Decision 1).
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python3 - "$root" <<'PY'
import contextlib, datetime, importlib.machinery, importlib.util, io, json, os, pathlib, subprocess, sys, tempfile

source_root = pathlib.Path(sys.argv[1]).resolve()
source = source_root / "scripts/nogg"
os.environ.pop("NOGG_OPENSPEC_FENCED", None)
for key in ("NOGG_SESSION_NAME", "NOGG_SESSION_ROLE", "NOGG_SESSION_ROOT", "T3CODE_THREAD_ID"):
    os.environ.pop(key, None)
loader = importlib.machinery.SourceFileLoader("nogg_lock_root", str(source))
spec = importlib.util.spec_from_loader(loader.name, loader)
nogg = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = nogg
spec.loader.exec_module(nogg)

tmp = tempfile.TemporaryDirectory()
base = pathlib.Path(tmp.name).resolve()
main, linked = base / "main", base / "planning"
main.mkdir()
git = ["git", "-c", "user.name=Test", "-c", "user.email=test@example.com"]
subprocess.run(git + ["init", "-q", str(main)], check=True)
subprocess.run(git + ["-C", str(main), "commit", "--allow-empty", "-qm", "fixture"], check=True)
subprocess.run(git + ["-C", str(main), "worktree", "add", "-qb", "planning", str(linked)], check=True)
other = base / "other"
subprocess.run(git + ["-C", str(main), "worktree", "add", "-qb", "other", str(other)], check=True)
locks = main / ".nogging/locks"
sessions = main / ".nogging/state/sessions"
locks.mkdir(parents=True)
sessions.mkdir(parents=True)
cfg = {"planning_lock_ttl_seconds": 7200, "session_state_dir": ".nogging/state/sessions",
       "session_stop_grace_seconds": 0.1}
(main / ".nogging/config.json").write_text(json.dumps(cfg))

# Point the loaded module at the fixture the way the in-process suites do:
# ROOT and the checkout-local directories only, never the planning locks.
nogg.ROOT = linked
nogg.CFG = dict(cfg, beads_command="bd")
nogg.STATE, nogg.LOCKS, nogg.REPORTS = (linked / ".nogging/state", linked / ".nogging/locks",
                                        linked / ".nogging/reports")

# Pre-flight: abort before any mutation unless the planning locks and the
# sentinel resolve inside the fixture and away from the real checkout.
def real_main():
    out = subprocess.run(["git", "-C", str(source_root), "rev-parse", "--path-format=absolute",
                          "--git-common-dir"], capture_output=True, text=True, check=True).stdout.strip()
    return pathlib.Path(out).parent.resolve()
for resolved in (nogg.planning_locks(), nogg.sentinel_path()):
    resolved = pathlib.Path(os.path.realpath(resolved))
    if not str(resolved).startswith(str(base) + os.sep):
        sys.exit(f"abort: {resolved} is not under the fixture {base}")
    for real in (real_main(), source_root):
        if resolved == real / ".nogging/locks" or str(resolved).startswith(str(real / ".nogging") + os.sep):
            sys.exit(f"abort: {resolved} is the real checkout's state")

# Every path opened for writing, created, renamed or removed.
written = []
def audit(event, args):
    if event == "open":
        path, mode, flags = args
        if isinstance(path, int) or path is None:
            return
        if (mode and any(c in mode for c in "wax+")) or (flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT)):
            written.append(os.fsdecode(path))
    elif event in ("os.mkdir", "os.remove", "os.rmdir", "os.truncate", "os.symlink", "os.link"):
        if not isinstance(args[0], int):
            written.append(os.fsdecode(args[0]))
    elif event in ("os.rename", "os.replace"):
        written.extend(os.fsdecode(a) for a in args[:2])
sys.addaudithook(audit)

def run(*argv):
    saved = sys.argv
    sys.argv = [str(source), *argv]
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            nogg.main()
    finally:
        sys.argv = saved

# 1. A planner's stop with its owner gone releases the fixture's lock and
#    closes the fixture's boundary.
owner = subprocess.Popen(["sleep", "30"])
start = pathlib.Path(f"/proc/{owner.pid}/stat").read_text().rsplit(")", 1)[1].split()[19]
ns = nogg.pid_namespace(owner.pid)
owner.terminate(); owner.wait()
name = "lock-root-planner"
record = {"name": name, "bead_id": None, "role": "planning", "host": __import__("socket").gethostname(),
          "state": "running", "session_pid": owner.pid, "session_pid_start": start,
          "session_pid_ns": ns, "backend": "tmux", "backend_ref": {"name": name},
          "usage_gate": {}, "usage_started_at": None}
record_path = sessions / f"{name}.json"
record_path.write_text(json.dumps(record))
(locks / "planning.lock").write_text(json.dumps({
    "session_name": name, "session_root": str(linked), "host": record["host"], "pid": owner.pid,
    "pid_start": start, "pid_ns": ns, "created_at": datetime.datetime.now(datetime.timezone.utc).isoformat()}))
nogg.load_session = lambda requested: (record_path, json.loads(record_path.read_text()))
nogg.tmux_has_session = lambda _: False
nogg.collect_session_usage = lambda *a, **k: None
nogg.record_session_usage = lambda *a, **k: None
with contextlib.redirect_stdout(io.StringIO()):
    nogg.session_stop(name, "test")
assert not (locks / "planning.lock").exists(), "the stop releases the fixture's planning lock"
assert json.loads((locks / "openspec.readonly").read_text())["by"] == "plan-end"

# 2. plan-begin from the linked worktree takes the main checkout's lock and opens the boundary.
run("plan-begin", "--owner", "lock-root")
assert (locks / "planning.lock").is_file(), "plan-begin locks the fixture's main checkout"
assert not (locks / "openspec.readonly").exists(), "plan-begin opens the fixture's boundary"
assert not (linked / ".nogging/locks/planning.lock").exists()

# 3. plan-end from the linked worktree writes the sentinel beside the main checkout's lock.
run("plan-end")
assert not (locks / "planning.lock").exists()
assert json.loads((locks / "openspec.readonly").read_text())["by"] == "plan-end"
assert not (linked / ".nogging/locks/openspec.readonly").exists()

# 3b. The planning lock's owner (t3-foundation Decision 1): plan-begin records exactly one,
#     only the owning thread writes and ends a fresh lock, and a stale one yields to --force.
def refused(*argv, thread=None):
    lock_before = (locks / "planning.lock").read_text() if (locks / "planning.lock").exists() else None
    sentinel_before = (locks / "openspec.readonly").exists()
    if thread is None:
        os.environ.pop("T3CODE_THREAD_ID", None)
    else:
        os.environ["T3CODE_THREAD_ID"] = thread
    try:
        run(*argv)
    except RuntimeError as exc:
        message = str(exc)
    else:
        raise AssertionError(f"{argv} as {thread!r} was not refused")
    finally:
        os.environ.pop("T3CODE_THREAD_ID", None)
    after = (locks / "planning.lock").read_text() if (locks / "planning.lock").exists() else None
    assert after == lock_before and (locks / "openspec.readonly").exists() == sentinel_before, argv
    return message
def as_thread(thread, *argv):
    os.environ["T3CODE_THREAD_ID"] = thread
    try:
        run(*argv)
    finally:
        os.environ.pop("T3CODE_THREAD_ID", None)
message = refused("plan-begin")
assert all(way in message for way in ("NOGG_SESSION_NAME", "T3CODE_THREAD_ID", "--owner")), message
assert "--owner" in refused("plan-begin", "--owner", "jonas", thread="A")
assert "kebab-case" in refused("plan-begin", "--owner", "Not A Label")
for bad in ("A\x1b[31mred", "a b", "A\nB", "x" * 129):
    message = refused("plan-begin", thread=bad)
    assert "T3CODE_THREAD_ID" in message and bad not in message and "\x1b" not in message, repr(message)
nogg.ROOT = main
message = refused("plan-begin", thread="A")
assert "main checkout" in message and "worktree adopt" in message and "worktree plan" in message, message
message = refused("plan-begin", "--owner", "jonas")
assert "main checkout" in message, message
nogg.ROOT = linked
as_thread("A", "plan-begin")
held = json.loads((locks / "planning.lock").read_text())
assert (held["owner_kind"], held["owner_id"], held["checkout"], held["host"]) == (
    "t3-thread", "A", str(linked), __import__("socket").gethostname()), held
os.environ["T3CODE_THREAD_ID"] = "B"
assert nogg.openspec_tool_decision(str(linked), "openspec/a.md") == (True, False), "thread B may not edit"
os.environ["T3CODE_THREAD_ID"] = "A"
assert nogg.openspec_tool_decision(str(linked), "openspec/a.md") == (True, True), "thread A edits its checkout"
assert nogg.openspec_tool_decision(str(linked), str(main / "openspec/a.md")) == (True, False)
os.environ.pop("T3CODE_THREAD_ID")
assert "t3-thread A" in nogg.boundary_state_line(), nogg.boundary_state_line()
message = refused("plan-end", "--force", thread="B")
assert "t3-thread A" in message and str(linked) in message, message
assert "t3-thread A" in refused("plan-begin", "--force", thread="B")
assert "t3-thread A" in refused("plan-end", "--force"), "a terminal caller cannot end a fresh thread lock"
held["created_at"] = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(seconds=8000)).isoformat()
(locks / "planning.lock").write_text(json.dumps(held))
assert "plan-end --force" in refused("plan-end", thread="B")
as_thread("B", "plan-end", "--force")
assert not (locks / "planning.lock").exists(), "a stale thread lock is released by force"
assert json.loads((locks / "openspec.readonly").read_text())["by"] == "plan-end"
as_thread("A", "plan-begin")
as_thread("A", "plan-end")
assert not (locks / "planning.lock").exists(), "the owning thread ends its fresh lock"
# A terminal lock: another terminal elsewhere neither ends nor re-takes it; its owner does.
run("plan-begin", "--owner", "jonas")
assert "already hold" in refused("plan-begin", "--owner", "jonas")
nogg.ROOT = other
assert "terminal jonas" in refused("plan-end")
assert "terminal jonas" in refused("plan-end", "--force")
assert "terminal jonas" in refused("plan-begin", "--owner", "bob", "--force")
run("plan-end", "--owner", "jonas")
assert not (locks / "planning.lock").exists(), "the terminal owner restates its label to end the lock"
nogg.ROOT = linked

# 4. doctor's bootstrap writes the fixture's sentinel when nothing toggled it yet.
(locks / "openspec.readonly").unlink()
class Stop(Exception):
    pass
def stop(*_):
    raise Stop()
nogg.tool_on_path = stop
try:
    nogg.doctor()
except Stop:
    pass
assert json.loads((locks / "openspec.readonly").read_text())["by"] == "doctor"

# 5. A Console ticket lock lives in the fixture's main checkout.
import console_ticket_board as board
import console_ticket_grants as grants
board.command_line_fields = lambda args: {}
grants.bind_params = lambda grant, fields: fields
board.resolve_key = lambda *a: "key"
board.create_ticket = lambda *a, **k: "created"
assert nogg.console_ticket_create(None, None, "test", lambda: "now") == "created"
assert (locks / "tickets/create.lock").exists(), "the ticket lock is taken in the fixture"

# Nothing outside the fixture was written.
outside = sorted({p for p in written if not os.path.realpath(p).startswith(str(base) + os.sep)
                  and not os.path.realpath(p).startswith(os.path.realpath(tempfile.gettempdir()) + os.sep)})
source_main = pathlib.Path(subprocess.run(["git", "-C", str(source_root), "rev-parse", "--path-format=absolute",
                                           "--git-common-dir"], capture_output=True, text=True, check=True)
                           .stdout.strip()).parent
leaked = [p for p in written if os.path.realpath(p).startswith(str(source_main / ".nogging") + os.sep)
          or os.path.realpath(p).startswith(str(source_root / ".nogging") + os.sep)]
assert not leaked, f"wrote the source repository's state: {leaked}"
assert not outside, f"wrote outside the fixture: {outside}"
tmp.cleanup()
print("ok - planning lock, sentinel and ticket locks follow the current root")
PY
