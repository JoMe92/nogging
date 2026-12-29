"""The `worktree` and `pr` commands of `nogg` (moved out of scripts/nogg by
TASK-AIF-003, change architecture-improvements-4 Decision 3).

`register` adds the two subparsers at their place in `nogg`'s top-level
listing; `dispatch` runs the chosen one. `nogg`'s helpers arrive through a host
object, as in `testing_cli`; the host looks every name up in `nogg` when it is
used, so the configuration, `ROOT` (which the sandbox broker swaps for the
caller's checkout) and a test's replacement are never copied at import. What
`doctor`, `recover`, `worktree repair` and a planning launch share stays in
scripts/nogg: the record reader, the integrity diagnostics and classifier, the
planning-worktree allocation and the in-use guard. scripts/nogg keeps thin
delegates for the implementation allocation, cleanup and the rebase engine the
sandbox broker drives.
"""
from __future__ import annotations

import datetime as dt
import errno
import fcntl
import json
import os
import re
import shlex
import socket
import tempfile
import time
import uuid
from pathlib import Path

COMMANDS = ("worktree", "pr")

def claimed_bead(h, bead_id):
    matches = [issue for issue in h.beads() if str(h.issue_id(issue)) == bead_id]
    if not matches or matches[0].get("status") != "in_progress":
        raise RuntimeError(f"implementation worktree requires an in_progress claimed Bead: {bead_id}")
    return matches[0]
def fast_lane_branch_gate(h, bead_id, branch, issue):
    """A `ceremony:fast` Bead takes the branch `<type>/fast-<bead-id>`, and only
    while the ceremony switch is on (adaptive-ceremony, design Decision 3).
    Every other Bead, and every branch under `always-full` but that one form,
    passes as before."""
    module = h.ceremony_module()
    if not module.is_fast_bead(issue):
        return
    slug, mode = module.fast_branch_slug(bead_id), h.ceremony_mode()
    if mode == "always-full":
        if branch.split("/", 1)[1] == slug:
            raise RuntimeError(f"implementation worktree refused: {branch} is a fast-lane branch, but "
                               "ceremony.mode is always-full; set ceremony.mode to adaptive or "
                               "always-fast in .nogging/config.json, or plan the task in a planning session")
        return
    if branch.split("/", 1)[1] != slug:
        raise RuntimeError(f"implementation worktree refused: {bead_id} is a fast-lane Bead "
                           f"(ceremony:fast); its branch is <type>/{slug}, for example fix/{slug}")
def task_branch_gate(h, bead_id, branch, issue):
    """A task branch `<type>/task-<area>-<number>[-<description>]` must name the task the
    supplied Bead maps to, and that task must still be live: archiving keeps an open branch
    pushable but never makes an archived task available for a new allocation. Reads only
    repository files, through the one shared checker."""
    checker = h.ROOT / "scripts" / "check-branch-name"
    if branch.startswith("chore/") or not checker.is_file():
        return
    result = h.run(str(checker), "--resolve-task", branch, check=False)
    if result.returncode == 2 or (result.returncode == 0 and not result.stdout.startswith("task=")):
        return
    if result.returncode:
        raise RuntimeError(f"implementation worktree refused: {(result.stderr.strip() or 'branch name refused')}; "
                           "rename the branch to the Bead's task, a change slug or chore/<topic>")
    fields = dict(part.split("=", 1) for part in result.stdout.split())
    task, state = fields["task"], fields["state"]
    mapped = sorted({label[len("openspec:task:"):] for label in h.labels(issue) if label.startswith("openspec:task:")})
    if mapped != [task]:
        shown = ", ".join(mapped) or "no openspec:task: label"
        raise RuntimeError(f"implementation worktree refused: {branch} names {task} but {bead_id} maps to {shown}; "
                           f"use a branch for the Bead's own task or a chore/<topic> branch")
    if state != "live":
        raise RuntimeError(f"implementation worktree refused: {task} is archived; an archived task is not "
                           "available for a new allocation. Use a chore/<topic> branch or plan a follow-up")
RESERVATION_LOCK_WAIT = 60
def reservation_lock(h, record_path, wait=True):
    """Hold the per-record critical section for an implementation reservation.

    The allocator holds it from the existence check to the end of `git worktree
    add`, so a second allocator waits and then sees the first one's record, and
    cleanup never retires a reservation a live allocator is still using.
    Returns the open lock file; closing it releases the lock."""
    h.data_dir(record_path.parent)
    handle = record_path.with_suffix(".lock").open("a")
    deadline = time.monotonic() + (RESERVATION_LOCK_WAIT if wait else 0)
    while True:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return handle
        except OSError as exc:
            if exc.errno not in (errno.EAGAIN, errno.EACCES, errno.EWOULDBLOCK) or time.monotonic() >= deadline:
                handle.close()
                raise RuntimeError(f"another process holds the reservation {record_path.name}; nothing was "
                                   "changed; wait for it to finish, then run './scripts/nogg recover'") from exc
            time.sleep(0.05)
def nearest_existing(h, path):
    path = Path(path)
    while not path.exists() and path != path.parent:
        path = path.parent
    return path
def require_writable_allocation(h, location):
    """Refuse early, with a --path hint, when Git could not create the checkout or its metadata."""
    common = h.run("git", "rev-parse", "--git-common-dir", check=False).stdout.strip()
    targets = [("the worktree path", nearest_existing(h, location))]
    if common:
        targets.append(("Git's worktree metadata", nearest_existing(h, h.ROOT / common / "worktrees")))
    for label, target in targets:
        if not os.access(target, os.W_OK | os.X_OK):
            raise RuntimeError(f"implementation worktree refused: {label} ({target}) is not writable here, so Git "
                               "could not create the checkout; nothing was reserved. Retry with "
                               "'--path <writable directory>', ask the operator to grant the path, or "
                               "signal blocked naming it")
def reservation_blockers(h, record_path, record, location, branch, check_owner=True):
    """Why an allocation reservation may NOT be retired; empty only when every
    check proves it holds no checkout, ref, owner or other claimant. An unknown
    answer counts as a blocker."""
    blockers = []
    try:
        if str(location) in h.git_worktree_paths():
            blockers.append(f"{location} is registered as a Git worktree")
    except RuntimeError as exc:
        blockers.append(str(exc))
    ref = h.run("git", "show-ref", "--verify", "--quiet", f"refs/heads/{branch}", check=False)
    if ref.returncode == 0:
        blockers.append(f"branch {branch} exists")
    elif ref.returncode != 1:
        blockers.append(f"Git could not say whether branch {branch} exists")
    try:
        if location.is_symlink():
            blockers.append(f"{location} is a symlink")
        elif location.exists():
            if not location.is_dir(): blockers.append(f"{location} is not a directory")
            elif any(location.iterdir()): blockers.append(f"{location} is not empty")
    except OSError as exc:
        blockers.append(f"{location} cannot be inspected: {exc}")
    for other_path, other in h.worktree_records():
        if other_path == record_path or not isinstance(other, dict): continue
        if other.get("path") == str(location) or other.get("branch") == branch \
                or (other.get("kind") == "implementation" and other.get("bead_id") == record.get("bead_id")):
            blockers.append(f"record {other_path.name} also claims it")
    if check_owner:
        try:
            owner = h.bead_owners(strict=True).get(record.get("bead_id"))
        except (OSError, RuntimeError, ValueError) as exc:
            blockers.append(f"session owners cannot be read: {exc}")
        else:
            if owner: blockers.append(owner[0])
    return blockers
def reservation_inspection(h, location, branch):
    return (f"inspect with 'git worktree list', 'git branch --list {shlex.quote(branch)}' and "
            f"'ls -A {shlex.quote(str(location))}'; nothing was removed")
def implementation_worktree(h, bead_id, branch, location=None):
    """Allocate a per-Bead implementation checkout without touching develop."""
    if not h.IMPLEMENT_BRANCH_RE.fullmatch(branch or ""):
        raise RuntimeError("implementation branch must use a conventional <type>/<kebab-slug> form")
    if location and Path(location).expanduser().is_symlink():
        raise RuntimeError(f"implementation worktree path refused: {location} is a symlink; use a real directory")
    with h.startup_phase("checking the Bead claim and owner in the tracker"):
        issue = claimed_bead(h, bead_id)
        fast_lane_branch_gate(h, bead_id, branch, issue)
        task_branch_gate(h, bead_id, branch, issue)
        owner = h.bead_owners(strict=True).get(bead_id)
    if owner:
        raise RuntimeError(f"implementation worktree refused: {bead_id} {owner[0]}")
    safe_id = re.sub(r"[^a-z0-9-]", "-", bead_id.lower())
    location = Path(location).expanduser().resolve() if location else h.implementation_worktree_path(bead_id)
    record_path = h.WORKTREE_STATE / f"implementation--{safe_id}.json"
    require_writable_allocation(h, location)
    with reservation_lock(h, record_path):
        if record_path.exists():
            raise RuntimeError(f"implementation allocation record already exists: {record_path.relative_to(h.ROOT)}")
        # A sandboxed Codex launch grants the predictable path and creates it empty;
        # `git worktree add` accepts an empty directory, so only a populated path is refused.
        if (location.exists() and (not location.is_dir() or any(location.iterdir()))) \
                or str(location) in h.git_worktree_paths():
            raise RuntimeError(f"implementation worktree path already exists: {location}")
        if h.branch_exists(branch):
            raise RuntimeError(f"implementation branch already exists: {branch}")
        with h.startup_phase("fetching origin/develop"):
            fetched = h.run("git", "fetch", "origin", "develop", check=False)
        if fetched.returncode:
            raise RuntimeError("could not update origin/develop before allocating an implementation worktree")
        base = h.resolve_ref("origin/develop")
        if base is None: raise RuntimeError("origin/develop does not resolve after fetch")
        h.require_task_mapping_at_ref(issue, h.ROOT, base)
        preexisting = location.exists()
        record = {"attempt": uuid.uuid4().hex, "bead_id": bead_id, "branch": branch, "created_at": h.now(),
                  "kind": "implementation", "path": str(location), "state": "allocating", "base_ref": base}
        h.write_worktree_record(record_path, record)
        with h.startup_phase("adding the worktree"):
            added = h.run("git", "worktree", "add", "-b", branch, str(location), base, check=False)
        if added.returncode:
            detail = added.stderr.strip() or added.stdout.strip() or f"exit {added.returncode}"
            # Undo only this attempt's own, unchanged reservation, and only when Git left nothing.
            try: current = json.loads(record_path.read_text())
            except (ValueError, OSError): current = None
            blockers = reservation_blockers(h, record_path, record, location, branch, check_owner=False)
            if not preexisting and location.exists(): blockers.append(f"{location} was created by the failed add")
            if current != record: blockers.append("the reservation record changed during the attempt")
            if blockers:
                raise RuntimeError(f"git worktree add failed ({detail}); the reservation {record_path.name} "
                                   f"was kept because {'; '.join(blockers)}; {reservation_inspection(h, location, branch)}; "
                                   f"then run './scripts/nogg worktree cleanup {record_path.name}' or signal blocked")
            record_path.unlink()
            raise RuntimeError(f"git worktree add failed ({detail}); it created no checkout, branch or "
                               "registration, so the reservation was retired; retry the same Bead with "
                               "'--path <writable directory>'")
        try:
            h.set_persona_identity(location, "lead")
        except (RuntimeError, OSError) as exc:
            raise RuntimeError(f"the worktree was created at {location} but its identity could not be set ({exc}); "
                               f"the reservation {record_path.name} is kept; run './scripts/nogg recover', "
                               "never delete the worktree blindly") from exc
        record["state"], record["allocated_at"] = "allocated", h.now()
        h.write_worktree_record(record_path, record)
    print(f"implementation worktree allocated: {location}")
    print(f"branch: {branch} (from {base}; Bead {bead_id})")
    print(f"record: {record_path.relative_to(h.ROOT)}")
def retire_orphan_reservation(h, path, record):
    """Retire an interrupted `allocating` implementation record that provably holds nothing."""
    location, branch, bead_id = record.get("path"), record.get("branch"), record.get("bead_id")
    safe_id = re.sub(r"[^a-z0-9-]", "-", bead_id.lower()) if isinstance(bead_id, str) else None
    if not safe_id or path.name != f"implementation--{safe_id}.json" or not h.IMPLEMENT_BRANCH_RE.fullmatch(branch):
        raise RuntimeError(f"refusing to retire {path.name}: its identity does not match its record name; "
                           "preserved for manual inspection")
    target = Path(location)
    if not target.is_absolute() or target.resolve() != target or h.path_is_within(h.ROOT, target) \
            or h.path_is_within(h.canonical_repository_state(h.ROOT)["main_checkout"], target):
        raise RuntimeError(f"refusing to retire {path.name}: {location} is not a plain absolute path outside "
                           "this checkout; preserved for manual inspection")
    with reservation_lock(h, path, wait=False):
        try: fresh = json.loads(path.read_text())
        except (ValueError, OSError): fresh = None
        if fresh != record or fresh.get("state") != "allocating":
            raise RuntimeError(f"refusing to retire {path.name}: it changed while being checked; re-run recover")
        blockers = reservation_blockers(h, path, record, target, branch)
        if blockers:
            raise RuntimeError(f"refusing to retire {path.name}: {'; '.join(blockers)}; "
                               f"{reservation_inspection(h, target, branch)}")
        path.unlink()
    print(f"reservation retired: {path.name} (no checkout, branch or owner; {target} left untouched)")
def live_worktree_branch(h, record_path, record, target):
    """The branch a recorded implementation worktree is really on. A Lead may
    push under a different type prefix than the one it allocated with (a change
    branch needs its own type, `chore/` is free), so the record's first name can
    go stale. A valid, different, non-protected HEAD branch is adopted and
    written back, keeping the allocated name as `allocated_branch`."""
    recorded = record.get("branch")
    head = h.run("git", "-C", str(target), "branch", "--show-current", check=False).stdout.strip()
    if not head or head == recorded or head in {"main", "develop"} or not h.IMPLEMENT_BRANCH_RE.fullmatch(head):
        return recorded
    if record.get("kind") == "implementation" and record_path is not None:
        record = {**record, "allocated_branch": record.get("allocated_branch", recorded), "branch": head}
        h.write_worktree_record(record_path, record)
    return head
def cleanup_worktree(h, record_name):
    """Retire only a clean recorded worktree whose branch reached develop."""
    path = h.WORKTREE_STATE / record_name
    if path.suffix != ".json" or path.parent != h.WORKTREE_STATE or not path.is_file():
        raise RuntimeError("cleanup requires one existing .nogging/state/worktrees/*.json record name")
    try: record = json.loads(path.read_text())
    except (ValueError, OSError): raise RuntimeError(f"unreadable worktree record: {path.name}")
    location, branch = record.get("path"), record.get("branch")
    if not isinstance(location, str) or not isinstance(branch, str):
        raise RuntimeError(f"incomplete worktree record: {path.name}")
    target = Path(location)
    if record.get("kind") == "implementation" and record.get("state") == "allocating":
        return retire_orphan_reservation(h, path, record)
    import worktree_adopt
    t3_managed = record.get("origin") == "t3" or worktree_adopt.worktree_origin(target) == "t3"
    if str(target) not in h.git_worktree_paths() or not target.is_dir():
        if t3_managed and not target.exists():
            return retire_gone_t3_record(h, path, target, branch)
        raise RuntimeError(f"recorded worktree is not available for safe cleanup: {target}")
    if h.run("git", "-C", str(target), "status", "--porcelain", check=False).stdout.strip():
        raise RuntimeError(f"refusing to clean dirty worktree: {target}")
    allocated = branch
    if record.get("kind") == "implementation":
        branch = live_worktree_branch(h, path, record, target)
    develop = h.resolve_ref("develop") or h.resolve_ref("origin/develop")
    if develop is None or h.run("git", "merge-base", "--is-ancestor", branch, develop, check=False).returncode:
        raise RuntimeError(f"refusing to clean branch not integrated into develop: {branch}")
    if t3_managed:   # never remove a directory under .t3/worktrees/, whatever the record says
        return retire_t3_record(h, path, target, branch)
    h.refuse_in_use_worktree(target)
    h.run("git", "worktree", "remove", str(target))
    # The explicit merge-base check above is authoritative. `branch -d` may
    # still reject a safely integrated branch when its upstream is the older
    # origin/develop, so delete the exact verified local ref without consulting
    # that stale upstream relationship.
    h.run("git", "branch", "-D", branch)
    # The name the worktree was allocated with may survive beside the renamed one.
    if allocated != branch and h.branch_exists(allocated) and not h.run(
            "git", "merge-base", "--is-ancestor", allocated, develop, check=False).returncode:
        h.run("git", "branch", "-D", allocated)
    path.unlink()
    print(f"worktree retired: {target} ({branch})")
def retire_t3_record(h, path, target, branch):
    """Cleanup of an adopted T3 worktree: the checks above passed; retire the record, delete
    the branch only when no worktree has it checked out, and never remove the directory,
    which T3 manages and removes with its thread (t3-foundation Decision 2)."""
    import worktree_adopt
    kept = branch in worktree_adopt.checked_out_branches(h)
    if not kept and h.branch_exists(branch):
        h.run("git", "branch", "-D", branch)
    path.unlink()
    detail = f"branch {branch} kept: a worktree has it checked out" if kept else f"branch {branch} deleted"
    print(f"worktree record retired: {target} ({detail}); the directory is kept, "
          "T3 removes it with the thread")
def retire_gone_t3_record(h, path, target, branch):
    """T3 already removed the directory with its thread: retire the record when its branch
    is gone or reached develop; delete the branch only when no worktree has it checked out."""
    import worktree_adopt
    develop = h.resolve_ref("develop") or h.resolve_ref("origin/develop")
    if h.branch_exists(branch):
        if develop is None or h.run("git", "merge-base", "--is-ancestor", branch, develop, check=False).returncode:
            raise RuntimeError(f"refusing to retire {path.name}: T3 removed {target}, but its branch {branch} "
                               "is not integrated into develop; integrate or inspect the branch first")
        if branch not in worktree_adopt.checked_out_branches(h):
            h.run("git", "branch", "-D", branch)
    path.unlink()
    print(f"worktree record retired: {target} is already gone (T3 removed it with the thread); "
          f"branch {branch} is integrated or gone")
def adopt_worktree(h, path=None, plan=None, bead_id=None, keep_branch=False):
    import worktree_adopt
    return worktree_adopt.adopt_worktree(h, path, plan, bead_id, keep_branch)
def _write_rebase_journal(journal, data):
    tmp = journal.with_suffix(".json.tmp")
    try:
        tmp.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n")
        os.replace(tmp, journal)
    finally:
        tmp.unlink(missing_ok=True)


def worktree_rebase(h, record_name=None, mode="start", allow_live_session=False):
    """Rebase one clean implementation worktree onto the current origin/develop.

    Fenced callers send the closed request to the host-side sandbox broker;
    unfenced callers run the engine directly.
    """
    if os.environ.get("NOGG_OPENSPEC_FENCED") == "1":
        if allow_live_session:
            raise RuntimeError("--allow-live-session is available only to an unfenced operator")
        broker = os.environ.get("NOGG_TASK_DONE_SOCKET")
        if not broker:
            raise RuntimeError("worktree rebase: this session has no rebase broker; nothing was changed; ask the operator to run `./scripts/nogg worktree rebase <record> --allow-live-session` from an unfenced shell, or relaunch")
        checkout = str(Path.cwd().resolve())
        request = {"action": "rebase", "checkout": checkout, "mode": mode,
                   "session": os.environ.get("NOGG_SESSION_NAME")}
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
                client.settimeout(300)
                client.connect(broker)
                client.sendall(json.dumps(request).encode())
                client.shutdown(socket.SHUT_WR)
                chunks = []
                while chunk := client.recv(65536):
                    chunks.append(chunk)
            response = json.loads(b"".join(chunks))
        except (OSError, ValueError, socket.timeout) as exc:
            raise RuntimeError("worktree rebase: this session's sandbox broker is unavailable or predates rebase brokering; nothing was changed; ask the operator to run `./scripts/nogg worktree rebase <record> --allow-live-session` from an unfenced shell, or relaunch") from exc
        if not response.get("ok"):
            error = response.get("error", "")
            if "closed rebase request" in error or not response.get("status"):
                raise RuntimeError("worktree rebase: this session's sandbox broker predates rebase brokering; nothing was changed; ask the operator to run `./scripts/nogg worktree rebase <record> --allow-live-session` from an unfenced shell, or relaunch")
            raise RuntimeError(error or "worktree rebase request refused")
        print(response.get("output", ""), end="")
        if response.get("status") == "paused":
            raise SystemExit(3)
        return
    state = h.canonical_repository_state(h.ROOT)
    main = Path(state["main_checkout"])
    worktree_state = main / h.scfg("state_dir", ".nogging/state") / "worktrees"
    records = []
    if not worktree_state.is_dir():
        raise RuntimeError("no canonical worktree records are available")
    for path in sorted(worktree_state.glob("*.json")):
        try:
            value = json.loads(path.read_text())
        except (OSError, ValueError):
            continue
        if isinstance(value, dict):
            records.append((path, value))
    if record_name:
        if Path(record_name).name != record_name or not record_name.endswith(".json"):
            raise RuntimeError("rebase requires a worktree record filename")
        match = [(path, value) for path, value in records if path.name == record_name]
    else:
        caller = Path(h.run("git", "rev-parse", "--show-toplevel").stdout.strip()).resolve()
        match = [(path, value) for path, value in records
                 if isinstance(value.get("path"), str)
                 and Path(value["path"]).resolve() == caller]
    if len(match) != 1:
        raise RuntimeError("could not resolve exactly one registered worktree record")
    record_path, record = match[0]
    target_value, branch = record.get("path"), record.get("branch")
    if (record.get("kind") != "implementation" or record.get("state") != "allocated"
            or not isinstance(target_value, str) or not isinstance(branch, str)):
        raise RuntimeError("target must be an allocated implementation worktree")
    target = Path(target_value).resolve()
    if str(target) not in h.git_worktree_paths() or not target.is_dir():
        raise RuntimeError(f"target is not a registered implementation worktree: {target}")
    branch = live_worktree_branch(h, record_path, record, target) if mode == "start" else branch
    head_branch = h.run("git", "-C", str(target), "branch", "--show-current", check=False).stdout.strip()
    if ((not head_branch or head_branch != branch) and mode == "start") or branch in {"main", "develop"}:
        raise RuntimeError(f"worktree HEAD must be on recorded implementation branch {branch}")

    gitdir_result = h.run("git", "-C", str(target), "rev-parse", "--absolute-git-dir", check=False)
    if gitdir_result.returncode:
        raise RuntimeError("could not resolve target worktree Git directory")
    gitdir = Path(gitdir_result.stdout.strip())
    operation_paths = [gitdir / name for name in
                       ("MERGE_HEAD", "CHERRY_PICK_HEAD", "BISECT_LOG", "rebase-merge", "rebase-apply")]
    if any(path.exists() for path in operation_paths) and mode == "start":
        raise RuntimeError("another Git operation is in progress in the target worktree")
    before = h.run("git", "-C", str(target), "rev-parse", "HEAD").stdout.strip()
    dirty = h.run("git", "-C", str(target), "status", "--porcelain", check=False)
    if dirty.returncode:
        raise RuntimeError("could not inspect target worktree status")
    if dirty.stdout.strip() and mode == "start":
        paths = [line[3:] for line in dirty.stdout.splitlines()]
        raise RuntimeError("target worktree is dirty: " + ", ".join(paths))

    sessions = main / h.scfg("session_state_dir", ".nogging/state/sessions")
    try:
        for session_path in sorted(sessions.glob("*.json")) if sessions.is_dir() else []:
            session = json.loads(session_path.read_text())
            if not isinstance(session, dict):
                raise ValueError("session record is not an object")
            working_dir = session.get("working_dir")
            if (session.get("state") in h.SESSION_ACTIVE_STATES and isinstance(working_dir, str)
                    and h.path_is_within(working_dir, target)
                    and session.get("name") != os.environ.get("NOGG_SESSION_NAME")
                    and not allow_live_session):
                name = session.get("name") or session_path.stem
                raise RuntimeError(f"target worktree is in use by active session {name}")
    except (OSError, ValueError, TypeError) as exc:
        raise RuntimeError(f"cannot inspect active session records: {exc}") from exc

    rebase_state = main / h.scfg("state_dir", ".nogging/state") / "rebase"
    journal = rebase_state / f"{record_path.stem}.json"
    journal_data = None
    if mode in {"continue", "abort"}:
        try:
            journal_data = json.loads(journal.read_text())
        except (OSError, ValueError):
            raise RuntimeError("no paused Nogging rebase; nothing was changed")
        if (journal_data.get("phase") != "paused" or journal_data.get("branch") != branch
                or not (gitdir / "rebase-merge").exists()):
            raise RuntimeError("no paused Nogging rebase; nothing was changed")
        if mode == "continue" and h.run("git", "-C", str(target), "diff", "--name-only", "--diff-filter=U", check=False).stdout.strip():
            raise RuntimeError("unresolved conflicts remain; resolve and stage them before --continue")
    origin = h.resolve_ref("origin/develop")
    if origin is None:
        raise RuntimeError("origin/develop does not resolve")
    merges = h.run("git", "-C", str(target), "rev-list", "--merges", f"{origin}..HEAD", check=False)
    if merges.returncode:
        raise RuntimeError("could not inspect implementation branch history")
    if merges.stdout.strip():
        raise RuntimeError("refusing to rebase a branch containing merge commits")

    rebase_state = main / h.scfg("state_dir", ".nogging/state") / "rebase"
    journal = rebase_state / f"{record_path.stem}.json"
    if mode == "start" and journal.exists():
        raise RuntimeError(f"a prior rebase journal needs recovery first: {journal}")

    fetched = h.run("git", "-C", str(target), "fetch", "origin", "develop", check=False) if mode == "start" else None
    if mode == "start" and fetched.returncode:
        raise RuntimeError("could not fetch origin/develop")
    onto = h.run("git", "-C", str(target), "rev-parse", "--verify", "--quiet",
               "origin/develop^{commit}", check=False)
    if mode == "start" and onto.returncode:
        raise RuntimeError("origin/develop does not resolve after fetch")
    onto_sha = onto.stdout.strip() if mode == "start" else journal_data.get("onto")
    behind = h.run("git", "-C", str(target), "merge-base", "--is-ancestor", onto_sha, before,
                 check=False)
    if mode == "start" and behind.returncode == 0:
        print("already up to date")
        return
    if mode == "start" and behind.returncode != 1:
        raise RuntimeError("could not compare origin/develop with the implementation branch")

    if mode == "start":
        h.data_dir(rebase_state)
        stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        backup_ref = f"refs/nogg/rebase-backup/{branch}/{stamp}"
        journal_data = {"branch": branch, "before": before, "onto": onto_sha,
                    "requester": os.environ.get("NOGG_SESSION_NAME"),
                    "started_at": h.now(), "phase": "running", "backup_ref": backup_ref}
        _write_rebase_journal(journal, journal_data)
        backup = h.run("git", "-C", str(target), "update-ref", backup_ref, before, check=False)
        if backup.returncode:
            journal.unlink(missing_ok=True)
            raise RuntimeError("could not create rebase backup ref")
    env = os.environ.copy()
    env.pop("NOGG_OPENSPEC_FENCED", None)
    env.update({"GIT_EDITOR": "true", "GIT_SEQUENCE_EDITOR": "true"})
    if mode == "abort":
        aborted = h.run("git", "-C", str(target), "rebase", "--abort", check=False, env=env)
        clean = h.run("git", "-C", str(target), "status", "--porcelain", check=False)
        current = h.run("git", "-C", str(target), "rev-parse", "HEAD", check=False)
        if aborted.returncode or clean.returncode or clean.stdout.strip() or current.stdout.strip() != journal_data["before"]:
            raise RuntimeError(f"abort could not verify restoration to {journal_data['before']}; inspect {journal} and {journal_data['backup_ref']}")
        journal.unlink(missing_ok=True)
        print(f"rebase aborted and restored {journal_data['before']}")
        return
    rebased = h.run("git", "-C", str(target), "rebase", "--continue" if mode == "continue" else "origin/develop", check=False, env=env)
    if rebased.returncode:
        conflicts = h.run("git", "-C", str(target), "diff", "--name-only", "--diff-filter=U", check=False).stdout.splitlines()
        if any(p == "openspec" or p.startswith("openspec/") for p in conflicts):
            h.run("git", "-C", str(target), "rebase", "--abort", check=False, env=env)
            clean = h.run("git", "-C", str(target), "status", "--porcelain", check=False)
            current = h.run("git", "-C", str(target), "rev-parse", "HEAD", check=False)
            original_tip = journal_data["before"]
            if clean.returncode or clean.stdout.strip() or current.stdout.strip() != original_tip:
                journal_data["phase"] = "recovery-required"
                _write_rebase_journal(journal, journal_data)
                raise RuntimeError(f"OpenSpec conflict abort could not restore {original_tip}; inspect {journal}")
            journal.unlink(missing_ok=True)
            raise RuntimeError("OpenSpec rebase conflict; aborted and restored " + original_tip + "; paths: " + ", ".join(conflicts))
        if conflicts and all(p != "openspec" and not p.startswith("openspec/") for p in conflicts):
            journal_data["phase"] = "paused"
            _write_rebase_journal(journal, journal_data)
            raise SystemExit("code rebase conflict paused; resolve and stage paths, then run worktree rebase --continue (or --abort); paths: " + ", ".join(conflicts))
        if mode == "continue":
            journal_data["phase"] = "paused"
            _write_rebase_journal(journal, journal_data)
            raise SystemExit("rebase remains paused; resolve and stage conflicts, then retry --continue")
        abort = h.run("git", "-C", str(target), "rebase", "--abort", check=False, env=env)
        clean = h.run("git", "-C", str(target), "status", "--porcelain", check=False)
        current = h.run("git", "-C", str(target), "rev-parse", "HEAD", check=False)
        still_in_progress = any(path.exists() for path in operation_paths)
        if clean.returncode or clean.stdout.strip() or current.stdout.strip() != before or still_in_progress:
            journal_data["phase"] = "recovery-required"
            _write_rebase_journal(journal, journal_data)
            raise RuntimeError(f"rebase failed and automatic abort could not restore {before}; backup {journal_data['backup_ref']}")
        journal.unlink(missing_ok=True)
        reason = "conflict" if "CONFLICT" in (rebased.stdout + rebased.stderr).upper() else "failure"
        raise RuntimeError(f"rebase {reason}; aborted and restored {before}; backup {journal_data['backup_ref']}")

    tip = h.run("git", "-C", str(target), "rev-parse", "HEAD", check=False)
    rebased_branch = h.run("git", "-C", str(target), "branch", "--show-current", check=False)
    ancestor = h.run("git", "-C", str(target), "merge-base", "--is-ancestor", onto_sha, "HEAD", check=False)
    clean = h.run("git", "-C", str(target), "status", "--porcelain", check=False)
    operation = any(path.exists() for path in operation_paths)
    if (tip.returncode or rebased_branch.returncode or rebased_branch.stdout.strip() != branch
            or ancestor.returncode or clean.returncode or clean.stdout.strip() or operation):
        journal_data["phase"] = "verification-failed"
        _write_rebase_journal(journal, journal_data)
        raise RuntimeError(f"post-rebase verification failed; inspect {journal} and backup {journal_data['backup_ref']}")
    journal.unlink(missing_ok=True)
    print(f"rebased {branch} onto origin/develop: {tip.stdout.strip()}")
    print(f"backup ref: {journal_data['backup_ref']}")
    print(f"restore command (information only): git -C {target} reset --hard {journal_data['before']}")
def worktree_repair(h, record_name, apply=False):
    """Safely restore only paths proven byte-identical to origin/develop."""
    if Path(record_name).name != record_name or not record_name.endswith(".json"):
        raise RuntimeError("repair requires a worktree record filename")
    state = h.canonical_repository_state(h.ROOT)
    main = Path(state["main_checkout"])
    worktree_state = main / h.scfg("state_dir", ".nogging/state") / "worktrees"
    record_path = worktree_state / record_name
    try:
        record = json.loads(record_path.read_text())
    except (OSError, ValueError) as exc:
        raise RuntimeError(f"could not read worktree record {record_name}") from exc
    if (not isinstance(record, dict) or record.get("kind") != "implementation"
            or record.get("state") != "allocated" or not isinstance(record.get("path"), str)
            or not isinstance(record.get("branch"), str)):
        raise RuntimeError("target must be an allocated implementation worktree")
    target = Path(record["path"]).resolve()
    if not target.is_dir() or str(target) not in h.git_worktree_paths():
        raise RuntimeError(f"target is not a registered implementation worktree: {target}")
    branch = record["branch"]
    head_branch = h.run("git", "-C", str(target), "branch", "--show-current", check=False)
    if head_branch.returncode or head_branch.stdout.strip() != branch or branch in {"main", "develop"}:
        raise RuntimeError(f"worktree HEAD must be on recorded implementation branch {branch}")

    result = h.classify_worktree_integrity(target)
    reproducible = result["reproducible"]
    print(f"worktree {target.name}: {result['state']}")
    print("restore: " + (", ".join(reproducible) if reproducible else "none"))
    if result["other"]:
        print("leave: " + ", ".join(result["other"]))
    elif not reproducible:
        print("leave: none")
    if not apply:
        if result["state"] == "operation-in-progress":
            print("apply would refuse: a Git operation is in progress")
        return
    if result["state"] == "operation-in-progress":
        raise RuntimeError("refusing repair: a Git operation is in progress")
    if not reproducible:
        print("nothing to repair")
        return

    sessions = main / h.scfg("session_state_dir", ".nogging/state/sessions")
    try:
        for session_path in sorted(sessions.glob("*.json")) if sessions.is_dir() else []:
            session = json.loads(session_path.read_text())
            if not isinstance(session, dict):
                raise ValueError("session record is not an object")
            working_dir = session.get("working_dir")
            if (session.get("state") in h.SESSION_ACTIVE_STATES and isinstance(working_dir, str)
                    and h.path_is_within(working_dir, target)
                    and session.get("name") != os.environ.get("NOGG_SESSION_NAME")):
                name = session.get("name") or session_path.stem
                raise RuntimeError(f"target worktree is in use by active session {name}")
    except (OSError, ValueError, TypeError) as exc:
        raise RuntimeError(f"cannot inspect active session records: {exc}") from exc

    if (os.environ.get("NOGG_OPENSPEC_FENCED") == "1"
            and any(path == "openspec" or path.startswith("openspec/") for path in result["paths"])):
        paths = [path for path in result["paths"]
                 if path == "openspec" or path.startswith("openspec/")]
        raise RuntimeError("fenced repair refuses OpenSpec paths: " + ", ".join(paths)
                           + "; openspec/ opens only in a planning session. Allowed instead: repair the other paths, "
                           "and record the openspec/ need as a discovery note on your Bead")

    # Snapshot the complete working tree with a private index, preserving the
    # real index and recording tracked edits plus untracked files.
    temp_fd, temp_index = tempfile.mkstemp(prefix="nogg-repair-index-")
    os.close(temp_fd)
    env = os.environ.copy()
    env["GIT_INDEX_FILE"] = temp_index
    try:
        h.run("git", "-C", str(target), "read-tree", "HEAD", env=env)
        h.run("git", "-C", str(target), "add", "-A", "--", ".", env=env)
        tree = h.run("git", "-C", str(target), "write-tree", env=env).stdout.strip()
        before = h.run("git", "-C", str(target), "rev-parse", "HEAD").stdout.strip()
        staged_tree = h.run("git", "-C", str(target), "write-tree").stdout.strip()
        head_tree = h.run("git", "-C", str(target), "rev-parse", "HEAD^{tree}").stdout.strip()
        staged_parent = None
        if staged_tree != head_tree:
            staged_parent = h.run("git", "-C", str(target), "-c", "user.name=Nogging Repair Backup",
                                "-c", "user.email=nogging-repair@localhost", "commit-tree",
                                staged_tree, "-p", before,
                                input=f"Nogging staged index backup for {branch}\n").stdout.strip()
        parents = ["-p", before]
        if staged_parent:
            parents.extend(["-p", staged_parent])
        snapshot = h.run("git", "-C", str(target), "-c", "user.name=Nogging Repair Backup",
                       "-c", "user.email=nogging-repair@localhost", "commit-tree", tree,
                       *parents, input=f"Nogging repair backup for {branch}\n").stdout.strip()
        stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        backup_ref = f"refs/nogg/repair-backup/{branch}/{stamp}"
        h.run("git", "-C", str(target), "update-ref", backup_ref, snapshot)
    finally:
        Path(temp_index).unlink(missing_ok=True)
        Path(temp_index + ".lock").unlink(missing_ok=True)

    print(f"backup ref: {backup_ref}")
    tracked, untracked = [], []
    for name in reproducible:
        check = h.run("git", "-C", str(target), "ls-files", "--error-unmatch", "--", name, check=False)
        (tracked if check.returncode == 0 else untracked).append(name)
    if tracked:
        h.run("git", "-C", str(target), "restore", "--source=HEAD", "--staged", "--worktree",
            "--", *tracked)
    if untracked:
        h.run("git", "-C", str(target), "clean", "-f", "--", *untracked)
    print("repair applied")
def current_branch(h):
    out = h.run("git", "branch", "--show-current", check=False).stdout.strip()
    if not out or out == "develop":
        raise RuntimeError("pull requests must be created from an implementation branch, not develop")
    return out
def pull_request(h, plan, tasks, decisions, validations, limitations):
    """Create or find an open implementation PR; intentionally never merges."""
    branch = current_branch(h)
    found = h.run("gh", "pr", "list", "--head", branch, "--base", "develop", "--state", "open",
                "--json", "url", check=False)
    if found.returncode: raise RuntimeError("could not query pull requests with gh")
    try: existing = json.loads(found.stdout or "[]")
    except ValueError: existing = []
    url = existing[0].get("url") if existing and isinstance(existing[0], dict) else None
    body = "\n".join(["## Plan and tasks", f"Plan: {plan}", "Tasks: " + (", ".join(tasks) or "not specified"),
                      "## Implemented", "Describe the implemented behavior.",
                      "## Technical decisions", "\n".join(f"- {x}" for x in decisions) or "- None recorded.",
                      "## Validation", "\n".join(f"- {x}" for x in validations) or "- Not recorded.",
                      "## Limitations / follow-up", "\n".join(f"- {x}" for x in limitations) or "- None."]) + "\n"
    if not url:
        title = f"{plan}: implementation"
        created = h.run("gh", "pr", "create", "--base", "develop", "--head", branch,
                      "--title", title, "--body", body, check=False)
        if created.returncode: raise RuntimeError("could not create pull request with gh")
        url = created.stdout.strip().splitlines()[-1] if created.stdout.strip() else None
    if not url: raise RuntimeError("GitHub CLI did not return a pull request URL")
    record = {"base": "develop", "branch": branch, "created_at": h.now(), "plan": plan,
              "tasks": tasks, "url": url, "state": "open",
              "initial_check_after": (dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=5)).replace(microsecond=0).isoformat()}
    h.write_worktree_record(h.PR_STATE / (re.sub(r"[^a-z0-9-]", "-", branch) + ".json"), record)
    print(f"pull request: {url}")
def pull_request_ci(h):
    branch = current_branch(h); path = h.PR_STATE / (re.sub(r"[^a-z0-9-]", "-", branch) + ".json")
    if not path.is_file(): raise RuntimeError("no persisted pull request record for this branch")
    rec = json.loads(path.read_text()); due = dt.datetime.fromisoformat(rec["initial_check_after"])
    if dt.datetime.now(dt.timezone.utc) < due:
        print(f"CI initial inspection pending until {due.isoformat()}"); return
    out = h.run("gh", "pr", "checks", rec["url"], "--required", "--json", "name,state,bucket", check=False)
    try: checks = json.loads(out.stdout or "[]")
    except ValueError: raise RuntimeError("could not parse required pull request checks")
    scope = "required"
    if not checks:
        out = h.run("gh", "pr", "checks", rec["url"], "--json", "name,state,bucket", check=False)
        try: checks = json.loads(out.stdout or "[]")
        except ValueError: raise RuntimeError("could not parse pull request checks")
        scope = "all"
    if not checks:
        rec["state"] = "ci_pending"
        rec["last_checked_at"] = h.now(); rec["check_scope"] = scope
        h.write_worktree_record(path, rec)
        print(f"CI state: ci_pending ({scope} checks; no checks reported yet, so the presence of CI is unverified, not passing)")
        return
    # `gh pr checks` deliberately exits non-zero for failed/pending checks, so
    # valid JSON output is authoritative. A non-zero exit with no checks is a
    # genuine query failure.
    if out.returncode and not checks: raise RuntimeError("could not inspect required pull request checks")
    failed = [c.get("name", "unnamed") for c in checks if str(c.get("bucket", "")).lower() in ("fail", "cancel")]
    if failed: rec["state"] = "ci_failed"; rec["failed_checks"] = failed
    elif checks and all(str(c.get("bucket", "")).lower() in ("pass", "skipping") for c in checks): rec["state"] = "ready_for_user_review"
    else: rec["state"] = "ci_pending"
    rec["last_checked_at"] = h.now(); rec["check_scope"] = scope; h.write_worktree_record(path, rec)
    print(f"CI state: {rec['state']} ({scope} checks)")
    if failed: print("failed required checks: " + ", ".join(failed))


def register(sub):
    """Add the family's subparsers to `sub`, in the listing order; return them by command."""
    wt = sub.add_parser("worktree", help="allocate and safely manage isolated agent worktrees")
    wtsub = wt.add_subparsers(dest="worktree_command", required=True)
    wtp = wtsub.add_parser("plan", help="allocate a planning worktree from updated origin/develop")
    wtp.add_argument("planning_id")
    wtp.add_argument("description")
    wtp.add_argument("--path", help="explicit empty destination path (defaults beside the shared checkout)")
    wti = wtsub.add_parser("implement", help="allocate an implementation worktree for an already claimed Bead")
    wti.add_argument("bead_id")
    wti.add_argument("branch")
    wti.add_argument("--path", help="explicit empty destination path (defaults beside the shared checkout)")
    wta = wtsub.add_parser("adopt", help="record a linked worktree that T3 or 'git worktree add' created")
    wta.add_argument("path", nargs="?", help="the linked worktree (defaults to the current directory)")
    adopt_kind = wta.add_mutually_exclusive_group(required=True)
    adopt_kind.add_argument("--plan", nargs=2, metavar=("PLANNING_ID", "DESCRIPTION"),
                            help="adopt as the planning worktree plan/<planning-id>/<description>")
    adopt_kind.add_argument("--bead", help="adopt as the implementation worktree of this claimed Bead")
    wta.add_argument("--keep-branch", action="store_true",
                     help="keep a non-conforming branch and print the push refspec to the conventional name")
    wtc = wtsub.add_parser("cleanup", help="retire one clean, develop-integrated recorded worktree")
    wtc.add_argument("record", help="record filename under .nogging/state/worktrees/")
    sweep = wtsub.add_parser("sweep", help="preview or retire merged branches and recorded worktrees")
    scope = sweep.add_mutually_exclusive_group()
    scope.add_argument("--branch", help="inspect only this branch")
    scope.add_argument("--all", action="store_true", help="select the backlog for --apply")
    sweep.add_argument("--include-unrecorded", action="store_true",
                       help="also consider conventional branches without a record or checkout")
    sweep.add_argument("--remote", action="store_true", help="also retire the matching branch on origin")
    sweep.add_argument("--apply", action="store_true", help="apply the plan for --branch or --all")
    wtr = wtsub.add_parser("rebase", help="safely rebase an implementation worktree onto origin/develop")
    wtr.add_argument("record", nargs="?", help="record filename (defaults to the caller's worktree)")
    rebase_mode = wtr.add_mutually_exclusive_group()
    rebase_mode.add_argument("--continue", dest="rebase_continue", action="store_true")
    rebase_mode.add_argument("--abort", dest="rebase_abort", action="store_true")
    wtr.add_argument("--allow-live-session", action="store_true",
                     help="operator-confirmed override for a parked session using the worktree")
    wtrepair = wtsub.add_parser("repair", help="dry-run or safely repair reproducible worktree paths")
    wtrepair.add_argument("record", help="implementation worktree record filename")
    wtrepair.add_argument("--apply", action="store_true", help="snapshot and restore reproducible paths")
    pr = sub.add_parser("pr", help="create or locate an implementation pull request")
    prsub = pr.add_subparsers(dest="pr_command", required=True)
    pro = prsub.add_parser("open", help="create or locate an open PR targeting develop")
    pro.add_argument("--plan", required=True); pro.add_argument("--task", action="append", default=[])
    pro.add_argument("--decision", action="append", default=[]); pro.add_argument("--validation", action="append", default=[])
    pro.add_argument("--limitation", action="append", default=[])
    prsub.add_parser("ci", help="inspect required PR checks after the durable initial wait")
    return {"worktree": wt, "pr": pr}


def dispatch(args, h):
    """Run the family's command `args.command`; False when it is not one of them."""
    if args.command == "worktree":
        if args.worktree_command == "plan": h.planning_worktree(args.planning_id, args.description, args.path)
        elif args.worktree_command == "implement":
            with h.startup_progress("worktree implement"):
                implementation_worktree(h, args.bead_id, args.branch, args.path)
        elif args.worktree_command == "adopt":
            adopt_worktree(h, args.path, tuple(args.plan) if args.plan else None, args.bead, args.keep_branch)
        elif args.worktree_command == "cleanup": cleanup_worktree(h, args.record)
        elif args.worktree_command == "sweep":
            import worktree_sweep
            worktree_sweep.run(h, args)
        elif args.worktree_command == "rebase": worktree_rebase(h, args.record, "continue" if args.rebase_continue else "abort" if args.rebase_abort else "start", args.allow_live_session)
        elif args.worktree_command == "repair": worktree_repair(h, args.record, args.apply)
        return True
    if args.command == "pr":
        if args.pr_command == "open": pull_request(h, args.plan, args.task, args.decision, args.validation, args.limitation)
        elif args.pr_command == "ci": pull_request_ci(h)
        return True
    return False
