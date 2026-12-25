#!/usr/bin/env bash
# Task status lives only in Beads (beads-owned-status, Decisions 1 and 2): a Lead finishes
# a Bead without any openspec/ change. A disposable Pi-Lead fixture checkout runs
# `nogg task-done` and `git commit` with the shipped hooks installed and without them:
# task-done changes no file and stages nothing, the pre-commit hook refuses every staged
# openspec/ change of an execution commit, a task tick included, with guidance that names
# `git restore --staged`, and a planning commit by the lock's owner still passes.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
source "$root/scripts/lib/test-env.sh"
python3 - "$root" <<'PY'
from pathlib import Path
import importlib.machinery
import json
import os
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
RULE = "only a planning commit by the planning lock's owner may modify openspec/"
STATUS = "status lives in Beads"

def ok(cond, desc, detail=""):
    global checks
    if not cond:
        print(f"FAIL - {desc}\n{detail}", file=sys.stderr)
        sys.exit(1)
    checks += 1

# Small: the one byte-preserving tick transform stays in the library for the archive record.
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
          "SPEC-bad": ["openspec:change:fix"],
          "SPEC-follow": ["openspec:change:fix", "openspec:followup"]}.get(bid, ["openspec:change:fix", "openspec:task:TASK-FIX-001"])
status = "open" if bid == "SPEC-open" else "closed"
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
        git(main, "config", "core.hooksPath", str(source / "scripts/hooks"))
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

def commit(checkout, message, *paths, env=None):
    return git(checkout, "commit", "-qm", message, *paths, check=False, env=env)

def staged(checkout):
    return git(checkout, "diff", "--cached", "--name-status").stdout

def snapshot(checkout):
    """Every byte the working tree and the index hold, and HEAD."""
    files = {p.relative_to(checkout).as_posix(): p.read_bytes() for p in sorted(checkout.rglob("*"))
             if p.is_file() and not p.is_symlink() and ".git" not in p.relative_to(checkout).parts[:1]}
    return (files, git(checkout, "ls-files", "-s").stdout, git(checkout, "rev-parse", "HEAD").stdout)

def refused_by_hook(desc, checkout, result, path):
    ok(result.returncode != 0 and RULE in result.stderr and STATUS in result.stderr
       and f"git restore --staged -- {path}" in result.stderr, f"{desc} is refused with guidance", result.stderr)

for hooks in (False, True):
    label = "hooks on" if hooks else "hooks off"
    with tempfile.TemporaryDirectory(prefix="nogg tick ") as tmp:
        work = Path(tmp)
        main, checkout = fixture(work, hooks)
        tasks = checkout / "openspec/changes/fix/tasks.md"
        rel = "openspec/changes/fix/tasks.md"

        if hooks:
            # Staged names are NUL-delimited records: a non-ASCII byte, a quote or a newline
            # never hides the boundary.
            # The locale decides whether bash's %q spells é itself or as an escape.
            for name, shown in (("é.md", "openspec/changes/fix/"),
                                ('quote".md', 'openspec/changes/fix/quote\\".md'),
                                ("line\nbreak.md", "$'openspec/changes/fix/line\\nbreak.md'")):
                path = f"openspec/changes/fix/{name}"
                target = checkout / path
                target.write_text("staged\n")
                git(checkout, "add", "--", path)
                result = commit(checkout, "feat(fix): staged OpenSpec path [SPEC-one]")
                ok(result.returncode != 0 and RULE in result.stderr,
                   f"{label}: execution commit refuses OpenSpec path {name!r}", result.stderr)
                ok(f"git restore --staged -- {shown}" in result.stderr,
                   f"{label}: the guidance names {name!r} so a shell can paste it", result.stderr)
                git(checkout, "reset", "-q")
                target.unlink()

            case_path = "OpenSpec/x"
            (checkout / "OpenSpec").mkdir()
            (checkout / case_path).write_text("case variant\n")
            git(checkout, "add", "--", case_path)
            result = commit(checkout, "feat(fix): staged case variant [SPEC-one]")
            refused_by_hook(f"{label}: a case-variant OpenSpec path", checkout, result, case_path)
            git(checkout, "reset", "-q")
            (checkout / case_path).unlink()
            (checkout / "OpenSpec").rmdir()

            git(checkout, "mv", "openspec/changes/fix/rename-out.md", "renamed-out.md")
            result = commit(checkout, "feat(fix): rename out of OpenSpec [SPEC-one]")
            refused_by_hook(f"{label}: a rename out of OpenSpec", checkout, result, "openspec/changes/fix/rename-out.md")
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
            refused_by_hook(f"{label}: the bare openspec path", bare, result, "openspec")

            planning_path = "openspec/changes/fix/planning.md"
            (checkout / planning_path).write_text("planned\n")
            git(checkout, "add", "--", planning_path)
            opened = nogg(checkout, "plan-begin", "--owner", "fixture", env={"NOGG_SESSION_ROLE": ""})
            ok(opened.returncode == 0, f"{label}: fixture opens a planning boundary", opened.stderr)
            planning = commit(checkout, "docs(openspec): planning writer [SPEC-one]",
                              env={**base_env, "NOGGING_WRITER": "planning", "NOGG_SESSION_ROLE": ""})
            ok(planning.returncode == 0, f"{label}: a planning commit by the lock's owner still passes", planning.stderr)
            ended = nogg(checkout, "plan-end", env={"NOGG_SESSION_ROLE": ""})
            ok(ended.returncode == 0, f"{label}: fixture closes its planning boundary", ended.stderr)

        # Medium: the Pi Lead closes its Bead; task-done checks the closure and changes nothing.
        (checkout / "code.py").write_text("value = 1\n")
        git(checkout, "add", "code.py")
        before = snapshot(checkout)
        done = nogg(checkout, "task-done", "SPEC-one")
        ok(done.returncode == 0 and "SPEC-one is closed and maps to TASK-FIX-001; status lives in Beads; nothing to tick"
           in done.stdout, f"{label}: task-done passes a closed mapped Bead", done.stdout + done.stderr)
        ok(snapshot(checkout) == before, f"{label}: task-done leaves the tree, the index and HEAD byte-identical")
        ok(not (main / ".nogging/state/task-ticks").exists(), f"{label}: task-done writes no tick record")
        again = nogg(checkout, "task-done", "SPEC-one")
        ok((again.returncode, again.stdout) == (done.returncode, done.stdout) and snapshot(checkout) == before,
           f"{label}: a second task-done gives the same result")
        if hooks:
            untagged = commit(checkout, "feat(fix): finish the work")
            ok(untagged.returncode != 0 and "real Beads issue ID" in untagged.stderr,
               f"{label}: commit-msg still requires the Bead token", untagged.stderr)
        result = commit(checkout, "feat(fix): finish the work [SPEC-one]")
        ok(result.returncode == 0, f"{label}: the final commit holds only the work", result.stderr)
        ok(git(checkout, "diff", "--name-only", "HEAD~1", "HEAD", "--", "openspec").stdout == "",
           f"{label}: the final commit changes nothing under openspec/")

        def refused_commit(desc, stage_more, path, message="feat(fix): more [SPEC-two]", env=None):
            """Expect a commit refusal naming `path` (hooks on), an unchanged index and staged file."""
            stage_more()
            before_index, before_bytes = staged(checkout), git(checkout, "ls-files", "-s").stdout
            result = commit(checkout, message, env=env)
            if hooks:
                refused_by_hook(f"{label}: {desc}", checkout, result, path)
                ok(staged(checkout) == before_index and git(checkout, "ls-files", "-s").stdout == before_bytes,
                   f"{label}: {desc} leaves the index and the staged file untouched")
            else:
                ok(result.returncode == 0, f"{label}: without hooks Git itself does not refuse {desc}")
                git(checkout, "reset", "-q", "--soft", "HEAD~1")
            git(checkout, "reset", "-q")
            git(checkout, "checkout", "-q", "--", ".")

        def hand_tick(task=b"TASK-FIX-002"):
            tasks.write_bytes(tasks.read_bytes().replace(b"- [ ] " + task, b"- [x] " + task))
            git(checkout, "add", "-A")
        refused_commit("a hand-made tick", hand_tick, rel)

        # The tick an older task-done staged, with the record it wrote: the record no longer
        # admits anything.
        def old_task_done():
            hand_tick()
            head = git(checkout, "rev-parse", "HEAD").stdout.strip()
            blobs = git(checkout, "ls-files", "-s", "--", rel).stdout.split()
            old = git(checkout, "ls-tree", "HEAD", "--", rel).stdout.split()
            record = main / ".nogging/state/task-ticks/SPEC-two.json"
            record.parent.mkdir(parents=True, exist_ok=True)
            record.write_text(json.dumps({"version": 1, "bead_id": "SPEC-two", "change": "fix", "task": "TASK-FIX-002",
                                          "path": rel, "checkout": str(checkout), "base": head, "mode": "100644",
                                          "old_blob": old[2], "new_blob": blobs[1], "created_at": "2026-12-25T00:00:00+00:00"}))
        refused_commit("a tick staged by an older task-done with its record", old_task_done, rel)
        (main / ".nogging/state/task-ticks/SPEC-two.json").unlink()
        refused_commit("a tick under a sync writer claim", hand_tick, rel, env={**base_env, "NOGGING_WRITER": "sync"})

        def edited_beside():
            hand_tick()
            (checkout / "openspec/changes/fix/design.md").write_text("# Design\nchanged\n")
            git(checkout, "add", "-A")
        refused_commit("another OpenSpec path beside a tick", edited_beside, "openspec/changes/fix/design.md")
        refused_commit("a deleted OpenSpec file", lambda: git(checkout, "rm", "-q", "openspec/changes/fix/design.md"),
                       "openspec/changes/fix/design.md")

        # The tick check an older hook copy still calls refuses with the same message.
        hand_tick()
        before = snapshot(checkout)
        tick_check = nogg(checkout, "task-tick-check")
        ok(tick_check.returncode == 1 and STATUS in tick_check.stderr
           and f"git restore --staged -- {rel}" in tick_check.stderr, f"{label}: task-tick-check refuses a staged tick",
           tick_check.stderr)
        ok(snapshot(checkout) == before, f"{label}: task-tick-check changes nothing")
        sync_claim = nogg(checkout, "writer-check", "sync")
        ok(sync_claim.returncode == 1 and "writer-check: refused: the sync writer" in sync_claim.stderr,
           f"{label}: writer-check refuses a sync claim", sync_claim.stderr)
        git(checkout, "reset", "-q"); git(checkout, "checkout", "-q", "--", ".")
        nothing = nogg(checkout, "task-tick-check")
        ok(nothing.returncode == 0 and nothing.stderr == "", f"{label}: task-tick-check with no plan change staged passes")

        # The refusals task-done had stay; each changes nothing.
        def refused_done(desc, bead, phrase, env=None):
            before = snapshot(checkout)
            result = nogg(checkout, "task-done", bead, env=env)
            ok(result.returncode != 0 and phrase in result.stderr, f"{label}: {desc} refused", result.stderr)
            ok(snapshot(checkout) == before, f"{label}: {desc} changes nothing")
        refused_done("an open Bead", "SPEC-open", "not closed")
        refused_done("an invalid mapping", "SPEC-bad", "incomplete OpenSpec labels")
        refused_done("a specialist", "SPEC-two", "a specialist cannot", env={"NOGG_SESSION_ROLE": "specialist:backend"})
        tasks.write_bytes(tasks.read_bytes() + b"- [ ] TASK-FIX-002 duplicate\n")
        refused_done("a duplicate task row", "SPEC-two", "ambiguous or mismatched approved task")
        git(checkout, "checkout", "-q", "--", ".")

        # A dirty plan file or another Bead's worktree record does not matter: nothing is written.
        tasks.write_bytes(tasks.read_bytes() + b"planner text\n")
        before = snapshot(checkout)
        dirty = nogg(checkout, "task-done", "SPEC-two")
        ok(dirty.returncode == 0 and snapshot(checkout) == before, f"{label}: a dirty tasks.md is read, never written",
           dirty.stderr)
        git(checkout, "checkout", "-q", "--", ".")

        # Standalone and follow-up Beads have no task row either.
        for bead in ("SPEC-standalone", "SPEC-follow"):
            plain = nogg(checkout, "task-done", bead)
            ok(plain.returncode == 0 and "has no task to tick" in plain.stdout and staged(checkout) == "",
               f"{label}: {bead} has nothing to tick")

        if hooks:
            # Two Leads close Beads of one change on separate branches: both merge, and neither
            # touches tasks.md.
            seed = git(main, "rev-parse", "develop").stdout.strip()
            for bead, branch, name in (("SPEC-one", "feat/one", "one.py"), ("SPEC-two", "feat/two", "two.py")):
                lead = work / branch.replace("/", "-")
                git(main, "worktree", "add", "-q", "-b", branch, str(lead), "develop")
                (lead / name).write_text("done = True\n")
                git(lead, "add", name)
                ok(nogg(lead, "task-done", bead).returncode == 0 and staged(lead) == f"A\t{name}\n",
                   f"{label}: {bead}'s task-done stages nothing beside the work")
                ok(commit(lead, f"feat(fix): {name} [{bead}]").returncode == 0, f"{label}: {bead}'s commit passes")
            for branch in ("feat/one", "feat/two"):
                merged = git(main, "merge", "--no-ff", "-q", "-m", f"chore(fix): merge {branch} [SPEC-seed]", branch, check=False)
                ok(merged.returncode == 0, f"{label}: {branch} merges into develop without a conflict", merged.stderr)
            ok(git(main, "diff", "--name-only", seed, "develop", "--", "openspec").stdout == "",
               f"{label}: the merged branches changed nothing under openspec/")

# Review of PR #1448 (small fixes): the guidance a refusal prints is one line per path with every control
# character escaped, and the hook fails closed when it cannot read the staged names.
with tempfile.TemporaryDirectory(prefix="nogg hardening ") as tmp:
    work = Path(tmp)
    main, checkout = fixture(work, True)
    for name, shown in (("line\nbreak.md", "$'openspec/changes/fix/line\\nbreak.md'"),
                        ("esc\x1b[31mred.md", "$'openspec/changes/fix/esc\\x1b[31mred.md'"),
                        ("bidi\u202eevil.md", "$'openspec/changes/fix/bidi\\u202eevil.md'"),
                        ("it's.md", "'openspec/changes/fix/it'\"'\"'s.md'")):
        path = f"openspec/changes/fix/{name}"
        (checkout / path).write_text("staged\n")
        git(checkout, "add", "--", path)
        check = nogg(checkout, "task-tick-check")
        ok(check.returncode == 1 and check.stderr.count("\n") == 1 and shown in check.stderr
           and not any(ord(c) < 32 and c != "\n" or c in "\x7f\u202e" for c in check.stderr),
           f"task-tick-check escapes {name!r} in its guidance", repr(check.stderr))
        git(checkout, "reset", "-q")
        (checkout / path).unlink()
    (checkout / "openspec/changes/fix/design.md").write_text("# Design\nchanged\n")
    git(checkout, "add", "-A")
    fake = work / "fakebin"
    fake.mkdir()
    real_git = subprocess.run(["which", "git"], capture_output=True, text=True).stdout.strip()
    (fake / "git").write_text(f'#!/usr/bin/env bash\nfor a in "$@"; do [[ "$a" == diff ]] && exit 3; done\nexec {real_git} "$@"\n')
    (fake / "git").chmod(0o755)
    hook = subprocess.run(["bash", str(source / "scripts/hooks/pre-commit")], cwd=checkout, capture_output=True, text=True,
                          env={**base_env, "PATH": f"{fake}:{os.environ['PATH']}"}, timeout=60)
    ok(hook.returncode != 0 and "could not read the staged" in hook.stderr,
       "the pre-commit hook refuses when git diff --cached fails", hook.stderr)
    hook = subprocess.run(["bash", str(source / "scripts/hooks/pre-commit")], cwd=checkout, capture_output=True, text=True,
                          env=base_env, timeout=60)
    ok(hook.returncode != 0 and RULE in hook.stderr, "the hook still refuses a staged openspec/ change with a readable index",
       hook.stderr)

print(f"ok   - pre-commit: a Lead finishes a Bead without an openspec/ change, with and without hooks; {checks} checks")
PY
