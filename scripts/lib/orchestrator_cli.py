"""Orchestrator CLI helpers, with live launcher state supplied by the host."""
from contextlib import contextmanager
import fcntl
import json
import os
import re
from pathlib import Path
import subprocess
import signal
import sys
import time


def _happier_signed_in(host):
    """Whether Happier's active server has an access key; its value is never read."""
    home = Path(os.environ.get("HAPPIER_HOME_DIR") or (Path.home() / ".happier"))
    try:
        server = json.loads((home / "settings.json").read_text()).get("activeServerId")
    except (OSError, ValueError, AttributeError):
        return False
    if not isinstance(server, str) or not server or "/" in server or server in (".", ".."):
        return False
    key = home / "servers" / server / "access.key"
    try:
        return key.is_file() and key.stat().st_size > 0
    except OSError:
        return False


def orchestrator_happier_module(host):
    host.orchestrator_selection_module()    # puts scripts/lib on sys.path
    import orchestrator_happier
    return orchestrator_happier


def happier_call(host, *args, kind, timeout=None, json_flag=True):
    """One `happier <args> --json` call, bounded, under the allowlisted environment
    (`json_flag=False` when `args` already places `--json` before a `--`)."""
    module = orchestrator_happier_module(host)
    env, _removed = module.child_environment(dict(os.environ))
    env.pop(module.BACKEND_MODE[0], None)
    limit = float(timeout or host.scfg("orchestrator_happier_timeout_seconds", 15))
    try:
        res = subprocess.run(["happier", *args, *(["--json"] if json_flag else [])],
                             capture_output=True, text=True,
                             timeout=limit, env=env, cwd=str(host.ORCHESTRATOR_HOME))
    except subprocess.TimeoutExpired:
        return module.read_answer(None, kind, timed_out=True)
    except OSError:
        return module.Answer("unreadable", code="happier-not-runnable")
    return module.read_answer(res.stdout, kind)


def happier_version_problem(host):
    """Why the installed Happier is not the one this adapter is verified for, or None."""
    module = orchestrator_happier_module(host)
    env, _removed = module.child_environment(dict(os.environ))
    try:
        res = subprocess.run(["happier", "--version"], capture_output=True, text=True, env=env,
                             timeout=float(host.scfg("orchestrator_happier_timeout_seconds", 15)))
        text = res.stdout if res.returncode == 0 else ""
    except (OSError, subprocess.TimeoutExpired):
        text = ""
    return module.version_problem(text)


def happier_owned_identities(host, rec):
    """`[(pid, start)]` of the owned tmux session's process tree, starting at the
    record's verified pane process, plus every identity captured earlier."""
    identities = []
    pid, start = (rec or {}).get("session_pid"), (rec or {}).get("session_pid_start")
    if type(pid) is int and start and host.process_start(pid) == start:
        identities = [(child, host.process_start(child)) for child in host.process_descendants(pid)]
    for item in (rec or {}).get("happier_process_identities") or []:
        if isinstance(item, dict) and type(item.get("pid")) is int and (item["pid"], item.get("start")) not in identities:
            identities.append((item["pid"], item.get("start")))
    return identities


def happier_remotes(host):
    """`(remotes, answer)`: the active remote sessions, each with its own metadata."""
    module = orchestrator_happier_module(host)
    answer = happier_call(host, "session", "list", "--active", kind="session_list")
    if not answer.ok:
        return None, answer
    remotes = []
    for item in answer.data.get("sessions") or []:
        remote = module.remote_of(item)
        if remote is None:
            continue
        if remote.host_pid is None:     # a summary row: read the session itself
            status = happier_call(host, "session", "status", remote.id, kind="session_status")
            remote = (module.remote_of(status.data.get("session")) if status.ok else None) or remote
        remotes.append(remote)
    return remotes, answer


def happier_attribute(host, rec):
    """Bind the record to the remote session its own process tree registered and to
    the Codex conversation that session names: from attributable evidence (the
    session's host process is a process of the owned tmux session, in this directory,
    on this host, started from the terminal), never the newest session of the path.
    Returns the record, with the IDs once they are known.

    Until then the record says how the last lookup went (`happier_lookup`): `failed`
    when Happier could not be asked, `ambiguous`, or `none-registered`; and it keeps the
    owned process identities, so a stop and the next start can still find a session
    registered while Happier was unreachable. Only `none-registered` means that Happier
    was asked and knows no session of this launch."""
    import socket, uuid
    if rec.get("happier_session_id") or not rec.get("name"):
        return rec
    module = orchestrator_happier_module(host)
    rec_path = host.orchestrator_sessions_dir() / f"{rec['name']}.json"
    owned = happier_owned_identities(host, rec)
    captured = [{"pid": pid, "start": start} for pid, start in owned if start]
    remotes, answer = happier_remotes(host)
    def note(lookup, **extra):
        fields = {"happier_lookup": lookup, "happier_process_identities": captured, **extra}
        if all(rec.get(key) == value for key, value in fields.items() if key != "happier_lookup_at"):
            return rec
        fields["happier_lookup_at"] = host.now()
        return host._merge_record_fields(rec_path, fields) if rec_path.exists() else {**rec, **fields}
    if remotes is None:
        print(f"WARN: {module.failure_text(answer, 'the remote session lookup')}", file=sys.stderr)
        return note("failed", happier_lookup_code=answer.code)
    found = module.attribute(remotes, {pid for pid, _start in owned}, rec.get("working_dir") or "",
                             socket.gethostname())
    if found.status == "ambiguous":
        print("WARN: the owned Happier session cannot be told apart: " + "; ".join(found.reasons)
              + "; no remote ID was recorded", file=sys.stderr)
        return note("ambiguous")
    if found.status != "owned":
        return note("none-registered")
    thread = found.remote.thread
    try:
        thread = thread if str(uuid.UUID(thread)) == thread else None
    except (TypeError, ValueError):
        thread = None
    fields = {"happier_session_id": found.remote.id, "happier_host_pid": found.remote.host_pid,
              "happier_link": found.remote.link, "happier_attributed_at": host.now(),
              "happier_lookup": "owned", "happier_process_identities": captured}
    if thread:
        fields["codex_thread_id"] = thread
    return host._merge_record_fields(rec_path, fields) if rec_path.exists() else {**rec, **fields}


def orchestrator_happier_checkpoint_ids(host):
    """`(remote session ID, Codex thread)` the Codex/happier checkpoint names."""
    selection_mod, module = host.orchestrator_selection_module(), host.orchestrator_recovery_module()
    state, _problem = selection_mod.read_state(host.orchestrator_state_path())
    checkpoint = module.checkpoint_of(state, selection_mod.Selection("codex", "happier"))
    if not isinstance(checkpoint, dict):
        return None, None
    return checkpoint.get("remote_session_id"), checkpoint.get("conversation_id")


def orchestrator_happier_preflight(host, live_rec=None):
    """Before a Codex/happier start or cold run: the verified Happier version, its
    sign-in as the server answers it, and no runtime of this orchestrator running
    outside the owned tmux session. Any failure refuses; none falls back to native."""
    module = orchestrator_happier_module(host)
    version = happier_version_problem(host)
    if version:
        raise RuntimeError(f"refusing the codex/happier orchestrator; nothing was started: the installed "
                           f"Happier is not usable here: {version}. Install a verified Happier yourself, or choose "
                           f"`--agent codex --control native` explicitly; Nogging never falls back to it")
    remotes, answer = happier_remotes(host)
    if remotes is None:
        raise RuntimeError(f"refusing the codex/happier orchestrator; nothing was started: "
                           f"{module.failure_text(answer, 'the session list')}")
    remote_id, thread = orchestrator_happier_checkpoint_ids(host)
    owned = {pid for pid, _start in happier_owned_identities(host, live_rec)} if live_rec else set()
    found = module.unowned_runtimes(remotes, owned, str(host.ORCHESTRATOR_HOME), remote_id, thread,
                                    orchestrator_happier_previous_pids(host))
    if found:
        raise RuntimeError(module.unowned_refusal(found, host.scfg("session_tmux_socket", "nogging")))


def orchestrator_happier_previous_pids(host):
    """The host processes the previous Codex/happier launch captured: from its record
    and from an unverified stop's evidence, so a remote session it registered while
    Happier was unreachable is still recognised as this orchestrator's."""
    pids = set()
    record = host.orchestrator_sessions_dir() / f"{host.orchestrator_session_name()}.json"
    for path, key in ((record, "happier_process_identities"), (orchestrator_stop_evidence_path(host), "identities")):
        try:
            doc = json.loads(path.read_text())
        except (OSError, ValueError):
            continue
        if not isinstance(doc, dict) or (path == record and doc.get("control") != "happier"):
            continue
        for item in doc.get(key) or []:
            if isinstance(item, dict) and type(item.get("pid")) is int:
                pids.add(item["pid"])
    return pids


def orchestrator_stop_evidence_path(host):
    return host.ORCHESTRATOR_HOME / ".nogging/state/orchestrator-stop.json"


def orchestrator_unreconciled_stop(host):
    """The refusal a start meets while a stop is unverified, or None."""
    path = orchestrator_stop_evidence_path(host)
    try:
        evidence = json.loads(path.read_text())
    except FileNotFoundError:
        return None
    except (OSError, ValueError):
        evidence = {}
    reasons = "; ".join(evidence.get("reasons") or ["its evidence cannot be read"])
    return (f"the last orchestrator stop was {evidence.get('outcome', 'unverified')}: {reasons}. Its "
            f"evidence is kept in {path} and nothing was started. Reconcile it: check the owned remote "
            f"session {evidence.get('remote_session_id') or '(none recorded)'} in Happier and the "
            f"processes named there, then run `scripts/nogg orchestrator stop` again; it removes the "
            f"evidence once the stop is verified")


def happier_stop(host, rec, terminate_local):
    """Stop a Codex/happier orchestrator: the owned remote session through Happier's
    supported stop, the owned tmux session with the grace period, any captured owned
    process that outlives it with a TERM, and then the verdict from agreeing evidence.
    A stop that is not verified fails and keeps the record, the lock and its evidence."""
    module = orchestrator_happier_module(host)
    rec = happier_attribute(host, rec)
    identities = happier_owned_identities(host, rec)
    remote_id = rec.get("happier_session_id")
    # Never learned is not never registered: only Happier's own answer proves the latter.
    unseen = "not-registered" if rec.get("happier_lookup") == "none-registered" else "lookup-failed"
    remote_stop = unseen
    if remote_id:
        answer = happier_call(host, "session", "stop", remote_id, kind="session_stop")
        remote_stop = ("stopped" if answer.ok and answer.data.get("stopped") is True else
                       "refused" if answer.ok or module.failure_class(answer) == "other" else "timeout")
    terminate_local()
    grace = float(host.scfg("session_stop_grace_seconds", 10))
    def survivors():
        return [(pid, start) for pid, start in identities if start and host.live_process_start(pid) == start]
    deadline = time.monotonic() + grace
    while survivors() and time.monotonic() < deadline:
        time.sleep(0.2)
    for pid, _start in survivors():
        try:
            os.kill(pid, signal.SIGTERM)
        except OSError:
            pass
    deadline = time.monotonic() + grace
    while survivors() and time.monotonic() < deadline:
        time.sleep(0.2)
    remote_after = unseen
    if remote_id:
        for attempt in range(int(host.scfg("orchestrator_happier_stop_checks", 3))):
            remote_after = module.remote_state(happier_call(host, "session", "status", remote_id, kind="session_status"))
            if remote_after == "inactive":
                break
            time.sleep(float(host.scfg("orchestrator_happier_stop_check_seconds", 1)))
    verdict = module.stop_verdict([(pid, start, host.live_process_start(pid)) for pid, start in identities],
                                  remote_stop, remote_after)
    path = orchestrator_stop_evidence_path(host)
    if verdict.complete:
        path.unlink(missing_ok=True)
        return verdict
    host.atomic_json_state(path, {
        "at": host.now(), "outcome": verdict.outcome, "reasons": list(verdict.reasons),
        "session_name": rec.get("name"), "remote_session_id": remote_id,
        "remote_stop": remote_stop, "remote_after": remote_after,
        "identities": [{"pid": pid, "start": start} for pid, start in identities]})
    raise RuntimeError(f"the orchestrator stop is {verdict.outcome}, not verified: "
                       f"{'; '.join(verdict.reasons)}. Its record, lock and evidence ({path}) were kept, "
                       f"and a new start refuses until it is reconciled: check the remote session "
                       f"{remote_id or '(none recorded)'} in Happier and the processes named there, then "
                       f"run `scripts/nogg orchestrator stop` again")


def happier_readiness(host, rec):
    """Process liveness, backend readiness and remote reachability, each on its own."""
    module = orchestrator_happier_module(host)
    pid, start = rec.get("session_pid"), rec.get("session_pid_start")
    process = ("unknown" if type(pid) is not int or not start else
               "alive" if host.process_start(pid) == start else "gone")
    thread = rec.get("codex_thread_id")
    backend = ("ready" if thread and orchestrator_conversation(
        host, "codex", thread, rec.get("working_dir") or str(host.ORCHESTRATOR_HOME)).status == "present" else "starting")
    remote_id = rec.get("happier_session_id")
    remote = (module.remote_state(happier_call(host, "session", "status", remote_id, kind="session_status"))
              if remote_id else "not-registered" if rec.get("happier_lookup") == "none-registered"
              else "lookup-failed")
    return module.readiness(process, backend, remote)


def happier_send(host, name, rec, message, timing):
    """Deliver one operator message to a Codex/happier orchestrator through Happier.
    The remote session must be active (a send to an inactive one would start it
    through the daemon, outside the owned tmux session); the receipt is read from the
    recorded Codex conversation. An accepted send without a receipt, or an answer that
    never came, is reported unverified and is never sent again."""
    import uuid
    module = orchestrator_happier_module(host)
    remote_id = rec.get("happier_session_id")
    if not remote_id:
        raise RuntimeError(f"{name}: its Happier session is not registered yet; nothing was sent")
    try:                               # options before `--`, the message after it
        argv = module.send_argv(remote_id, message, f"nogg-{uuid.uuid4()}")
    except ValueError as exc:
        raise RuntimeError(f"{name}: {exc}; nothing was sent") from None
    message = argv[-1]                 # the trimmed text Happier delivers and Codex records
    state = module.remote_state(happier_call(host, "session", "status", remote_id, kind="session_status"))
    if state != "reachable":
        raise RuntimeError(f"{name}: its Happier session {remote_id} is {state}; nothing was sent. Nogging "
                           f"never sends to a remote session it cannot see active, which could start it "
                           f"outside the owned tmux session")
    receipts = host.codex_delivery_module()
    thread = rec.get("codex_thread_id")
    found = orchestrator_conversation(host, "codex", thread, rec.get("working_dir") or str(host.ORCHESTRATOR_HOME)) \
        if thread else None
    snapshot = (receipts.snapshot_source(found.detail, thread) if found and found.status == "present"
                else {"unknown": "no recorded Codex conversation"})
    answer = happier_call(host, *argv, kind="session_send", json_flag=False)
    if not answer.ok and module.failure_class(answer) != "transport":
        raise RuntimeError(f"{name}: {module.failure_text(answer, 'the message')}; nothing was delivered")
    deadline = time.monotonic() + timing["session_delivery_timeout_seconds"]
    while answer.ok:
        receipt, snapshot = host._scan_codex_receipt(snapshot, message)
        if receipt:
            return "happier receipt"
        if time.monotonic() >= deadline or "unknown" in snapshot:
            break
        time.sleep(timing["session_submit_verify_delay_seconds"])
    return "happier unverified"


def orchestrator_preflight_report(host, selection):
    """`(facts, problems)` of `selection`'s prerequisites: what `orchestrator start` checks
    and `orchestrator status` shows. Read-only: nothing here runs a runtime, logs in or
    writes configuration."""
    module = host.orchestrator_selection_module()
    repo = str(host.ORCHESTRATOR_HOME.resolve())
    facts = module.Facts(
        repo=repo, on_path={name: host.tool_on_path(name) for name in ("claude", "codex", "happier")},
        trust=host.orchestrator_trust(selection, repo),
        codex_auth=selection.agent == "codex" and (host.codex_home() / "auth.json").is_file(),
        happier_auth=selection.control == "happier" and _happier_signed_in(host))
    return facts, module.prerequisite_problems(selection, facts)


def orchestrator_preflight(host, selection):
    """Refuse `selection` before any lock, selection change or spawn when a runtime,
    authentication, remote-control or trust prerequisite is unmet."""
    facts, problems = orchestrator_preflight_report(host, selection)
    if problems:
        raise RuntimeError(f"refusing the {selection} orchestrator; nothing was changed:\n"
                           + "\n".join(f"  - {problem}" for problem in problems))
    return facts


def orchestrator_liveness(host):
    """What may still be live: the service, the canonical lock and the singleton."""
    module = host.orchestrator_selection_module()
    unit = host._systemctl("is-active", host.orchestrator_unit()).stdout.strip()
    lock = host.classify_orchestrator_lock()
    owner = None
    name = host.orchestrator_session_name()
    substrate = host.session_backend("tmux")
    try:                               # a failed query is no proof the session is gone
        present = substrate.exists(name)
        gone = not present and substrate.proves_gone(name)
    except OSError:
        present = gone = False
    if present:
        rec_path = host.orchestrator_sessions_dir() / f"{name}.json"
        try:
            rec = json.loads(rec_path.read_text())
        except (OSError, ValueError):
            rec = None
        owner = (rec.get("agent") or "unknown") if isinstance(rec, dict) and rec.get(
            "role") == "orchestrator" else "unknown"
    elif not gone:
        owner = "unobservable"
    return module.Liveness(unit=unit if unit in module.UNIT_LIVE + module.UNIT_DOWN else "unknown",
                           lock=lock.state, lock_stale=lock.stale, owner=owner)


def orchestrator_usage_block(host, rec, agent):
    """Which exact runtime conversation a record's tokens belong to, or unknown. Read
    through the record's own recorded ID only: nothing here borrows a conversation from
    another session of the directory, and no figure is invented."""
    key = host.usage_source_key(rec) if isinstance(rec, dict) else None
    return host.orchestrator_status_module().usage_block(agent, key[1] if key else None)


def orchestrator_status_document(host, live_detail=True):
    """The versioned status document of the orchestrator: the selection (the saved one,
    Claude/native without one, or Claude/native with the state named unusable), its
    exact-trust preflight, the lock, and the live record's authority, IDs and readiness.
    Read-only; with `live_detail` False the live Happier remote is not asked."""
    return host.shared_read(("orchestrator_status", live_detail),
                            lambda: _orchestrator_status_document(host, live_detail), keep_errors=True)


def _orchestrator_status_document(host, live_detail):
    module, status = host.orchestrator_selection_module(), host.orchestrator_status_module()
    state, problem = module.read_state(host.orchestrator_state_path())
    saved = module.saved_selection(state)
    source = "saved" if saved else "unusable" if problem else "default"
    selection = saved or module.LEGACY
    recovery = host.orchestrator_recovery_module()
    session = None
    live = host.orchestrator_live_session()
    if live:
        rec = live[1]
        wrapped = rec.get("control") == "happier"
        if wrapped and live_detail:
            rec = happier_attribute(host, rec)
        if not saved:                  # a live legacy record is read as what it verifiably is
            selection = recovery.record_selection(rec, orchestrator_claude_verified(host, rec)) or selection
        agent = rec.get("agent") or "claude"
        states = host.tmux_sessions()
        session = {"record": rec, "state": host.reconciled_state(rec, states),
                   "model": host._model_display(rec), "profile": host._profile_display(rec),
                   "conversation_id": (rec.get("codex_thread_id") if agent == "codex"
                                       else rec.get("claude_session_id")),
                   "remote_session_id": rec.get("happier_session_id"),
                   "link": orchestrator_happier_module(host).safe_link(rec.get("happier_link")),
                   "readiness": (happier_readiness(host, rec) if wrapped and live_detail else
                                 {"process": host.reconciled_state(rec, states),
                                  "ready": host.reconciled_state(rec, states) == "running"})}
    facts, prerequisites = orchestrator_preflight_report(host, selection)
    path = host.ORCHESTRATOR_LOCKS / "orchestrator.lock"
    cl = host.classify_orchestrator_lock(path=path) if path.exists() else None
    lock = ({"state": "free", "host": None, "pid": None, "created_at": None} if cl is None else
            {"state": "stale" if cl.stale else "held", "host": cl.info.get("host"),
             "pid": cl.info.get("pid"), "created_at": cl.info.get("created_at")})
    unit = host.orchestrator_unit()
    service = {"unit": unit, "enabled": host._systemctl("is-enabled", unit).stdout.strip() or "not-installed",
               "active": host._systemctl("is-active", unit).stdout.strip() or "unknown", "linger": host._linger_on()}
    checkpoint = recovery.checkpoint_of(state, selection) if state else None
    shown = session["record"] if session else None
    return status.build(
        selection=selection, source=source, problem=problem, service=service, lock=lock,
        trust=facts.trust, prerequisites=prerequisites,
        exact_resume=recovery.exact_resume_verified(selection), checkpoint=checkpoint,
        stop_unreconciled=orchestrator_unreconciled_stop(host), session=session,
        usage=orchestrator_usage_block(host, shown, shown.get("agent") or "claude") if shown
        else status.usage_block(selection.agent, None))


def orchestrator_record_summary(host, rec):
    """The one diagnostic line under an orchestrator record in `session list` and `recover`:
    the selection the record describes, its trust preflight, authority, retained floor,
    IDs, readiness and exit reason, and whether exact resume is verified for it. Built
    from the record alone: a wrapped session's remote is not asked here."""
    module, recovery, status = (host.orchestrator_selection_module(), host.orchestrator_recovery_module(),
                                host.orchestrator_status_module())
    selection = recovery.record_selection(rec, orchestrator_claude_verified(host, rec))
    if selection is None:
        return ("selection unknown (a record without an agent and without verified Claude identity is "
                "not read as Claude/native); usage unknown")
    state_text = host.reconciled_state(rec, host.tmux_sessions())
    readiness = {"process": state_text,
                 "ready": state_text == "running" if rec.get("control") != "happier" else None}
    agent = rec.get("agent") or "claude"
    session = {"record": rec, "state": state_text, "model": None, "profile": None,
               "conversation_id": rec.get("codex_thread_id") if agent == "codex" else rec.get("claude_session_id"),
               "remote_session_id": rec.get("happier_session_id"), "link": None, "readiness": readiness}
    doc = status.build(
        selection=selection, source="saved", problem=None, service={}, lock={},
        trust=host.orchestrator_trust(selection, str(host.ORCHESTRATOR_HOME.resolve())), prerequisites=[],
        exact_resume=recovery.exact_resume_verified(selection), checkpoint=None,
        stop_unreconciled=None, session=session, usage=orchestrator_usage_block(host, rec, agent))
    return status.summary(doc)


def orchestrator_status(host, as_json=False):
    doc = orchestrator_status_document(host)
    if as_json:
        print(json.dumps(doc, indent=2, sort_keys=True))
        return
    status = host.orchestrator_status_module()
    print(f"orchestrator unit: {doc['service']['unit']}")
    print(f"  enabled: {doc['service']['enabled']}")
    print(f"  active:  {doc['service']['active']}")
    print(f"  linger:  {'on' if doc['service']['linger'] else 'off'}")
    print(f"  tmux server: {host.tmux_server_namespace()['class']}")
    for line in status.lines(doc) + status.session_lines(doc):
        print(line)
    live = host.orchestrator_live_session()
    lp = Path(live[1].get("log_path") or "") if live else None
    if lp and lp.exists():
        print("  last log lines:")
        for ln in lp.read_text(encoding="utf-8", errors="replace").splitlines()[-15:]:
            print(f"    {ln}")


def orchestrator_model_rows(host, agent):
    """Each tier's resolved row for `agent` (None for a tier without one)."""
    table = host.load_model_selection()
    overrides = host.CFG.get("tier_overrides", {})
    errors = host.tier_overrides_errors(overrides) or host.tier_override_order_errors(table, overrides)
    if errors:
        raise RuntimeError("invalid .nogging/config.json tier_overrides:\n  " + "\n  ".join(errors)
                           + "\nfix the project overrides; nothing was changed")
    rows = {}
    for tier in host.MODEL_SELECTION_TIERS:
        try:
            rows[tier] = host.model_selection_entry(table, agent, tier, overrides)
        except RuntimeError:
            rows[tier] = None
    return rows


def orchestrator_model_document(host):
    """The current choice, its model and effort, and the allowed choices. Read-only."""
    module = host.orchestrator_selection_module()
    state, _saved = host.orchestrator_saved_state()
    selection = module.saved_selection(state) or module.LEGACY
    current = module.saved_tier(state) or module.DEFAULT_CHOICE
    try:
        rows, rows_error = orchestrator_model_rows(host, selection.agent), None
    except RuntimeError as exc:
        # The table or the overrides do not resolve: `default` stays choosable.
        rows, rows_error = {}, str(exc).splitlines()[0][:300]
    choices = module.model_choices(rows)
    chosen = next((item for item in choices if item["choice"] == current), None)
    live = host.orchestrator_live_session()
    rec = live[1] if live else {}
    model = (chosen or {}).get("model") or rec.get("requested_model")
    effort = (chosen or {}).get("effort") or rec.get("reasoning_effort")
    saved = (state or {}).get("selection") or {}
    return {"schema_version": 1, "agent": selection.agent, "control": selection.control,
            "current": current, "model": model, "effort": effort, "live": bool(live),
            "changed_at": saved.get("changed_at"), "via": saved.get("via"), "choices": choices,
            "rows_error": rows_error}


def _orchestrator_model_log(host, rec_path, event):
    """Append one `model_choice` line to the orchestrator's session log."""
    log = host.log_path_of(rec_path)
    if not log.parent.is_dir():
        return
    with log.open("a") as fh:
        fh.write(f"# nogg {json.dumps(event, sort_keys=True)}\n")


def orchestrator_model_set(host, choice, via="operator"):
    """Record the PO's model choice and, when the orchestrator is live, apply it through
    the restart and exact-resume path. A refusal changes nothing; one switch runs at a
    time. Returns the outcome: `already`, `recorded` or `applied` (a restart that fails
    after the choice was recorded answers `recorded` with its `restart_error`)."""
    with _orchestrator_start_lock(host):
        return _orchestrator_model_set(host, choice, via)


def _orchestrator_model_set(host, choice, via):
    module, recovery = host.orchestrator_selection_module(), host.orchestrator_recovery_module()
    doc = orchestrator_model_document(host)
    try:
        module.check_choice(choice, doc["choices"])
    except module.Refused as exc:
        raise RuntimeError(str(exc)) from None
    state, _saved = host.orchestrator_saved_state()
    selection = module.saved_selection(state) or module.LEGACY
    live = host.orchestrator_live_session()
    rec_path = host.orchestrator_sessions_dir() / f"{host.orchestrator_session_name()}.json"
    def facts_now(rec):
        exact = recovery.exact_resume_verified(selection) and (rec.get("control") or "native") != "happier"
        if exact:
            exact = orchestrator_resume_decision(host, selection).action == "resume"
        return module.SwitchFacts(
            live=True, control=rec.get("control") or selection.control, exact_resume=exact,
            unreconciled_stop=orchestrator_unreconciled_stop(host),
            turn_active=host.classify_session(rec, host.tmux_sessions())[0] == "working")
    facts = module.SwitchFacts(live=False)
    if live:
        rec_path, rec = live
        if host.is_inside_orchestrator_session():
            raise RuntimeError("refusing a model switch from within the orchestrator's own session: its "
                               "restart would end this turn. Run it from an external shell or the "
                               "Console; nothing was changed")
        facts = facts_now(rec)
    try:
        decision = module.switch_decision(doc["current"], choice, facts)
    except module.Refused as exc:
        raise RuntimeError(f"orchestrator model: {exc}") from None
    row = lambda name: next(({"tier": c["tier"], "model": c["model"], "effort": c["effort"]}
                             for c in doc["choices"] if c["choice"] == name), None)
    old = row(doc["current"]) or {"tier": None, "model": doc["model"], "effort": doc["effort"]}
    result = {"schema_version": 1, "from": doc["current"], "to": choice, "agent": selection.agent,
              "model": row(choice)["model"], "effort": row(choice)["effort"]}
    if decision == "already":
        return {**result, "outcome": "already"}
    tier = None if choice == module.DEFAULT_CHOICE else choice
    path = host.orchestrator_state_path()
    def log(applied, error=None):
        _orchestrator_model_log(host, rec_path, {"event": "model_choice", "at": host.now(), "via": via, "applied": applied,
                                           "old": old, "new": row(choice),
                                           **({"restart_error": error} if error else {})})
    recorded = []
    def record(_decision=None):
        latest, _ = host.orchestrator_saved_state()
        if module.saved_tier(latest) != module.saved_tier(state):
            raise RuntimeError("the orchestrator model choice changed during this switch; nothing "
                               "was changed: try again")
        if decision == "apply":
            # Checked again right before the stop: a turn may have started meanwhile.
            current = host.orchestrator_live_session()
            if not current:
                raise RuntimeError("the orchestrator stopped during this switch; nothing was changed: try again")
            try:
                module.switch_decision(doc["current"], choice, facts_now(current[1]))
            except module.Refused as exc:
                raise RuntimeError(f"orchestrator model: {exc}") from None
        module.write_state(path, module.with_tier(latest, tier, host.now(), via))
        recorded.append(True)
    if decision == "record":
        record()
        log(False)
        return {**result, "outcome": "recorded"}
    # The stop-to-start window is not cut short by SIGTERM or SIGINT: they wait until it ends.
    # Deferred by handlers, not a blocked mask: a mask survives exec, handlers reset there,
    # so every child of the restart starts with normal signal handling.
    pending = []
    earlier = {sig: signal.signal(sig, lambda num, _frame: pending.append(num))
               for sig in (signal.SIGTERM, signal.SIGINT)}
    try:
        try:
            host.orchestrator_restart(before_stop=record)
        except RuntimeError as exc:
            if not recorded:
                raise
            # The choice is recorded; the restart failed after the stop: start the service once more.
            message = str(exc)[:300]
            started = host._systemctl("start", host.orchestrator_unit()).returncode == 0
            log(False, message)
            return {**result, "outcome": "recorded" if started else "recorded_not_running",
                    "restart_error": message}
    finally:
        for sig, handler in earlier.items():
            signal.signal(sig, handler)
        for sig in dict.fromkeys(pending):
            os.kill(os.getpid(), sig)
    log(True)
    return {**result, "outcome": "applied"}


def orchestrator_model(host, as_json=False, choice=None):
    if choice is not None:
        result = orchestrator_model_set(host, choice, "operator")
        if as_json:
            print(json.dumps(result, indent=2, sort_keys=True))
            return
        shown = f"{result['to']}" + (f" ({result['model']}" + (f" · {result['effort']}" if result["effort"] else "")
                                       + ")" if result["model"] else "")
        if result.get("restart_error"):
            print(f"WARN: the restart failed: {result['restart_error']}", file=sys.stderr)
        print({"already": f"orchestrator model: already {shown}; nothing restarted",
               "recorded": f"orchestrator model: recorded {shown}; it applies at the next start",
               "recorded_not_running": f"orchestrator model: recorded {shown}, but the orchestrator is stopped; "
                                       f"start it with ./scripts/nogg orchestrator run (or orchestrator start)",
               "applied": f"orchestrator model: switched to {shown}; restarted into the same conversation"}
              [result["outcome"]])
        return
    doc = orchestrator_model_document(host)
    if as_json:
        print(json.dumps(doc, indent=2, sort_keys=True))
        return
    print(f"orchestrator model ({doc['agent']}/{doc['control']}): {doc['current']}"
          + (f" - {doc['model']}" if doc["model"] else "") + (f" · {doc['effort']}" if doc["effort"] else ""))
    for item in doc["choices"]:
        mark = "*" if item["choice"] == doc["current"] else " "
        if item["tier"] is None:
            print(f"  {mark} default   the runtime's own default")
            continue
        effort = f" effort={item['effort']}" if item["effort"] else ""
        if item["effort_source"] == "project":
            effort += " (project)"
        print(f"  {mark} {item['choice']:<9} model={item['model']}{effort}")


def claude_transcript_path(workdir, session_id):
    return (Path.home() / ".claude" / "projects" / re.sub(r"[^A-Za-z0-9]", "-", str(workdir))
            / f"{session_id}.jsonl")


def orchestrator_conversation(host, agent, conversation_id, workdir):
    """What the runtime's own storage says about `conversation_id` for `workdir`:
    present, missing, foreign (kept for another directory) or corrupt. Looked up by
    the exact ID only; nothing here picks a conversation by recency, which could
    resume an unrelated one (SPEC-nfz8), and a resume of an ID the runtime never
    wrote, which would exit at once and crash-loop the unit, is refused first."""
    module = host.orchestrator_recovery_module()
    if not module._valid_id(conversation_id):
        return module.Conversation("corrupt", f"{conversation_id} is not a UUID")
    if agent == "claude":
        path = claude_transcript_path(workdir, conversation_id)
        if path.is_file():
            try:
                with path.open(encoding="utf-8") as fh:
                    json.loads(fh.readline())
            except (OSError, ValueError, UnicodeDecodeError):
                return module.Conversation("corrupt", f"{path} cannot be read as a transcript")
            return module.Conversation("present", str(path))
        others = sorted((Path.home() / ".claude" / "projects").glob(f"*/{conversation_id}.jsonl"))
        if others:
            return module.Conversation("foreign", f"it is kept for another directory: {others[0].parent}")
        return module.Conversation("missing", f"there is no {path}")
    root = host.codex_home() / "sessions"
    rollouts = sorted(root.glob(f"*/*/*/rollout-*-{conversation_id}.jsonl")) if root.is_dir() else []
    if not rollouts:
        return module.Conversation("missing", f"there is no rollout of it under {root}")
    meta = host._codex_rollout_session_meta(rollouts[0])
    if not meta or meta[0] != conversation_id:
        return module.Conversation("corrupt", f"{rollouts[0]} has no session header for it")
    if meta[1] != workdir:
        return module.Conversation("foreign", f"{rollouts[0]} belongs to {meta[1]}")
    return module.Conversation("present", str(rollouts[0]))


def orchestrator_claude_verified(host, rec):
    """Whether a record's Claude identity is verified (its transcript or its own argv)."""
    sid = rec.get("claude_session_id") if isinstance(rec, dict) else None
    if not isinstance(sid, str) or not sid or "/" in sid:
        return False
    return host.orchestrator_recovery_module().claude_identity_verified(
        rec, claude_transcript_path(rec.get("working_dir") or "", sid).is_file())


def orchestrator_record_conversation(host, selection, rec):
    """The conversation ID a record names for its runtime; a Codex thread is bound
    once by the existing receipt lookup and then read from the record. Only the main
    checkout binds one: that lookup writes the record store of the running checkout."""
    if selection.agent == "codex" and selection.control == "happier":
        # The thread the owned remote session names, never a same-directory rollout.
        return happier_attribute(host, rec).get("codex_thread_id")
    if selection.agent == "codex":
        if rec.get("codex_thread_id") or not rec.get("name") or host.ROOT != host.ORCHESTRATOR_HOME:
            return rec.get("codex_thread_id")
        return host.resolve_codex_thread_id(rec, merge=True)
    return rec.get("claude_session_id")


def orchestrator_note_checkpoint(host, selection, rec):
    """Record `rec`'s conversation in `selection`'s checkpoint, established once the
    runtime has stored it. Every other checkpoint and the saved selection are kept; an
    unusable state is left untouched. Returns the checkpoint now in the state."""
    selection_mod, module = host.orchestrator_selection_module(), host.orchestrator_recovery_module()
    path = host.orchestrator_state_path()
    state, problem = selection_mod.read_state(path)
    if problem:
        print(f"WARN: {selection_mod.state_refusal(path, problem)}", file=sys.stderr)
        return None
    previous = module.checkpoint_of(state, selection)
    usable = previous if not module.checkpoint_problem(previous, selection) else None
    conversation = orchestrator_record_conversation(host, selection, rec)
    if selection.control == "happier" and rec.get("name"):
        try:                           # the attribution may just have written the remote ID
            rec = json.loads((host.orchestrator_sessions_dir() / f"{rec['name']}.json").read_text())
        except (OSError, ValueError):
            pass
    if not conversation and usable and usable.get("conversation_id"):
        return previous               # nothing new: a resume keeps its recorded ID
    workdir = rec.get("working_dir") or str(host.ORCHESTRATOR_HOME)
    established = bool(conversation) and (
        bool(usable and usable.get("established") and usable.get("conversation_id") == conversation)
        or orchestrator_conversation(host, selection.agent, conversation, workdir).status == "present")
    checkpoint = module.make_checkpoint(selection, conversation, established,
                                        rec.get("name") or host.orchestrator_session_name(), workdir,
                                        host.now(), usable, rec.get("happier_session_id"))
    if usable and {k: v for k, v in usable.items() if k != "recorded_at"} == {
            k: v for k, v in checkpoint.items() if k != "recorded_at"}:
        return previous
    if previous is not None and usable is None:
        return previous               # a corrupt or foreign checkpoint is never overwritten
    selection_mod.write_state(path, module.with_checkpoint(state, selection, checkpoint))
    return checkpoint


def orchestrator_migrate_checkpoint(host, selection, state):
    """A state with no checkpoint for `selection` takes it from the singleton's prior
    record when that record verifiably ran `selection` (the legacy Claude record
    included); otherwise nothing is migrated. Returns the state to decide with."""
    module = host.orchestrator_recovery_module()
    if module.checkpoint_of(state, selection) is not None:
        return state
    rec_path = host.sessions_dir() / f"{host.orchestrator_session_name()}.json"
    try:
        rec = json.loads(rec_path.read_text())
    except (OSError, ValueError):
        return state
    if (not isinstance(rec, dict) or rec.get("role") != "orchestrator"
            or rec.get("working_dir") != str(host.ORCHESTRATOR_HOME)
            or module.record_selection(rec, orchestrator_claude_verified(host, rec)) != selection
            or not rec.get(module.CONVERSATION_KEY[selection.agent])):
        return state
    orchestrator_note_checkpoint(host, selection, rec)
    return host.orchestrator_selection_module().read_state(host.orchestrator_state_path())[0]


def orchestrator_resume_decision(host, selection):
    """The cold start, exact resume or refusal of `selection`, from its own checkpoint."""
    selection_mod, module = host.orchestrator_selection_module(), host.orchestrator_recovery_module()
    path = host.orchestrator_state_path()
    state, problem = selection_mod.read_state(path)
    if problem:
        raise RuntimeError(selection_mod.state_refusal(path, problem))
    state = orchestrator_migrate_checkpoint(host, selection, state)
    workdir = str(host.ORCHESTRATOR_HOME)
    return module.resume_decision(
        selection, module.checkpoint_of(state, selection),
        lambda conversation: orchestrator_conversation(host, selection.agent, conversation, workdir), str(path))


def orchestrator_adoption(host, selection):
    """`(record path, record, verdict)` for the live singleton session and `selection`."""
    module = host.orchestrator_recovery_module()
    name = host.orchestrator_session_name()
    rec_path = host.orchestrator_sessions_dir() / f"{name}.json"
    try:
        rec = json.loads(rec_path.read_text())
    except (OSError, ValueError):
        rec = None
    state, _problem = host.orchestrator_selection_module().read_state(host.orchestrator_state_path())
    pid = rec.get("session_pid") if isinstance(rec, dict) else None
    observed = module.Observed(name, str(host.ORCHESTRATOR_HOME),
                               host.process_start(pid) if type(pid) is int else None)
    verdict = module.adoption(rec, selection, module.checkpoint_of(state, selection), observed,
                              orchestrator_claude_verified(host, rec))
    return rec_path, rec, verdict


def _orchestrator_checkpoint_from(host, selection, rec_path):
    """Keep `selection`'s checkpoint in step with its record; True once established.
    A failure to read is no reason to stop supervising."""
    try:
        rec = json.loads(Path(rec_path).read_text())
        checkpoint = orchestrator_note_checkpoint(host, selection, rec)
    except (OSError, ValueError, RuntimeError) as exc:
        print(f"WARN: orchestrator checkpoint not updated: {exc}", file=sys.stderr)
        return False
    return bool(checkpoint and checkpoint.get("established"))


@contextmanager
def _orchestrator_start_lock(host):
    """One `orchestrator start` at a time; a second one refuses instead of waiting."""
    with (host.data_dir(host.ORCHESTRATOR_LOCKS) / "orchestrator-start.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise RuntimeError("another `orchestrator start` is running for this repository; "
                               "nothing was changed: wait for it, then check "
                               "`scripts/nogg orchestrator status`") from None
        yield


def orchestrator_unit_install_step(host):
    """The systemctl step that installs or re-enables the rendered unit, or None
    when it is enabled; refuses, before any change, when it cannot be enabled."""
    unit = host.orchestrator_unit()
    res = host._systemctl("is-enabled", unit)
    enabled = res.stdout.strip()
    if not enabled and res.returncode and res.stderr.strip():
        raise RuntimeError(f"systemctl --user cannot answer for {unit} ({res.stderr.strip()}); nothing "
                           f"was changed. The orchestrator needs a reachable systemd user manager")
    if enabled in ("enabled", "enabled-runtime"):
        return None
    if enabled in ("masked", "masked-runtime"):
        raise RuntimeError(f"the orchestrator unit {unit} is masked; nothing was changed. Unmask it "
                           f"yourself (`systemctl --user unmask {unit}`) if you mean to run it, then retry")
    if enabled in ("", "not-found"):
        rendered = host.ORCHESTRATOR_HOME / "systemd" / unit
        if not rendered.is_file():
            raise RuntimeError(
                f"the orchestrator unit {unit} is neither installed nor rendered at {rendered}; "
                f"nothing was changed. Render it with `npx github:JoMe92/nogging#<tag> update` "
                f"(an installation without --no-systemd), then retry")
        return ["enable", str(rendered)]
    return ["enable", unit]


def orchestrator_selection(host):
    """The selection `run`, a full restart and service recovery use: the saved one, or
    Claude/native when there is none."""
    _state, saved = host.orchestrator_saved_state()
    return saved or host.orchestrator_selection_module().LEGACY


def orchestrator_start(host, agent=None, control=None):
    """Record the operator's runtime selection in the canonical state and start the
    service that supervises it (design Decision 2). Every refusal comes before the
    selection, a checkpoint, a lock holder or a process changes."""
    import getpass
    module = host.orchestrator_selection_module()
    if not host.tool_on_path("systemctl"):
        raise RuntimeError("systemctl is not available; the orchestrator runs only as a systemd user "
                           "service. Nothing was changed")
    _state, saved = host.orchestrator_saved_state()
    try:
        selection = module.resolve(agent, control, saved)
    except module.Refused as exc:
        raise RuntimeError(str(exc)) from None
    orchestrator_preflight(host, selection)
    unreconciled = orchestrator_unreconciled_stop(host)
    if unreconciled:
        raise RuntimeError(f"refusing to start {selection}: {unreconciled}")
    if not host.orchestrator_recovery_module().exact_resume_verified(selection):
        # Refused here, before the selection changes, not only by the supervisor.
        decision = orchestrator_resume_decision(host, selection)
        if decision.action == "refuse":
            raise RuntimeError(f"refusing to start {selection}: {decision.reason}")
    orchestrator_unit_install_step(host)   # refuses an unusable unit before the lock
    unit, name = host.orchestrator_unit(), host.orchestrator_session_name()
    with _orchestrator_start_lock(host):
        install = orchestrator_unit_install_step(host)
        state, saved_now = host.orchestrator_saved_state()
        if saved_now != saved:
            raise RuntimeError("the saved orchestrator selection changed during this start; nothing "
                               "was changed: run `scripts/nogg orchestrator start` again")
        current = saved or module.LEGACY
        try:
            decision = module.start_decision(selection, current, orchestrator_liveness(host), unit, name)
        except module.Refused as exc:
            raise RuntimeError(str(exc)) from None
        if decision == "already":
            if install:                # running but not enabled: it would not come back
                for step in (install, ["daemon-reload"]):
                    res = host._systemctl(*step)
                    if res.returncode:
                        raise RuntimeError(f"`systemctl --user {' '.join(step)}` failed: "
                                           f"{res.stderr.strip() or res.stdout.strip()}")
                print(f"orchestrator: {selection} is already running ({unit}); re-enabled the unit")
                return
            print(f"orchestrator: {selection} is already running ({unit}); nothing was changed")
            return
        refusal = module.launch_refusal(selection)
        if refusal:
            raise RuntimeError(refusal)
        if selection.control == "happier":
            # Nothing may be live here, so no runtime is owned: any active remote
            # session of this orchestrator is unknown ownership.
            orchestrator_happier_preflight(host)
        path = host.orchestrator_state_path()
        module.write_state(path, module.with_selection(state, selection, host.now(), "operator"))
        for step in ([install] if install else []) + [["daemon-reload"], ["start", unit]]:
            res = host._systemctl(*step)
            if res.returncode:
                raise RuntimeError(
                    f"`systemctl --user {' '.join(step)}` failed: "
                    f"{res.stderr.strip() or res.stdout.strip() or f'exit {res.returncode}'}. The "
                    f"selection {selection} is recorded in {path}; fix the service, then run "
                    f"`scripts/nogg orchestrator start` again")
    print(f"orchestrator: started {selection} ({unit}); selection recorded in {path}")
    if host.tool_on_path("loginctl") and not host._linger_on():
        print(f"NOTE: user lingering is off, so the service will not start at boot without a login; "
              f"enable it yourself if you want that: `loginctl enable-linger {getpass.getuser()}`")


def orchestrator_run(host, force=False):
    """Acquire the lock; adopt the live singleton session when its record verifiably
    belongs to this orchestrator, selection and main checkout, or start the selected
    runtime: a cold start with the persona prompt, or the exact resume of this
    selection's own checkpointed conversation by its recorded ID (design Decision 4).
    An unknown or mismatched singleton, and a conversation that cannot be resumed
    exactly, refuse before the lock and any spawn. Keep the checkpoint current; block
    until the tmux session exits; release the lock; exit non-zero so `Restart=always`
    brings it back unless `orchestrator stop` disabled the unit."""
    import uuid
    if host.ROOT != host.ORCHESTRATOR_HOME:
        raise RuntimeError(f"orchestrator run must be invoked from the main checkout: {host.ORCHESTRATOR_HOME}")
    selection = orchestrator_selection(host)
    refusal = host.orchestrator_selection_module().launch_refusal(selection)
    if refusal:
        raise RuntimeError(f"orchestrator run: {refusal}")
    module = host.orchestrator_recovery_module()
    name = host.orchestrator_session_name()
    # Adoption verifies the owner and recreates no trust; a cold start (and cold
    # service recovery) is preflighted, and its resume decided, before the lock, the
    # identity change and any spawn.
    adopt = host.tmux_has_session(name, "tmux")
    decision = None
    if adopt:
        _rec_path, _rec, verdict = orchestrator_adoption(host, selection)
        if not verdict.ok:
            raise RuntimeError(f"orchestrator run: {module.adoption_refusal(name, verdict, host.scfg('session_tmux_socket', 'nogging'))}")
    else:
        orchestrator_preflight(host, selection)
        unreconciled = orchestrator_unreconciled_stop(host)
        if unreconciled:
            raise RuntimeError(f"orchestrator run: {unreconciled}")
        decision = orchestrator_resume_decision(host, selection)
        if decision.action == "refuse":
            raise RuntimeError(f"orchestrator run: {decision.reason}")
        if selection.control == "happier":
            orchestrator_happier_preflight(host)
    def _term(_signum, _frame): raise SystemExit(1)
    signal.signal(signal.SIGTERM, _term)
    workdir = str(host.ROOT)
    host.set_persona_identity(host.ROOT, "orchestrator")
    host.acquire_orchestrator_lock(force)
    rec_path = host.sessions_dir() / f"{name}.json"
    try:
        if adopt:
            # Re-verified under the lock: the session may have changed meanwhile.
            rec_path, rec, verdict = orchestrator_adoption(host, selection)
            if not host.tmux_has_session(name, "tmux") or not verdict.ok:
                raise RuntimeError("orchestrator run: the live session changed before adoption; "
                                   "nothing was adopted or started. Run it again")
            print(f"orchestrator: adopting the live session {name} ({selection})")
            if rec.get("state") in host.SESSION_TERMINAL_STATES:
                # The old segment's exit is final; the adopted run is a new
                # usage segment, so restart downtime is never counted.
                rec.update(usage_segment_id=str(uuid.uuid4()), usage_started_at=host.usage_now(),
                           usage_boot_id=host.boot_id(), usage_monotonic_start_ms=host.monotonic_ms())
                for key in ("usage_end_boot_id", "usage_monotonic_end_ms"):
                    rec.pop(key, None)
                if rec.get("usage_attribution"):
                    rec["usage_attribution"] = [dict(rec["usage_attribution"][-1], at=rec["usage_started_at"])]
            # A verified legacy record is migrated to the selection it was read as.
            rec.setdefault("agent", selection.agent)
            rec.setdefault("control", selection.control)
            rec["ended_at"] = None; rec["exit_reason"] = None
            host.transition(rec_path, rec, "running", adopted_at=host.now())
            host.session_action(name, "wire_log", host.session_log_capture(host.log_path_of(rec_path)), check=False)
        else:
            host.session_reap()
            print(f"orchestrator: {decision.reason}")
            tier = host.orchestrator_selection_module().saved_tier(host.orchestrator_saved_state()[0])
            host.session_launch("orchestrator", None, workdir, False, None,
                           profile="orchestrator", prompt="orchestrator", agent=selection.agent,
                           resume=decision.conversation_id if decision.action == "resume" else None,
                           control=selection.control, tier=tier)
        warning = host.tmux_sandboxed_warning()
        if warning:
            print(f"WARN: {warning}")
        poll = float(host.scfg("orchestrator_poll_seconds", 5))
        established = False
        while host.tmux_has_session(name, "tmux"):
            if not established:
                established = _orchestrator_checkpoint_from(host, selection, rec_path)
            time.sleep(poll)
        _orchestrator_checkpoint_from(host, selection, rec_path)
        if rec_path.exists():
            rec = json.loads(rec_path.read_text())
            if rec.get("state") in host.SESSION_ACTIVE_STATES:
                host.transition(rec_path, rec, "stopped",
                           exit_reason="orchestrator tmux session exited")
        print("orchestrator: session exited")
    finally:
        host.release_orchestrator_lock()
    sys.exit(1)


def terminate_orchestrator_session(host, exit_reason="stopped by operator"):
    """End the owned runtime within the grace period (an interrupt, then a kill),
    keeping each selection's checkpoint: the conversation the record names is noted
    first, so a later start resumes it. A session that outlives the kill is a
    partial stop: it fails, and the record and the lock stay as evidence."""
    name = host.orchestrator_session_name()
    rec_path = host.orchestrator_sessions_dir() / f"{name}.json"
    try:
        rec = json.loads(rec_path.read_text()) if rec_path.exists() else None
    except ValueError:
        rec = None
    if isinstance(rec, dict) and rec.get("role") == "orchestrator":
        found = host.orchestrator_recovery_module().record_selection(rec, orchestrator_claude_verified(host, rec))
        if found and rec.get("working_dir") == str(host.ORCHESTRATOR_HOME):
            try:
                orchestrator_note_checkpoint(host, found, rec)
            except (OSError, ValueError, RuntimeError) as exc:
                print(f"WARN: orchestrator checkpoint not updated: {exc}", file=sys.stderr)
    substrate = host.session_backend("tmux")
    ref = host.record_backend_ref(rec) if isinstance(rec, dict) else name
    def terminate_local():
        if not substrate.exists(ref):
            return
        substrate.send_keys(ref, "ctrl+c", check=False)
        deadline = time.monotonic() + float(host.scfg("session_stop_grace_seconds", 10))
        while time.monotonic() < deadline and substrate.exists(ref):
            time.sleep(0.2)
        if substrate.exists(ref):
            print(f"orchestrator: {name} outlived the {host.scfg('session_stop_grace_seconds', 10)} s "
                  f"grace period; killing it")
            substrate.kill(ref)
        if substrate.exists(ref):
            raise RuntimeError(f"the orchestrator session {name} is still there after the kill: a "
                               f"partial stop. Its record and lock were kept; end it yourself "
                               f"(`tmux -L {host.scfg('session_tmux_socket', 'nogging')} kill-session -t "
                               f"{name}`), then run `scripts/nogg orchestrator stop` again")
    if (isinstance(rec, dict) and rec.get("role") == "orchestrator" and rec.get("control") == "happier"
            and rec.get("working_dir") == str(host.ORCHESTRATOR_HOME)):
        # Complete only on agreeing process and remote evidence (Decision 5).
        happier_stop(host, rec, terminate_local)
    else:
        terminate_local()
    if rec_path.exists():
        rec = json.loads(rec_path.read_text())
        if rec.get("state") in host.SESSION_ACTIVE_STATES:
            host.transition(rec_path, rec, "stopped", exit_reason=exit_reason)
    host.release_orchestrator_lock()


def orchestrator_stop(host):
    unit = host.orchestrator_unit()
    host._systemctl("stop", unit)
    host._systemctl("disable", unit)
    terminate_orchestrator_session(host, "stopped by operator")
    print(f"orchestrator: stopped and disabled ({unit}); each selection's checkpoint is kept")


def orchestrator_restart(host, supervisor_only=False, before_stop=None):
    """`before_stop`, when given, runs after every check and right before the stop: a model
    switch records its choice there, so a refusal leaves it unrecorded."""
    if host.is_inside_orchestrator_session():
        raise RuntimeError("refusing to restart orchestrator from within its own session "
                           "(terminating the session would abort before restart completes); "
                           "run 'scripts/nogg orchestrator restart' from an external shell")
    unit = host.orchestrator_unit()
    # The supervisor that comes back reads the canonical selection: refuse a state or
    # selection it would refuse, before the working one is stopped.
    selection = orchestrator_selection(host)
    refusal = host.orchestrator_selection_module().launch_refusal(selection)
    if refusal:
        raise RuntimeError(f"orchestrator restart: {refusal}")
    module = host.orchestrator_recovery_module()
    name = host.orchestrator_session_name()
    if supervisor_only:
        # Only the supervisor restarts: the live runtime must be one it will adopt.
        if host.tmux_has_session(name, "tmux"):
            _rec_path, _rec, verdict = orchestrator_adoption(host, selection)
            if not verdict.ok:
                raise RuntimeError(f"orchestrator restart --supervisor-only: "
                                   f"{module.adoption_refusal(name, verdict, host.scfg('session_tmux_socket', 'nogging'))}")
        res = host._systemctl("restart", unit)
        if res.returncode:
            raise RuntimeError(f"systemctl --user restart {unit} failed: "
                               f"{res.stderr.strip() or res.stdout.strip()}")
        print(f"orchestrator: restarted the supervisor ({unit}); it adopts the live session")
        return
    # A full restart relaunches the runtime: preflight it and decide its resume from
    # the live record's checkpoint before anything stops.
    orchestrator_preflight(host, selection)
    rec_path = host.orchestrator_sessions_dir() / f"{name}.json"
    if host.tmux_has_session(name, "tmux"):
        _rec_path, rec, verdict = orchestrator_adoption(host, selection)
        if not verdict.ok:
            raise RuntimeError(f"orchestrator restart: {module.adoption_refusal(name, verdict, host.scfg('session_tmux_socket', 'nogging'))}")
        _orchestrator_checkpoint_from(host, selection, rec_path)
    decision = orchestrator_resume_decision(host, selection)
    if decision.action == "refuse":
        raise RuntimeError(f"orchestrator restart: {decision.reason}; the running orchestrator "
                           f"was not stopped")
    if before_stop:
        before_stop(decision)
    host._systemctl("stop", unit)
    terminate_orchestrator_session(host, "restarted by operator")
    res = host._systemctl("start", unit)
    if res.returncode:
        raise RuntimeError(f"systemctl --user start {unit} failed: "
                           f"{res.stderr.strip() or res.stdout.strip()}")
    print(f"orchestrator: restarted ({unit})")


def orchestrator_cmd(host, args):
    if args.orchestrator_command == "child":
        import child_closeout
        child_closeout.run(host, args)
    elif args.orchestrator_command == "run": orchestrator_run(host, args.force)
    elif args.orchestrator_command == "model": orchestrator_model(host, args.json, args.set)
    elif args.orchestrator_command == "start": orchestrator_start(host, args.agent, args.control)
    elif args.orchestrator_command == "status": orchestrator_status(host, args.json)
    elif args.orchestrator_command == "stop": orchestrator_stop(host)
    elif args.orchestrator_command == "restart": orchestrator_restart(host, supervisor_only=args.supervisor_only)
