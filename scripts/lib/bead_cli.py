"""The `nogg bead context`, `progress` and `discovery` wiring (architecture-improvement-verb-groups
TASK-AVG-007, design Decision 5). The brief and the write rules live in scripts/lib/bead_context.py
and scripts/lib/bead_writes.py; this is the wiring: the start hook, the caller proven by process
ancestry, the Bead's places and one `bd` call. scripts/nogg keeps `bead_context_cmd` and
`bead_write_cmd` as thin delegates; every function takes the host object first and reaches CFG,
the session records and the checkout helpers through it. Moved line for line."""
import json
import os
import signal
import subprocess
import sys
import time


def bead_context_cmd(h, args):
    """`nogg bead context <id>`: print the brief; exit 3 when Beads is unreachable.
    Reads `bd show`, the checkout and the state files only; it never writes."""
    if args.hook:
        if args.bead_id or args.json or args.full:
            raise RuntimeError("bead context: --hook reads the Bead from this session's record and prints the "
                               "runtime's hook output; it takes no Bead ID, --json or --full")
        return bead_context_hook(h, args)
    if not args.bead_id:
        raise RuntimeError("bead context: name a Bead ID, or use --hook claude|codex|pi inside a session")
    if not h.is_bead_id(args.bead_id):
        raise RuntimeError(f"bead context: {args.bead_id!r} is not a Bead ID")
    module = h.bead_context_module()
    brief = module.build(h.bead_context_facts(args.bead_id), full=args.full)
    names = args.section or None
    render = module.render_json if args.json else module.render_text
    print(render(brief, names, args.full))
    if brief.exit_code:
        sys.exit(brief.exit_code)

def bead_context_hook(h, args):
    """`nogg bead context --hook claude|codex|pi` (design Decision 5): the brief of this
    session's Bead, as the runtime's start-hook output. It prints nothing outside a
    supervised session or for a session without a Bead; any failure, the bounded
    time included, is one line, and the exit is zero, so the session never waits on it."""
    name = os.environ.get("NOGG_SESSION_NAME")
    if not name:
        return
    try:
        module = h.bead_context_module()
    except Exception as exc:  # the module's shapes cannot be had: the same one line, built here
        line = (f"Nogging task brief unavailable: cannot load the brief module ({type(exc).__name__}); "
                "the session goes on without it")
        print(line if args.hook == "pi" else json.dumps(
            {**({"continue": True} if args.hook == "codex" else {}),
             "hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": line}}))
        return
    bead = None
    try:
        bead = module.session_bead(h.session_records(h.orchestrator_sessions_dir()), name)
        if bead is None:
            return
        if not h.is_bead_id(bead):
            raise RuntimeError(f"the record of session {name} names {bead!r}, not a Bead ID")
        with h._evidence_budget(time.monotonic() + module.HOOK_TIMEOUT_SECONDS):
            text = module.hook_text(module.build(h.bead_context_facts(bead)), args.section)
    except h._EvidenceTimeout:
        print(module.hook_failure(args.hook, f"no brief within {module.HOOK_TIMEOUT_SECONDS} s", bead))
        return
    except Exception as exc:
        print(module.hook_failure(args.hook, str(exc) or type(exc).__name__, bead))
        return
    print(module.hook_output(args.hook, text))

# `bead progress` and `bead discovery` (agent-work-context, design Decision 3): the
# validated Beads writes. The rules live in scripts/lib/bead_writes.py; this is the
# wiring: the caller proven by process ancestry, the Bead's places, one `bd` call.
def bead_writes_module(h):
    bead_writes = h._lib_import("bead_writes")
    return bead_writes

def bead_write_places(h, bead_id, records):
    """Where a write for `bead_id` may run from: its implementation worktree, the
    checkout of each live session holding it, and the main checkout."""
    places = []
    try:
        allocation = json.loads((h.ORCHESTRATOR_HOME / h.WORKTREE_STATE.relative_to(h.ROOT)
                                 / h._bead_worktree_record(bead_id)).read_text())
        if allocation.get("bead_id") == bead_id and allocation.get("path"):
            places.append(("worktree", str(allocation["path"])))
    except (OSError, ValueError, AttributeError):
        pass
    for rec in records:
        workdir = rec.get("working_dir")
        if (rec.get("bead_id") == bead_id and rec.get("state") in h.SESSION_ACTIVE_STATES
                and isinstance(workdir, str) and workdir and ("worktree", workdir) not in places):
            places.append(("worktree", workdir))
    return places + [("main checkout", str(h.ORCHESTRATOR_HOME))]

def bead_write_raw_form(h, kind):
    """The raw `bd` form of a write, which stays valid when the command refuses."""
    return ('`bd update <id> --append-notes "progress: <text>"`' if kind == "progress"
            else '`bd update <id> [--status blocked] --add-label discovery --append-notes "<prose>"`')

def bead_write_caller(h, records, kind):
    """The session record a write is made for, or None for the operator. Process
    ancestry proves it. Inside the OpenSpec fence (`NOGG_OPENSPEC_FENCED=1`), whose
    PID namespace hides the session process, no record can be proven; only then,
    and only when the one active record the environment names lives in another
    PID namespace, is that record taken. A process that ancestry places inside
    another session is never given the named one. Taking it only narrows the
    write to that record's own Bead and role: the same process may run
    `bd update` itself, so the rules guard against mistakes, not against a
    process of the same user."""
    module = bead_writes_module(h)
    try:
        session = h.calling_session_record(records, purpose=f"nogg bead {kind}")
    except RuntimeError as exc:
        name, here = os.environ.get("NOGG_SESSION_NAME"), h.pid_namespace()
        named = [rec for rec in records if rec.get("name") == name]
        if (os.environ.get("NOGG_OPENSPEC_FENCED") == "1" and not h.ancestry_proven_records(records)
                and len(named) == 1 and named[0].get("state") in h.SESSION_ACTIVE_STATES and here
                and named[0].get("session_pid_ns") and named[0]["session_pid_ns"] != here):
            return named[0]
        raise module.Refused(f"{exc}; record the note with {bead_write_raw_form(h, kind)} instead") from None
    if session is not None and len(h.ancestry_proven_records(records)) > 1:
        raise module.Refused("this process runs inside more than one supervised session; "
                             "its own Bead is ambiguous")
    return session

# Below the Pi Beads tool's own bound (nogging-beads.ts EXEC_TIMEOUT_MS), so the
# command, not the tool, ends a slow `bd` and says whether the note was written.
BEAD_WRITE_BD_TIMEOUT = 20

def bead_write_activity(h):
    """A safe observation of Nogging's sync lock; never expose its host or PID.

    A fresh lock proves a managed sync pass is active, not that it is currently
    pushing. Missing, stale or unreadable evidence leaves the cause unknown.
    """
    if not h.CFG.get("multi_machine", False):
        return "multi-machine sync is off"
    try:
        if h.fresh_lock("sync", h.CFG.get("sync_lock_ttl_seconds", 120)) is not None:
            return "managed sync activity observed; the cause of the wait is unknown"
    except (OSError, ValueError, TypeError):
        pass
    return "sync activity not observed; the cause of the wait is unknown"

def bead_write_checkout(h, cwd):
    """The root of the Git checkout holding `cwd`, or None outside one."""
    try:
        done = subprocess.run(["git", "-C", cwd, "rev-parse", "--show-toplevel"], capture_output=True,
                              text=True, timeout=5, env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"})
    except (OSError, subprocess.TimeoutExpired):
        return None
    if done.returncode:
        return None
    return done.stdout.strip() or None

def bead_write_cmd(h, args):
    """`nogg bead progress <id> <text>` and `nogg bead discovery <id> [--blocking] <prose>`:
    exit 0 when the note is written, 2 when a rule refuses it (before `bd` runs), 1 when
    `bd` fails. Inside a supervised session only its own Bead; never through a shell."""
    module = bead_writes_module(h)
    kind, bead = args.bead_command, args.bead_id
    blocking = bool(getattr(args, "blocking", False))
    try:
        if not module.BEAD_ID_RE.fullmatch(bead):
            raise module.Refused(f"{bead!r} is not a Bead ID")
        records = [rec for _, rec in h.session_records(h.canonical_sessions_dir())]
        session = bead_write_caller(h, records, kind)
        module.check_caller(session, os.environ, bead)
        cwd = os.getcwd()
        module.check_directory(cwd, bead_write_places(h, bead, records), checkout=bead_write_checkout(h, cwd))
        note = module.note_text(kind, module.check_text(kind, args.text), blocking)
    except module.Refused as refused:
        print(f"nogg: bead {kind} refused: {refused}", file=sys.stderr)
        sys.exit(2)
    # `beads_command` is one executable (docs/configuration.md), run with an argument
    # list in the main checkout: the note is one argument whatever it holds. The shared
    # Dolt server is host-owned, so the call never starts it. A SIGTERM (the Pi tool's
    # timeout) ends `bd` too, instead of leaving it to write after the caller gave up.
    env = {**os.environ, "BEADS_DOLT_AUTO_START": "0", "GIT_OPTIONAL_LOCKS": "0", "DOLT_DISABLE_EVENT_FLUSH": "1"}
    def stop(signum, _frame):
        raise SystemExit(128 + signum)
    previous = signal.signal(signal.SIGTERM, stop)
    try:
        with h.startup_progress("bead write"):
            with h.startup_phase(f"writing Bead {kind}", observe=lambda: bead_write_activity(h)):
                done = subprocess.run([h.CFG["beads_command"], *module.bd_arguments(kind, bead, note, blocking)],
                                      cwd=h.ORCHESTRATOR_HOME, env=env, encoding="utf-8", errors="replace",
                                      capture_output=True, timeout=BEAD_WRITE_BD_TIMEOUT, stdin=subprocess.DEVNULL)
    except subprocess.TimeoutExpired:
        raise RuntimeError(f"bead {kind}: bd gave no answer within {BEAD_WRITE_BD_TIMEOUT} s and was stopped; "
                           f"the write may or may not have landed on {bead}. Inspect `bd show {bead}` once, "
                           "including its notes and status, before deciding whether another write is needed; "
                           "do not repeat a claim or write from silence") from None
    except OSError as exc:
        raise RuntimeError(f"bead {kind}: cannot run {h.CFG['beads_command']}: {exc}") from None
    finally:
        signal.signal(signal.SIGTERM, previous)
    if done.returncode:
        said = next((line.strip() for line in f"{done.stderr}\n{done.stdout}".splitlines() if line.strip()),
                    f"bd exited {done.returncode}")
        raise RuntimeError(f"bead {kind}: bd did not write the note to {bead}: {h.redact(said)}")
    what = ("progress note" if kind == "progress"
            else "blocking discovery (status blocked)" if blocking else "discovery")
    print(f"bead {kind}: {what} recorded on {bead}")
