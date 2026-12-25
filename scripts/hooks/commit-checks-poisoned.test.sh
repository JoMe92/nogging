#!/usr/bin/env bash
# The commit checks never compile scripts/nogg (architecture-improvements-8 Decision 2).
# Two disposable consumer checkouts install the shipped hooks: one keeps the real
# scripts/nogg, the other's scripts/nogg still execs the launcher but exits 99 once
# compiled. The installed pre-commit and commit-msg hooks must accept and refuse the same
# commits in both: a planning commit with and without a live lock, a sync commit with
# matching and mismatching evidence (both refused since beads-owned-status), a commit after
# task-done, which stages nothing, a staged tick, a non-tick openspec/ change and a
# fast-lane commit under always-full, which starts no `bd`. The poisoned copy runs as a
# restricted caller with a sealed cache entry planted for its scripts/nogg and a compiled
# file planted for each check module; neither is ever run.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
source "$root/scripts/lib/test-env.sh"
python3 - "$root" <<'PY'
from pathlib import Path
import datetime as dt
import importlib._bootstrap_external as bootstrap
import importlib.util
import json
import marshal
import os
import shutil
import socket
import subprocess
import sys
import tempfile

source = Path(sys.argv[1])
base_env = {k: v for k, v in os.environ.items()
            if not k.startswith(("NOGG_", "HERDR_", "GIT_", "NOGGING_", "SPECFORGE_", "CODEX_", "T3CODE_")) and k != "TMUX"}
base_env.update({"GIT_AUTHOR_NAME": "Fixture", "GIT_AUTHOR_EMAIL": "fixture@example.invalid",
                 "GIT_COMMITTER_NAME": "Fixture", "GIT_COMMITTER_EMAIL": "fixture@example.invalid"})
base_env.pop("PYTHONDONTWRITEBYTECODE", None)
checks = 0
MODULES = ("read_only", "openspec_guard", "plan_records", "task_tick", "writer_check", "fast_lane", "ceremony",
           "writer_authority")

def ok(cond, desc, detail=""):
    global checks
    if not cond:
        print(f"FAIL - {desc}\n{detail}", file=sys.stderr)
        sys.exit(1)
    checks += 1

TASKS = "# Tasks\n\n- [ ] TASK-FIX-001 first task\n- [ ] TASK-FIX-002 second task\n"
BD = r'''#!/usr/bin/env python3
import json, os, sys
with open(os.environ["FIXTURE_BD_LOG"], "a") as log:
    log.write(" ".join(sys.argv[1:]) + "\n")
bead = {"id": "SPEC-one", "status": "closed", "title": "first task",
        "labels": ["openspec:change:fix", "openspec:task:TASK-FIX-001"]}
print(json.dumps([bead]))
'''
POISON = '''#!/bin/sh
""":"
here=$(dirname -- "$0")
exec python3 "$here/lib/nogg_launch.py" "$0" "$@"
":"""
raise SystemExit(99)
'''
FAKE_SYNC = r'''import hashlib, json, os, socket, subprocess, sys, datetime as dt
checkout, rel = sys.argv[2], sys.argv[3]
line = subprocess.run(["git", "-C", checkout, "ls-files", "-s", "--", rel], capture_output=True, text=True).stdout
meta, name = line.strip().split("\t")
mode, blob, _ = meta.split(" ")
base = subprocess.run(["git", "-C", checkout, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
target = os.path.join(checkout, ".nogging/state/sync-commits",
                      hashlib.sha256(checkout.encode()).hexdigest()[:24] + ".json")
os.makedirs(os.path.dirname(target), exist_ok=True)
now = dt.datetime.now(dt.timezone.utc).isoformat()
json.dump({"version": 1, "operation": "sync", "checkout": checkout, "base": base, "pid": os.getpid(),
           "pid_start": None, "host": socket.gethostname(), "paths": {name: {"mode": mode, "blob": blob}},
           "created_at": now}, open(target, "w"))
if os.environ.get("FAKE_MUTATE"):
    with open(os.path.join(checkout, rel), "a") as fh:
        fh.write("changed after sync recorded it\n")
    subprocess.run(["git", "-C", checkout, "add", rel], check=True)
json.dump({"pid": os.getpid(), "host": socket.gethostname(), "created_at": now},
          open(os.path.join(checkout, ".nogging/locks/sync.lock"), "w"))
done = subprocess.run(["git", "-C", checkout, "commit", "-qm", "chore(sync): mirror Beads execution evidence"],
                      capture_output=True, text=True, env={**os.environ, "NOGGING_WRITER": "sync"})
sys.stdout.write(done.stdout); sys.stderr.write(done.stderr)
os.unlink(target); os.unlink(os.path.join(checkout, ".nogging/locks/sync.lock"))
sys.exit(done.returncode)
'''

def git(where, *args, check=True, env=None):
    result = subprocess.run(["git", "-C", str(where), *args], capture_output=True, text=True,
                            env={**base_env, **(env or {})})
    if check and result.returncode:
        raise SystemExit(f"FAIL - git {' '.join(args)}: {result.stderr}")
    return result

def fixture(work):
    main = work / "main"
    (main / "openspec/changes/fix").mkdir(parents=True)
    (main / ".nogging").mkdir()
    (main / "openspec/changes/fix/tasks.md").write_text(TASKS)
    (main / "openspec/changes/fix/design.md").write_text("# Design\n")
    (main / "openspec/changes/fix/execution-log.md").write_text("# Execution log\n")
    bd = work / "bd-stub"
    bd.write_text(BD); bd.chmod(0o755)
    (main / ".nogging/config.json").write_text(json.dumps({
        "beads_command": str(bd), "planning_lock_ttl_seconds": 7200, "sync_lock_ttl_seconds": 120}))
    (main / ".gitignore").write_text(".nogging/state/\n.nogging/locks/\n__pycache__/\n")
    shutil.copytree(source / "scripts/lib", main / "scripts/lib", ignore=shutil.ignore_patterns("__pycache__"))
    shutil.copytree(source / "scripts/hooks", main / "scripts/hooks")
    for name in ("nogg", "install-hooks"):
        shutil.copy2(source / "scripts" / name, main / "scripts" / name)
    (main / "code.py").write_text("value = 0\n")
    git(main, "init", "-q", "-b", "develop")
    git(main, "add", ".")
    git(main, "commit", "-qm", "chore: seed [SPEC-seed]", "--no-verify")
    installed = subprocess.run(["scripts/install-hooks"], cwd=main, capture_output=True, text=True,
                               env={**base_env, "NOGGING_ROOT": str(main)})
    ok(installed.returncode == 0 and (main / ".nogging/locks/openspec.readonly").exists(),
       "install-hooks installs the shipped hooks and closes the boundary", installed.stderr)
    return main

def commit(main, message, env):
    return git(main, "commit", "-qm", message, check=False, env=env)

def scenario(main, env, bd_log):
    """Every commit the hooks decide, as (name, committed, stderr)."""
    results = []
    def record(name, result):
        results.append((name, result.returncode == 0, result.stderr))
        git(main, "reset", "-q", "--hard", "HEAD") if result.returncode else None
    design = main / "openspec/changes/fix/design.md"
    locks = main / ".nogging/locks"
    planning = {**env, "NOGGING_WRITER": "planning"}

    design.write_text("# Design\nrevised\n"); git(main, "add", "-A")
    record("planning without a lock", commit(main, "docs(openspec): revise", planning))
    (locks / "openspec.readonly").unlink()
    (locks / "planning.lock").write_text(json.dumps({
        "host": socket.gethostname(), "pid": os.getpid(), "checkout": str(main.resolve()),
        "owner_kind": "terminal", "owner_id": "fixture", "created_at": dt.datetime.now(dt.timezone.utc).isoformat()}))
    design.write_text("# Design\nrevised\n"); git(main, "add", "-A")
    record("planning with a live lock", commit(main, "docs(openspec): revise", planning))
    (locks / "planning.lock").unlink()
    (locks / "openspec.readonly").write_text("{}")

    fake = main.parent / "fake" / "nogg"
    fake.parent.mkdir(exist_ok=True)
    fake.write_text(FAKE_SYNC)
    log = "openspec/changes/fix/execution-log.md"
    for name, extra in (("sync with matching evidence", {}), ("sync with mismatching evidence", {"FAKE_MUTATE": "1"})):
        (main / log).write_text((main / log).read_text() + f"\n- {name}\n")
        git(main, "add", log)
        record(name, subprocess.run([sys.executable, str(fake), "sync", str(main.resolve()), log], cwd=main,
                                    capture_output=True, text=True, timeout=120, env={**base_env, **env, **extra}))

    (main / "code.py").write_text("value = 1\n"); git(main, "add", "code.py")
    done = subprocess.run([str(source / "scripts/nogg"), "task-done", "SPEC-one"], cwd=main, capture_output=True,
                          text=True, env={**base_env, "NOGGING_ROOT": str(main), "FIXTURE_BD_LOG": bd_log})
    ok(done.returncode == 0 and "status lives in Beads; nothing to tick" in done.stdout
       and git(main, "diff", "--cached", "--name-only").stdout == "code.py\n", "task-done stages nothing", done.stderr)
    record("a commit after task-done", commit(main, "feat(fix): finish [SPEC-one]", env))

    tasks = main / "openspec/changes/fix/tasks.md"
    tasks.write_text(tasks.read_text().replace("- [ ] TASK-FIX-002", "- [x] TASK-FIX-002")); git(main, "add", "-A")
    record("a staged tick", commit(main, "feat(fix): tick it [SPEC-two]", env))

    design.write_text("# Design\nnot a tick\n"); git(main, "add", "-A")
    record("a non-tick openspec change", commit(main, "feat(fix): sneak a plan edit [SPEC-one]", env))

    Path(bd_log).write_text("")
    (main / "code.py").write_text("value = 2\n"); git(main, "add", "code.py")
    record("a fast-lane commit under always-full", commit(main, "fix(code): tweak [SPEC-one]", env))
    ok(Path(bd_log).read_text() == "", "fast-lane-check under always-full starts no bd", Path(bd_log).read_text())
    return results

def plant(main, env):
    """A sealed cache entry for this scripts/nogg and a compiled file for each check module."""
    spec = importlib.util.spec_from_file_location("planting_launch", main / "scripts/lib/nogg_launch.py")
    launch = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(launch)
    path = str(main / "scripts/nogg")
    directory = launch.usable_dir(env, path)
    ok(directory is not None, "the restricted caller has a usable cache directory")
    tag, digest = launch.code_digest(path, Path(path).read_bytes())
    target = os.path.join(directory, f"nogg-{tag}-{digest}.marshal")
    launch.keep(target, launch.seal(target, marshal.dumps(compile("raise SystemExit(97)\n", path, "exec")), env),
                launch.CODE_PATTERN, launch.CODE_LIMIT)
    for name in MODULES:
        module = main / "scripts/lib" / f"{name}.py"
        tag, digest = launch.code_digest(str(module), module.read_bytes())
        target = os.path.join(directory, f"lib-{tag}-{digest}.marshal")
        launch.keep(target, launch.seal(target, marshal.dumps(compile("raise SystemExit(96)\n", str(module), "exec")),
                                        env), launch.LIB_PATTERN, launch.LIB_LIMIT)
        info = module.stat()
        compiled = Path(importlib.util.cache_from_source(str(module)))
        compiled.parent.mkdir(exist_ok=True)
        compiled.write_bytes(bootstrap._code_to_timestamp_pyc(
            compile("raise SystemExit(95)\n", str(module), "exec"), int(info.st_mtime), info.st_size))

with tempfile.TemporaryDirectory(prefix="nogg poisoned checks ") as tmp:
    work = Path(tmp)
    outcomes = {}
    for variant in ("real", "poisoned"):
        (work / variant).mkdir()
        main = fixture(work / variant)
        bd_log = str(work / variant / "bd.log")
        env = {"FIXTURE_BD_LOG": bd_log}
        if variant == "poisoned":
            (main / "scripts/nogg").write_text(POISON)
            bytecode = work / "bytecode"
            bytecode.mkdir(mode=0o700)
            env.update({"NOGG_SESSION_AUTHORITY": "restricted", "NOGGING_BYTECODE_DIR": str(bytecode),
                        "XDG_STATE_HOME": str(work / "state")})
            plant(main, {**base_env, **env})
            poisoned = subprocess.run([str(main / "scripts/nogg"), "ceremony"], cwd=main, capture_output=True,
                                      env={**base_env, **env})
            ok(poisoned.returncode == 97, "the planted entry is live for scripts/nogg's other commands",
               str(poisoned.returncode))
            plain = subprocess.run([sys.executable, "-c", "import plan_records"], cwd=main / "scripts/lib",
                                   capture_output=True, env=base_env)
            ok(plain.returncode == 95, "a plain import would run the planted compiled file", str(plain.returncode))
        outcomes[variant] = scenario(main, env, bd_log)
    # A module planted in PYTHONPATH or the working directory never loads: the checks run -I -B.
    planted = work / "planted"
    planted.mkdir()
    for name in ("hashlib", "json", "writer_check", "task_tick", "fast_lane", "openspec_guard"):
        (planted / f"{name}.py").write_text("raise SystemExit(94)\n")
    real_main = work / "real" / "main"
    for args in (["writer-check", "planning"], ["task-tick-check"], ["fast-lane-check", "SPEC-one"]):
        ran = subprocess.run([str(real_main / "scripts/nogg"), *args], cwd=planted, capture_output=True, text=True,
                             env={**base_env, "NOGGING_ROOT": str(real_main), "PYTHONPATH": str(planted),
                                  "FIXTURE_BD_LOG": str(work / "real" / "bd.log")})
        ok(ran.returncode != 94 and "Traceback" not in ran.stderr, f"{args[0]} ignores planted modules", ran.stderr)
    # Through the installed hook: a planted standard-library module that exits 0 must not pass
    # a planning claim without a lock (PYTHONPATH=/tmp/x git commit).
    passing = work / "passing"
    passing.mkdir()
    for name in ("socket", "subprocess", "hashlib", "json"):
        (passing / f"{name}.py").write_text("raise SystemExit(0)\n")
    (real_main / "openspec/changes/fix/design.md").write_text("# Design\nplanted\n")
    git(real_main, "add", "-A")
    head = git(real_main, "rev-parse", "HEAD").stdout
    sneaked = commit(real_main, "docs(openspec): planted", {"NOGGING_WRITER": "planning", "PYTHONPATH": str(passing),
                                                            "FIXTURE_BD_LOG": str(work / "real" / "bd.log")})
    ok(sneaked.returncode != 0 and git(real_main, "rev-parse", "HEAD").stdout == head,
       "a poisoned PYTHONPATH cannot pass the pre-commit hook", sneaked.stderr)
    ok(not (planted / "__pycache__").exists() and not (real_main / "scripts/lib/__pycache__").exists(),
       "the checks write no compiled file")
    real, poisoned = outcomes["real"], outcomes["poisoned"]
    expected = {"planning without a lock": False, "planning with a live lock": True,
                "sync with matching evidence": False, "sync with mismatching evidence": False,
                "a commit after task-done": True, "a staged tick": False, "a non-tick openspec change": False,
                "a fast-lane commit under always-full": True}
    for (name, committed, err), (_, poisoned_committed, poisoned_err) in zip(real, poisoned):
        ok(committed == expected[name], f"real copy: {name}", err)
        ok(poisoned_committed == committed, f"poisoned copy decides as the real copy: {name}", poisoned_err)
        ok(err.replace(str(work / "real"), "") == poisoned_err.replace(str(work / "poisoned"), ""),
           f"poisoned copy prints what the real copy prints: {name}", f"{err!r}\n{poisoned_err!r}")

print(f"ok   - commit checks: the installed hooks decide without compiling scripts/nogg; {checks} checks")
PY
