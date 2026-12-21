"""The board, plan and release verbs of `nogg ticket` (moved out of scripts/nogg by TASK-AIG-005,
change architecture-improvements-14 Decision 5): roadmap, queue, automation, plan, transfer,
release, create, move, order, accept, reject, rework, settings and link, and the helpers only they
use. Only `nogg ticket` loads this module, so no other command compiles it.

`nogg`'s helpers arrive through a host object, as in `worktree_cli`: the host looks every name up
in `nogg` when it is used, so the configuration, `ORCHESTRATOR_HOME` and a test's replacement are
never copied at import. What `api`, `evidence` or `roadmap` also use stays in scripts/nogg, and so
do the `answer` and `intervene` verbs, and `chat-send` lives in console_send_cli; all three `console_ticket_command` reaches through
the host. scripts/nogg keeps `console_ticket_command` and `console_ticket_create` as thin delegates.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import subprocess
import time
from pathlib import Path


def live_lead_names(h, ct, records, needed=True):
    """The names of the Leads a release, rework or settings request counts as live: one rule for
    the three. Fail closed: tmux lists nothing when its query fails, so a Lead counts as dead only
    when its backend proves it gone. Unknown liveness holds its Bead and its room."""
    leads = [rec for rec in records if rec.get("role") == "lead" and rec.get("state") in ct.LIVE_STATES]
    if not leads or not needed:
        return set()
    found, unknown = h.session_liveness(leads)
    return {rec.get("name") for rec in ct.live_leads(leads, found, unknown, h.loop_session_gone)}


def lead_is_live(ct, live_names):
    """The `live` fact of release, rework and settings: a live state and a name the rule kept."""
    return lambda rec: rec.get("state") in ct.LIVE_STATES and rec.get("name") in live_names


def lead_start_effects(h, ct):
    """The launch and kickoff effects that start a Lead for release, rework and settings: through
    this checkout's own `scripts/nogg session launch|kickoff`, so routing, usage admission and
    the kickoff delivery are theirs."""
    return {
        "launch": lambda argv: _ticket_nogg_call(h, argv, ct.LAUNCH_TIMEOUT),
        "kickoff": lambda name, message: _ticket_nogg_call(h, ["session", "kickoff", name, "--message", message],
                                                           ct.KICKOFF_TIMEOUT).code == 0,
    }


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
            data = console_ticket_release(h, args.ticket, plan_commit, via, now_fn, args=args, grant=claimed.get("doc"))
        elif args.verb == "create":
            data = console_ticket_create(h, args, claimed.get("doc"), via, now_fn)
        elif args.verb in ("move", "order"):
            data = console_ticket_board_verb(h, api, args, claimed.get("doc"), via, now_fn)
        elif args.verb in ("accept", "reject"):
            data = console_ticket_review(h, args, claimed.get("doc"), via, now_fn)
        elif args.verb == "rework":
            data = console_ticket_rework(h, args.ticket, via, now_fn)
        elif args.verb == "settings":
            data = console_ticket_settings(h, args, claimed.get("doc"), via, now_fn)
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
        elif args.verb == "orchestrator-model":
            data = console_ticket_orchestrator_model(h, claimed.get("doc"))
        elif args.verb == "session-start":
            data = console_ticket_session_start(h, claimed.get("doc"), now_fn)
        elif args.verb == "session-stop":
            data = console_ticket_session_stop(h, api, claimed.get("doc"), now_fn)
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


def console_ticket_orchestrator_model(h, grant):
    """`nogg ticket orchestrator-model --grant <id>` (console-chat-images-and-model-switch
    Decision 2): the PO's confirmed model choice for the orchestrator, from the Console grant
    only. The choice is recorded and applied as `nogg orchestrator model --set` does, with
    `via: console`; a refusal changes nothing. What the restart prints goes to standard error,
    so the envelope stays the only standard output."""
    import contextlib
    import sys
    import console_ticket_grants as grants
    if not isinstance(grant, dict):
        raise grants.GateRefused("not_allowed", "the orchestrator model is switched from the Console with a grant; "
                                 "at the terminal run `nogg orchestrator model --set <choice>`")
    params = grant.get("params") or {}
    if params.get("confirmed") is not True:
        raise grants.GateRefused("not_confirmed", "a model switch needs the owner's confirmation; nothing was changed")
    try:
        with contextlib.redirect_stdout(sys.stderr):
            return h.orchestrator_model_set(params.get("choice"), via="console")
    except RuntimeError as exc:
        import session_signals as signals
        raise grants.GateRefused("model_refused", signals.clean_excerpt(str(exc), h.redact, limit=400)
                                 or "the model switch was refused; nothing was changed") from None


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


# TASK-CIM-005: the launch keeps room for the first message (in-process kickoff, bounded by the startup
# and delivery timeouts) within the Console's 300 s write call.
SESSION_START_LAUNCH_TIMEOUT = 120


def _console_state(h):
    return h.ORCHESTRATOR_HOME / ".nogging" / "state" / "console"


def _started_receipts(h):
    import console_receipts as store
    import console_session_start as ss
    directory = store.private_dir(_console_state(h) / ss.RECEIPTS_DIR)
    return directory, ss.read_receipts(directory, store.read)


def _planning_ready(h, agent, tier):
    """Whether the routing file lists this runtime for the planning role (and, where its entry names
    tiers, this tier), and the runtime's capability answer derives. Fails closed: no routing file, an
    unlisted runtime or any error is not ready, so a hand-posted runtime never launches off-list."""
    import agent_routing
    try:
        entries = h.launch_routing_lists().get("planning") or []
        pinned = agent_routing.pin_entry(entries, agent)
        if pinned is None:
            return False
        tiers = pinned[1].get("tiers")
        if isinstance(tiers, list) and tier not in tiers:
            return False
        h.capability_answer(agent, None)
    except Exception:
        return False
    return True


def _deliver_first_message(h, name, text):
    """The text as the session's first message, through the kickoff's readiness wait and the serialized
    `session send` delivery a chat-send uses, in this process: never on a command line."""
    import contextlib
    import io
    with contextlib.redirect_stdout(io.StringIO()):
        return h.session_kickoff(name, text) in ("delivered", "noop")


def console_ticket_session_start(h, grant, now_fn, stdin=None):
    """`nogg ticket session-start --grant <id>` (TASK-CIM-005, design Decision 3): one Planner session
    the Product Owner started from the Console. Every field but the text comes from the grant; the text
    arrives only on standard input. Under the checkout-wide start lock the receipts are read, the cap is
    checked, the session is launched through this checkout's `nogg session launch` and the text is
    delivered as its first message."""
    import secrets
    import sys
    import console_chat_send as cs
    import console_receipts as store
    import console_session_start as ss
    import console_ticket as ct
    import console_ticket_grants as grants
    import session_signals as signals
    if grant is None:
        raise grants.GateRefused("not_allowed", "a Console session start needs a Console grant; the operator "
                                 "uses `nogg session launch --role planning`")
    try:
        params = grants.bind_params(grant, {})
        if "text" in params:
            raise ss.Refused("bad_grant", "a Console grant never holds the text; nothing was started")
        text = cs.read_text(stdin if stdin is not None else getattr(sys.stdin, "buffer", None))
        fields = ss.check_start_fields(params, text)
        with ct.exclusive_file(h.planning_locks() / "console" / "session-start.lock") as held:
            if not held:
                raise ss.Refused("busy", "another session start is running; nothing was started")
            directory, receipts = _started_receipts(h)
            issue = ss.receipt_issue(fields["key"])
            prior = store.read(directory, issue)
            if prior is not None:
                return ss.repeat_result(prior, fields, owner=grant.get("session_hash"))
            records = {rec.get("name"): rec for _, rec in h.session_records(h.canonical_sessions_dir())
                       if isinstance(rec, dict)}
            named = [records[doc["session"]] for doc in receipts
                     if isinstance(doc.get("session"), str) and doc["session"] in records
                     and records[doc["session"]].get("state") in ss.LIVE_STATES]
            alive, unknown = h.session_liveness(named) if named else (set(), set())
            # Unknown liveness counts as live: the cap is never overrun on a failed backend query.
            live = lambda name: (name in records and records[name].get("state") in ss.LIVE_STATES
                                 and (name in alive or name in unknown))
            # An interrupted or uncertain start whose planning id names a live record counts too.
            by_planning = {rec.get("planning_id"): name for name, rec in records.items()
                           if rec.get("role") == "planning" and isinstance(rec.get("planning_id"), str)}
            unconfirmed = [records[by_planning[doc["planning_id"]]] for doc in receipts
                           if doc.get("state") in ("pending", "uncertain") and doc.get("planning_id") in by_planning]
            if unconfirmed:
                more_alive, more_unknown = h.session_liveness(unconfirmed)
                alive, unknown = alive | more_alive, unknown | more_unknown
            console = h.CFG.get("console")
            facts = ss.StartFacts(receipts=receipts, live=live, session_of=by_planning.get,
                                  ready=lambda agent, tier: _planning_ready(h, agent, tier),
                                  console_config=console if isinstance(console, dict) else {}, now=now_fn())
            def launch(argv):
                result = _ticket_nogg_call(h, argv, SESSION_START_LAUNCH_TIMEOUT)
                return ss.LaunchResult(result.code, result.output)
            effects = ss.StartEffects(
                launch=launch,
                deliver=lambda name, message: _deliver_first_message(h, name, message),
                write=lambda doc: store.write(directory, issue, doc),
                remove=lambda: store.remove(directory, issue),
                token=lambda: secrets.token_hex(4))
            return ss.start_session(fields, facts, effects, redact=_scrubber(h, signals), owner=grant.get("session_hash"))
    except store.StoreError as exc:
        raise grants.GateRefused("source_error", str(exc)) from None
    except cs.Refused as refused:
        raise grants.GateRefused(refused.code, refused.message) from None
    except ss.Refused as refused:
        raise grants.GateRefused(refused.code, refused.message, **refused.extra) from None


def _stop_planning_lock(h):
    """The canonical planning lock for a stop, failing closed: only a missing lock file is free; an
    unreadable or malformed one counts as held by an unknown session, which the stop refuses."""
    try:
        path = Path(h.canonical_repository_state(h.ROOT)["locks_dir"]) / "planning.lock"
        record = json.loads(path.read_text())
    except FileNotFoundError:
        return {"held": False, "session": None}
    except Exception:
        return {"held": True, "session": None}
    if not isinstance(record, dict):
        return {"held": True, "session": None}
    try:
        live = h.planning_lock_live(record)
    except Exception:
        live = True
    holder = record.get("session_name")
    return {"held": bool(live), "session": holder if isinstance(holder, str) and holder else None}


def console_ticket_session_stop(h, api, grant, now_fn):
    """`nogg ticket session-stop --grant <id>` (TASK-CIM-005): stop one session the Console started, bound
    to the launch the Product Owner saw; refused for a session without a start receipt and for the holder
    of the canonical planning lock. `nogg session stop` keeps the worktree."""
    import contextlib
    import io
    import console_receipts as store
    import console_session_start as ss
    import console_ticket_grants as grants
    import session_signals as signals
    if grant is None:
        raise grants.GateRefused("not_allowed", "a Console stop needs a Console grant; the operator uses "
                                 "`nogg session stop`")
    try:
        fields = ss.check_stop_fields(grants.bind_params(grant, {}))
        name = fields["session"]
        _, receipts = _started_receipts(h)
        receipt = ss.receipt_of_session(receipts, name)
        records = [rec for _, rec in h.session_records(h.canonical_sessions_dir())]
        record = next((rec for rec in records if isinstance(rec, dict) and rec.get("name") == name), None)
        ss.check_stop(fields, receipt, record, _stop_planning_lock(h))
        import console_intervention as intervention
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                # Bound to the checked launch: a relaunch in between refuses before any effect.
                h.session_stop(name, "stopped from the Console by the Product Owner",
                               expected_instance=intervention.instance_of(record))
        except h.SessionStopRefusedBeforeEffect:
            raise ss.Refused("stale", "the session changed before the stop; nothing was stopped") from None
        except Exception:
            raise ss.Refused("stop_failed", "the stop did not finish; check the session list") from None
        return {"session": name, "result": "stopped", "worktree": "kept"}
    except store.StoreError as exc:
        raise grants.GateRefused("source_error", str(exc)) from None
    except ss.Refused as refused:
        raise grants.GateRefused(refused.code, refused.message, **refused.extra) from None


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


def console_ticket_mapped_tasks(h, change):
    """The task ids of `openspec/changes/<change>/tasks.md` on local `develop`."""
    import console_api_tickets as tickets
    if not isinstance(change, str) or not tickets.CHANGE_NAME.fullmatch(change):
        return set()
    try:
        done = subprocess.run(["git", "-C", str(h.ORCHESTRATOR_HOME), "show",
                               f"develop:openspec/changes/{change}/tasks.md"],
                              env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"}, encoding="utf-8", errors="replace",
                              capture_output=True, timeout=30, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        return set()
    return {task["id"] for task in tickets.parse_tasks(done.stdout)} if done.returncode == 0 else set()


def console_ticket_worker_base(h, change, plan_commit):
    """The plan commit and task file as seen by Leads allocated from origin/develop."""
    import planner_integration as integration
    return integration.release_evidence(h.ORCHESTRATOR_HOME, change, plan_commit)


def console_ticket_release_scope(h, args, grant, via):
    """The reviewed scope of a release (console-product-workspace TASK-NCW-022): from the
    Console's grant, which must hold it, or from the operator's `--tasks` (with `--access` and
    `--max-leads` defaulting to the current settings). None keeps the operator's manual release."""
    import console_ticket as ct
    import console_ticket_grants as grants
    import release_scope as rs
    given = {name: getattr(args, name, None) for name in ("tasks", "access", "max_leads")}
    given = {name: value for name, value in given.items() if value is not None}
    if isinstance(given.get("tasks"), str):
        try:
            given["tasks"] = rs.parse_tasks(given["tasks"])
        except rs.ScopeError as error:
            raise ct.Refused(error.code, error.message) from None
    fields = grants.bind_params(grant, given)
    if via == "grant":
        # The grant check compares the grant's plan commit with --plan-commit, so a grant without
        # one and a call without the flag would match: a reviewed scope must name its plan.
        if not getattr(args, "plan_commit", None):
            raise ct.Refused("plan_commit_required", "a release from the Console needs the plan commit its confirmation "
                             "showed; nothing was released")
        if set(fields) != {"tasks", "access", "max_leads"}:
            raise ct.Refused("scope_required", "a release from the Console needs the reviewed scope its confirmation "
                             "showed: the tasks, the Lead access profile and the Lead cap; nothing was released")
        return fields
    if "tasks" not in fields:
        if fields:
            raise ct.Refused("scope_invalid", "--access and --max-leads confirm a scope: name its tasks with --tasks")
        return None
    console = h.CFG.get("console") if isinstance(h.CFG.get("console"), dict) else {}
    fields.setdefault("access", ct.access_of(console, "lead_access"))
    fields.setdefault("max_leads", ct.max_leads_of(console))
    return fields


def console_ticket_release(h, ticket, plan_commit, via, now_fn, args=None, grant=None):
    """`nogg ticket release <id> [--plan-commit <sha>] [--tasks <ids>]` behind the gate
    (console-tickets Decision 8): the link, the change on local `develop`, its Beads and the
    ready list, read once the checkout-wide release lock is held; every Lead through this
    checkout's own `scripts/nogg session launch|kickoff`, so routing, usage admission and the
    kickoff delivery are theirs. A Console release carries its reviewed scope (TASK-NCW-022)."""
    import console_ticket as ct
    scope = console_ticket_release_scope(h, args, grant, via)
    import session_signals as signals
    import time as _time
    started = _time.monotonic()
    scrub = _scrubber(h, signals)
    def read_facts():
        bead = h.console_ticket_bead(ticket)
        all_beads = h._ticket_bd_json("list", "--status", "all", "--limit", "0")
        current = [rec for _, rec in h.session_records(h.canonical_sessions_dir())]
        live_names = live_lead_names(h, ct, current)
        console = h.CFG.get("console")
        return ct.ReleaseFacts(
            ticket=ticket, bead=bead, plan_commit=h.console_ticket_plan_commit,
            worker_base=lambda change, commit: console_ticket_worker_base(h, change, commit),
            mapped_tasks=lambda change: console_ticket_mapped_tasks(h, change),
            change_beads=lambda change: [item for item in all_beads if ct.change_of(item) == change],
            all_beads=lambda: all_beads,
            ready={row.get("id") for row in h._ticket_bd_json("ready", "--limit", "0")},
            records=current, console_config=console if isinstance(console, dict) else {}, now=now_fn(),
            via=via, confirmed=plan_commit, scope=scope,
            live=lead_is_live(ct, live_names))
    effects = ct.ReleaseEffects(
        **lead_start_effects(h, ct),
        note=lambda text: _ticket_bd_write(h, ticket, "--append-notes", text, timeout=ct.NOTE_TIMEOUT, via=via),
        record=lambda doc: _ticket_bd_write(h, ticket, "--set-metadata",
                                            f"{ct.RELEASE_KEY}={json.dumps(doc, separators=(',', ':'))}", via=via),
        default_kickoff=h._compose_kickoff_message,
        exclusive=lambda: ct.exclusive_file(h.planning_locks() / "tickets" / "release.lock"),
        elapsed=lambda: _time.monotonic() - started)
    return ct.release_ticket(read_facts, effects, redact=scrub)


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


def console_ticket_rework(h, ticket, via, now_fn):
    """`nogg ticket rework <id>` behind the gate (console-board-actions Decision 6): under the
    checkout-wide release lock, one Beads read and the session records; then at most one rework
    Bead for the latest rejection round (its description, with the Product Owner's note, only
    through a private file) and one Lead on it within `console.max_leads`, through this
    checkout's own `scripts/nogg session launch|kickoff`, as a release starts its Leads."""
    import console_ticket as ct
    import console_ticket_review as review
    import session_signals as signals
    scrub = _scrubber(h, signals)
    actor = _ticket_actor(h, via)
    run = lambda command: h._ticket_bd(*command)
    def read_facts():
        current = [rec for _, rec in h.session_records(h.canonical_sessions_dir())]
        live_names = live_lead_names(h, ct, current)
        console = h.CFG.get("console")
        return review.ReworkFacts(
            ticket=ticket, beads=h._ticket_bd_json("list", "--status", "all", "--limit", "0"), records=current,
            via=via, now=now_fn(), console_config=console if isinstance(console, dict) else {},
            live=lead_is_live(ct, live_names))
    verdicts = review.bd_effects(ticket, actor, run)
    effects = review.ReworkEffects(
        create=review.bd_rework_create(actor, run),
        record=verdicts.record,
        **lead_start_effects(h, ct),
        note=lambda text: _ticket_bd_write(h, ticket, "--append-notes", text, timeout=ct.NOTE_TIMEOUT, via=via),
        default_kickoff=h._compose_kickoff_message,
        exclusive=lambda: ct.exclusive_files(h.planning_locks() / "tickets" / "release.lock",
                                             h.planning_locks() / "tickets" / ct.plan_lock_name(ticket),
                                             h.planning_locks() / "tickets" / f"review-{ticket}.lock"))
    return review.rework_ticket(read_facts, effects, redact=scrub)


def console_ticket_settings(h, args, grant, via, now_fn):
    """`nogg ticket settings` behind the gate (console-settings-and-polish Decision 3): the fields
    from the grant (a command-line field must equal it) or the operator's flags, checked against
    the `tier_overrides` rules; then, under the settings lock (and, for a Lead, the checkout-wide
    release lock), one Beads read of the settings Beads and at most one settings Bead (its
    description only through a private file) and one Lead on it within `console.max_leads`,
    through this checkout's own `scripts/nogg session launch|kickoff`. Nothing here writes
    `.nogging/config.json`, the model table, Git or docs/acceptance/."""
    import console_ticket as ct
    import console_ticket_settings as cs
    import secrets
    fields = cs.bind(grant, args, lambda: f"operator-{secrets.token_hex(12)}")
    try:
        request = cs.check_request(fields, h.MODEL_SELECTION_TIERS, h.MODEL_SELECTION_EFFORTS)
    except cs.Refused as refused:
        # A `bad_setting` names the field and the rule, never the rejected value; the message also
        # passes the shared scrub, so the Console's error body never echoes a rejected input.
        import session_signals as signals
        refused.message = (signals.clean_excerpt(refused.message, h.redact, limit=300)
                           or "the request breaks a settings rule")
        raise
    actor = _ticket_actor(h, via)
    run = lambda command: h._ticket_bd(*command)
    def read_facts():
        current = [rec for _, rec in h.session_records(h.canonical_sessions_dir())]
        live_names = live_lead_names(h, ct, current, request.start_lead)
        console = h.CFG.get("console")
        return cs.SettingsFacts(
            overrides=h.CFG.get("tier_overrides", {}),
            beads=h._ticket_bd_json("list", "--label", cs.SETTINGS_LABEL, "--status", "all", "--limit", "0"),
            records=current, via=via, now=now_fn(), console_config=console if isinstance(console, dict) else {},
            live=lead_is_live(ct, live_names))
    def exclusive(start_lead):
        locks = [h.planning_locks() / "tickets" / "settings.lock"]
        if start_lead:
            locks.append(h.planning_locks() / "tickets" / "release.lock")
        return ct.exclusive_files(*locks)
    effects = cs.SettingsEffects(
        create=cs.bd_create(actor, run),
        note=lambda bead, text: _ticket_bd_write(h, bead, "--append-notes", text, timeout=ct.NOTE_TIMEOUT, via=via),
        **lead_start_effects(h, ct),
        exclusive=exclusive)
    return cs.request_settings(request, read_facts, effects)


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

