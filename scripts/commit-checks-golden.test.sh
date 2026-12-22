#!/usr/bin/env bash
# Golden snapshots of the three commit checks (architecture-improvements-8 Decision 2):
# stdout, stderr and the exit code of `nogg writer-check`, `nogg task-tick-check` and
# `nogg fast-lane-check` across their allow and refuse cases. Recorded before the
# checks moved out of scripts/nogg into small modules; the move must match them
# unedited. Temporary paths and the host name are normalised. UPDATE_GOLDEN=1
# rewrites them. Offline: throwaway repositories and a `bd` stub.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
python3 - "$root" <<'PY'
from pathlib import Path
import datetime as dt
import json
import os
import socket
import subprocess
import sys
import tempfile

source = Path(sys.argv[1])
golden = source / "scripts/fixtures/commit-checks-golden"
update = os.environ.get("UPDATE_GOLDEN") == "1"
base_env = {k: v for k, v in os.environ.items()
            if not k.startswith(("NOGG_", "HERDR_", "GIT_", "NOGGING_", "SPECFORGE_", "CODEX_", "T3CODE_")) and k != "TMUX"}
base_env.update({"GIT_AUTHOR_NAME": "Fixture", "GIT_AUTHOR_EMAIL": "fixture@example.invalid",
                 "GIT_COMMITTER_NAME": "Fixture", "GIT_COMMITTER_EMAIL": "fixture@example.invalid",
                 "PYTHONDONTWRITEBYTECODE": "1"})
failures, checked, seen = [], 0, set()

TASKS = "# Tasks\n\n- [ ] TASK-FIX-001 first task\n- [ ] TASK-FIX-002 second task\n"
BD = r'''#!/usr/bin/env python3
import json, sys
bid = sys.argv[2] if len(sys.argv) > 2 else ""
labels = {"SPEC-fast": ["ceremony:fast"], "SPEC-plain": []}.get(
    bid, ["openspec:change:fix", "openspec:task:TASK-FIX-001"])
bead = {"id": bid or "SPEC-one", "status": "closed", "title": "first task", "labels": labels}
print(json.dumps([bead]))
'''
NOW = lambda: dt.datetime.now(dt.timezone.utc).isoformat()

def git(where, *args):
    result = subprocess.run(["git", "-C", str(where), *args], capture_output=True, text=True, env=base_env)
    if result.returncode:
        raise SystemExit(f"FAIL - git {' '.join(args)}: {result.stderr}")
    return result.stdout

def repo(work, name, ceremony, bd):
    main = work / name
    (main / "openspec/changes/fix").mkdir(parents=True)
    (main / ".nogging").mkdir()
    (main / "scripts").mkdir()
    (main / "openspec/changes/fix/tasks.md").write_text(TASKS)
    (main / "openspec/changes/fix/design.md").write_text("# Design\n")
    (main / ".nogging/config.json").write_text(json.dumps({
        "beads_command": str(bd), "planning_lock_ttl_seconds": 7200, "sync_lock_ttl_seconds": 120,
        "ceremony": ceremony}))
    (main / ".gitignore").write_text(".nogging/state/\n.nogging/locks/\n")
    for item in ("nogg", "lib"):
        (main / "scripts" / item).symlink_to(source / "scripts" / item)
    (main / "code.py").write_text("value = 0\n")
    git(main, "init", "-q", "-b", "develop")
    git(main, "add", ".")
    git(main, "commit", "-qm", "chore: seed", "--no-verify")
    return main

def normalise(text, work):
    for value in (str(work.resolve()), str(work)):
        text = text.replace(value, "<work>")
    return text.replace(socket.gethostname(), "<host>")

def check(name, work, result):
    global checked
    assert name not in seen, name
    seen.add(name)
    got = {"out": normalise(result.stdout, work), "err": normalise(result.stderr, work),
           "rc": f"{result.returncode}\n"}
    for part, text in got.items():
        path = golden / f"{name}.{part}"
        if update:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
        elif not path.is_file() or path.read_text() != text:
            failures.append(f"{name}.{part}: expected {path.read_text() if path.is_file() else '<none>'!r}, "
                            f"got {text!r}")
        checked += 1

def nogg(checkout, *args, env=None):
    return subprocess.run([str(checkout / "scripts/nogg"), *args], cwd=checkout, capture_output=True, text=True,
                          env={**base_env, "NOGGING_ROOT": str(checkout), **(env or {})}, timeout=120)

# A stand-in `nogg sync` run: it records the evidence it staged and the sync lock as
# the real sync does, then asks writer-check from inside its own process tree.
FAKE_SYNC = r'''import hashlib, json, os, socket, subprocess, sys, datetime as dt
checkout, state = sys.argv[2], sys.argv[3]
paths = {}
for line in subprocess.run(["git", "-C", checkout, "ls-files", "-s", "--", sys.argv[4]], capture_output=True,
                           text=True).stdout.splitlines():
    meta, name = line.split("\t")
    mode, blob, _ = meta.split(" ")
    paths[name] = {"mode": mode, "blob": blob}
base = subprocess.run(["git", "-C", checkout, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
target = os.path.join(state, "sync-commits", hashlib.sha256(checkout.encode()).hexdigest()[:24] + ".json")
os.makedirs(os.path.dirname(target), exist_ok=True)
now = dt.datetime.now(dt.timezone.utc).isoformat()
json.dump({"version": 1, "operation": "sync", "checkout": checkout, "base": base, "pid": os.getpid(),
           "pid_start": None, "host": socket.gethostname(), "paths": paths, "created_at": now}, open(target, "w"))
if os.environ.get("FAKE_MUTATE"):
    with open(os.path.join(checkout, sys.argv[4]), "a") as fh:
        fh.write("changed after sync recorded it\n")
    subprocess.run(["git", "-C", checkout, "add", sys.argv[4]], check=True)
os.makedirs(os.path.join(checkout, ".nogging/locks"), exist_ok=True)
json.dump({"pid": os.getpid(), "host": socket.gethostname(), "created_at": now},
          open(os.path.join(checkout, ".nogging/locks/sync.lock"), "w"))
done = subprocess.run([os.path.join(checkout, "scripts/nogg"), "writer-check", "sync"], capture_output=True, text=True)
sys.stdout.write(done.stdout); sys.stderr.write(done.stderr)
os.unlink(target); os.unlink(os.path.join(checkout, ".nogging/locks/sync.lock"))
sys.exit(done.returncode)
'''

with tempfile.TemporaryDirectory(prefix="nogg commit checks ") as tmp:
    work = Path(tmp)
    bd = work / "bd-stub"
    bd.write_text(BD); bd.chmod(0o755)
    main = repo(work, "main", {"mode": "always-full"}, bd)
    locks = main / ".nogging/locks"
    locks.mkdir(parents=True)
    lock = locks / "planning.lock"
    design = main / "openspec/changes/fix/design.md"
    design.write_text("# Design\nrevised\n")
    git(main, "add", "openspec/changes/fix/design.md")

    # writer-check planning: missing, live, stale and foreign locks, the sentinel and a role.
    check("planning-missing-lock", work, nogg(main, "writer-check", "planning"))
    live = {"host": socket.gethostname(), "pid": os.getpid(), "checkout": str(main.resolve()), "created_at": NOW(),
            "owner_kind": "terminal", "owner_id": "fixture"}
    lock.write_text(json.dumps(live))
    check("planning-live-lock", work, nogg(main, "writer-check", "planning"))
    check("planning-lead-role", work, nogg(main, "writer-check", "planning", env={"NOGG_SESSION_ROLE": "lead"}))
    for name, change in (("planning-stale-lock", {"created_at": "2020-01-01T00:00:00+00:00"}),
                         ("planning-foreign-host", {"host": "elsewhere.invalid"}),
                         ("planning-foreign-checkout", {"checkout": str(work / "elsewhere")}),
                         ("planning-foreign-session", {"session_name": "sf-plan-gone", "owner_kind": "session",
                                                       "owner_id": "sf-plan-gone"}),
                         ("planning-no-checkout", {"checkout": None})):
        lock.write_text(json.dumps({k: v for k, v in {**live, **change}.items() if v is not None}))
        check(name, work, nogg(main, "writer-check", "planning"))
    lock.write_text("{not json")
    check("planning-unreadable-lock", work, nogg(main, "writer-check", "planning"))
    lock.write_text(json.dumps(live))
    (locks / "openspec.readonly").write_text("{}")
    check("planning-sentinel", work, nogg(main, "writer-check", "planning"))
    (locks / "openspec.readonly").unlink()
    lock.unlink()

    # writer-check sync: no record, matching and mismatching evidence, a specialist.
    git(main, "reset", "-q"); git(main, "checkout", "-q", "--", ".")
    check("sync-no-record", work, nogg(main, "writer-check", "sync"))
    check("sync-specialist", work, nogg(main, "writer-check", "sync", env={"NOGG_SESSION_ROLE": "specialist:backend"}))
    log = "openspec/changes/fix/execution-log.md"
    (main / log).write_text("# Execution log\n\n- evidence\n")
    git(main, "add", log)
    fake = work / "fake" / "nogg"
    fake.parent.mkdir()
    fake.write_text(FAKE_SYNC)
    state = str(main.resolve() / ".nogging/state")
    sync = lambda **extra: subprocess.run([sys.executable, str(fake), "sync", str(main.resolve()), state, log],
                                          cwd=main, capture_output=True, text=True, timeout=120,
                                          env={**base_env, "NOGGING_ROOT": str(main), **extra})
    check("sync-matching-evidence", work, sync())
    check("sync-mismatching-evidence", work, sync(FAKE_MUTATE="1"))
    (main / "code.py").write_text("value = 1\n")
    git(main, "add", "code.py")
    check("sync-beyond-evidence", work, sync())
    git(main, "reset", "-q"); git(main, "checkout", "-q", "--", ".")
    (main / log).unlink()

    # task-tick-check: nothing staged, a valid tick, a non-tick delta, a stale record, a specialist.
    check("tick-nothing-staged", work, nogg(main, "task-tick-check"))
    done = nogg(main, "task-done", "SPEC-one")
    assert done.returncode == 0, done.stderr
    check("tick-valid", work, nogg(main, "task-tick-check"))
    check("tick-specialist", work, nogg(main, "task-tick-check", env={"NOGG_SESSION_ROLE": "specialist:backend"}))
    design.write_text("# Design\nextra\n")
    git(main, "add", "openspec/changes/fix/design.md")
    check("tick-non-tick-delta", work, nogg(main, "task-tick-check"))
    git(main, "reset", "-q", "--", "openspec/changes/fix/design.md")
    git(main, "checkout", "-q", "--", "openspec/changes/fix/design.md")
    (main / "code.py").write_text("value = 2\n")
    git(main, "commit", "-qm", "chore: move HEAD", "--no-verify", "--", "code.py")
    check("tick-stale-record", work, nogg(main, "task-tick-check"))
    git(main, "reset", "-q"); git(main, "checkout", "-q", "--", ".")
    done = nogg(main, "task-done", "SPEC-one")
    assert done.returncode == 0, done.stderr
    check("tick-unreadable-session", work, nogg(main, "task-tick-check", env={"NOGG_SESSION_NAME": "bad name"}))
    config = json.loads((main / ".nogging/config.json").read_text())
    (main / ".nogging/config.json").write_text(json.dumps({**config, "beads_command": str(work / "no-such-bd")}))
    check("tick-bd-unreachable", work, nogg(main, "task-tick-check"))
    (main / ".nogging/config.json").write_text(json.dumps(config))
    git(main, "reset", "-q"); git(main, "checkout", "-q", "--", ".")

    # fast-lane-check: off, a Bead outside the lane, within and over the limits, bd unreachable.
    check("fast-off", work, nogg(main, "fast-lane-check", "SPEC-fast"))
    fast = repo(work, "fast", {"mode": "adaptive"}, bd)
    git(fast, "checkout", "-q", "-b", "feat/x")
    (fast / "one.py").write_text("a = 1\n")
    git(fast, "add", "one.py")
    check("fast-within-limits", work, nogg(fast, "fast-lane-check", "SPEC-fast"))
    check("fast-not-a-fast-bead", work, nogg(fast, "fast-lane-check", "SPEC-plain"))
    check("fast-mapped-bead", work, nogg(fast, "fast-lane-check", "SPEC-one"))
    for item in ("two.py", "three.py"):
        (fast / item).write_text("b = 2\n")
        git(fast, "add", item)
    check("fast-over-limits", work, nogg(fast, "fast-lane-check", "SPEC-fast"))
    config = json.loads((fast / ".nogging/config.json").read_text())
    (fast / ".nogging/config.json").write_text(json.dumps({**config, "beads_command": str(work / "no-such-bd")}))
    check("fast-bd-unreachable", work, nogg(fast, "fast-lane-check", "SPEC-fast"))
    (fast / ".nogging/config.json").write_text(json.dumps(config))
    git(fast, "branch", "-q", "-m", "develop", "trunk")
    check("fast-no-merge-point", work, nogg(fast, "fast-lane-check", "SPEC-fast"))

if update:
    print(f"goldens rewritten in {golden}")
    sys.exit(0)
for failure in failures:
    print(f"FAIL - {failure}", file=sys.stderr)
if failures:
    sys.exit(1)
print(f"ok   - commit checks match their goldens; {checked} checks")
PY
