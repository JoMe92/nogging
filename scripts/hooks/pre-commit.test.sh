#!/usr/bin/env bash
# The verified task-done tick through a real final commit (repair-lead-completion,
# design §1; regression of SPEC-rse4). A disposable Pi-Lead fixture checkout runs
# `nogg task-done` and `git commit` with the shipped hooks installed and without
# them, and every other OpenSpec delta stays refused by scripts/hooks/pre-commit.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
source "$root/scripts/lib/test-env.sh"
python3 - "$root" <<'PY'
from pathlib import Path
import importlib.machinery
import json
import os
import shutil
import subprocess
import sys
import tempfile

source = Path(sys.argv[1])
base_env = {k: v for k, v in os.environ.items()
            if not k.startswith(("NOGG_", "HERDR_", "GIT_", "T3CODE_")) and k not in ("TMUX", "NOGGING_ROOT", "NOGGING_WRITER")}
base_env.update({"GIT_AUTHOR_NAME": "Fixture", "GIT_AUTHOR_EMAIL": "fixture@example.invalid",
                 "GIT_COMMITTER_NAME": "Fixture", "GIT_COMMITTER_EMAIL": "fixture@example.invalid",
                 "NOGG_SESSION_AGENT": "pi", "NOGG_SESSION_ROLE": "lead"})
checks = 0

def ok(cond, desc, detail=""):
    global checks
    if not cond:
        print(f"FAIL - {desc}\n{detail}", file=sys.stderr)
        sys.exit(1)
    checks += 1

# Small: the one byte-preserving transform for generation and validation.
os.environ.pop("NOGGING_ROOT", None)
bridge = importlib.machinery.SourceFileLoader("nogg_tick_transform", str(source / "scripts/nogg")).load_module()
row = b"intro\r\n- [ ] TASK-A-001 first task\r\n  detail\r\n- [ ] TASK-A-001-B prefix twin\r\n"
state, out = bridge.tick_task_bytes(row, "TASK-A-001")
ok(state == "unticked" and len(out) == len(row), "an unticked row ticks without changing length")
ok([i for i in range(len(row)) if row[i] != out[i]] == [row.index(b"[ ]") + 1], "exactly the one space becomes x")
ok(out.count(b"\r\n") == row.count(b"\r\n") and b"- [ ] TASK-A-001-B" in out, "CRLF and the prefix twin are untouched")
ok(bridge.tick_task_bytes(out, "TASK-A-001") == ("ticked", out), "a ticked row is a no-op")
ok(bridge.tick_task_bytes(b"- [ ] TASK-A-001-B x\n", "TASK-A-001")[0] == "missing", "a longer ID never matches")
ok(bridge.tick_task_bytes(b"- [ ] TASK-A-001 a\n- [x] TASK-A-001 b\n", "TASK-A-001")[0] == "duplicate",
   "a duplicate row is refused")
ok(bridge.tick_task_bytes(b"- [ ] TASK-A-001 last", "TASK-A-001")[1] == b"- [x] TASK-A-001 last",
   "a final row without newline keeps no newline")

TASKS = "# Tasks\n\n- [ ] TASK-FIX-001 first task\n  detail\n- [ ] TASK-FIX-001-B prefix twin\n- [ ] TASK-FIX-002 second\n"
BD = r'''#!/usr/bin/env python3
import json, os, sys
bid = sys.argv[2]
labels = {"SPEC-two": ["openspec:change:fix", "openspec:task:TASK-FIX-002"],
          "SPEC-other": ["openspec:change:elsewhere", "openspec:task:TASK-ELSE-001"],
          "SPEC-standalone": ["discovery"],
          "SPEC-follow": ["openspec:change:fix", "openspec:followup"]}.get(bid, ["openspec:change:fix", "openspec:task:TASK-FIX-001"])
status = "open" if bid == "SPEC-open" or os.environ.get("FIXTURE_REOPEN") == bid else "closed"
print(json.dumps([{"id": bid, "status": status, "labels": labels, "assignee": "Fixture"}]))
'''

def fixture(work, hooks):
    main = work / "main"
    (main / "openspec/changes/fix").mkdir(parents=True)
    (main / "openspec/changes/elsewhere").mkdir(parents=True)
    (main / ".nogging").mkdir()
    (main / "scripts").mkdir()
    (main / "openspec/changes/fix/tasks.md").write_text(TASKS)
    (main / "openspec/changes/fix/design.md").write_text("# Design\n")
    (main / "openspec/changes/fix/rename-out.md").write_text("rename source\n")
    (main / "openspec/changes/elsewhere/tasks.md").write_text("- [ ] TASK-ELSE-001 other change\n")
    bd = work / "bd-stub"
    bd.write_text(BD); bd.chmod(0o755)
    (main / ".nogging/config.json").write_text(json.dumps({"beads_command": str(bd),
                                                              "planning_lock_ttl_seconds": 7200}))
    (main / ".gitignore").write_text(".nogging/state/\n.nogging/locks/\n")
    for name in ("nogg", "lib"):
        (main / "scripts" / name).symlink_to(source / "scripts" / name)
    (main / "code.py").write_text("value = 0\n")
    git(main, "init", "-q", "-b", "develop")
    git(main, "add", ".")
    git(main, "commit", "-qm", "chore: seed [SPEC-seed]")
    checkout = work / "lead"
    git(main, "worktree", "add", "-q", "-b", "feat/fix", str(checkout))
    if hooks:
        git(checkout, "config", "core.hooksPath", str(source / "scripts/hooks"))
    return main, checkout

def git(where, *args, check=True, env=None):
    result = subprocess.run(["git", "-C", str(where), *args], capture_output=True, text=True,
                            env=env or base_env)
    if check and result.returncode:
        raise SystemExit(f"FAIL - git {' '.join(args)}: {result.stderr}")
    return result

def nogg(checkout, *args, env=None):
    return subprocess.run([str(checkout / "scripts/nogg"), *args], cwd=checkout, capture_output=True, text=True,
                          env={**base_env, "NOGGING_ROOT": str(checkout), **(env or {})}, timeout=60)

def commit(checkout, message, *paths):
    return git(checkout, "commit", "-qm", message, *paths, check=False)

def staged(checkout):
    return git(checkout, "diff", "--cached", "--name-status").stdout

for hooks in (False, True):
    label = "hooks on" if hooks else "hooks off"
    with tempfile.TemporaryDirectory(prefix="nogg tick ") as tmp:
        work = Path(tmp)
        main, checkout = fixture(work, hooks)
        tasks = checkout / "openspec/changes/fix/tasks.md"
        seed = tasks.read_bytes()

        if hooks:
            # Git quotes these paths in --name-only output. In particular, a
            # non-ASCII byte puts a quote before "openspec/", hiding the
            # boundary from the old grep-based hook.
            for name in ("é.md", 'quote".md', "line\nbreak.md"):
                path = f"openspec/changes/fix/{name}"
                target = checkout / path
                target.write_text("staged\n")
                git(checkout, "add", "--", path)
                result = commit(checkout, "feat(fix): staged OpenSpec path [SPEC-one]")
                ok(result.returncode != 0 and "only planning or sync commits" in result.stderr,
                   f"{label}: execution commit refuses OpenSpec path {name!r}", result.stderr)
                git(checkout, "reset", "-q")
                target.unlink()

            case_path = "OpenSpec/x"
            (checkout / "OpenSpec").mkdir()
            (checkout / case_path).write_text("case variant\n")
            git(checkout, "add", "--", case_path)
            case_staged = staged(checkout)
            result = commit(checkout, "feat(fix): staged case variant [SPEC-one]")
            ok(result.returncode != 0 and "only planning or sync commits" in result.stderr,
               f"{label}: execution commit refuses case-variant OpenSpec path",
               result.stderr + "before commit: " + case_staged + "after commit: " + staged(checkout)
               + "stdout: " + result.stdout)
            git(checkout, "reset", "-q")
            (checkout / case_path).unlink()
            (checkout / "OpenSpec").rmdir()

            git(checkout, "mv", "openspec/changes/fix/rename-out.md", "renamed-out.md")
            result = commit(checkout, "feat(fix): rename out of OpenSpec [SPEC-one]")
            ok(result.returncode != 0 and "only planning or sync commits" in result.stderr,
               f"{label}: execution commit refuses a rename out of OpenSpec", result.stderr)
            git(checkout, "reset", "-q")
            git(checkout, "checkout", "-q", "--", ".")
            (checkout / "renamed-out.md").unlink(missing_ok=True)

            bare = work / "bare-openspec"
            bare.mkdir()
            git(bare, "init", "-q", "-b", "main")
            git(bare, "config", "core.hooksPath", str(source / "scripts/hooks"))
            (bare / "openspec").write_text("root path\n")
            git(bare, "add", "--", "openspec")
            result = commit(bare, "feat(fix): stage bare OpenSpec path [SPEC-one]")
            ok(result.returncode != 0 and "only planning or sync commits" in result.stderr,
               f"{label}: execution commit refuses the bare openspec path", result.stderr)

            planning_path = "openspec/changes/fix/planning.md"
            (checkout / planning_path).write_text("planned\n")
            git(checkout, "add", "--", planning_path)
            opened = nogg(checkout, "plan-begin", "--owner", "fixture", env={"NOGG_SESSION_ROLE": ""})
            ok(opened.returncode == 0, f"{label}: fixture opens a planning boundary", opened.stderr)
            planning = git(checkout, "commit", "-qm", "docs(openspec): planning writer [SPEC-one]",
                           env={**base_env, "NOGGING_WRITER": "planning", "NOGG_SESSION_ROLE": ""}, check=False)
            ok(planning.returncode == 0, f"{label}: planning commit still passes", planning.stderr)
            ended = nogg(checkout, "plan-end", env={"NOGG_SESSION_ROLE": ""})
            ok(ended.returncode == 0, f"{label}: fixture closes its planning boundary", ended.stderr)

        # Medium: the Pi Lead closes its Bead, task-done ticks and stages exactly
        # the one byte, and the final commit carries it beside tested code.
        (checkout / "code.py").write_text("value = 1\n")
        git(checkout, "add", "code.py")
        done = nogg(checkout, "task-done", "SPEC-one")
        ok(done.returncode == 0 and "staged and verified" in done.stdout, f"{label}: task-done ticks and stages",
           done.stdout + done.stderr)
        ok(staged(checkout) == "M\tcode.py\nM\topenspec/changes/fix/tasks.md\n", f"{label}: only the tick is added")
        again = nogg(checkout, "task-done", "SPEC-one")
        ok(again.returncode == 0 and "already ticked in openspec/changes/fix/tasks.md, not yet committed" in again.stdout, f"{label}: an interrupted "
           "close re-verifies the pending tick", again.stdout + again.stderr)
        if hooks:
            untagged = commit(checkout, "feat(fix): finish the work")
            ok(untagged.returncode != 0 and "real Beads issue ID" in untagged.stderr and "tasks.md" in staged(checkout),
               f"{label}: commit-msg still requires the Bead token", untagged.stderr)
        result = commit(checkout, "feat(fix): finish the work [SPEC-one]")
        ok(result.returncode == 0, f"{label}: the final commit carries the verified tick", result.stderr)
        shown = git(checkout, "show", "--stat", "--format=", "HEAD").stdout
        ok("code.py" in shown and "tasks.md" in shown, f"{label}: tick and code share the final commit")
        diff = git(checkout, "diff", "HEAD~1", "HEAD", "--", "openspec").stdout
        ok("-- [ ] TASK-FIX-001 first task\n+- [x] TASK-FIX-001 first task" in diff
           and diff.count("\n+") == 2, f"{label}: the commit changes exactly the one checkbox", diff)
        head = git(checkout, "rev-parse", "HEAD").stdout
        repeat = nogg(checkout, "task-done", "SPEC-one")
        ok(repeat.returncode == 0 and "already ticked" in repeat.stdout and staged(checkout) == ""
           and git(checkout, "rev-parse", "HEAD").stdout == head, f"{label}: a completed repeat is a no-op")
        ok(not (main / ".nogging/state/task-ticks/SPEC-one.json").exists(), f"{label}: a committed tick drops its proof")

        def refused_commit(desc, stage_more=None, message="feat(fix): more [SPEC-two]"):
            """Expect a commit refusal (hooks on) and an unchanged index."""
            if stage_more: stage_more()
            before = staged(checkout)
            result = commit(checkout, message)
            if hooks:
                ok(result.returncode != 0 and "only planning or sync commits" in result.stderr,
                   f"{label}: {desc} is refused", result.stderr)
                ok(staged(checkout) == before, f"{label}: {desc} leaves the index untouched")
            else:
                ok(result.returncode == 0, f"{label}: without hooks Git itself does not refuse {desc}")
                git(checkout, "reset", "-q", "--soft", "HEAD~1")
            git(checkout, "reset", "-q")
            git(checkout, "checkout", "-q", "--", ".")

        # A hand-made checkbox without the task-done record.
        two = checkout / "openspec/changes/fix/tasks.md"
        refused_commit("a hand-made tick", lambda: (two.write_bytes(two.read_bytes().replace(
            b"- [ ] TASK-FIX-002", b"- [x] TASK-FIX-002")), git(checkout, "add", "-A")))

        # An edited plan beside a real tick, and an edited tick row.
        def edited_beside():
            ok(nogg(checkout, "task-done", "SPEC-two").returncode == 0, f"{label}: second tick")
            (checkout / "openspec/changes/fix/design.md").write_text("# Design\nchanged\n")
            git(checkout, "add", "-A")
        refused_commit("another OpenSpec path beside the tick", edited_beside)
        def edited_row():
            ok(nogg(checkout, "task-done", "SPEC-two").returncode == 0, f"{label}: second tick again")
            two.write_bytes(two.read_bytes().replace(b"- [x] TASK-FIX-002 second", b"- [x] TASK-FIX-002 renamed"))
            git(checkout, "add", "-A")
        refused_commit("an edited tick row", edited_row)
        def mode_change():
            ok(nogg(checkout, "task-done", "SPEC-two").returncode == 0, f"{label}: tick before chmod")
            git(checkout, "update-index", "--chmod=+x", "openspec/changes/fix/tasks.md")
        refused_commit("a mode change of the ticked file", mode_change)
        refused_commit("a deleted OpenSpec file", lambda: git(checkout, "rm", "-q", "openspec/changes/fix/design.md"))
        if hooks:
            base_env["FIXTURE_REOPEN"] = "SPEC-two"
            refused_commit("a tick whose Bead was reopened", lambda: ok(
                nogg(checkout, "task-done", "SPEC-two", env={"FIXTURE_REOPEN": ""}).returncode == 0, "tick"))
            del base_env["FIXTURE_REOPEN"]

        # HEAD moved after the tick (interrupted close): the stale proof is
        # refused until task-done verifies the pending tick against the new base.
        ok(nogg(checkout, "task-done", "SPEC-two").returncode == 0, f"{label}: tick before an interruption")
        (checkout / "code.py").write_text("value = 2\n")
        moved = commit(checkout, "feat(fix): code only [SPEC-two]", "code.py")
        ok(moved.returncode == 0 and "tasks.md" not in git(checkout, "show", "--stat", "HEAD").stdout,
           f"{label}: a pathspec commit leaves the staged tick out", moved.stderr)
        stale = commit(checkout, "feat(fix): finish [SPEC-two]")
        if hooks:
            ok(stale.returncode != 0 and "HEAD moved since task-done" in stale.stderr, f"{label}: a stale proof is refused",
               stale.stderr)
            resumed = nogg(checkout, "task-done", "SPEC-two")
            ok(resumed.returncode == 0 and "already ticked in openspec/changes/fix/tasks.md, not yet committed" in resumed.stdout, f"{label}: resume re-verifies")
            ok(commit(checkout, "feat(fix): finish [SPEC-two]").returncode == 0, f"{label}: the resumed tick commits")
        else:
            ok(stale.returncode == 0, f"{label}: the tick commits")

        # Refusals before writing: each leaves the file and the index untouched.
        def refused_tick(desc, bead, phrase, env=None):
            before_bytes, before_index = tasks.read_bytes(), staged(checkout)
            result = nogg(checkout, "task-done", bead, env=env)
            ok(result.returncode != 0 and phrase in result.stderr, f"{label}: {desc} refused", result.stderr)
            ok(tasks.read_bytes() == before_bytes and staged(checkout) == before_index, f"{label}: {desc} untouched")
        git(checkout, "reset", "-q", "--hard", "HEAD~2")
        ok(b"- [ ] TASK-FIX-002" in tasks.read_bytes(), f"{label}: back to an unticked second task")
        tasks.write_bytes(tasks.read_bytes() + b"planner text\n")
        refused_tick("a dirty plan", "SPEC-two", "uncommitted changes other than the tick")
        git(checkout, "checkout", "-q", "--", ".")
        tasks.write_bytes(tasks.read_bytes() + b"staged text\n")
        git(checkout, "add", "-A"); git(checkout, "checkout", "-q", "--", ".")
        tasks.write_bytes(git(checkout, "show", "HEAD:openspec/changes/fix/tasks.md").stdout.encode())
        refused_tick("a changed index", "SPEC-two", "index entry")
        git(checkout, "reset", "-q")
        refused_tick("a specialist", "SPEC-two", "a specialist cannot", env={"NOGG_SESSION_ROLE": "specialist:backend"})
        refused_tick("an open Bead", "SPEC-open", "not closed")
        record = main / ".nogging/state/worktrees/implementation--spec-other.json"
        record.parent.mkdir(parents=True, exist_ok=True)
        record.write_text(json.dumps({"bead_id": "SPEC-other", "kind": "implementation", "path": str(checkout)}))
        refused_tick("a checkout registered for another change", "SPEC-two", "registered for SPEC-other")
        record.write_text(json.dumps({"bead_id": "SPEC-one", "kind": "implementation", "path": str(checkout)}))
        refused_tick("a checkout registered for another Bead of the change", "SPEC-two",
                     "registered for SPEC-one, not SPEC-two")
        record.write_text(json.dumps({"bead_id": "SPEC-two", "kind": "implementation", "path": str(checkout)}))

        # The running session's Bead binds the tick too; a whole-change kickoff
        # (authorized_change) holds every Bead of its change.
        sessions = main / ".nogging/state/sessions"
        sessions.mkdir(parents=True, exist_ok=True)
        lead = {"name": "sf-lead-fix", "role": "lead", "bead_id": "SPEC-one"}
        (sessions / "sf-lead-fix.json").write_text(json.dumps(lead))
        in_session = {"NOGG_SESSION_NAME": "sf-lead-fix"}
        refused_tick("a Bead the session is not assigned", "SPEC-two", "this session is assigned SPEC-one, not "
                     "SPEC-two", env=in_session)
        refused_tick("an unknown session", "SPEC-two", "no readable record", env={"NOGG_SESSION_NAME": "sf-gone"})
        (sessions / "sf-lead-fix.json").write_text(json.dumps({**lead, "authorized_change": "fix"}))
        held = nogg(checkout, "task-done", "SPEC-two", env=in_session)
        ok(held.returncode == 0 and "staged and verified" in held.stdout, f"{label}: a whole-change session holds "
           "the change's Beads", held.stderr)
        if hooks:
            (sessions / "sf-lead-fix.json").write_text(json.dumps(lead))
            foreign = git(checkout, "commit", "-qm", "feat(fix): x [SPEC-two]", check=False,
                          env={**base_env, **in_session})
            ok(foreign.returncode != 0 and "this session is assigned SPEC-one" in foreign.stderr,
               f"{label}: the hook refuses a proof for a Bead the session is not assigned", foreign.stderr)
            ok("tasks.md" in staged(checkout), f"{label}: that refusal keeps the staged tick")
        git(checkout, "reset", "-q"); git(checkout, "checkout", "-q", "--", ".")

        # The tick path's Git runs no hook and no fsmonitor command, from the
        # repository configuration or from an inherited GIT_CONFIG_* environment.
        marker = work / "ran"
        trap = work / "trap"
        trap.write_text(f"#!/bin/sh\necho \"$0\" >> '{marker}'\nexit 1\n"); trap.chmod(0o755)
        hookdir = work / "trap-hooks"; hookdir.mkdir()
        for name in ("post-index-change", "reference-transaction"):
            (hookdir / name).symlink_to(trap)
        git(checkout, "config", "core.fsmonitor", str(trap))
        if not hooks:
            git(checkout, "config", "core.hooksPath", str(hookdir))
        trapped = nogg(checkout, "task-done", "SPEC-two", env={
            "GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "core.hooksPath", "GIT_CONFIG_VALUE_0": str(hookdir)})
        git(checkout, "config", "--unset", "core.fsmonitor")
        if not hooks:
            git(checkout, "config", "--unset", "core.hooksPath")
        ok(trapped.returncode == 0 and "tasks.md" in staged(checkout), f"{label}: task-done ticks beside traps",
           trapped.stderr)
        ok(not marker.exists(), f"{label}: no hook or fsmonitor command ran in the tick path",
           marker.read_text() if marker.exists() else "")
        git(checkout, "reset", "-q"); git(checkout, "checkout", "-q", "--", ".")
        if hooks:
            ok(nogg(checkout, "task-done", "SPEC-two").returncode == 0, f"{label}: the registered Bead ticks")
            special = git(checkout, "commit", "-qm", "feat(fix): x [SPEC-two]", check=False,
                          env={**base_env, "NOGG_SESSION_ROLE": "specialist:backend"})
            ok(special.returncode != 0 and "a specialist cannot" in special.stderr, f"{label}: a specialist "
               "cannot commit a tick", special.stderr)
            git(checkout, "reset", "-q"); git(checkout, "checkout", "-q", "--", ".")

        # Standalone and follow-up Beads have no checkbox and need no exception.
        for bead in ("SPEC-standalone", "SPEC-follow"):
            plain = nogg(checkout, "task-done", bead)
            ok(plain.returncode == 0 and "has no task to tick" in plain.stdout and staged(checkout) == "",
               f"{label}: {bead} has nothing to tick")
        (checkout / "code.py").write_text("value = 3\n")
        git(checkout, "add", "code.py")
        ok(commit(checkout, "fix: standalone [SPEC-standalone]").returncode == 0, f"{label}: plain commits still pass")

print(f"ok   - pre-commit: the verified task-done tick commits with and without hooks; {checks} checks")
PY
