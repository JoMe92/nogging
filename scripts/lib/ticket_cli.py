"""The board, plan and release verbs of `nogg ticket` (moved out of scripts/nogg by TASK-AIG-005,
change architecture-improvements-14 Decision 5): roadmap, queue, automation, plan, transfer,
release, create, move, order, accept, reject, rework, settings and link, and the helpers only they
use. Only `nogg ticket` loads this module, so no other command compiles it.

`nogg`'s helpers arrive through a host object, as in `worktree_cli`: the host looks every name up
in `nogg` when it is used, so the configuration, `ORCHESTRATOR_HOME` and a test's replacement are
never copied at import. What `api`, `evidence` or `roadmap` also use stays in scripts/nogg, and so
do the `answer`, `intervene` and `chat-send` verbs, which `console_ticket_command` reaches through
the host. scripts/nogg keeps `console_ticket_command` and `console_ticket_create` as thin delegates.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import subprocess
import time
from pathlib import Path


def _scrubber(h, signals):
    """Secrets of the environment and of known shapes, e-mail addresses and the home path."""
    home = str(Path.home())
    def scrub(text):
        cleaned = signals.clean_excerpt((text or "")[-4000:], h.redact, limit=4000) or ""
        return cleaned.replace(home, "~") if len(home) > 1 else cleaned
    return scrub


def console_ticket_roadmap(h, api, args, grant, via, records, now_fn):
    """`nogg ticket roadmap` behind the gate (console-flow-and-graph Decisions 4 and 6): the change,
    placement, step and version from the grant (a command-line field must equal it) or the
    operator's flags; then, under the roadmap write lock, one read of the Beads and of the open
    changes and the move decision of console_roadmap_plan. An allowed move is one Beads update of
    the plan record under the fixed actor; no Bead of a change is written and no person is stored."""
    import console_api_tickets as tickets
    import console_roadmap_plan as plans
    import console_ticket_grants as grants
    import session_signals as signals
    given = {}
    if args.change is not None:
        given["change"] = args.change
    for placement in plans.PLACEMENTS:
        if getattr(args, placement, None) is not None:
            given.update(placement=placement, step=getattr(args, placement))
    if args.plan_version is not None:
        given["version"] = args.plan_version
    fields = grants.bind_params(grant, given)
    src = h.console_ticket_sources(api, records, signals, now_fn)
    clean = lambda text: signals.scrub_secrets(h.redact(text))
    writes = h._roadmap_plan_writes(_ticket_actor(h, via))
    def write(rows):
        try:
            open_changes = tickets.open_change_names(src, rows)
        except tickets.BeadsUnavailable:
            raise grants.GateRefused("beads_unavailable", "Beads did not answer") from None
        return plans.move_change(rows, open_changes, fields, writes, now_fn(), clean)
    try:
        plans.check_move(fields)   # the fields first: nothing is read or locked for a malformed move
        return h._roadmap_plan_locked(write)
    except plans.PlanRefused as refused:
        raise grants.GateRefused(refused.code, refused.message, **refused.extra) from None


def console_ticket_queue(h, api, args, grant, via, records, now_fn):
    """`nogg ticket queue --adopt V | --move <change> --top|--before <other>|--after <other>` behind the gate
    (console-product-workspace §6): the fields from the grant (a command-line field must equal it) or the
    operator's flags, then, under the roadmap write lock, one read of the Beads, the ready list, the
    sessions and the open changes, and the decision of console_queue. An allowed write is one Beads update
    of the plan record's `nogg_queue` under the fixed actor; no ticket rank and no Bead of a change is
    written, and nothing is launched."""
    import console_api_tickets as tickets
    import console_queue as cq
    import console_roadmap_plan as plans
    import console_ticket_grants as grants
    import session_signals as signals
    given = {}
    if args.adopt is not None:
        given.update(op="adopt", roadmap_version=args.adopt)
    if args.move is not None:
        given.update(op="move", change=args.move)
    for position in cq.POSITIONS:
        value = getattr(args, position, None)
        if value:
            given["position"] = position
            if position != "top":
                given["other"] = value
    if args.queue_version is not None:
        given["version"] = args.queue_version
    fields = grants.bind_params(grant, given)
    for key in ("version", "roadmap_version"):
        if isinstance(fields.get(key), str) and fields[key].isdigit():
            fields[key] = int(fields[key])
    src = h.console_ticket_sources(api, records, signals, now_fn)
    queue_writes = h._roadmap_plan_writes(_ticket_actor(h, via), key=cq.QUEUE_KEY)
    def write(rows):
        try:
            open_changes = tickets.open_change_names(src, rows)
            graph = tickets.build_graph(rows, src.ready())
        except tickets.BeadsUnavailable:
            raise grants.GateRefused("beads_unavailable", "Beads did not answer") from None
        return cq.write_queue(tickets.queue_facts(src, rows, graph, open_changes), fields, queue_writes, now_fn())
    try:
        cq.check_fields(fields)   # the fields first: nothing is read or locked for a malformed write
        return h._roadmap_plan_locked(write)
    except plans.PlanRefused as refused:
        raise grants.GateRefused(refused.code, refused.message, **refused.extra) from None


def console_ticket_automation(h, api, args, grant, via, records, now_fn):
    """`nogg ticket automation --policy-file F | --pause | --resume | --enrol T --digest D | --withdraw T`
    behind the gate (TASK-NCW-027): the fields from the grant (a command-line field must equal it) or the
    operator's flags, then, under the roadmap write lock, one read of the Beads and the release scopes and
    the decision of console_automation. An allowed write is one Beads update of the plan record's
    `nogg_automation` under the fixed actor. It releases, starts, merges and signs nothing."""
    import console_api_tickets as tickets
    import console_automation as automation
    import console_roadmap_plan as plans
    import console_ticket_grants as grants
    import session_signals as signals
    given = {}
    if args.policy_file is not None:
        try:
            with open(args.policy_file, encoding="utf-8") as handle:
                given.update(op="policy", policy=json.loads(handle.read(16 * 1024 + 1)[:16 * 1024]))
        except (OSError, ValueError):
            raise grants.GateRefused("usage", "--policy-file names a readable JSON policy") from None
    for op in ("pause", "resume"):
        if getattr(args, f"auto_{op}", False):
            given["op"] = op
    if args.auto_reason is not None:
        given["reason"] = args.auto_reason
    for op in ("enrol", "withdraw"):
        if getattr(args, f"auto_{op}", None) is not None:
            given.update(op=op, target=getattr(args, f"auto_{op}"))
    if args.auto_digest is not None:
        given["digest"] = args.auto_digest
    if args.automation_version is not None:
        given["version"] = int(args.automation_version) if args.automation_version.isdigit() else args.automation_version
    fields = grants.bind_params(grant, given)
    src = h.console_ticket_sources(api, records, signals, now_fn)
    writes = h._roadmap_plan_writes(_ticket_actor(h, via), key=automation.AUTOMATION_KEY)
    clean = lambda text: signals.scrub_secrets(h.redact(text))
    import automation_key as keys
    src.automation_key = lambda: h.console_automation_signing(create=True)
    def committed(doc):
        keys.write_high_water(h.ORCHESTRATOR_HOME / h.AUTOMATION_STATE, doc["version"], automation.doc_digest(doc))
    def write(rows):
        graph = tickets.build_graph(rows, [])
        facts = tickets.automation_facts(src, rows, graph, None, with_usage=False)
        return automation.write_automation(facts, fields, automation.AutomationWrites(writes.create, writes.update,
                                                                                      committed), via, clean)
    try:
        automation.check_fields(fields)   # the fields first: nothing is read or locked for a malformed write
        return h._roadmap_plan_locked(write)
    except plans.PlanRefused as refused:
        raise grants.GateRefused(refused.code, refused.message, **refused.extra) from None


def console_ticket_command(h, args):
    """`nogg ticket plan|release|link|create|move|order|accept|reject|rework|settings|roadmap`: the write verbs of the Console (console-tickets
    Decisions 5 and 6). The gate runs first, before any ticket is read: the caller class
    from console_caller_facts(), and for the Console service (class `unknown`) a single-use
    grant from the Console state directory. One JSON envelope like `nogg api`; exit 0 with
    `data`, 1 with `error`."""
    os.environ.update(BEADS_DOLT_AUTO_START="0", GIT_OPTIONAL_LOCKS="0", DOLT_DISABLE_EVENT_FLUSH="1")
    api = h.console_api_modules()
    import console_ticket_grants as grants
    now_fn = lambda: dt.datetime.now(dt.timezone.utc)
    def answer(data=None, error=None):
        print(json.dumps(api.envelope(data, error=error, now=now_fn), ensure_ascii=False))
        return 0 if error is None else 1
    try:
        records = [rec for _, rec in h.session_records(h.canonical_sessions_dir())]
        session, refusal, proof_failed = h.console_caller_facts(records)
        klass = api.caller_class(None if proof_failed else session, refusal,
                                 orchestrator_name=h.orchestrator_session_name(), proof_failed=proof_failed)
        plan_commit = getattr(args, "plan_commit", None)
        ticket = getattr(args, "ticket", None)
        if args.verb == "release" and klass == "unknown" and getattr(args, "grant", None) and not plan_commit:
            # Refuse before the grant is claimed, so a call without the plan commit never uses it up.
            raise grants.GateRefused("plan_commit_required", "a release from the Console needs the plan commit its "
                                     "confirmation showed; nothing was released")
        grants_dir = (h.ORCHESTRATOR_HOME / ".nogging/state/console/grants").resolve()
        claimed = {}
        def claim():
            claimed["doc"] = grants.claim_grant(grants_dir, args.grant, action=grants.ACTIONS[args.verb],
                                                ticket=ticket, plan_commit=plan_commit, now=now_fn)
            return claimed["doc"]
        via = grants.check_gate(args.verb, klass, ticket=ticket,
                                record=session if klass == "session" else None,
                                grant_id=getattr(args, "grant", None),
                                claim=claim if args.verb in grants.GRANT_VERBS else None)
    except grants.GateRefused as refused:
        return answer(error=refused.document())
    except Exception as exc:
        # Any other failure is still one JSON envelope, never a traceback for the Console.
        import session_signals as signals
        message = signals.clean_excerpt(str(exc), h.redact, limit=300) or "the ticket gate failed"
        return answer(error={"code": "source_error", "message": message})
    try:
        if args.verb == "plan":
            data = console_ticket_plan(h, api, args.ticket, via, now_fn)
        elif args.verb == "release":
            data = h.console_ticket_release(args.ticket, plan_commit, via, now_fn, args=args, grant=claimed.get("doc"))
        elif args.verb == "create":
            data = console_ticket_create(h, args, claimed.get("doc"), via, now_fn)
        elif args.verb in ("move", "order"):
            data = console_ticket_board_verb(h, api, args, claimed.get("doc"), via, now_fn)
        elif args.verb in ("accept", "reject"):
            data = console_ticket_review(h, args, claimed.get("doc"), via, now_fn)
        elif args.verb == "rework":
            data = h.console_ticket_rework(args.ticket, via, now_fn)
        elif args.verb == "settings":
            data = h.console_ticket_settings(args, claimed.get("doc"), via, now_fn)
        elif args.verb == "roadmap":
            data = console_ticket_roadmap(h, api, args, claimed.get("doc"), via, records, now_fn)
        elif args.verb == "queue":
            data = console_ticket_queue(h, api, args, claimed.get("doc"), via, records, now_fn)
        elif args.verb == "automation":
            data = console_ticket_automation(h, api, args, claimed.get("doc"), via, records, now_fn)
        elif args.verb == "answer":
            data = h.console_ticket_answer(api, args, claimed.get("doc"), via, now_fn)
        elif args.verb == "intervene":
            data = h.console_ticket_intervene(api, args, claimed.get("doc"), now_fn)
        elif args.verb == "chat-send":
            data = h.console_ticket_chat_send(args, claimed.get("doc"), now_fn)
        elif args.verb == "transfer":
            data = console_ticket_transfer(h, api, args, claimed.get("doc"), via, now_fn)
        else:
            data = console_ticket_link(h, args.ticket, args.change, via, session)
    except grants.GateRefused as refused:
        return answer(error=refused.document())
    except Exception as exc:
        import session_signals as signals
        message = signals.clean_excerpt(str(exc), h.redact, limit=300) or f"nogg ticket {args.verb} failed"
        return answer(error={"code": "source_error", "message": message})
    return answer(data)


def _ticket_actor(h, via):
    """The fixed Beads actor of a `nogg ticket` write (console-board-actions Decision 2): the
    event history then holds no person's name. A planner's own `link` keeps the session's."""
    return {"grant": ["--actor", "nogg-console"], "operator": ["--actor", "nogg-operator"]}.get(via, [])


def _ticket_bd_write(h, ticket, *args, timeout=60, via=None):
    import console_ticket as ct
    try:
        done = h._ticket_bd("update", ticket, *args, *_ticket_actor(h, via), timeout=timeout)
    except (OSError, subprocess.TimeoutExpired):
        raise ct.Refused("beads_unavailable", "Beads did not answer") from None
    if done.returncode:
        raise ct.Refused("beads_unavailable", "Beads refused the write: "
                         + " ".join(h.redact(done.stderr or done.stdout or "").split())[-200:])


def console_ticket_plan(h, api, ticket, via, now_fn):
    """`nogg ticket plan <id>` behind the gate (console-tickets Decision 7): the facts from
    Beads, the session records and the planning lock, read only once the per-ticket plan
    lock is held (so two calls at once launch one planner); the launch and the kickoff
    through this checkout's own `scripts/nogg session launch|kickoff`, so routing, usage
    admission and the kickoff delivery are theirs."""
    import console_api_tickets as tickets
    import console_ticket as ct
    import session_signals as signals
    scrub = _scrubber(h, signals)
    call = lambda argv, timeout: _ticket_nogg_call(h, argv, timeout)
    def read_facts():
        bead = h.console_ticket_bead(ticket)
        # Read again under the lock: a planner another call started a moment ago is seen.
        current = [rec for _, rec in h.session_records(h.canonical_sessions_dir())]
        candidates = [rec for rec in current if tickets.is_planner_of(rec, ticket)
                      and rec.get("state") in ct.LIVE_STATES]
        alive = set()
        if candidates:
            # A session whose liveness is unknown counts as live: never start a second planner.
            found, unknown = h.session_liveness(candidates)
            alive = found | unknown
        console = h.CFG.get("console")
        return ct.PlanFacts(
            ticket=ticket, bead=bead, records=current,
            planning_lock=h.console_ticket_sources(api, current, signals, now_fn).planning_lock(),
            console_config=console if isinstance(console, dict) else {}, now=now_fn(), via=via,
            live=lambda rec: rec.get("state") in ct.LIVE_STATES and rec.get("name") in alive,
            change_beads=lambda change: h._ticket_bd_json("list", "--label", f"openspec:change:{change}",
                                                        "--status", "all", "--limit", "0"))
    effects = ct.PlanEffects(
        launch=lambda argv: call(argv, 200),
        kickoff=lambda name, message: call(["session", "kickoff", name, "--message", message], 80).code == 0,
        note=lambda text: _ticket_bd_write(h, ticket, "--append-notes", text, via=via),
        exclusive=lambda: ct.exclusive_file(h.planning_locks() / "tickets" / ct.plan_lock_name(ticket)))
    return ct.plan_ticket(read_facts, effects, redact=scrub)


def console_ticket_transfer(h, api, args, grant, via, now_fn):
    """`nogg ticket transfer` behind the gate (console-product-workspace TASK-NCW-020): the
    receipt, preview digest, project and target from the grant (a command-line field must equal
    it) or the operator's flags; one board read under the checkout-wide transfer lock finds or
    makes the receipt's one human ticket, then `nogg ticket plan` hands it to the planner."""
    import console_ticket as ct
    import console_ticket_board as board
    import console_ticket_grants as grants
    import planner_transfer as pt
    given = {name: getattr(args, name, None) for name in ("receipt", "digest", "project", "target", "title")}
    given = {name: value for name, value in given.items() if value is not None}
    if getattr(args, "brief_file", None):
        given["brief"] = board.read_text_file(args.brief_file, "brief", pt.BRIEF_MAX_BYTES)
    fields = grants.bind_params(grant, given)
    write = lambda argv: board.checked_write(lambda argv: h._ticket_bd(*argv), argv)
    actor = board.actor_for(via)
    def create(title, description, key):
        checked = board.CreateFields(title=title, description=description, type="feature",
                                     priority=board.DEFAULT_PRIORITY)
        with board.private_body_file(description) as body:
            return board._created_id(write(board.create_argv(checked, key, actor, body)))
    def comment(ticket, text):
        # The brief is the owner's text: it reaches Beads through a private file, never argv,
        # where `ps` and /proc/<pid>/cmdline would show it.
        with board.private_body_file(text) as body:
            write(["comments", "add", ticket, "-f", body, "--actor", actor])
    effects = pt.TransferEffects(
        board=lambda: h._ticket_bd_json("list", "--status", "all", "--limit", "0"),
        show=h.console_ticket_bead,
        create=create,
        mark=lambda ticket, doc: write(["update", ticket, "--set-metadata",
                                        f"{pt.TRANSFER_KEY}={json.dumps(doc, separators=(',', ':'))}", "--actor", actor]),
        note=lambda ticket, text: write(["update", ticket, "--append-notes", text, "--actor", actor]),
        comment=comment,
        plan=lambda ticket: console_ticket_plan(h, api, ticket, via, now_fn),
        exclusive=lambda: ct.exclusive_file(h.planning_locks() / "tickets" / "transfer.lock"))
    return pt.transfer(fields, project=pt.project_id_of(str(h.ORCHESTRATOR_HOME)), now=now_fn(), effects=effects)


def _ticket_nogg_call(h, argv, timeout):
    """One `scripts/nogg session launch|kickoff` call of this checkout, its output kept."""
    import console_ticket as ct
    try:
        done = subprocess.run([str(h.ROOT / "scripts" / "nogg"), *argv], cwd=h.ORCHESTRATOR_HOME, encoding="utf-8",
                              errors="replace", stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout,
                              stdin=subprocess.DEVNULL)
        return ct.LaunchResult(done.returncode, done.stdout or "")
    except subprocess.TimeoutExpired:
        return ct.LaunchResult(124, f"nogg {' '.join(argv[:2])} did not finish in {timeout} s")
    except OSError as exc:
        return ct.LaunchResult(127, f"nogg could not be started: {exc}")


def console_ticket_create(h, args, grant, via, now_fn):
    """`nogg ticket create` behind the gate (console-board-actions Decision 3): the fields from
    the grant (a command-line field must equal it) or from the operator's flags, the
    idempotency key from the grant or `--key`, one board read, then one `bd create` with a
    private body file and one note, under a lock so two calls with one key create once."""
    import console_ticket as ct
    import console_ticket_board as board
    import console_ticket_grants as grants
    import secrets
    fields = grants.bind_params(grant, board.command_line_fields(args))
    key = board.resolve_key(grant, fields, getattr(args, "key", None),
                            lambda: f"operator-{secrets.token_hex(12)}")
    write = lambda argv: board.checked_write(lambda args: h._ticket_bd(*args), argv)
    with ct.exclusive_file(h.planning_locks() / "tickets" / "create.lock") as held:
        if not held:
            raise ct.Refused("busy", "another create is running; try again in a moment")
        return board.create_ticket(fields, key=key, via=via, now=now_fn(),
                                   read=lambda argv: h._ticket_bd_json(*argv), write=write)


def console_ticket_board_verb(h, api, args, grant, via, now_fn):
    """`nogg ticket move|order <id>` behind the gate (console-board-actions Decision 4): the
    fields from the grant (a command-line field must equal it) or the operator's flags, one
    board read for the ticket, its column and its derived stage, then the writes, under one
    board lock so two moves never decide from the same read."""
    import console_ticket as ct
    import console_ticket_board as board
    import console_ticket_grants as grants
    given = board.move_command_fields(args) if args.verb == "move" else board.order_command_fields(args)
    fields = grants.bind_params(grant, given)
    write = lambda argv: board.checked_write(lambda argv: h._ticket_bd(*argv), argv)
    # Two presses on different cards come close together: wait up to 10 s for the other act.
    for _attempt in range(50):
        result = _console_ticket_board_locked(h, api, args, fields, via, now_fn, write)
        if result is not None:
            return result
        time.sleep(0.2)
    raise ct.Refused("busy", "another move or order is running; try again in a moment")


def _console_ticket_board_locked(h, api, args, fields, via, now_fn, write):
    """One try of a move or order under the board lock; None when another holds it."""
    import console_ticket as ct
    import console_ticket_board as board
    with ct.exclusive_file(h.planning_locks() / "tickets" / "board.lock") as held:
        if not held:
            return None
        if args.verb == "order":
            rows = h._ticket_bd_json("list", "--status", "all", "--limit", "0")
            bead = next((row for row in rows if row.get("id") == args.ticket), None)
            return board.order_ticket(args.ticket, fields, bead=bead, rows=rows, via=via, write=write)
        # A move changes the status that `ticket plan` and `ticket release` decide from: it holds
        # the ticket's plan lock and the release lock too, so the three never act on one read.
        with ct.exclusive_file(h.planning_locks() / "tickets" / ct.plan_lock_name(args.ticket)) as planning, \
                ct.exclusive_file(h.planning_locks() / "tickets" / "release.lock") as releasing:
            if not planning or not releasing:
                raise ct.Refused("busy", "the ticket is being handed to a planner or released; try again in a moment")
            return _console_ticket_move(h, api, args, fields, via, now_fn, write)


def _console_ticket_move(h, api, args, fields, via, now_fn, write):
    """A move under the board, plan and release locks: one board read for the ticket and its stage."""
    import console_api_tickets as tickets
    import console_ticket_board as board
    import dataclasses
    import session_signals as signals
    rows = h._ticket_bd_json("list", "--status", "all", "--limit", "0")
    bead = next((row for row in rows if row.get("id") == args.ticket), None)
    stage = None
    if bead is not None:
        records = [rec for _, rec in h.session_records(h.canonical_sessions_dir())]
        src = dataclasses.replace(h.console_ticket_sources(api, records, signals, now_fn), beads=lambda: rows)
        stage = tickets.stage_of(src, args.ticket)
    return board.move_ticket(args.ticket, fields, bead=bead, stage=stage, via=via, now=now_fn(), write=write)


def console_ticket_review(h, args, grant, via, now_fn):
    """`nogg ticket accept|reject <id>` behind the gate (console-board-actions Decision 5): the
    ticket's stage from one Beads read, as `nogg api` derives it, then a note, the review round
    and, for an accept, closing the ticket alone. The note of a reject comes from the grant (a
    `--note-file` must equal it) or from the operator's `--note-file`; it reaches `bd` only through
    a private file. The verb commits nothing and reads or writes nothing under docs/acceptance/:
    a verdict is not the signed acceptance."""
    import console_ticket as ct
    import console_ticket_grants as grants
    import console_ticket_review as review
    ticket = args.ticket
    effects = review.bd_effects(ticket, _ticket_actor(h, via), lambda command: h._ticket_bd(*command))
    records = [rec for _, rec in h.session_records(h.canonical_sessions_dir())]
    session_hash = grant.get("session_hash") if isinstance(grant, dict) else None
    note = key = None
    return_path = "later"
    if args.verb == "reject":
        if grant is not None:
            # With a grant the note and key are the grant's; a flag also given must equal them.
            # With a grant the note and key are the grant's: a --note-file is refused unread, and
            # a --key also given must equal the grant's.
            if getattr(args, "note_file", None) is not None:
                raise grants.GateRefused("bad_grant", "a granted reject takes its note from the grant")
            fields = grants.bind_params(grant, {name: value for name, value in
                                                (("key", getattr(args, "key", None)),
                                                 ("return_path", getattr(args, "return_path", None))) if value is not None})
        else:
            fields = {"note": review.read_note_file(args.note_file) if getattr(args, "note_file", None) else None,
                      "key": getattr(args, "key", None), "return_path": getattr(args, "return_path", "later")}
        note, key, return_path = fields.get("note"), fields.get("key"), fields.get("return_path", "later")
    def facts():
        return review.ReviewFacts(ticket=ticket, beads=h._ticket_bd_json("list", "--status", "all", "--limit", "0"),
                                  records=records, via=via, now=now_fn(), session_hash=session_hash, key=key)
    # One verdict per ticket at a time: the read, the check and the write-back of the rounds
    # happen under this lock, so a terminal and the Console pressing at once lose no round.
    with ct.exclusive_file(h.planning_locks() / "tickets" / f"review-{ticket}.lock") as held:
        if not held:
            raise ct.Refused("busy", f"another verdict on {ticket} is being recorded; try again in a moment")
        if args.verb == "accept":
            return review.accept_ticket(facts(), effects)
        return review.reject_ticket(facts(), note, effects, return_path)


def console_ticket_link(h, ticket, change, via, session):
    """`nogg ticket link <id> --change <name>` behind the gate: the change directory is looked
    for in the canonical checkout, and in the planner's own worktree (a planner links after
    committing and before `plan-end`) or the operator's checkout."""
    import console_ticket as ct
    places = [h.ORCHESTRATOR_HOME]
    if via == "planner" and isinstance(session, dict) and isinstance(session.get("working_dir"), str):
        places.append(Path(session["working_dir"]))
    elif via == "operator":
        places.append(Path.cwd())
    def exists(name):
        return any((Path(place) / "openspec" / "changes" / name).is_dir() for place in places)
    def labels(remove, add):
        _ticket_bd_write(h, ticket, *[arg for label in remove for arg in ("--remove-label", label)], "--add-label", add,
                         via=via)
    facts = ct.LinkFacts(ticket=ticket, change=change, bead=h.console_ticket_bead(ticket), via=via,
                         session=session.get("name") if isinstance(session, dict) else None,
                         change_exists=exists)
    return ct.link_ticket(facts, ct.LinkEffects(labels=labels,
                                                note=lambda text: _ticket_bd_write(h, ticket, "--append-notes", text, via=via)))

