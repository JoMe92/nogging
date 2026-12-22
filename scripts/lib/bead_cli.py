"""The `nogg bead context`, `progress`, `discovery` and `checks` wiring (architecture-improvement-verb-groups
TASK-AVG-007 and TASK-AVG-008, design Decision 5). The brief and the write rules live in scripts/lib/bead_context.py
and scripts/lib/bead_writes.py; this is the wiring: the start hook, the caller proven by process
ancestry, the Bead's places and one `bd` call. scripts/nogg keeps `bead_context_cmd` and
`bead_write_cmd`, and the `bead_checks_*` names `bead context`, `bead handoff` and the Console
ticket page reach, as thin delegates; every function takes the host object first and reaches CFG,
the session records and the checkout helpers through it. Moved line for line."""
import datetime as dt
import hashlib
import json
import os
import re
import signal
import subprocess
import sys
import time
from pathlib import Path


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

DELEGATE_RULES = """## Rules
Claim this Bead yourself. Use isolation:\"worktree\" and `nogg worktree adopt --bead`.
Never write openspec/. Commit with the Bead token in each subject. Run staged tests,
record an evidence note, and run task-done. Follow the repository's rules.
The parent runs `./scripts/nogg bead return <id> --file <path>` from the main checkout
or the Bead's worktree, not from a planning worktree.

## Return format
Return prose with these four headings:
Commits: the commit SHAs only, nothing else on this line
Tests: stage and result
Open points: discoveries recorded, or none
PR: number, or none: branch <name> committed, not pushed"""


def bead_delegate_cmd(h, args):
    bead = args.bead_id
    if not h.is_bead_id(bead):
        raise RuntimeError(f"bead delegate: {bead!r} is not a Bead ID")
    module = h.bead_context_module()
    facts = h.bead_context_facts(bead)
    if facts.issue is None:
        raise RuntimeError(f"bead delegate: Beads unreachable ({facts.bd_error}); nothing written")
    if str(facts.issue.get("status", "")).lower() == "closed":
        raise RuntimeError("bead delegate: Bead is closed; nothing written")
    located = module.locate_task(facts)
    if isinstance(located, str):
        raise RuntimeError(f"bead delegate: {located}; nothing written")
    brief = module.build(facts)
    cap = module.CAP_BYTES - len(("\n\n" + DELEGATE_RULES + "\n").encode("utf-8"))
    print(module.render_text(brief, ["task", "requirements"], cap=cap) + "\n\n" + DELEGATE_RULES)


RETURN_HEADINGS = ("Commits", "Tests", "Open points", "PR")
RETURN_HEADING_RE = re.compile(r"^(Commits|Tests|Open points|PR):\s*(.*)$")
SHA_RE = re.compile(r"(?<![A-Za-z0-9])[0-9a-fA-F]{7,64}(?![A-Za-z0-9])")


def validate_return(text, bead, git):
    """Validate the four prose sections and each commit; return the original text."""
    import bead_writes
    if not text.strip() or len(text.encode("utf-8")) > bead_writes.MAX_BYTES:
        raise bead_writes.Refused("return is empty or over 4 KiB")
    if bead_writes.hidden_character(text):
        raise bead_writes.Refused("return contains an invisible or control character")
    if bead_writes.serialized_reason(text) and not any(RETURN_HEADING_RE.match(line) for line in text.splitlines()):
        raise bead_writes.Refused("return is JSON or key/value text")
    sections, current = {}, None
    for line in text.splitlines():
        match = RETURN_HEADING_RE.match(line)
        if match:
            current = match.group(1)
            if current in sections:
                raise bead_writes.Refused(f"duplicate {current}: heading")
            sections[current] = [match.group(2)]
        elif current:
            sections[current].append(line)
        elif line.strip():
            raise bead_writes.Refused("text before the first return heading")
    for heading in RETURN_HEADINGS:
        if heading not in sections or not "\n".join(sections[heading]).strip():
            raise bead_writes.Refused(f"missing or empty {heading}: heading")
    for heading, lines in sections.items():
        body = "\n".join(lines).strip()
        if bead_writes.serialized_reason(body):
            raise bead_writes.Refused(f"{heading}: body is JSON or key/value text")
    commits = "\n".join(sections["Commits"])
    shas = SHA_RE.findall(commits)
    if not shas:
        raise bead_writes.Refused("Commits: must name at least one SHA")
    remainder = SHA_RE.sub("", commits)
    if re.sub(r"[\s,;*\-]", "", remainder):
        raise bead_writes.Refused("Commits: list only commit SHAs")
    for sha in shas:
        subject = git(sha)
        if subject is None:
            raise bead_writes.Refused(f"commit {sha} does not exist")
        if f"[{bead}]" not in subject:
            raise bead_writes.Refused(f"commit {sha} subject lacks [{bead}]")
    return text.strip()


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
        if kind == "return":
            try:
                text = sys.stdin.read() if args.file == "-" else Path(args.file).read_text(encoding="utf-8")
            except (OSError, UnicodeError) as exc:
                raise module.Refused(f"cannot read return file: {exc}") from None
            def subject(sha):
                return bead_checks_git(h, os.getcwd(), "show", "-s", "--format=%s", f"{sha}^{{commit}}")
            note = "return:\n" + validate_return(text, bead, subject)
        else:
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
                done = subprocess.run([h.CFG["beads_command"], *module.bd_arguments("progress" if kind == "return" else kind, bead, note, blocking)],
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
    what = ("return note" if kind == "return" else "progress note" if kind == "progress"
            else "blocking discovery (status blocked)" if blocking else "discovery")
    print(f"bead {kind}: {what} recorded on {bead}")


# `bead checks` (agent-work-context, design Decision 7): what the run records prove on the
# Bead's current worktree state, the hand-off and the human decision, apart. The derivation lives
# in scripts/lib/bead_checks.py; this is the wiring. It reads Git, the state files and Beads only.
BEAD_CHECKS_EMPTY = hashlib.sha256(b"").hexdigest()
def bead_checks_module(h):
    h.testing_modules()
    import bead_checks
    return bead_checks

def bead_checks_git(h, checkout, *args):
    """The stdout of a read-only Git call in `checkout`, or None."""
    try:
        done = subprocess.run(["git", "-C", str(checkout), *args], capture_output=True, text=True, timeout=10,
                              stdin=subprocess.DEVNULL, env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"})
    except (OSError, subprocess.TimeoutExpired):
        return None
    return done.stdout if done.returncode == 0 else None

def bead_checks_holders(h, bead_id, sessions):
    """The Lead session records of the Bead, newest first."""
    return sorted((rec for _path, rec in sessions if rec.get("bead_id") == bead_id
                   and (rec.get("role") or "lead") == "lead"), key=lambda rec: rec.get("started_at") or "", reverse=True)

def bead_checks_place(h, bead_id, holders):
    """(checkout or None, branch or None, source): its implementation worktree while that exists,
    else the newest Lead session's own checkout, else only the branch its allocation named."""
    branch = None
    try:
        allocation = json.loads((h.ORCHESTRATOR_HOME / h.WORKTREE_STATE.relative_to(h.ROOT)
                                 / h._bead_worktree_record(bead_id)).read_text())
        if allocation.get("bead_id") == bead_id:
            branch = allocation.get("branch") if isinstance(allocation.get("branch"), str) else None
            if Path(allocation["path"]).is_dir():
                return allocation["path"], branch, "the Bead's implementation worktree"
    except (OSError, ValueError, KeyError, TypeError):
        pass
    for rec in holders:
        workdir = rec.get("working_dir")
        if workdir and Path(workdir).is_dir() and Path(workdir).resolve() != h.ORCHESTRATOR_HOME.resolve():
            return workdir, None, f"the checkout of session {rec.get('name')}"
    return None, branch, "no worktree of the Bead exists"

def bead_checks_state(h, bead_id, holders, bound):
    """(checkout, branch, state, source) of the Bead's work now. A Bead whose worktree is gone is
    read at its branch's commit, a clean tree; with no branch either the state is unknown."""
    state_module = h.testing_state_module()
    checkout, branch, source = bead_checks_place(h, bead_id, holders)
    if checkout:
        branch = (bead_checks_git(h, checkout, "branch", "--show-current") or "").strip() or branch
        return checkout, branch, state_module.fingerprint(checkout, bound), source
    for ref in ([branch, f"origin/{branch}"] if branch else []):
        head = (bead_checks_git(h, h.ORCHESTRATOR_HOME, "rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}") or "").strip()
        if head:
            state = {"head": head, "diff": BEAD_CHECKS_EMPTY, "untracked": BEAD_CHECKS_EMPTY, "paths": {}}
            return h.ORCHESTRATOR_HOME, branch, state, f"branch {ref} (its worktree is gone)"
    return None, branch, state_module.UNKNOWN, source

def bead_checks_handoff(h, module, checkout, branch, state, holders, source, pr):
    head = state.get("head") if isinstance(state, dict) else None
    committed = (state["diff"] == BEAD_CHECKS_EMPTY and state["untracked"] == BEAD_CHECKS_EMPTY) if head else None
    pushed = None
    if head and branch and checkout:
        remote = (bead_checks_git(h, checkout, "rev-parse", "--verify", "--quiet", f"refs/remotes/origin/{branch}") or "").strip()
        pushed = bool(remote) and bead_checks_git(h, checkout, "merge-base", "--is-ancestor", head, remote) is not None
    restricted = bool(holders) and holders[0].get("profile") == "restricted"
    return module.Handoff(branch=branch, head=head, committed=committed, pushed=pushed, pr=pr,
                          restricted=restricted, source=source)

def bead_checks_task(h, issue, root):
    """(change, the task block's text) of the Bead's `openspec:` labels, or (change, None)."""
    if not isinstance(issue, dict):
        return None, None
    classified = h.classify_mapping(issue)
    if classified.kind != "mapped":
        return None, None
    context = h.bead_context_module()
    folder = context.change_dir(Path(root), classified.change)
    found = context.task_block(context.read(folder / "tasks.md") or "", classified.task) if folder else None
    return classified.change, "\n".join(found[1]) if found else None

def bead_checks_acceptance(h, change):
    """(the newest acceptance report of `change` in the canonical checkout, signed or not)."""
    import console_api_attention as attention
    import console_api_release as release
    reports = sorted(path for path in (h.ORCHESTRATOR_HOME / "docs/acceptance").glob(f"*-{change}.md")
                     if (named := attention.ACCEPTANCE_NAME.match(path.name)) and named.group(2) == change) if change else []
    if not reports:
        return None, None
    try:
        text = reports[-1].read_text(encoding="utf-8", errors="replace")[:1 << 20]
    except OSError:
        return str(reports[-1].relative_to(h.ORCHESTRATOR_HOME)), None
    return str(reports[-1].relative_to(h.ORCHESTRATOR_HOME)), release.report_state(text) == "signed"

def bead_checks_ticket(h, change):
    """(ticket id, verdict, at) of the human ticket that links `change`, newest verdict; Nones
    when none links it or Beads does not answer."""
    import console_api_tickets as tickets
    try:
        rows = h._ticket_bd_json("list", "--label", f"{tickets.LINK_PREFIX}{change}", "--status", "all", "--limit", "0")
    except Exception:
        return None, None, None
    linked = sorted((row for row in rows if tickets.kind_of(row) == "ticket" and tickets.link_of(row) == change),
                    key=lambda row: str(row.get("created_at") or ""))
    if not linked:
        return None, None, None
    latest = tickets.latest_review(linked[-1]) or {}
    return str(h.issue_id(linked[-1])), latest.get("verdict"), latest.get("at")

def bead_checks_tokens(h, bead_id):
    """({total, output}, None) from the token store, or (None, why not)."""
    try:
        rep, store = h.usage_report_module(), h.collect_store()
        if not (store.database / ".dolt").exists():
            return None, "no token store on this host"
        meta, facts = rep.load_facts(store, timeout=h.usage_query_timeout())
        start, end = rep.WHOLE_HISTORY
        filters = {key: None for key in rep.FILTERS}
        rows = rep.report(facts, meta, start, end, "bead", {**filters, "bead": bead_id},
                          dt.datetime.now(dt.timezone.utc))["beads"]
    except Exception as exc:   # a busy, absent or broken store is a diagnostic, never an error
        return None, f"the token store did not answer ({exc.__class__.__name__})"
    rows = [row for row in rows if row.get("bead") == bead_id and row.get("events")]
    if not rows:
        return None, "no usage recorded for this Bead"
    return {"total": sum(row["work"]["tokens"]["total_tokens"] for row in rows),
            "output": sum(row["work"]["tokens"]["output_tokens"] for row in rows)}, None

def bead_checks_view(h, bead_id, issue, runs, sessions, *, pr=None, decision=None, tokens=(None, "not read"),
                     deadline=None):
    """The check view of one Bead from facts already read; every Git call bounded, by `deadline`
    (a time.monotonic() value) too when one is given. Past it the state is not read at all."""
    module, state_module = bead_checks_module(h), h.testing_state_module()
    holders = bead_checks_holders(h, bead_id, sessions)
    left = lambda limit: limit if deadline is None else max(0.0, min(limit, deadline - time.monotonic()))
    if left(state_module.STATE_BOUND_SECONDS) > 0:
        checkout, branch, current, source = bead_checks_state(h, bead_id, holders, left(state_module.STATE_BOUND_SECONDS))
    else:
        checkout, branch, current, source = None, None, state_module.UNKNOWN, "not read within this answer's time budget"
    change, task_text = bead_checks_task(h, issue, h.ROOT)
    def differ(then, now):
        bound = left(5.0)
        return state_module.changed_paths(checkout or h.ROOT, then, now, bound) if bound > 0 else None
    return module.build(module.Facts(
        bead_id, runs=runs, current=current, current_source=source, checkout=checkout, differ=differ,
        task_text=task_text,
        issue=issue, tokens=tokens[0], tokens_note=tokens[1],
        handoff=bead_checks_handoff(h, module, checkout, branch, current, holders, source, pr),
        decision=decision or module.Decision(change=change)))

def bead_checks_pr(h, bead_id, issue, holders):
    """The Bead's pull request (scripts/lib/pull_request.py): its number from the newest Lead's
    `done` signal or the notes, its state and CI from one cached `gh pr view`. None when none is named."""
    import pull_request
    signal = None
    if holders:
        try:
            signals = h.signals_module()
            signal = signals.current_signal(signals.read_events(h.session_events_path(holders[0]["name"])))
        except Exception:
            signal = None
    number = pull_request.pr_number(signal, (issue or {}).get("notes"))
    if not number:
        return None
    host = pull_request.pr_host(os.environ.get("GH_HOST"))
    now_fn = lambda: dt.datetime.now(dt.timezone.utc)
    gh = lambda pr, timeout: pull_request.gh_pr_view(h.ORCHESTRATOR_HOME, pr, timeout, h.tool_on_path)
    return pull_request.fetch_pr(number, gh, pull_request.cache_for(h.ORCHESTRATOR_HOME, now_fn, host),
                                 pull_request.GH_BUDGET, host)

def bead_checks_cmd(h, args):
    """`nogg bead checks <id> [--json]`: read-only; exit 3 when Beads is unreachable."""
    if not h.is_bead_id(args.bead_id):
        raise RuntimeError(f"bead checks: {args.bead_id!r} is not a Bead ID")
    module = bead_checks_module(h)
    issue, bd_error = h.bead_context_show(args.bead_id)
    sessions = [(str(path), rec) for path, rec in h.session_records(h.orchestrator_sessions_dir())]
    try:
        runs = h.testing_modules()[1].read_records(h.TEST_STATE)
    except (OSError, ValueError):
        runs = []
    change, _task = bead_checks_task(h, issue, h.ROOT)
    ticket, verdict, verdict_at = bead_checks_ticket(h, change) if change else (None, None, None)
    report, signed = bead_checks_acceptance(h, change)
    decision = module.Decision(change=change, ticket=ticket, verdict=verdict, verdict_at=verdict_at,
                               report=report, signed=signed)
    view = bead_checks_view(h, args.bead_id, issue, runs, sessions, decision=decision,
                            pr=bead_checks_pr(h, args.bead_id, issue, bead_checks_holders(h, args.bead_id, sessions)),
                            tokens=bead_checks_tokens(h, args.bead_id))
    if bd_error:
        view["beads_unreachable"] = bd_error
    else:
        view["late_commits"] = bead_checks_late_commits(h, args.bead_id, issue, view["handoff"].get("branch"))
    if args.json:
        print(json.dumps(view, indent=2, sort_keys=True))
    else:
        print(("Beads unreachable: " + bd_error + "\n\n" if bd_error else "") + module.render_text(view))
    if bd_error:
        sys.exit(3)


def bead_handoff_module(h):
    import bead_handoff
    return bead_handoff

def bead_checks_late_commits(h, bead_id, issue, holder_branch):
    """The late-commit block of `nogg bead checks` (agent-work-context Decision 9): each commit
    carrying the Bead's token made after the newest hand-off on a branch other than the holder's.
    Read from the canonical checkout's refs, so every worktree's branch counts. Only this command
    reads it; the ticket API's check view has no such block."""
    module = bead_handoff_module(h)
    since = module.newest_handoff_at((issue or {}).get("notes"))
    if since is None:
        return {"flagged": [], "reason": "no hand-off recorded, so no commit can be late"}
    if not holder_branch:
        return {"flagged": [], "reason": "the holder's branch is not known, so late commits are not checked"}
    log = bead_checks_git(h, h.ORCHESTRATOR_HOME, *module.late_commit_args(bead_id, since, holder_branch))
    if log is None:
        return {"flagged": [], "reason": "Git did not answer, so late commits are not checked"}
    flagged = [module.late_commit_text(commit, since) for commit in module.late_commits(log, holder_branch, since)]
    if not flagged:
        return {"flagged": [], "reason": f"no commit carrying [{bead_id}] outside {holder_branch} since the newest "
                                         f"hand-off at {since.isoformat()}"}
    return {"flagged": flagged, "reason": f"{len(flagged)} late commit(s) from an earlier holder since the newest "
                                          f"hand-off at {since.isoformat()}"}

def bead_handoff_holds(h, rec, bead_id, issue):
    """Whether Lead record `rec` holds `bead_id`: launched for it, or a whole-change kickoff of its
    change (the same rule as the one-writer refusal of `session launch`)."""
    if (rec.get("role") or "lead") != "lead":
        return False
    change = h.mapping(issue)[0] if isinstance(issue, dict) else None
    return rec.get("bead_id") == bead_id or bool(change and rec.get("authorized_change") == change)

def bead_handoff_cmd(h, args):
    """`nogg bead handoff <id> [--next "<text>"]` (agent-work-context Decision 9): append a prose
    `handoff:` note to the Bead, so another runtime continues from the brief. Only the session that
    holds the Bead, proven by process ancestry, or the operator outside any session writes it; the
    note goes to `bd update --append-notes` as one argument, never through a shell."""
    bead_id = args.bead_id
    if not h.is_bead_id(bead_id):
        raise RuntimeError(f"bead handoff: {bead_id!r} is not a Bead ID")
    module = bead_handoff_module(h)
    try:
        module.next_text(args.next)
    except module.Refused as refused:
        raise RuntimeError(f"bead handoff: {refused}; nothing written") from None
    stored = h.session_records(h.orchestrator_sessions_dir())
    try:
        caller = h.calling_session_record([rec for _, rec in stored], purpose="a hand-off")
    except RuntimeError as exc:
        raise RuntimeError(f"bead handoff: {exc}") from None
    issue, bd_error = h.bead_context_show(bead_id)
    if bd_error:
        raise RuntimeError(f"bead handoff: Beads unreachable ({bd_error}); nothing written")
    sessions = [(str(path), rec) for path, rec in stored]
    holders = bead_checks_holders(h, bead_id, sessions)
    if caller is not None:
        if not bead_handoff_holds(h, caller, bead_id, issue):
            raise RuntimeError(f"bead handoff: session {caller.get('name')} does not hold Bead {bead_id}; only "
                               "its holding Lead or the operator writes its hand-off; nothing written")
        holder, by = caller, f"session {caller.get('name')}"
    else:
        holder, by = (holders[0] if holders else None), "the operator"
    try:
        runs = h.testing_modules()[1].read_records(h.TEST_STATE)
    except (OSError, ValueError):
        runs = []
    view = bead_checks_view(h, bead_id, issue, runs, sessions, pr=bead_checks_pr(h, bead_id, issue, holders),
                            tokens=(None, "not read for a hand-off"))
    at = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
    note = module.compose(bead_id=bead_id, at=at, by=by, holder=holder, view=view, runs=runs,
                          claimed_at=issue.get("started_at"), notes=issue.get("notes") or "",
                          next_step=args.next)
    done = h.run(h.CFG["beads_command"], "update", bead_id, "--append-notes", note, check=False,
               timeout=h.BEAD_CONTEXT_BD_TIMEOUT)
    if done.returncode:
        first = next((line.strip() for line in f"{done.stderr}\n{done.stdout}".splitlines() if line.strip()), "")
        raise RuntimeError(f"bead handoff: bd did not take the note ({first or f'exit {done.returncode}'})")
    print(note)
