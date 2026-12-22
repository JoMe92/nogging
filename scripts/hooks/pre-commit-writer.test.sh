#!/usr/bin/env bash
# Writer authority at commit time (protect-consumer-workflows TASK-CCW-002,
# design §2). A disposable consumer checkout installs the shipped hooks with
# scripts/install-hooks; a NOGGING_WRITER claim then commits plan changes only
# with live planning ownership of the committing checkout, or from inside a
# running `nogg sync` with exactly the evidence it generated. Every refusal
# leaves the index as it was.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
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

TASKS = "# Tasks\n\n- [ ] TASK-FIX-001 first task\n- [ ] TASK-FIX-002 second task\n"
# One closed mapped Bead for sync and task-done; FIXTURE_OPEN reopens it.
BD = r'''#!/usr/bin/env python3
import json, os, sys
closed = os.environ.get("FIXTURE_OPEN") != "1"
bead = {"id": "SPEC-one", "status": "closed" if closed else "open", "title": "first task",
        "labels": ["openspec:change:fix", "openspec:task:TASK-FIX-001"], "assignee": "Fixture",
        "closed_at": "2026-12-12T10:00:00Z", "notes": "Evidence: commit abc1234."}
if sys.argv[1:2] == ["show"]:
    print(json.dumps([bead]))
elif sys.argv[1:2] == ["list"]:
    print(json.dumps([bead]))
else:
    print("[]")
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

def index(checkout):
    return git(checkout, "ls-files", "-s").stdout + git(checkout, "diff", "--cached", "--name-status").stdout

def fixture(work):
    main = work / "main"
    (main / "openspec/changes/fix").mkdir(parents=True)
    (main / ".nogging").mkdir()
    (main / "scripts").mkdir()
    (main / "openspec/changes/fix/tasks.md").write_text(TASKS)
    (main / "openspec/changes/fix/design.md").write_text("# Design\n")
    bd = work / "bd-stub"
    bd.write_text(BD); bd.chmod(0o755)
    (main / ".nogging/config.json").write_text(json.dumps({
        "beads_command": str(bd), "planning_lock_ttl_seconds": 7200, "sync_lock_ttl_seconds": 120,
        "personas": {"sync": {"name": "Sync", "email": "sync@example.invalid"}}}))
    (main / ".gitignore").write_text(".nogging/state/\n.nogging/locks/\n")
    for name in ("nogg", "lib", "hooks", "install-hooks"):
        (main / "scripts" / name).symlink_to(source / "scripts" / name)
    (main / "code.py").write_text("value = 0\n")
    git(main, "init", "-q", "-b", "develop")
    git(main, "config", "core.hooksPath", str(main / ".git/hooks"))  # absolute: linked worktrees share it
    git(main, "add", ".")
    git(main, "commit", "-qm", "chore: seed [SPEC-seed]", "--no-verify")
    installed = subprocess.run(["scripts/install-hooks"], cwd=main, capture_output=True, text=True, env=base_env)
    ok(installed.returncode == 0 and (main / ".nogging/locks/openspec.readonly").exists(),
       "install-hooks installs the shipped hooks and closes the boundary", installed.stderr)
    plan, lead = work / "plan", work / "lead"
    git(main, "worktree", "add", "-q", "-b", "plan/fix", str(plan))
    git(main, "worktree", "add", "-q", "-b", "feat/fix", str(lead))
    return main, plan, lead

with tempfile.TemporaryDirectory(prefix="nogg writer ") as tmp:
    work = Path(tmp)
    main, plan, lead = fixture(work)
    lock_path = main / ".nogging/locks/planning.lock"
    design = "openspec/changes/fix/design.md"

    def stage_plan(checkout, text):
        (checkout / design).write_text(text)
        git(checkout, "add", design)

    def attempt(checkout, desc, phrase, env=None, message="docs(openspec): revise the design"):
        """Expect a refused writer commit naming `phrase`, with the index untouched."""
        before, head = index(checkout), git(checkout, "rev-parse", "HEAD").stdout
        result = git(checkout, "commit", "-qm", message, check=False, env=env)
        ok(result.returncode != 0 and phrase in result.stderr, f"{desc} is refused", result.stderr)
        ok("only planning or sync commits may modify openspec/" in result.stderr, f"{desc}: the hook names the rule")
        ok(index(checkout) == before and git(checkout, "rev-parse", "HEAD").stdout == head,
           f"{desc}: nothing was committed and the index is untouched")

    planning = {"NOGGING_WRITER": "planning"}
    def clean(checkout):
        git(checkout, "reset", "-q"); git(checkout, "checkout", "-q", "--", ".")
        (checkout / "openspec/changes/fix/execution-log.md").unlink(missing_ok=True)

    # Small: a writer string with nothing behind it.
    stage_plan(plan, "# Design\nrevised\n")
    attempt(plan, "a planning claim behind the closed boundary", "the read-only sentinel is present", planning)
    attempt(plan, "a sync claim with no sync running", "has no running sync operation for this checkout",
            {"NOGGING_WRITER": "sync"})
    attempt(plan, "no writer claim at all", "no single task-done tick is recorded")

    # Medium: direct (unsupervised) planning in the planning worktree.
    begun = nogg(plan, "plan-begin", "--owner", "fixture-planner")
    ok(begun.returncode == 0, "direct plan-begin opens the boundary", begun.stderr)
    record = json.loads(lock_path.read_text())
    ok(record.get("checkout") == str(plan.resolve()), "plan-begin records the checkout it opened", str(record))
    ok((record.get("owner_kind"), record.get("owner_id")) == ("terminal", "fixture-planner"),
       "plan-begin records the terminal owner", str(record))
    attempt(plan, "a planning claim from a T3 thread under a terminal lock", "only its owner writes openspec/",
            {**planning, "T3CODE_THREAD_ID": "thread-b"})
    attempt(plan, "a planning claim from a lead role", "inside a lead session",
            {**planning, "NOGG_SESSION_ROLE": "lead"})
    stage_plan(lead, "# Design\nlead edit\n")
    attempt(lead, "a planning claim from another checkout", "but the planning lock opened",
            planning, message="docs(openspec): lead edit")
    git(lead, "reset", "-q"); git(lead, "checkout", "-q", "--", ".")
    for desc, change, phrase in (
            ("a stale planning lock", {"created_at": "2020-01-01T00:00:00+00:00"}, "stale planning lock"),
            ("a lock an older plan-begin took", {"checkout": None}, "names no checkout"),
            ("a lock taken on another host", {"host": "elsewhere.invalid"}, "another host"),
            ("a lock naming a supervised owner", {"session_name": "sf-plan-gone", "owner_kind": "session",
                                                   "owner_id": "sf-plan-gone"}, "is not the planning session that owns")):
        lock_path.write_text(json.dumps({k: v for k, v in {**record, **change}.items() if v is not None}))
        attempt(plan, desc, phrase, planning)
    lock_path.write_text("{not json")
    attempt(plan, "an unreadable planning lock", "cannot read the planning lock", planning)
    lock_path.write_text(json.dumps(record))
    sentinel = main / ".nogging/locks/openspec.readonly"
    sentinel.write_text("{}")
    attempt(plan, "a fresh lock beside the sentinel", "the read-only sentinel is present", planning)
    sentinel.unlink()
    committed = git(plan, "commit", "-qm", "docs(openspec): revise the design", check=False, env=planning)
    ok(committed.returncode == 0, "the owning direct planner commits its plan change", committed.stderr)
    trailer = git(plan, "commit", "-q", "--allow-empty", "-m", "docs(openspec): note",
                  "-m", "Nogging-Writer: planning", check=False)
    ok(trailer.returncode == 0, "commit-msg keeps accepting the history trailer without a Bead", trailer.stderr)

    # Planning and sync contend: a fresh planning lock makes sync skip before
    # it writes, and the lead's task-done tick still commits through the hook.
    skipped = nogg(lead, "sync")
    ok(skipped.returncode == 0 and "planning session active" in skipped.stdout,
       "sync skips while planning holds the lock", skipped.stdout + skipped.stderr)
    ok(not (lead / "openspec/changes/fix/execution-log.md").exists(), "the skipped sync wrote nothing")
    (lead / "code.py").write_text("value = 1\n")
    git(lead, "add", "code.py")
    tick = nogg(lead, "task-done", "SPEC-one")
    ok(tick.returncode == 0 and "staged and verified" in tick.stdout, "task-done stages the verified tick", tick.stderr)
    stray = git(lead, "commit", "-qm", "feat(fix): finish [SPEC-one]", check=False, env=planning)
    ok(stray.returncode == 0 and "writer-check: refused" in stray.stderr,
       "a stray planning claim grants nothing yet keeps the verified tick", stray.stderr)
    ok(nogg(plan, "plan-end").returncode == 0, "direct plan-end closes the boundary")
    stage_plan(plan, "# Design\nafter plan-end\n")
    attempt(plan, "a planning claim after plan-end", "the read-only sentinel is present", planning)
    git(plan, "reset", "-q"); git(plan, "checkout", "-q", "--", ".")

    # Medium: a T3 thread owns the lock; another thread can neither commit nor end it.
    thread_a, thread_b = {"T3CODE_THREAD_ID": "thread-a"}, {"T3CODE_THREAD_ID": "thread-b"}
    begun = nogg(plan, "plan-begin", env=thread_a)
    record = json.loads(lock_path.read_text())
    ok(begun.returncode == 0 and (record.get("owner_kind"), record.get("owner_id")) == ("t3-thread", "thread-a")
       and record.get("checkout") == str(plan.resolve()) and record.get("host") == socket.gethostname(),
       "a thread's plan-begin records the thread, its checkout and host", begun.stderr + str(record))
    stage_plan(plan, "# Design\nthread\n")
    attempt(plan, "a planning commit from another thread", "held by t3-thread thread-a", {**planning, **thread_b})
    attempt(plan, "a planning commit from the terminal", "only its owner writes openspec/", planning)
    before = lock_path.read_text()
    forced = nogg(plan, "plan-end", "--force", env=thread_b)
    ok(forced.returncode != 0 and "t3-thread thread-a" in forced.stderr and str(plan.resolve()) in forced.stderr
       and lock_path.read_text() == before and not (main / ".nogging/locks/openspec.readonly").exists(),
       "another thread cannot end a fresh thread lock, --force included", forced.stdout + forced.stderr)
    committed = git(plan, "commit", "-qm", "docs(openspec): thread revision", check=False, env={**planning, **thread_a})
    ok(committed.returncode == 0, "the owning thread commits its plan change", committed.stderr)
    ok(nogg(plan, "plan-end", env=thread_a).returncode == 0, "the owning thread ends its planning")

    # Medium: supervised planning binds the lock to the session and its worktree.
    sessions = main / ".nogging/state/sessions"
    sessions.mkdir(parents=True, exist_ok=True)
    start = Path(f"/proc/{os.getpid()}/stat").read_text().rsplit(")", 1)[1].split()[19]
    def session(name, workdir):
        (sessions / f"{name}.json").write_text(json.dumps({
            "name": name, "role": "planning", "state": "running", "session_pid": os.getpid(),
            "session_pid_start": start, "working_dir": str(workdir), "host": socket.gethostname()}))
        return {"NOGG_SESSION_NAME": name, "NOGG_SESSION_ROLE": "planning", "NOGG_SESSION_ROOT": str(main)}
    owner = session("sf-plan-fix", plan)
    named = nogg(plan, "plan-begin", "--owner", "jonas", env=owner)
    ok(named.returncode != 0 and "--owner is refused inside a Nogging session" in named.stderr
       and not lock_path.exists(), "a session's plan-begin refuses --owner and takes no lock", named.stderr)
    begun = nogg(plan, "plan-begin", env={**owner, "T3CODE_THREAD_ID": "thread-a"})
    ok(begun.returncode == 0, "supervised plan-begin opens the boundary", begun.stderr)
    record = json.loads(lock_path.read_text())
    ok((record.get("owner_kind"), record.get("owner_id"), record.get("session_name")) == ("session", "sf-plan-fix", "sf-plan-fix"),
       "the session owns the lock even with an inherited thread id", str(record))
    stage_plan(plan, "# Design\nsupervised\n")
    attempt(plan, "a planning claim without the session", "is not the planning session that owns", planning)
    attempt(plan, "another planning session", "is not the planning session that owns",
            {**planning, **session("sf-plan-other", plan)})
    attempt(plan, "a planning claim from the specialist role", "inside a specialist:backend session",
            {**planning, **owner, "NOGG_SESSION_ROLE": "specialist:backend"})
    stage_plan(lead, "# Design\nlead edit\n")
    attempt(lead, "the owning session outside its worktree", "but the planning lock opened",
            {**planning, **owner}, message="docs(openspec): lead edit")
    git(lead, "reset", "-q"); git(lead, "checkout", "-q", "--", ".")
    committed = git(plan, "commit", "-qm", "docs(openspec): supervised revision", check=False,
                    env={**planning, **owner})
    ok(committed.returncode == 0, "the owning supervised planner commits", committed.stderr)
    ended = nogg(plan, "plan-end", env=owner)
    ok(ended.returncode == 0, "supervised plan-end closes the boundary", ended.stdout + ended.stderr)

    # Medium: a real sync commits its generated evidence through the hook.
    git(lead, "reset", "-q", "--hard", "HEAD~1")
    ok(b"- [ ] TASK-FIX-001" in (lead / "openspec/changes/fix/tasks.md").read_bytes(), "the lead's task is unticked")
    (lead / "code.py").write_text("value = 2\n")
    git(lead, "add", "code.py")
    mixed = nogg(lead, "sync")
    ok(mixed.returncode != 0 and "staged beyond the generated evidence: code.py" in mixed.stdout + mixed.stderr,
       "sync refuses to commit work it did not generate", mixed.stdout + mixed.stderr)
    ok(git(lead, "log", "-1", "--format=%s").stdout.strip() == "chore: seed [SPEC-seed]", "nothing was committed")
    state = main / ".nogging/state/sync-commits"
    ok(not any(state.glob("*.json")) if state.exists() else True, "the refused sync leaves no record behind")
    clean(lead)
    stage_plan(lead, "# Design\nmixed\n")
    mixed = nogg(lead, "sync")
    ok(mixed.returncode != 0 and f"staged beyond the generated evidence: {design}" in mixed.stdout + mixed.stderr,
       "sync refuses a plan edit beside its evidence", mixed.stdout + mixed.stderr)
    clean(lead)
    synced = nogg(lead, "sync")
    ok(synced.returncode == 0 and "synced 2 file(s)" in synced.stdout, "a valid sync commits", synced.stdout + synced.stderr)
    show = git(lead, "show", "--stat", "--format=%an %s", "HEAD").stdout
    ok(show.startswith("Sync chore(sync): mirror Beads execution evidence") and "execution-log.md" in show
       and "tasks.md" in show and "code.py" not in show, "the sync commit holds only its evidence", show)
    ok(not any(state.glob("*.json")), "a committed sync drops its record")

    # Detached evidence: a sync record outside its sync run proves nothing.
    log = lead / "openspec/changes/fix/execution-log.md"
    def forge(paths, pid=None, checkout=lead):
        bridge_env = {**base_env, "NOGGING_ROOT": str(lead)}
        out = subprocess.run([sys.executable, "-c", (
            "import importlib.machinery,sys;"
            "m=importlib.machinery.SourceFileLoader('n',sys.argv[1]).load_module();"
            "print(m._sync_commit_proof_path(m.canonical_repository_state(sys.argv[2])['checkout_root']))"),
            str(lead / "scripts/nogg"), str(checkout)], capture_output=True, text=True, env=bridge_env)
        target = Path(out.stdout.strip())
        target.parent.mkdir(parents=True, exist_ok=True)
        staged = {}
        for line in git(lead, "ls-files", "-s", "--", *paths).stdout.splitlines():
            meta, name = line.split("\t")
            mode, blob, _ = meta.split(" ")
            staged[name] = {"mode": mode, "blob": blob}
        target.write_text(json.dumps({
            "version": 1, "operation": "sync", "checkout": str(checkout.resolve()),
            "base": git(lead, "rev-parse", "HEAD").stdout.strip(), "pid": pid or os.getpid(),
            "pid_start": None, "host": socket.gethostname(), "paths": staged,
            "created_at": dt.datetime.now(dt.timezone.utc).isoformat()}))
        return target
    rel = "openspec/changes/fix/execution-log.md"
    log.write_text(log.read_text() + "\nforged entry\n")
    git(lead, "add", rel)
    sync = {"NOGGING_WRITER": "sync"}
    record = forge([rel])
    attempt(lead, "a sync record held by a process that is not nogg sync", "is not the recorded `nogg sync` run",
            sync, message="chore(sync): mirror Beads execution evidence")
    dead = subprocess.Popen(["true"]); dead.wait()
    record = forge([rel], pid=dead.pid)
    attempt(lead, "a sync record left by a finished run", "not committing from inside the sync operation",
            sync, message="chore(sync): mirror Beads execution evidence")
    record.unlink()
    record = forge([rel], checkout=main)
    attempt(lead, "a sync record of another checkout", "has no running sync operation for this checkout",
            sync, message="chore(sync): mirror Beads execution evidence")
    record.unlink()
    git(lead, "reset", "-q"); git(lead, "checkout", "-q", "--", ".")

# Small: the install classifier (t3-foundation, Decision 8) admits only the two scaffold additions.
sys.path.insert(0, str(source / "scripts/lib"))
import writer_check as wc
def entry(path, status="A", mode="100644"):
    return ("000000" if status == "A" else "100644", mode, "0" * 40, "1" * 40, status, path)
refuse = wc.install_delta_refusal
ok(refuse([entry("openspec/config.yaml"), entry("openspec/project.md")], ["code.py"]) is None,
   "install: both scaffold additions pass")
ok(refuse([entry("openspec/project.md"), entry("code.py")], []) is None, "install: one scaffold file and a root commit pass")
ok(refuse([entry("openspec/config.yaml", "M")], ["code.py"]), "install: a modification fails")
ok(refuse([entry("openspec/config.yaml", "D")], ["code.py"]), "install: a deletion fails")
ok(refuse([entry("openspec/config.yaml"), entry("openspec/changes/x/spec.md")], []), "install: a third path fails")
ok(refuse([entry("OpenSpec/config.yaml")], []), "install: a case variant of the directory fails")
ok(refuse([entry("openspec/config.yaml", mode="120000")], []), "install: a symlink fails")
ok(refuse([entry("openspec/config.yaml")], ["openspec/project.md"]), "install: a parent holding openspec/ fails")
ok(refuse([entry("code.py")], []), "install: a commit adding no scaffold file fails")

# Medium: a fresh init scaffold commits through the shipped hooks, without --no-verify.
with tempfile.TemporaryDirectory(prefix="nogg install ") as tmp:
    fresh = Path(tmp) / "fresh"
    (fresh / ".nogging").mkdir(parents=True)
    (fresh / "scripts").mkdir()
    (fresh / ".nogging/config.json").write_text(json.dumps({"planning_lock_ttl_seconds": 7200}))
    (fresh / ".gitignore").write_text(".nogging/state/\n.nogging/locks/\n")
    for name in ("nogg", "lib", "hooks", "install-hooks"):
        (fresh / "scripts" / name).symlink_to(source / "scripts" / name)
    git(fresh, "init", "-q", "-b", "develop")
    git(fresh, "config", "core.hooksPath", str(fresh / ".git/hooks"))
    git(fresh, "add", ".")
    git(fresh, "commit", "-qm", "chore: seed [SPEC-seed]", "--no-verify")
    installed = subprocess.run(["scripts/install-hooks"], cwd=fresh, capture_output=True, text=True, env=base_env)
    ok(installed.returncode == 0, "install-hooks installs the shipped hooks in a fresh repository", installed.stderr)
    install = {"NOGGING_WRITER": "install"}
    msg = ["-m", "chore(install): scaffold openspec", "-m", "Nogging-Writer: install"]
    def scaffold(*names):
        (fresh / "openspec").mkdir(exist_ok=True)
        for name in names:
            (fresh / "openspec" / name).write_text(f"{name}\n")
        git(fresh, "add", "openspec")
    def refused(desc, env, phrase, args=msg):
        before, head = index(fresh), git(fresh, "rev-parse", "HEAD").stdout
        result = git(fresh, "commit", "-q", *args, check=False, env=env)
        ok(result.returncode != 0 and phrase in result.stderr, f"{desc} is refused", result.stderr)
        ok(index(fresh) == before and git(fresh, "rev-parse", "HEAD").stdout == head,
           f"{desc}: nothing was committed and the index is untouched")
    scaffold("config.yaml", "project.md")
    refused("a scaffold commit with no writer claim", {}, "only planning or sync commits may modify openspec/")
    refused("a planning claim with no planning lock", planning, "the read-only sentinel is present")
    (fresh / "openspec/changes").mkdir()
    (fresh / "openspec/changes/x.md").write_text("x\n")
    git(fresh, "add", "openspec")
    refused("an install claim that adds a third path", install, "admits only")
    git(fresh, "reset", "-q", "openspec/changes/x.md")
    committed = git(fresh, "commit", "-q", *msg, check=False, env=install)
    ok(committed.returncode == 0, "the install writer commits the fresh scaffold without --no-verify", committed.stderr)
    audit = subprocess.run([str(source / "scripts/check-openspec-writes"), "HEAD~1"], cwd=fresh, capture_output=True,
                           text=True, env=base_env)
    ok(audit.returncode == 0, "scripts/check-openspec-writes passes the install commit", audit.stderr)
    # After openspec/ exists the same claim grants nothing.
    (fresh / "openspec/project.md").write_text("changed\n")
    git(fresh, "add", "openspec")
    refused("an install claim that modifies the scaffold", install, "has held openspec/")
    git(fresh, "reset", "-q"); git(fresh, "checkout", "-q", "--", ".")
    (fresh / "openspec/extra.md").write_text("x\n")
    git(fresh, "add", "openspec")
    refused("an install claim once openspec/ exists", install, "has held openspec/")

# Medium: an established repository (its history has held openspec/) never gets the install writer back:
# not from an orphan branch, not from a branch off a commit older than openspec/, not from a broken HEAD.
with tempfile.TemporaryDirectory(prefix="nogg established ") as tmp:
    est = Path(tmp) / "est"
    (est / ".nogging").mkdir(parents=True)
    (est / "scripts").mkdir()
    (est / ".nogging/config.json").write_text("{}")
    for name in ("nogg", "lib", "hooks"):
        (est / "scripts" / name).symlink_to(source / "scripts" / name)
    git(est, "init", "-q", "-b", "develop")
    git(est, "config", "core.hooksPath", str(source / "scripts/hooks"))
    (est / "code.py").write_text("v = 0\n")
    git(est, "add", "."); git(est, "commit", "-qm", "chore: seed [SPEC-seed]", "--no-verify")
    seed = git(est, "rev-parse", "HEAD").stdout.strip()
    (est / "openspec").mkdir()
    (est / "openspec/config.yaml").write_text("schema: x\n")
    git(est, "add", "."); git(est, "commit", "-qm", "docs: plan", "--no-verify")
    install = {"NOGGING_WRITER": "install"}
    msg = ["-m", "chore(install): scaffold openspec", "-m", "Nogging-Writer: install"]
    def stage_scaffold():
        (est / "openspec").mkdir(exist_ok=True)
        (est / "openspec/config.yaml").write_text("schema: y\n")
        git(est, "add", "openspec")
    def refused_here(desc, phrase):
        before, head = index(est), git(est, "rev-parse", "HEAD", check=False).stdout
        result = git(est, "commit", "-q", *msg, check=False, env=install)
        ok(result.returncode != 0 and phrase in result.stderr, f"{desc} is refused", result.stderr)
        ok(index(est) == before and git(est, "rev-parse", "HEAD", check=False).stdout == head,
           f"{desc}: nothing was committed and the index is untouched")
    git(est, "checkout", "-q", "--orphan", "orphan")
    git(est, "rm", "-rfq", "--cached", ".")
    stage_scaffold()
    refused_here("an install claim from an orphan branch of an established repository", "has held openspec/")
    git(est, "reset", "-q"); git(est, "checkout", "-q", "-f", "develop"); git(est, "clean", "-qfd")
    git(est, "checkout", "-q", "-b", "older", seed)
    stage_scaffold()
    refused_here("an install claim from a branch off a commit older than openspec/", "has held openspec/")
    git(est, "reset", "-q"); git(est, "checkout", "-q", "-f", "develop"); git(est, "clean", "-qfd")
    # A HEAD that is neither a commit nor an unborn branch fails closed.
    git(est, "checkout", "-q", "older"); stage_scaffold()
    (est / ".git/refs/heads/older").write_text("0" * 40 + "\n")
    broken = nogg(est, "writer-check", "install")
    ok(broken.returncode != 0 and "writer-check: refused" in broken.stderr and "unborn" in broken.stderr,
       "a broken HEAD is refused, not read as unborn", broken.stderr)
    (est / ".git/refs/heads/older").write_text(seed + "\n")
    git(est, "reset", "-q"); git(est, "checkout", "-q", "-f", "develop"); git(est, "clean", "-qfd")

# Medium: the very first commit of a repository with no HEAD at all.
with tempfile.TemporaryDirectory(prefix="nogg unborn ") as tmp:
    unborn = Path(tmp) / "unborn"
    (unborn / ".nogging").mkdir(parents=True)
    (unborn / "scripts").mkdir()
    (unborn / ".nogging/config.json").write_text("{}")
    for name in ("nogg", "lib", "hooks"):
        (unborn / "scripts" / name).symlink_to(source / "scripts" / name)
    git(unborn, "init", "-q", "-b", "develop")
    git(unborn, "config", "core.hooksPath", str(source / "scripts/hooks"))
    (unborn / "openspec").mkdir()
    (unborn / "openspec/config.yaml").write_text("schema: x\n")
    git(unborn, "add", "openspec")
    first = git(unborn, "commit", "-q", "-m", "chore(install): scaffold openspec", "-m", "Nogging-Writer: install",
                check=False, env={"NOGGING_WRITER": "install"})
    ok(first.returncode == 0, "the install writer commits a scaffold onto an unborn HEAD", first.stderr)

print(f"ok   - pre-commit: writer claims commit plan changes only with live, matching authority; {checks} checks")
PY
