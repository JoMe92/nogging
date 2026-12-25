"""Read-only interrupted-run diagnostics for scripts/nogg."""
import datetime as dt
import json
import os
import shlex
import subprocess
import sys


def adoption_lines(host):
    """Adopted worktrees, and a NOTE with the adopt command for each linked worktree without a
    record (t3-foundation Decision 2). Informational: neither raises attention. A copy of
    `nogg` without scripts/lib/worktree_adopt.py lists nothing."""
    try:
        if host.worktree_module_cli() is None:
            return []
        module = host._lib_import("worktree_adopt")
    except ImportError:
        return []
    try:
        return module.adoption_lines(host.WORKTREE_HOST)
    except (OSError, RuntimeError, ValueError) as exc:
        return [f"unrecorded worktrees could not be listed: {exc}"]


def recover_base_branch(host):
    """The branch a run's LIMBO / commits-since-fork scan is measured against.
    `recover_base_branch` config key wins; otherwise the first protected branch
    (`sync_protected_branches[0]`, i.e. `main`), never a hardcoded `develop`."""
    key = host.CFG.get("recover_base_branch")
    if key:
        return key
    protected = host.CFG.get("sync_protected_branches") or []
    return protected[0] if protected else "main"


def commit_tokens_with_subject(host, rev_range=None):
    """`[<id>]` token -> (newest sha, its subject, commit count) over non-merge
    commits, optionally restricted to a `<base>..HEAD` range. Empty when this is
    not a git repo or the range will not resolve."""
    args = ["git", "log", "--no-merges", "--format=%H%x1f%s"]
    if rev_range:
        args.append(rev_range)
    res = host.run(*args, check=False)
    if res.returncode:
        return {}
    out = {}
    for line in res.stdout.splitlines():
        h, _, subject = line.partition("\x1f")
        for token in dict.fromkeys(host.LIMBO_TOKEN_RE.findall(subject)):
            sha, first_subject, count = out.get(token, (h, subject, 0))
            out[token] = (sha, first_subject, count + 1)
    return out


def materialize_journals(host):
    """Every leftover `.nogging/state/materialize-<change>.json` journal
    (written by `materialize()`, deleted on clean completion) as
    `{change: parsed-json}`. A crash between `bd create` calls leaves one; its
    `tasks_planned` minus `tasks_created` is exactly what still needs a Bead, and
    `epic_planned` without `epic_created` says the change epic is still to create."""
    out = {}
    if not host.STATE.is_dir():
        return out
    for p in sorted(host.STATE.glob("materialize-*.json")):
        m = host.MATERIALIZE_JOURNAL_RE.match(p.name)
        if not m:
            continue
        try:
            out[m.group(1)] = json.loads(p.read_text())
        except (ValueError, OSError):
            out[m.group(1)] = {}
    return out


def materialized_change_state(host, names):
    """`(dirty tasks.md paths, changes in the history)` for the live changes `names`,
    with one `git status` and one `git log` for all of them together, not two per
    change (architecture-improvements-5 Decision 3). A path is dirty as `git status
    --porcelain -- <path>` shows it (untracked included); a change is in the history
    when any commit touched its directory."""
    if not names:
        return set(), set()
    rels = [f"openspec/changes/{name}" for name in names]
    status = host.run("git", "status", "--porcelain", "-z", "--untracked-files=all", "--",
                 *(f"{rel}/tasks.md" for rel in rels), check=False).stdout.split("\0")
    dirty, i = set(), 0
    while i < len(status):
        entry = status[i]
        i += 1
        if len(entry) < 4:
            continue
        dirty.add(entry[3:])
        if entry[0] in "RC" or entry[1] in "RC":
            if i < len(status):
                dirty.add(status[i])     # a rename's source path follows its entry
            i += 1
    # A change whose directory `HEAD` holds was committed: one `ls-tree` answers
    # for all of them, and only the rest walk the history (architecture-improvements-8).
    listed = host.run("git", "-c", "core.quotePath=false", "ls-tree", "-d", "--name-only", "HEAD",
                 "openspec/changes/", check=False)
    in_head = {line.rsplit("/", 1)[-1] for line in listed.stdout.splitlines()} if listed.returncode == 0 else set()
    logged = set(names) & in_head
    wanted = set(names) - logged
    if not wanted:
        return dirty, logged
    rels = [f"openspec/changes/{name}" for name in sorted(wanted)]
    # Newest first: the walk stops as soon as every change is found.
    with subprocess.Popen(["git", "-c", "core.quotePath=false", "log", "--format=", "--name-only", "--no-renames", "--full-history", "--cc",
                           "--", *rels], cwd=host.ROOT, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          text=True, errors="replace") as walk:
        for path in walk.stdout:
            parts = path.rstrip("\n").split("/")
            if len(parts) > 3 and parts[:2] == ["openspec", "changes"]:
                logged.add(parts[2])
                if wanted <= logged:
                    walk.kill()
                    break
        walk.stdout.close()
    return dirty, logged


def launch_scope(host):
    """What this supervised Lead may work, as prose, or None for any other caller:
    its launch Bead, or the change a kickoff authorized."""
    name = os.environ.get("NOGG_SESSION_NAME")
    if not name or not host._lib_import("session_signals").is_session_name(name):
        return None  # unset or malformed: never joined into a path
    try:
        rec = json.loads((host.session_store(name) / f"{name}.json").read_text())
    except (OSError, ValueError):
        return None
    if not isinstance(rec, dict) or not rec.get("bead_id") or (rec.get("role") or "lead") != "lead":
        return None
    change = rec.get("authorized_change")
    return f"change {change}" if change else f"Bead {rec['bead_id']}"


def recover(host):
    """The interrupted-run diagnostic. Prints every non-empty section and exits
    non-zero when any committed-but-open Bead, stale lock, orphan Bead,
    materialized-but-uncommitted change, or crashed session record is present.
    A Lead launched for a Bead is told to stay on it: `bd ready` is not its next
    step, and what it sees about other work is for the operator."""
    with host.startup_progress("recover"), host.call_reads():
        sections, attention = host.recover_scan()
    scope = launch_scope(host)
    for title, lines in sections:
        print(f"== {title} ==")
        for ln in lines:
            print(f"  {ln}")
        print()
    if attention:
        print(f"recover: {len(attention)} item(s) need attention: {', '.join(attention)}")
        if scope:
            print(f"recover: this session works only {scope}: report anything else above "
                  "to the operator instead of resolving it")
        sys.exit(1)
    print(f"recover: nothing in flight — this session works only {scope}" if scope
          else "recover: nothing in flight — clear to select work with bd ready")


def planning_owner_line(host, info, fresh):
    """The planning lock's owner kind, id and checkout, and the release command that applies to
    this caller (t3-foundation Decision 1); shared by `recover` and `doctor`."""
    guard = host._OPENSPEC_GUARD
    held = guard.lock_owner(info)
    kind, ident = held or ("none", "-")
    checkout = info.get("checkout") or info.get("working_dir") or "unknown"
    try:
        here = host.canonical_repository_state(host.ROOT)["checkout_root"]
    except RuntimeError:
        here = None
    return (f"planning.lock owner: {kind} {ident}, checkout {checkout}; "
            f"release: {guard.release_command(info, fresh, checkout=here)}")


def recover_scan(host):
    """Run the interrupted-run checks (handoff §5.1) and return
    `(sections, attention)` — `sections` a list of `(title, [lines])` with the
    empty ones dropped, `attention` the human-readable reasons a resume needs a
    decision. Strictly read-only: mutates no Bead and writes no file. Shared by
    `recover` (full report + exit code) and `doctor` (summary line)."""
    import socket
    attention = []          # human-readable reasons for a non-zero exit
    sections = []
    def section(title, body_lines):
        if body_lines:
            sections.append((title, list(body_lines)))

    hostname = socket.gethostname()
    now_dt = dt.datetime.now(dt.timezone.utc)

    # --- Locks ------------------------------------------------------------
    lock_lines = []
    lock_phase = host.startup_phase("inspecting locks"); lock_phase.__enter__()
    for name, ttl in (("planning", host.CFG.get("planning_lock_ttl_seconds", 7200)),
                      ("sync", host.CFG.get("sync_lock_ttl_seconds", 120)),
                      ("orchestrator", host.orchestrator_lock_ttl())):
        lock_dir = {"planning": host.planning_locks(), "orchestrator": host.ORCHESTRATOR_LOCKS}.get(name, host.LOCKS)
        path = lock_dir / f"{name}.lock"
        if not path.exists():
            continue
        try:
            info = json.loads(path.read_text())
            then = dt.datetime.fromisoformat(info["created_at"])
        except (ValueError, OSError, KeyError):
            lock_lines.append(f"{name}.lock: present but unreadable")
            attention.append(f"{name}.lock unreadable")
            continue
        if name == "orchestrator":
            cl = host.classify_orchestrator_lock(info, path=path, ttl=ttl, now_dt=now_dt)
            age_str = f"{cl.age}s" if cl.age is not None else "unknown"
            lock_lines.append(f"orchestrator.lock: {cl.display_state}, age {age_str} / ttl {ttl}s, {cl.liveness}")
            if cl.stale:
                attention.append("stale orchestrator.lock")
            continue
        age = int((now_dt - then).total_seconds())
        fresh = age < ttl
        pid, lhost = info.get("pid"), info.get("host")
        if lhost != hostname:
            liveness = f"pid {pid} on {lhost} (not this host)"
        elif isinstance(pid, int) and (host.planning_lock_live(info) if name == "planning" else host.pid_alive(pid)):
            liveness = f"pid {pid} alive"
        else:
            liveness = f"pid {pid} dead"
        state = "held (fresh)" if fresh else "STALE"
        owner = f", owner session {info['session_name']} scope {info.get('planning_id')} worktree {info.get('working_dir')}" if info.get("session_name") else ""
        lock_lines.append(f"{name}.lock: {state}, age {age}s / ttl {ttl}s, {liveness}{owner}")
        if name == "planning":
            lock_lines.append(planning_owner_line(host, info, fresh))
            if fresh and host._OPENSPEC_GUARD.lock_owner(info) is None:
                attention.append("planning.lock names no owner (run plan-end, then plan-begin)")
        if name == "planning" and info.get("session_name") and not host.planning_lock_live(info):
            owner_name = info["session_name"]
            has_record = any(rec.get("name") == owner_name for _, rec in host.session_records())
            release = f"nogg session stop {owner_name}" if has_record else "plan-end --force from a surviving checkout"
            attention.append(f"interrupted planning owner {owner_name}; verify preserved worktree then {release}")
        if not fresh:
            attention.append(f"stale {name}.lock")
    section("Locks", lock_lines)
    local_lock_note = host.orchestrator_local_lock_note()
    if local_lock_note:
        section("Notes", [f"NOTE {local_lock_note}"])
    lock_phase.__exit__(None, None, None)

    with host.startup_phase("reading Beads from the tracker"):
        issues = host.beads()
    by_id = {str(host.issue_id(i)): i for i in issues}

    # --- LIMBO: committed but not closed --------------------------------
    limbo_phase = host.startup_phase("scanning Git history and Bead owners"); limbo_phase.__enter__()
    base_name = host.recover_base_branch()
    base_ref = host.resolve_ref(base_name)
    rng = f"{base_ref}..HEAD" if base_ref else None
    limbo_lines = []
    owners = host.bead_owners()
    if base_ref is None:
        limbo_lines.append(f"(base {base_name!r} does not resolve — scanning full HEAD history)")
    for token, (sha, subject, count) in sorted(host.commit_tokens_with_subject(rng).items()):
        iss = by_id.get(token)
        if iss is None:
            continue
        status = iss.get("status") or "unknown"
        if status != "closed":
            note, quiet = owners.get(token, (None, False))
            limbo_lines.append(f'LIMBO: {token} committed in {sha[:12]} "{subject}"'
                               f'{host.token_commit_count_suffix(count)} but status={status}'
                               + (f" ({note})" if note else ""))
            if not quiet:
                attention.append(f"LIMBO {token}")
    section("Committed but not closed", limbo_lines)
    limbo_phase.__exit__(None, None, None)

    # --- in_progress Beads --------------------------------------------
    head_tokens = host.branch_commit_tokens()
    stale_secs = int(host.CFG.get("claim_stale_seconds", 14400))
    ip_lines = []
    for iss in issues:
        if iss.get("status") != "in_progress":
            continue
        bid = str(host.issue_id(iss) or "")
        _, task = host.mapping(iss)
        updated = iss.get("updated_at")
        try:
            age_s = int((now_dt - host.parse_iso(updated)).total_seconds())
        except (ValueError, TypeError, AttributeError):
            age_s = None
        note, quiet = owners.get(bid, (None, False))
        if note:
            cls = note
            if not quiet:
                attention.append(f"session-owned {bid}")
        elif bid in head_tokens:
            # A commit carries its token but the Bead is not closed — the same
            # committed-but-open case as LIMBO, so it needs a decision: the
            # committed work may be the whole Bead or only its first steps.
            cls = "resumable"
            attention.append(f"resumable {bid}")
        elif age_s is not None and age_s >= stale_secs:
            # Claimed long ago (`claim_stale_seconds`) with no commit — reported
            # for a human's attention but not an exit-code trigger on its own.
            cls = "stale"
        else:
            cls = "active"
        age_str = host.humanize_age(updated) if updated else "age unknown"
        ip_lines.append(f"{bid} [{cls}] task={task or '-'} "
                        f"assignee={iss.get('assignee') or '-'} updated {age_str} ago")
    section("Claimed (in_progress) Beads", ip_lines)

    # --- Materialized but uncommitted --------------------------------
    mu_lines = []
    journals = host.materialize_journals()
    live_change_names = {c.name for c in host.changes(host.ROOT)}
    mapped_by_change = {}
    for iss in issues:
        ch, _ = host.mapping(iss)
        if ch:
            mapped_by_change.setdefault(ch, []).append(str(host.issue_id(iss)))
    live_mapped = [change.name for change in host.changes(host.ROOT) if mapped_by_change.get(change.name)]
    dirty_files, logged = host.materialized_change_state(live_mapped)
    for name in live_mapped:
        mapped = mapped_by_change[name]
        rel = f"openspec/changes/{name}"
        dirty = f"{rel}/tasks.md" in dirty_files
        in_log = name in logged
        if dirty or not in_log:
            why = "tasks.md has uncommitted changes" if dirty else "change dir absent from git log"
            mu_lines.append(f"{name}: {why} but has {len(mapped)} mapped Bead(s)")
            attention.append(f"materialized-but-uncommitted {name}")
    for change, journal in journals.items():
        planned = list(journal.get("tasks_planned") or [])
        created = set(journal.get("tasks_created") or [])
        missing = [t for t in planned if t not in created]
        # The change epic (beads-owned-status Decision 6) comes before its tasks.
        epic_missing = bool(journal.get("epic_planned")) and not journal.get("epic_created")
        note = f"journal materialize-{change}.json present"
        if missing or epic_missing:
            needs = ", ".join((["the epic"] if epic_missing else [])
                              + ([f"a Bead: {', '.join(missing)}"] if missing else []))
            note += (f" — still needs {needs}; resume safely with "
                     f"'./scripts/nogg materialize {shlex.quote(change)}'")
        elif planned:
            note += (" — every planned task has a Bead (journal not cleaned up); rerun "
                     f"'./scripts/nogg materialize {shlex.quote(change)}' to verify and clear it")
        mu_lines.append(note)
        attention.append(f"materialize journal for {change}")
    section("Materialized but uncommitted", mu_lines)

    # --- Orphan Beads ------------------------------------------------
    orphan_lines = []
    try:
        with host.startup_phase("checking the Beads and OpenSpec mapping"):
            _, _, problems, _ = host.validate(fallback_ref=host.resolve_ref("develop"))
    except Exception as exc:
        problems = [f"validate() failed: {exc}"]
    for p in problems:
        if "maps missing task" in p or "change label disagrees" in p or "incomplete OpenSpec labels" in p:
            orphan_lines.append(p)
            attention.append("orphan Bead")
    section("Orphan Beads", orphan_lines)

    # --- Durable worktree records -------------------------------------
    with host.startup_phase("checking worktree records"):
        worktree_lines, worktree_attention = host.recorded_worktree_lines()
        attention.extend(worktree_attention)
        integrity_lines, integrity_attention = host.worktree_integrity_diagnostics()
        worktree_lines.extend(adoption_lines(host))
    worktree_lines.extend(integrity_lines)
    attention.extend(integrity_attention)
    section("Worktrees", worktree_lines)

    # --- Crashed sessions -----------------------------------------
    crashed_lines = []
    sdir = host.ROOT / host.scfg("session_state_dir", ".nogging/state/sessions")
    if sdir.is_dir():
        with host.startup_phase("checking sessions"):
            live = host.tmux_sessions()
        for _, rec in host.session_records():
            if rec.get("state") in host.SESSION_ACTIVE_STATES and rec.get("name") not in live:
                crashed_lines.append(f"{rec.get('name')} (bead {rec.get('bead_id')}, "
                                     f"role {rec.get('role')}): record {rec.get('state')} "
                                     f"but tmux session gone")
                attention.append("crashed session")
    section("Crashed sessions", crashed_lines)

    # --- Working tree / mid-operation -----------------------------
    wt_lines = []
    porcelain = host.run("git", "status", "--porcelain", check=False).stdout.strip().splitlines()
    if porcelain:
        wt_lines.append(f"{len(porcelain)} path(s) with uncommitted changes")
    gd = host.git_dir()
    if gd is not None:
        for marker, reason in host.MIDOP_MARKERS:
            if (gd / marker).exists():
                wt_lines.append(f"{reason} — finish or abort it before resuming")
    section("Working tree", wt_lines)

    # --- Last sync ----------------------------------------------
    ls_lines = []
    last = host.read_last_success()
    if last.get("at"):
        ls_lines.append(f"last successful sync {host.humanize_age(last['at'])} ago"
                        + (f" on {last['branch']}" if last.get("branch") else ""))
    if host.FAILURE_RECORD.exists():
        try:
            frec = json.loads(host.FAILURE_RECORD.read_text())
        except (ValueError, OSError):
            frec = {}
        if frec:
            ls_lines.append(f"active sync failure ({frec.get('classification')}): "
                            f"attempt {frec.get('attempts')}/{frec.get('max_attempts')}")
    if host.SKIP_RECORD.exists():
        try:
            srec = json.loads(host.SKIP_RECORD.read_text())
        except (ValueError, OSError):
            srec = {}
        if srec.get("reason"):
            ls_lines.append(f"last tick skipped: {srec['reason']} ({host.humanize_age(srec.get('at'))})")
    section("Last sync", ls_lines)

    # --- Orchestrator: the runtime, trust, authority and resume evidence ----
    orch_lines = []
    try:
        if host.orchestrator_state_path().exists() or host.orchestrator_live_session():
            orch_lines.append(host.orchestrator_status_module().summary(
                host.orchestrator_status_document(live_detail=False)))
    except Exception as exc:
        orch_lines.append(f"orchestrator diagnostics could not run: {exc}")
    section("Orchestrator", orch_lines)

    return sections, attention
