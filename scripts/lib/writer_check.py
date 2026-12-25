"""Writer authority at commit time: `nogg writer-check planning|sync|install` and the sync commit record.

protect-consumer-workflows, design §2. The pre-commit hook asks `writer-check` before a
commit that claims the planning or install writer may change openspec/: an environment
string proves nothing, so the claim must match live planning ownership of this checkout, or
the very first scaffold commit. A `sync` claim is refused (beads-owned-status, Decision 2):
sync makes no commit any more. Its record and evidence check stay unused here until step 4
retires them with the CI exceptions. The commit-msg hook and the CI audit keep their own,
history-only rule.

The check runs from this module without compiling `scripts/nogg` (architecture-improvements-8
Decision 2); `scripts/nogg` imports these names back, so `sync` writes the record the check
reads. Standard library and named siblings only; no path is read at import time.
"""
import datetime as dt, hashlib, json, os, socket, subprocess, sys
from pathlib import Path

import writer_authority
from openspec_guard import (INCONSISTENT_SESSION_LOCK, canonical_repository_state, lock_owner,
                            lock_record_malformed, owner_refusal, planning_lock_live, planning_lock_owned,
                            planning_session_context, process_start)
from plan_records import mapping
from task_tick import (TASK_TICK_GIT, TaskTickRefusal, _TASK_TICK_HOOK_INDEX, _git_out, _now,
                       _task_tick_git_env, _task_tick_state_dir, run_tool)

SYNC_COMMIT_PROOF_VERSION = 1
# Beads scopes `bd list` to non-closed issues by default; the sync evidence names closed Beads.
BEAD_STATUSES = "open,in_progress,blocked,deferred,closed"


def _sync_commit_proof_path(checkout):
    digest = hashlib.sha256(str(checkout).encode()).hexdigest()[:24]
    return _task_tick_state_dir(checkout).parent / "sync-commits" / f"{digest}.json"


def _record_sync_commit(root, rels):
    """Record the evidence this sync staged, for the commit hook; returns the record path."""
    checkout = canonical_repository_state(root)["checkout_root"]
    base = subprocess.run([*TASK_TICK_GIT, "rev-parse", "--verify", "--quiet", "HEAD^{commit}"], cwd=root,
                          capture_output=True, text=True, timeout=30, env=_task_tick_git_env()).stdout.strip()
    paths = {}
    for entry in [e for e in _git_out(root, "ls-files", "-s", "-z", "--", *rels).split("\0") if e]:
        meta, _, name = entry.partition("\t")
        mode, blob, stage = meta.split(" ")
        if stage != "0" or name in paths:
            raise RuntimeError(f"sync: {name} has a conflicting index entry; nothing was committed")
        paths[name] = {"mode": mode, "blob": blob}
    target = _sync_commit_proof_path(checkout)
    target.parent.mkdir(parents=True, exist_ok=True)
    os.chmod(target.parent, 0o700)
    tmp = target.parent / f".{target.stem}.{os.getpid()}.tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as fh:
        fh.write(json.dumps({"version": SYNC_COMMIT_PROOF_VERSION, "operation": "sync", "checkout": str(checkout),
                             "base": base or None, "pid": os.getpid(), "pid_start": process_start(os.getpid()),
                             "host": socket.gethostname(), "paths": paths, "created_at": _now()},
                            indent=2, sort_keys=True) + "\n")
    os.replace(tmp, target)
    return target


def process_cmdline(pid):
    """The argument list of `pid` read from /proc/<pid>/cmdline, or None if unreadable."""
    try:
        raw = Path(f"/proc/{pid}/cmdline").read_bytes()
        return [part.decode("utf-8", errors="replace") for part in raw.split(b"\0") if part]
    except OSError:
        return None


def _parent_pid(pid):
    try:
        return int(Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[1])
    except (OSError, IndexError, ValueError):
        pass
    try:
        out = subprocess.run(["ps", "-o", "ppid=", "-p", str(pid)], capture_output=True, text=True, timeout=5)
        return int(out.stdout.strip())
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def _process_ancestors(limit=32):
    """This process's ancestors, nearest first, as far as they can be read."""
    found, pid = [], os.getppid()
    while pid and pid > 1 and pid not in found and len(found) < limit:
        found.append(pid)
        pid = _parent_pid(pid)
    return found


def _is_sync_command(pid):
    parts = process_cmdline(pid)
    if parts is None:
        try:
            parts = subprocess.run(["ps", "-o", "args=", "-p", str(pid)], capture_output=True, text=True,
                                   timeout=5).stdout.split()
        except (OSError, subprocess.SubprocessError):
            return False
    for at, arg in enumerate(parts or []):
        if Path(arg).name == "nogg":
            rest = [a for a in parts[at + 1:] if not a.startswith("-")]
            return bool(rest) and rest[0] == "sync"
    return False


def _lock_age(record, ttl):
    if isinstance(ttl, bool) or not isinstance(ttl, (int, float)) or not 0 < ttl < float("inf"):
        raise ValueError("the lock lifetime is not configured validly")
    then = dt.datetime.fromisoformat(str(record["created_at"]).replace("Z", "+00:00"))
    age = (dt.datetime.now(dt.timezone.utc) - then).total_seconds()
    return 0 <= age < ttl


def _planning_writer_refusal(root):
    """Why the planning writer claim fails here, or None: plan-begin's own rules."""
    role = os.environ.get("NOGG_SESSION_ROLE") or ""
    if role and role != "planning":
        return f"is claimed inside a {role} session; only a planning session commits plan changes"
    state = canonical_repository_state(root)
    checkout = Path(state["checkout_root"]).resolve()
    locks = Path(state["locks_dir"])
    if any(os.path.lexists(p) for p in (locks / "openspec.readonly", checkout / ".nogging/locks/openspec.readonly")):
        return "has no open planning boundary (the read-only sentinel is present; run plan-begin first)"
    config = json.loads(Path(state["config_path"]).read_text())
    try:
        record = json.loads((locks / "planning.lock").read_text())
    except FileNotFoundError:
        return "holds no planning lock (run plan-begin in this checkout first)"
    except ValueError:
        return "cannot read the planning lock; preserve and repair it"
    if not isinstance(record, dict):
        return "cannot read the planning lock; preserve and repair it"
    malformed = lock_record_malformed(record)
    if malformed:
        return f"holds a malformed planning lock ({malformed}); preserve and repair it"
    if not _lock_age(record, config.get("planning_lock_ttl_seconds", 7200) if isinstance(config, dict) else None):
        return "holds only a stale planning lock (run plan-end, then plan-begin)"
    recorded = record.get("checkout")
    if recorded is not None and Path(str(recorded)).resolve() != checkout:
        return f"is in {checkout}, but the planning lock opened {recorded}"
    if record.get("session_name") or os.environ.get("NOGG_SESSION_NAME"):
        if record.get("session_name") and (lock_owner(record) or ("",))[0] != "session":
            return f"is refused: {INCONSISTENT_SESSION_LOCK}"
        try:
            context = planning_session_context(root)
        except RuntimeError as exc:
            return f"cannot establish its planning session ({exc})"
        if not planning_lock_owned(record, context):
            return "is not the planning session that owns the planning lock"
        if not planning_lock_live(record):
            return "owns a planning lock whose session is no longer alive"
        if Path(context.get("working_dir") or "").resolve() != checkout:
            return "is outside its planning session's dedicated worktree"
        return None
    if record.get("host") != socket.gethostname():
        return "cannot prove a planning lock taken on another host"
    if recorded is None:
        return "holds a planning lock that names no checkout (an older plan-begin took it: run plan-end, then plan-begin here)"
    # The owner table (t3-foundation Decision 1): a T3-thread or terminal lock admits its owner only.
    reason = owner_refusal(record, checkout / "openspec")
    return f"is not the planning lock's owner here: {reason}" if reason else None


def _closed_mappings(root, cfg):
    """The (change, task) of every closed Bead, from one full `bd list` read."""
    out = run_tool(root, cfg["beads_command"], "list", "--status", BEAD_STATUSES, "--limit", "0",
                   "--json").stdout.strip()
    decoded = json.loads(out or "[]")
    issues = decoded.get("issues", decoded) if isinstance(decoded, dict) else decoded
    if not isinstance(issues, list) or any(not isinstance(issue, dict) for issue in issues):
        raise RuntimeError("unreadable tracker state: expected a list of Bead objects")
    return {mapping(issue) for issue in issues if issue.get("status") == "closed"}


def _sync_writer_refusal(root, cfg):
    """Why the sync writer claim fails here, or None: a running sync and only its evidence."""
    if (os.environ.get("NOGG_SESSION_ROLE") or "").startswith("specialist"):
        return "is claimed by a specialist, which never commits"
    checkout = canonical_repository_state(root)["checkout_root"]
    try:
        proof = json.loads(_sync_commit_proof_path(checkout).read_text())
    except FileNotFoundError:
        return "has no running sync operation for this checkout (only `nogg sync` commits as the sync writer)"
    except ValueError:
        return "has an unreadable sync record"
    if (not isinstance(proof, dict) or proof.get("version") != SYNC_COMMIT_PROOF_VERSION
            or proof.get("operation") != "sync" or proof.get("checkout") != str(checkout)):
        return "has no sync record for this checkout"
    pid = proof.get("pid")
    if type(pid) is not int or pid <= 0 or proof.get("host") != socket.gethostname():
        return "has a sync record that names no local process"
    if pid not in _process_ancestors():
        return "is not committing from inside the sync operation that recorded the evidence"
    if not _is_sync_command(pid) or (proof.get("pid_start") and process_start(pid) != proof.get("pid_start")):
        return "names a process that is not the recorded `nogg sync` run"
    try:
        held = json.loads((Path(root) / ".nogging/locks/sync.lock").read_text())
    except (OSError, ValueError):
        return "runs without the sync lock of this checkout"
    if not isinstance(held, dict) or held.get("pid") != pid or held.get("host") != proof.get("host") \
            or not _lock_age(held, cfg["sync_lock_ttl_seconds"]):
        return "runs without a fresh sync lock held by the recorded sync process"
    head = subprocess.run([*TASK_TICK_GIT, "rev-parse", "--verify", "--quiet", "HEAD^{commit}"], cwd=root,
                          capture_output=True, text=True, timeout=30, env=_task_tick_git_env(True)).stdout.strip()
    if not head or head != proof.get("base"):
        return "commits onto a HEAD other than the one sync recorded"
    if [e for e in _git_out(root, "ls-files", "-u", "-z").split("\0") if e]:
        return "commits an index that holds unresolved conflict entries"
    fields = _git_out(root, "diff-index", "--cached", "--no-renames", "--no-ext-diff", "-z", "HEAD").split("\0")
    entries = []
    for at in range(0, len(fields) - 1, 2):
        meta = fields[at].lstrip(":").split(" ")
        if len(meta) != 5:
            return "cannot read the staged change"
        entries.append((*meta, fields[at + 1]))
    blob = lambda sha: _git_out(root, "cat-file", "blob", sha, binary=True)
    reason, ticks = writer_authority.sync_delta_refusal(entries, proof, blob)
    if reason:
        return f"stages more than its generated evidence ({reason})"
    if ticks:
        closed = _closed_mappings(root, cfg)
        unconfirmed = sorted(t for change, tasks in ticks.items() for t in tasks if (change, t) not in closed)
        if unconfirmed:
            return "ticks a task no closed Bead maps: " + ", ".join(unconfirmed)
    return None


INSTALL_SCAFFOLD = ("openspec/config.yaml", "openspec/project.md")


def install_delta_refusal(entries, head_paths):
    """Why a first install commit fails, or None (t3-foundation Decision 8). `entries` are the
    staged raw diff records `(old_mode, new_mode, old_sha, new_sha, status, path)`; `head_paths`
    every path of the parent commit. It admits only the addition of the two scaffold files while the
    parent holds nothing under `openspec/`; a modification, a deletion, another path, a changed
    file type and any later commit fail."""
    if any(path.split("/", 1)[0].lower() == "openspec" for path in head_paths):
        return "refuses a commit once HEAD holds openspec/ (only the very first scaffold commit qualifies)"
    seen = set()
    for _old_mode, new_mode, _old, _new, status, path in entries:
        if path.split("/", 1)[0].lower() != "openspec":
            continue
        if status != "A":
            return f"admits only an added file, not a change of {path} (status {status})"
        if path not in INSTALL_SCAFFOLD:
            return f"admits only {' and '.join(INSTALL_SCAFFOLD)}, not {path}"
        if new_mode != "100644":
            return f"admits only a regular file, not {path} (mode {new_mode})"
        seen.add(path)
    return None if seen else "finds no scaffold file added under openspec/"


def _install_head_state(root):
    """`(unborn, refusal)`. HEAD is unborn only when it names a branch that does not exist; any other
    failure to read it is a refusal, never an unborn repository."""
    git = lambda *args: subprocess.run([*TASK_TICK_GIT, *args], cwd=root, capture_output=True, text=True,
                                       timeout=30, env=_task_tick_git_env(True))
    if git("rev-parse", "--verify", "--quiet", "HEAD^{commit}").returncode == 0:
        return False, None
    named = git("symbolic-ref", "-q", "HEAD")
    ref = named.stdout.strip()
    if named.returncode != 0 or not ref:
        return False, "cannot read HEAD: it is neither a commit nor an unborn branch"
    if git("show-ref", "--verify", "--quiet", ref).returncode != 1:
        return False, f"cannot read HEAD: {ref} exists but names no readable commit, not an unborn branch"
    return True, None


def _install_writer_refusal(root):
    """Why the install writer claim fails here, or None: the first scaffold commit only."""
    if [e for e in _git_out(root, "ls-files", "-u", "-z").split("\0") if e]:
        return "commits an index that holds unresolved conflict entries"
    unborn, refusal = _install_head_state(root)
    if refusal:
        return refusal
    # An orphan or older branch of an established repository has no openspec/ in HEAD either: any ref
    # whose history has ever held openspec/ ends the first-commit exemption.
    held = _git_out(root, "rev-list", "-1", "--all", "--full-history", "--", ":(top,icase)openspec").strip()
    if held:
        return f"refuses a repository whose history has held openspec/ (commit {held[:12]}); only the very first scaffold commit qualifies"
    head_paths = [] if unborn else [p for p in _git_out(root, "ls-tree", "-r", "-z", "--name-only", "HEAD").split("\0") if p]
    if unborn:
        entries = []
        for rec in [e for e in _git_out(root, "ls-files", "-s", "-z").split("\0") if e]:
            meta, path = rec.split("\t", 1)
            mode, sha, _stage = meta.split(" ")
            entries.append(("000000", mode, "0" * 40, sha, "A", path))
    else:
        fields = _git_out(root, "diff-index", "--cached", "--no-renames", "--no-ext-diff", "-z", "HEAD").split("\0")
        entries = []
        for at in range(0, len(fields) - 1, 2):
            meta = fields[at].lstrip(":").split(" ")
            if len(meta) != 5:
                return "cannot read the staged change"
            entries.append((*meta, fields[at + 1]))
    return install_delta_refusal(entries, head_paths)


SYNC_WRITER_RETIRED = ("is retired: `nogg sync` writes nothing under openspec/ and makes no commit, because task "
                       "status lives in Beads")


def writer_check(root, cfg, writer):
    """`nogg writer-check planning|sync|install`: the pre-commit hook's writer verification.
    A `sync` claim is always refused; an older hook copy still asks."""
    _TASK_TICK_HOOK_INDEX[0] = True
    try:
        # beads-owned-status, Decision 2: `sync` writes nothing under openspec/ and makes no
        # commit, so its writer claim admits nothing, a sync record included.
        refusal = (_planning_writer_refusal(root) if writer == "planning"
                   else _install_writer_refusal(root) if writer == "install"
                   else SYNC_WRITER_RETIRED if writer == "sync" else f"is unknown ({writer!r})")
    except (RuntimeError, OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError,
            TaskTickRefusal) as exc:
        refusal = f"cannot be verified here ({exc})"
    if refusal:
        print(f"writer-check: refused: the {writer} writer {refusal}; nothing was committed and the index is "
              "untouched", file=sys.stderr)
        sys.exit(1)
    print(f"writer-check: the {writer} writer is verified for this checkout", file=sys.stderr)
