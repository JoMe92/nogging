"""Console evidence and roadmap write commands, with launcher services supplied by the host."""
import datetime as dt
import json
import os
import re
import subprocess
import time


def console_evidence_add(host, args):
    """`nogg evidence add --bead <b> [--summary-file <f>] [--screenshot <f>]... [--criterion-ref <id> --tested-revision <sha> --criterion-result <passed|failed>]` (console-tickets
    Decision 9): the operator, or the Lead whose own record ancestry proves holds that Bead. The
    gate runs before any file is read; one JSON envelope like `nogg api`."""
    os.environ.update(BEADS_DOLT_AUTO_START="0", GIT_OPTIONAL_LOCKS="0", DOLT_DISABLE_EVENT_FLUSH="1")
    api = host.console_api_modules()
    import console_ticket_evidence as evidence
    import session_signals as signals
    now_fn = lambda: dt.datetime.now(dt.timezone.utc)
    def answer(data=None, error=None):
        print(json.dumps(api.envelope(data, error=error, now=now_fn), ensure_ascii=False))
        return 0 if error is None else 1
    def note(text):
        done = host._ticket_bd("update", args.bead, "--append-notes", text)
        if done.returncode:
            raise RuntimeError("bd refused the note")
    try:
        records = [rec for _, rec in host.session_records(host.canonical_sessions_dir())]
        session, refusal, proof_failed = host.console_caller_facts(records)
        klass = api.caller_class(None if proof_failed else session, refusal,
                                 orchestrator_name=host.orchestrator_session_name(), proof_failed=proof_failed)
        def known(bead):
            import console_ticket as ct
            try:
                return host.console_ticket_bead(bead) is not None
            except ct.Refused:
                return None   # Beads did not answer: store anyway, the note will say it failed
        data = evidence.add_evidence(caller_class=klass, record=session if klass == "session" else None,
                                     bead=args.bead, summary=args.summary_file, screenshots=args.screenshot,
                                     root=host.console_evidence_root(), now=now_fn, note=note, known=known,
                                     criteria=([{"id": args.criterion_ref, "tested_revision": args.tested_revision,
                                                 "result": args.criterion_result,
                                                 "source": "summary" if args.summary_file else "screenshot"}]
                                               if any((args.criterion_ref, args.tested_revision, args.criterion_result)) else []))
    except evidence.Refused as refused:
        return answer(error=refused.document())
    except Exception as exc:
        message = signals.clean_excerpt(str(exc), host.redact, limit=300) or "nogg evidence add failed"
        return answer(error={"code": "source_error", "message": message})
    return answer(data)


def console_roadmap_command(host, args):
    """`nogg roadmap conflict add <a> <b> --reason <text> | remove <a> <b> | list` (console-flow-and-graph
    Decision 5): the conflicts of the one plan record. `add` and `remove` are for the operator and
    planning sessions (a Lead, a specialist, the Orchestration Agent and the Console get `not_allowed`);
    `list` only reads. The plan record is created on the first write; every write runs under the roadmap
    lock, from a fresh read. One JSON envelope like `nogg api`; exit 0 with `data`, 1 with `error`."""
    os.environ.update(BEADS_DOLT_AUTO_START="0", GIT_OPTIONAL_LOCKS="0", DOLT_DISABLE_EVENT_FLUSH="1")
    api = host.console_api_modules()
    import console_roadmap_plan as plans
    import console_ticket as ct
    import session_signals as signals
    now_fn = lambda: dt.datetime.now(dt.timezone.utc)
    def answer(data=None, error=None):
        print(json.dumps(api.envelope(data, error=error, now=now_fn), ensure_ascii=False))
        return 0 if error is None else 1
    clean = lambda text: signals.scrub_secrets(host.redact(text))
    action = args.conflict_action
    try:
        if action == "list":
            return answer(plans.list_conflicts(host._ticket_bd_json("list", "--status", "all", "--limit", "0"), clean))
        records = [rec for _, rec in host.session_records(host.canonical_sessions_dir())]
        session, refusal, proof_failed = host.console_caller_facts(records)
        klass = api.caller_class(None if proof_failed else session, refusal,
                                 orchestrator_name=host.orchestrator_session_name(), proof_failed=proof_failed)
        who = plans.check_conflict_writer(klass, session if klass == "session" else None)
        writes = _roadmap_plan_writes(host, ["--actor", "nogg-operator" if who == "operator" else "nogg-planner"])
        def write(rows):
            if action == "add":
                return plans.add_conflict(rows, args.a, args.b, args.reason, writes, now_fn(), clean)
            return plans.remove_conflict(rows, args.a, args.b, writes, now_fn())
        return answer(_roadmap_plan_locked(host, write))
    except (plans.PlanRefused, ct.Refused) as refused:
        return answer(error=refused.document())
    except Exception as exc:
        message = signals.clean_excerpt(str(exc), host.redact, limit=300) or f"nogg roadmap conflict {action} failed"
        return answer(error={"code": "source_error", "message": message})


def _roadmap_plan_writes(host, actor, key=None):
    """The Beads writes of the one plan record (console-flow-and-graph Decision 3) under a fixed
    actor, so the event history holds no person: `create` makes the record carrying the plan (kept
    out of `bd ready` as deferred), `update` replaces its `nogg_roadmap` in one Beads update. With
    `key` the writes carry that metadata key instead (the execution queue's `nogg_queue`), so the
    roadmap order and the queue keep their own values and versions on the one record."""
    import console_roadmap_plan as plans
    import console_ticket as ct
    def write(*argv):
        try:
            done = host._ticket_bd(*argv, *actor)
        except (OSError, subprocess.TimeoutExpired):
            raise ct.Refused("beads_unavailable", "Beads did not answer") from None
        if done.returncode:
            raise ct.Refused("beads_unavailable", "Beads refused the write: "
                             + " ".join(host.redact(done.stderr or done.stdout or "").split())[-200:])
        return done.stdout or ""
    def create(doc):
        out = write("create", f"--title={plans.PLAN_TITLE}", "--type", "chore", "--priority", "4",
                    "--labels", plans.PLAN_LABEL, "--silent",
                    "--metadata", json.dumps({key or plans.PLAN_KEY: doc}, separators=(",", ":")))
        found = [line.strip() for line in out.splitlines() if line.strip()]
        if not found or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}", found[-1]):
            raise ct.Refused("beads_unavailable", "Beads did not name the plan record")
        try:   # kept out of `bd ready`; the label already keeps it out of every Console list
            write("update", found[-1], "--status", "deferred")
        except ct.Refused:
            pass
        return found[-1]
    def update(identifier, doc):
        write("update", identifier, "--set-metadata", f"{key or plans.PLAN_KEY}={json.dumps(doc, separators=(',', ':'))}")
    return plans.PlanWrites(create=create, update=update)


def _roadmap_plan_locked(host, write):
    """Run one plan write under the roadmap write lock, from a fresh read of every Bead: a conflict
    and a move never race each other. A lock held for ten seconds answers `busy`."""
    import console_ticket as ct
    for _attempt in range(50):
        with ct.exclusive_file(host.planning_locks() / "tickets" / "roadmap.lock") as held:
            if held:
                return write(host._ticket_bd_json("list", "--status", "all", "--limit", "0"))
        time.sleep(0.2)
    raise ct.Refused("busy", "another roadmap write is running; try again in a moment")
