#!/usr/bin/env bash
# `nogg worktree adopt` (t3-foundation TASK-T3F-002, design Decision 2). In a
# disposable repository with the shipped hooks: a `git worktree add` worktree
# adopted with --bead finishes its Bead through task-done and the pre-commit hook,
# with no openspec/ change; a worktree under a fake `.t3/worktrees/` path adopted with --plan runs
# plan-begin/plan-end; adopt refuses the main checkout, another repository, a
# bare repository and a second record; recover lists an unrecorded worktree;
# cleanup keeps the t3 directory, removes the git one, and refuses a dirty or
# unintegrated adopted worktree.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
python3 - "$root" <<'PY'
from pathlib import Path
import json
import os
import subprocess
import sys
import tempfile

source = Path(sys.argv[1])
base_env = {k: v for k, v in os.environ.items()
            if not k.startswith(("NOGG_", "HERDR_", "GIT_", "NOGGING_", "SPECFORGE_", "T3CODE_")) and k != "TMUX"}
base_env.update({"GIT_AUTHOR_NAME": "Fixture", "GIT_AUTHOR_EMAIL": "fixture@example.invalid",
                 "GIT_COMMITTER_NAME": "Fixture", "GIT_COMMITTER_EMAIL": "fixture@example.invalid"})
checks = 0

def ok(cond, desc, detail=""):
    global checks
    if not cond:
        print(f"FAIL - {desc}\n{detail}", file=sys.stderr)
        sys.exit(1)
    checks += 1

TASKS = "# Tasks\n\n- [ ] TASK-FIX-001 first task\n"
# SPEC-one maps to TASK-FIX-001: claimed until the file `closed` exists beside the stub.
BD = r'''#!/usr/bin/env python3
import json, os, sys
closed = os.path.exists(os.path.join(os.path.dirname(__file__), "closed"))
bead = {"id": "SPEC-one", "status": "closed" if closed else "in_progress", "title": "first task",
        "labels": ["openspec:change:fix", "openspec:task:TASK-FIX-001"], "assignee": "Fixture"}
print(json.dumps([bead]) if sys.argv[1:2] in (["show"], ["list"]) else "[]")
'''

def git(where, *args, check=True, env=None):
    result = subprocess.run(["git", "-C", str(where), *args], capture_output=True, text=True,
                            env={**base_env, **(env or {})})
    if check and result.returncode:
        raise SystemExit(f"FAIL - git {' '.join(args)}: {result.stderr}")
    return result

def nogg(checkout, *args, env=None):
    return subprocess.run([str(checkout / "scripts/nogg"), *args], cwd=checkout, capture_output=True, text=True,
                          env={**base_env, "NOGGING_ROOT": str(checkout), **(env or {})}, timeout=120)

def records(main):
    directory = main / ".nogging/state/worktrees"
    return sorted(p.name for p in directory.glob("*.json")) if directory.is_dir() else []

with tempfile.TemporaryDirectory(prefix="nogg adopt ") as tmp:
    work = Path(tmp)
    main = work / "main"
    (main / "openspec/changes/fix").mkdir(parents=True)
    (main / ".nogging").mkdir()
    (main / "scripts").mkdir()
    (main / "openspec/changes/fix/tasks.md").write_text(TASKS)
    (main / "openspec/changes/fix/design.md").write_text("# Design\n")
    bd = work / "bd-stub"
    bd.write_text(BD); bd.chmod(0o755)
    (main / ".nogging/config.json").write_text(json.dumps({
        "beads_command": str(bd), "planning_lock_ttl_seconds": 7200,
        "personas": {"planner": {"name": "Fixture Planner", "email": "planner@example.invalid"},
                     "lead": {"name": "Fixture Lead", "email": "lead@example.invalid"}}}))
    (main / ".gitignore").write_text(".nogging/state/\n.nogging/locks/\n")
    for name in ("nogg", "lib", "hooks", "install-hooks", "check-branch-name"):
        (main / "scripts" / name).symlink_to(source / "scripts" / name)
    (main / "code.py").write_text("value = 0\n")
    git(main, "init", "-q", "-b", "develop")
    git(main, "config", "core.hooksPath", str(main / ".git/hooks"))
    git(main, "add", ".")
    git(main, "commit", "-qm", "chore: seed [SPEC-seed]", "--no-verify")
    installed = subprocess.run(["scripts/install-hooks"], cwd=main, capture_output=True, text=True, env=base_env)
    ok(installed.returncode == 0, "install-hooks installs the shipped hooks", installed.stderr)

    plain = work / "plain"
    t3 = work / "home/.t3/worktrees/main/t3-0001"
    loose = work / "loose"
    git(main, "worktree", "add", "-q", "-b", "scratch/plain", str(plain))
    git(main, "worktree", "add", "-q", "-b", "t3/x", str(t3))
    git(main, "worktree", "add", "-q", "-b", "scratch/loose", str(loose))

    # Refusals write no record.
    other = work / "other"
    git(work, "init", "-q", "-b", "develop", str(other))
    git(other, "commit", "-q", "--allow-empty", "-m", "seed")
    git(other, "worktree", "add", "-q", "-b", "elsewhere", str(work / "other-tree"))
    git(work, "init", "-q", "--bare", str(work / "bare.git"))
    for desc, target, phrase in (("the main checkout", main, "is the main checkout"),
                                 ("a worktree of another repository", work / "other-tree", "another repository"),
                                 ("a bare repository", work / "bare.git", "bare repository"),
                                 ("a missing path", work / "missing", "is not a directory")):
        refused = nogg(main, "worktree", "adopt", str(target), "--plan", "t3b", "nothing")
        ok(refused.returncode != 0 and phrase in refused.stderr, f"adopt refuses {desc}", refused.stderr)
        ok(records(main) == [], f"refusing {desc} writes no record", str(records(main)))

    # A branch adopt cannot use is refused.
    detached = work / "detached"
    git(main, "worktree", "add", "-q", "--detach", str(detached))
    protected = work / "protected"
    git(main, "worktree", "add", "-q", "-b", "main", str(protected))
    taken = work / "taken"
    git(main, "worktree", "add", "-q", "-b", "scratch/taken", str(taken))
    git(main, "branch", "plan/t3c/taken")
    for desc, target, args, phrase in (
            ("a detached HEAD", detached, ("--plan", "t3c", "detached"), "detached HEAD"),
            ("a protected branch", protected, ("--plan", "t3c", "protected"), "protected branch main"),
            ("an existing conventional branch", taken, ("--plan", "t3c", "taken"), "already exists"),
            ("a planning id that is not kebab-case", taken, ("--plan", "T3C", "taken"), "kebab-case")):
        refused = nogg(main, "worktree", "adopt", str(target), *args)
        ok(refused.returncode != 0 and phrase in refused.stderr, f"adopt refuses {desc}", refused.stderr)
        ok(records(main) == [], f"refusing {desc} writes no record", str(records(main)))
    for target in (detached, protected, taken):
        git(main, "worktree", "remove", str(target))
    git(main, "branch", "-D", "main", "scratch/taken", "plan/t3c/taken")

    # --keep-branch, and a branch already on origin, keep the name and print the refspec.
    kept_tree = work / "kept"
    kept_record = main / ".nogging/state/worktrees/plan--t3k--kept.json"
    git(main, "worktree", "add", "-q", "-b", "t3/kept", str(kept_tree))
    keep = nogg(main, "worktree", "adopt", str(kept_tree), "--plan", "t3k", "kept", "--keep-branch")
    ok(keep.returncode == 0 and "HEAD:plan/t3k/kept" in keep.stdout,
       "--keep-branch prints the refspec to the conventional name", keep.stdout + keep.stderr)
    record = json.loads(kept_record.read_text())
    ok((record["branch"], record["push_branch"]) == ("t3/kept", "plan/t3k/kept")
       and git(kept_tree, "branch", "--show-current").stdout.strip() == "t3/kept",
       "the kept branch and its conventional name are recorded", str(record))
    kept_record.unlink()
    git(main, "update-ref", "refs/remotes/origin/t3/kept", "HEAD")
    published = nogg(main, "worktree", "adopt", str(kept_tree), "--plan", "t3k", "kept")
    ok(published.returncode == 0 and "HEAD:plan/t3k/kept" in published.stdout
       and git(kept_tree, "branch", "--show-current").stdout.strip() == "t3/kept",
       "a branch already on origin is kept, not renamed", published.stdout + published.stderr)
    kept_record.unlink()
    git(main, "worktree", "remove", str(kept_tree))
    git(main, "branch", "-D", "t3/kept")
    git(main, "update-ref", "-d", "refs/remotes/origin/t3/kept")

    # A plain Git worktree adopted with --bead completes its task.
    adopted = nogg(main, "worktree", "adopt", str(plain), "--bead", "SPEC-one")
    ok(adopted.returncode == 0, "adopt --bead records a git worktree", adopted.stderr)
    record = json.loads((main / ".nogging/state/worktrees/implementation--spec-one.json").read_text())
    ok((record["origin"], record["kind"], record["bead_id"], record["branch"])
       == ("git", "implementation", "SPEC-one", "feat/task-fix-001"),
       "the record has origin git, kind implementation and the task branch", str(record))
    ok(git(plain, "branch", "--show-current").stdout.strip() == "feat/task-fix-001",
       "the branch is renamed to the Bead's task branch")
    ok(git(plain, "config", "user.name").stdout.strip() == "Fixture Lead", "the lead identity is set")
    again = nogg(main, "worktree", "adopt", str(plain), "--bead", "SPEC-one")
    ok(again.returncode != 0 and "already has a worktree record" in again.stderr,
       "a second adoption of the same path is refused", again.stderr)

    (plain / "code.py").write_text("value = 1\n")
    git(plain, "add", "code.py")
    (work / "closed").write_text("")
    tick = nogg(plain, "task-done", "SPEC-one")
    ok(tick.returncode == 0 and "status lives in Beads; nothing to tick" in tick.stdout
       and git(plain, "diff", "--cached", "--name-only").stdout == "code.py\n",
       "task-done checks the closure in the adopted worktree and stages nothing", tick.stdout + tick.stderr)
    committed = git(plain, "commit", "-qm", "feat(fix): finish [SPEC-one]", check=False)
    ok(committed.returncode == 0, "the pre-commit hook accepts the work", committed.stderr)
    ok(git(plain, "diff", "--name-only", "HEAD~1", "HEAD", "--", "openspec").stdout == "",
       "the commit changes nothing under openspec/")

    # A worktree under .t3/worktrees/ adopted with --plan runs plan-begin and plan-end.
    adopted = nogg(main, "worktree", "adopt", str(t3), "--plan", "t3a", "t3-foundation")
    ok(adopted.returncode == 0, "adopt --plan records a t3 worktree", adopted.stderr)
    record = json.loads((main / ".nogging/state/worktrees/plan--t3a--t3-foundation.json").read_text())
    ok((record["origin"], record["kind"], record["branch"]) == ("t3", "planning", "plan/t3a/t3-foundation"),
       "the record has origin t3, kind planning and the planning branch", str(record))
    ok(git(t3, "config", "user.name").stdout.strip() == "Fixture Planner", "the planner identity is set")
    thread = {"T3CODE_THREAD_ID": "thread-a"}
    begun = nogg(t3, "plan-begin", env=thread)
    ok(begun.returncode == 0, "plan-begin works in the adopted t3 worktree", begun.stderr)
    (t3 / "openspec/changes/fix/design.md").write_text("# Design\nadopted\n")
    git(t3, "add", "openspec/changes/fix/design.md")
    planned = git(t3, "commit", "-qm", "docs(openspec): plan in t3", check=False,
                  env={**thread, "NOGGING_WRITER": "planning"})
    ok(planned.returncode == 0, "the owning thread commits its plan change", planned.stderr)
    ended = nogg(t3, "plan-end", env=thread)
    ok(ended.returncode == 0, "plan-end works in the adopted t3 worktree", ended.stderr)

    # recover lists the adopted worktrees and the unrecorded one with the adopt command.
    report = nogg(main, "recover")
    out = report.stdout
    ok(f"unrecorded worktree {loose}" in out and "worktree adopt" in out and "scratch/loose" in out,
       "recover lists the unrecorded worktree with its branch and the adopt command", out + report.stderr)
    ok("adopted (t3) plan/t3a/t3-foundation" in out and "adopted (git) feat/task-fix-001" in out,
       "recover lists the adopted worktrees", out)
    ok(f"unrecorded worktree {plain}" not in out and f"unrecorded worktree {t3}" not in out,
       "an adopted worktree is not reported as unrecorded", out)

    # Cleanup refuses an unfinished adopted worktree and keeps everything.
    (t3 / "scratch.txt").write_text("dirty\n")
    dirty = nogg(main, "worktree", "cleanup", "plan--t3a--t3-foundation.json")
    ok(dirty.returncode != 0 and "dirty" in dirty.stderr, "cleanup refuses a dirty adopted worktree", dirty.stderr)
    (t3 / "scratch.txt").unlink()
    open_branch = nogg(main, "worktree", "cleanup", "plan--t3a--t3-foundation.json")
    ok(open_branch.returncode != 0 and "not integrated" in open_branch.stderr,
       "cleanup refuses an unintegrated adopted worktree", open_branch.stderr)
    ok("plan--t3a--t3-foundation.json" in records(main) and t3.is_dir()
       and git(main, "branch", "--list", "plan/t3a/t3-foundation").stdout.strip(),
       "a refused cleanup leaves the record, worktree and branch intact")

    # Integrated: the t3 directory stays, the git one goes.
    git(main, "merge", "-q", "--no-verify", "--ff-only", "plan/t3a/t3-foundation")
    git(main, "merge", "-q", "--no-verify", "--no-ff", "-m", "merge feat/task-fix-001", "feat/task-fix-001")
    kept = nogg(main, "worktree", "cleanup", "plan--t3a--t3-foundation.json")
    ok(kept.returncode == 0 and "T3 removes it with the thread" in kept.stdout,
       "cleanup of a t3 worktree says T3 removes the directory", kept.stdout + kept.stderr)
    ok(t3.is_dir() and str(t3) in git(main, "worktree", "list").stdout, "the t3 directory is kept")
    ok("plan--t3a--t3-foundation.json" not in records(main), "the t3 record is retired")
    ok(git(main, "branch", "--list", "plan/t3a/t3-foundation").stdout.strip(),
       "a branch the t3 worktree still has checked out is kept")
    removed = nogg(main, "worktree", "cleanup", "implementation--spec-one.json")
    ok(removed.returncode == 0 and not plain.exists(), "cleanup removes an adopted git worktree", removed.stderr)
    ok(not git(main, "branch", "--list", "feat/task-fix-001").stdout.strip(), "its branch is deleted")
    ok(records(main) == [], "every adopted record is retired", str(records(main)))

    # T3 removed its directory before cleanup: the record of an integrated branch is retired.
    gone = work / "home/.t3/worktrees/main/t3-0002"
    git(main, "worktree", "add", "-q", "-b", "t3/gone", str(gone))
    adopted = nogg(main, "worktree", "adopt", str(gone), "--plan", "t3g", "gone")
    ok(adopted.returncode == 0, "a second t3 worktree is adopted", adopted.stderr)
    git(main, "worktree", "remove", str(gone))
    retired = nogg(main, "worktree", "cleanup", "plan--t3g--gone.json")
    ok(retired.returncode == 0 and "already gone" in retired.stdout and records(main) == []
       and not git(main, "branch", "--list", "plan/t3g/gone").stdout.strip(),
       "a gone t3 worktree's record and integrated branch are retired", retired.stdout + retired.stderr)

    # SPEC-xi3pq: a T3 with another base directory. Under <base>/worktrees/ the origin is t3 only
    # when adopted with T3CODE_THREAD_ID set (cleanup keeps the directory); without it the origin
    # is git. Cleanup always runs with the variable set: it uses the record, never the environment,
    # so a git record's directory is still removed from inside a T3 thread.
    thread_env = {"T3CODE_THREAD_ID": "thread-adopt"}
    for tag, env, origin in (("var", thread_env, "t3"), ("novar", {"T3CODE_THREAD_ID": ""}, "git")):
        other = work / f"t3home-{tag}/worktrees/main/t3-0003"
        other.parent.mkdir(parents=True)
        git(main, "worktree", "add", "-q", "-b", f"t3/other-{tag}", str(other))
        adopted = nogg(main, "worktree", "adopt", str(other), "--plan", f"t3o{tag}", "other", env=env)
        ok(adopted.returncode == 0, f"a worktree under a non-default base directory is adopted ({tag})", adopted.stderr)
        name = f"plan--t3o{tag}--other.json"
        record = json.loads((main / ".nogging/state/worktrees" / name).read_text())
        ok(record["origin"] == origin, f"origin is {origin} for the base-directory worktree ({tag})", str(record))
        git(main, "merge", "-q", "--no-verify", "--ff-only", f"plan/t3o{tag}/other")
        cleaned = nogg(main, "worktree", "cleanup", name, env=thread_env)
        ok(cleaned.returncode == 0 and name not in records(main),
           f"cleanup retires the record ({tag})", cleaned.stdout + cleaned.stderr)
        ok(other.is_dir() == (origin == "t3"),
           f"the directory is kept for t3 and removed for git ({tag})", str(other.is_dir()))

print(f"ok   - worktree adopt: adoption, refusals, task-done, planning, recover and cleanup; {checks} checks")
PY
