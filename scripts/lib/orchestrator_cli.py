"""Orchestrator CLI helpers, with live launcher state supplied by the host."""
import json
import os
from pathlib import Path
import subprocess
import sys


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
