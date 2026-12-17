"""Read-only, versioned JSON API for the Nogging Console.

The module contains no dependency on scripts/nogg. All access to repository
state is supplied by the CLI as readers so the data contract stays testable.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import re
from typing import Any, Callable

import hidden_chars

API_VERSION = 1
VERBS = ("version", "caller", "sessions", "watch", "session", "output", "chat", "chat-unread", "routing", "capabilities",
         "tickets", "ticket", "roadmap", "attention", "delivery", "discoveries", "usage", "insights", "work-record", "loops", "release", "health", "question", "plan", "diff")
# The one session state (design Decision 2 of console-flow-and-graph). The three words every
# page, count and card uses; `status` stays the note after the word.
SESSION_STATES = ("running", "idle", "ended")
OPEN_LIFECYCLE = frozenset({"starting", "running", "idle"})
TERMINAL_LIFECYCLE = frozenset({"stopped", "failed", "ended", "exited", "done", "completed", "killed"})
ALLOWED_STATUS = {"working", "idle", "limit", "blocked", "needs_input", "done", "stopped", "failed", "unknown"}


def clean(value: Any, redact: Callable[[str], str], scrub_secrets: Callable[[str], str], *, limit: int = 1024):
    """Clean every externally sourced string, bounded before applying patterns."""
    if not isinstance(value, str):
        return None
    value = value[:limit * 4]
    value = scrub_secrets(redact(value))
    value = " ".join(hidden_chars.clean(value, replace=" ").split())
    return value[:limit]


def envelope(data: dict[str, Any] | None = None, *, error: dict[str, str] | None = None,
             now: Callable[[], datetime] = lambda: datetime.now(timezone.utc)) -> dict[str, Any]:
    stamp = now().astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    result: dict[str, Any] = {"api_version": API_VERSION, "generated_at": stamp}
    result["error" if error is not None else "data"] = error if error is not None else data
    return result


def version_data(root: str, state_dir: str, nogging_version: str,
                 redact: Callable[[str], str] = lambda s: s,
                 scrub_secrets: Callable[[str], str] = lambda s: s,
                 notifications: Any = False, notifications_contact: Any = None) -> dict[str, Any]:
    """`notifications` is `console.notifications` (console-agentic-ux Decision 10): only the literal
    `true` turns the Console's push notifications on. `notifications_contact` is
    `console.notifications_contact`, reported only when `valid_contact` accepts it."""
    return {"supported": [API_VERSION],
            "nogging_version": clean(nogging_version, redact, scrub_secrets),
            "root": clean(root, redact, scrub_secrets),
            "console_state_dir": clean(state_dir, redact, scrub_secrets),
            "notifications": notifications is True,
            "notifications_contact": valid_contact(notifications_contact)}


CONTACT_LIMIT = 256


_HOST_NAME = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\Z")
_LOCAL_PART = re.compile(r"[A-Za-z0-9._+-]{1,64}\Z")
_PORT = re.compile(r"[0-9]{1,5}\Z")


def valid_contact(value: Any) -> str | None:
    """The push contact (RFC 8292 `sub`, architecture-improvements-16 Decision 3), else None.

    Only printable ASCII without space or backslash (architecture-improvements-17 Decision 3).
    Either `mailto:` with a local part of 1-64 letters, digits, `.`, `_`, `+` or `-`, one `@` and
    a host name; or `https://` with a host name, an optional port 1-65535 and an optional path,
    with no `@` anywhere. At most 256 characters. The
    Console applies the same rule (console/server/notifications/push.js `validContact`)."""
    if not isinstance(value, str) or not value or len(value) > CONTACT_LIMIT:
        return None
    if any(not 0x21 <= ord(ch) <= 0x7e for ch in value) or "\\" in value:
        return None
    if value.startswith("mailto:"):
        local, at, host = value[len("mailto:"):].partition("@")
        if not at or not _LOCAL_PART.match(local) or not _HOST_NAME.match(host):
            return None
        return value
    if value.startswith("https://"):
        if "@" in value:
            return None
        authority = value[len("https://"):].split("/", 1)[0]
        host, colon, port = authority.partition(":")
        if not _HOST_NAME.match(host):
            return None
        if colon and not (_PORT.match(port) and 1 <= int(port) <= 65535):
            return None
        return value
    return None


CALLER_CLASSES = ("orchestrator", "session", "operator", "unknown")


def caller_class(session: dict[str, Any] | None, operator_refusal: str | None, *,
                 orchestrator_name: str | None, proof_failed: bool = False) -> str:
    """The caller class of design Decision 12, decided only from the proven record.

    `session` is the record that process ancestry proved, or None; `proof_failed`
    is true when the proof was ambiguous or a session name in the environment was
    not confirmed by ancestry. A claimed name therefore never makes a class.
    """
    if proof_failed:
        return "unknown"
    if isinstance(session, dict):
        if (session.get("role") == "orchestrator" and session.get("profile") == "orchestrator"
                and session.get("floor_lifted") is True and isinstance(orchestrator_name, str)
                and orchestrator_name and session.get("name") == orchestrator_name):
            return "orchestrator"
        return "session"
    return "operator" if operator_refusal is None else "unknown"


def caller_data(session: dict[str, Any] | None, operator_refusal: str | None,
                redact: Callable[[str], str], scrub_secrets: Callable[[str], str], *,
                orchestrator_name: str | None = None, proof_failed: bool = False) -> dict[str, Any]:
    supervised = isinstance(session, dict) and not proof_failed
    data: dict[str, Any] = {"supervised": supervised,
                            "class": caller_class(session if supervised else None, operator_refusal,
                                                  orchestrator_name=orchestrator_name,
                                                  proof_failed=proof_failed)}
    if supervised:
        data.update(name=clean(session.get("name"), redact, scrub_secrets, limit=120),
                    role=clean(session.get("role"), redact, scrub_secrets, limit=80))
    data["operator_terminal"] = {"ok": operator_refusal is None}
    if operator_refusal:
        data["operator_terminal"]["reason"] = clean(operator_refusal, redact, scrub_secrets, limit=300)
    return data


def _group(role: str) -> str:
    if role == "orchestrator":
        return "orchestrator"
    if role == "planning":
        return "planning"
    if role == "loop":
        return "loop"
    return "execution"


def _moment(value: Any) -> float | None:
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp()
    except (TypeError, ValueError, OverflowError):
        return None


def signal_decides(classification: dict[str, Any], signal: dict[str, Any] | None) -> bool:
    """Whether a `done` or `blocked` signal decides the status (design Decision 5).

    It does unless the live classification carries evidence (`evidence_at`, the time of
    the event that decided it) that is newer than the signal: a Lead that signalled
    `blocked` and was resumed is working, not blocked. A signal or evidence without a
    readable time cannot be compared, so the signal decides, as it always did."""
    if not isinstance(signal, dict) or signal.get("event") not in ("done", "blocked"):
        return False
    evidence, stamp = _moment(classification.get("evidence_at")), _moment(signal.get("timestamp"))
    return not (evidence is not None and stamp is not None and stamp < evidence)


def record_open(record: dict[str, Any]) -> bool:
    """Whether a session record can still be a live session: no end time and a lifecycle that is
    not terminal. A cheap test of the record alone, before any backend or event read; the answer
    to "is it ended?" is `session_state`, which also weighs the live classification."""
    if not isinstance(record, dict) or record.get("ended_at"):
        return False
    return str(record.get("state") or "").lower() in OPEN_LIFECYCLE


def session_state(record: dict[str, Any], classification: dict[str, Any] | None, status: str) -> str:
    """The one session state: `ended`, `running` or `idle`. Pure.

    `ended` when the record has an end time, its lifecycle is terminal, or the live classification
    proves the process gone. `running` when not ended and a turn is in progress (the status is
    `working`, which includes waiting on background work) or the session is starting. `idle`
    otherwise: waiting for input, at a usage limit, after a `done` or `blocked` signal, or with an
    unknown live status."""
    lifecycle = str(record.get("state") or "").lower()
    if (record.get("ended_at") or lifecycle in TERMINAL_LIFECYCLE
            or (classification or {}).get("state") == "ended"):
        return "ended"
    if status == "working" or lifecycle == "starting":
        return "running"
    return "idle"


def _status(classification: dict[str, Any], signal: dict[str, Any] | None, lifecycle: str) -> tuple[str, str, str | None]:
    state = classification.get("state", "unknown")
    source = classification.get("source", "record")
    until = classification.get("until")
    decided = signal_decides(classification, signal)
    if decided:
        state = signal["event"]
        source = "record"
    mapping = {"ended": "stopped" if lifecycle == "stopped" else "failed" if lifecycle == "failed" else "done",
               "waiting_background": "working", "none": "unknown"}
    state = mapping.get(state, state)
    if state == "done" and not decided and lifecycle in ("starting", "running", "idle"):
        # A record that still says running or idle is never `done` from the record alone: the
        # session's backend not answering (SPEC-yxro) is not completion. Only a fresh signal is.
        state, source = "unknown", "record"
    if state not in ALLOWED_STATUS:
        state = "unknown"
    if source not in {"event", "rollout", "herdr", "pane", "record"}:
        source = "record"
    return state, source, until if state == "limit" else None


def _session_entry(record: dict[str, Any], classification: dict[str, Any], signal: dict[str, Any] | None,
                   redact: Callable[[str], str], scrub_secrets: Callable[[str], str]) -> dict[str, Any]:
    role = record.get("role") or "unknown"
    state, source, until = _status(classification, signal, record.get("state", ""))
    name = clean(record.get("name"), redact, scrub_secrets, limit=120)
    parent = None
    if str(role).startswith("specialist:"):
        parent = None
    workdir = record.get("working_dir") or record.get("cwd") or record.get("workdir")
    basename = workdir.rstrip("/").rsplit("/", 1)[-1] if isinstance(workdir, str) else None
    reason = (signal or {}).get("excerpt") or record.get("exit_reason")
    if isinstance(reason, str):
        reason = reason.splitlines()[0] if reason.splitlines() else ""
    result = {
        "name": name, "role": clean(role, redact, scrub_secrets, limit=80),
        "group": _group(role), "parent": parent,
        "bead_id": clean(record.get("bead_id"), redact, scrub_secrets, limit=80),
        "planning_id": clean(record.get("planning_id"), redact, scrub_secrets, limit=120),
        "harness": clean(record.get("agent") or "claude", redact, scrub_secrets, limit=40),
        "backend": clean(record.get("backend") or "tmux", redact, scrub_secrets, limit=40),
        "requested_model": clean(record.get("requested_model"), redact, scrub_secrets, limit=120),
        "reasoning_effort": clean(record.get("reasoning_effort"), redact, scrub_secrets, limit=40),
        "tier": clean(record.get("selection_tier"), redact, scrub_secrets, limit=40),
        "profile_label": clean("FULL-ACCESS" if record.get("floor_lifted") else record.get("profile"), redact, scrub_secrets, limit=80),
        "lifecycle_state": clean(record.get("state"), redact, scrub_secrets, limit=40),
        "state": session_state(record, classification, state),
        "status": state, "status_source": source,
        "started_at": clean(record.get("started_at"), redact, scrub_secrets, limit=50),
        "ended_at": clean(record.get("ended_at"), redact, scrub_secrets, limit=50),
        "exit_reason": clean(reason, redact, scrub_secrets, limit=300),
        "working_directory": clean(basename, redact, scrub_secrets, limit=120),
    }
    if until:
        result["limit_reset_at"] = clean(until, redact, scrub_secrets, limit=50)
    return result


session_entry = _session_entry


def unmanaged_from_workspace(workspaces: list[dict[str, Any]], panes: list[dict[str, Any]],
                             repository_slug: str, managed_names: set[str]) -> list[dict[str, Any]]:
    """Select agent panes only from this repository's named workspace."""
    workspace_ids = {w.get("workspace_id") for w in workspaces
                     if isinstance(w, dict) and w.get("label") == repository_slug}
    result = []
    for pane in panes:
        if not isinstance(pane, dict) or pane.get("workspace_id") not in workspace_ids:
            continue
        if pane.get("label") in managed_names:
            continue
        agent = pane.get("agent") or pane.get("harness")
        if isinstance(agent, dict):
            agent = agent.get("name") or agent.get("harness")
        if not agent:
            continue
        result.append({"harness": agent, "status": pane.get("agent_status", "unknown"),
                       "working_directory": pane.get("cwd"),
                       "terminal_title": pane.get("terminal_title") or pane.get("title")})
    return result


def sessions_data(records: list[dict[str, Any]], classify: Callable[[dict[str, Any]], dict[str, Any]],
                  latest_signal: Callable[[dict[str, Any]], dict[str, Any] | None],
                  unmanaged: Callable[[set[str]], list[dict[str, Any]]],
                  redact: Callable[[str], str], scrub_secrets: Callable[[str], str],
                  now: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
                  last_output: Callable[[dict[str, Any]], str | None] | None = None) -> dict[str, Any]:
    """Build the allow-listed, grouped session snapshot from injected readers.

    `last_output`, when given, is read once here for each `running` session and shared by every
    client: its one-line, already scrubbed answer becomes the entry's `last_output`."""
    current = now().astimezone(timezone.utc)
    window = timedelta(hours=24)
    listed = []
    for rec in records:
        if not isinstance(rec, dict) or not rec.get("name"):
            continue
        if not record_open(rec):
            # Decide from the record alone, before any backend or event read: a terminal
            # record older than the window (or with no usable end time) costs nothing.
            try:
                age = current - datetime.fromisoformat(str(rec.get("ended_at")).replace("Z", "+00:00"))
            except (TypeError, ValueError, OverflowError):
                continue
            if age > window:
                continue
        listed.append(rec)
    included = []
    for rec in listed:
        classification = classify(rec)
        signal = latest_signal(rec)
        entry = _session_entry(rec, classification or {}, signal, redact, scrub_secrets)
        if last_output is not None and entry["state"] == "running":
            try:
                line = last_output(rec)
            except Exception:
                line = None
            entry["last_output"] = clean(line, redact, scrub_secrets, limit=120) if line else None
        included.append(entry)
    first_record = {}
    for rec in records:
        if isinstance(rec, dict):
            first_record.setdefault(rec.get("name"), rec)
    lead_of = {}
    for item in included:
        if item["role"] == "lead":
            lead_of.setdefault(item.get("bead_id"), item["name"])
    for item in included:
        if item["role"].startswith("specialist:"):
            item["parent"] = lead_of.get(first_record.get(item["name"], {}).get("bead_id"))
    groups = {key: [] for key in ("orchestrator", "planning", "execution", "loop")}
    for item in included:
        groups[item["group"]].append(item)
    for group in groups.values():
        group.sort(key=lambda s: (s["state"] == "ended", s["name"] or ""))
    managed_names = {rec.get("name") for rec in records if isinstance(rec, dict)}
    unmanaged_items = []
    try:
        for agent in unmanaged(managed_names):
            if not isinstance(agent, dict):
                continue
            status = agent.get("status") or "unknown"
            if status not in {"idle", "working", "blocked", "done", "unknown"}:
                status = "unknown"
            unmanaged_items.append({"harness": clean(agent.get("harness"), redact, scrub_secrets, limit=40),
                                    "status": clean(status, redact, scrub_secrets, limit=40),
                                    "working_directory": clean((agent.get("working_directory") or "").rstrip("/").rsplit("/", 1)[-1], redact, scrub_secrets, limit=120),
                                    "terminal_title": clean(agent.get("terminal_title"), redact, scrub_secrets, limit=120)})
    except Exception:
        unmanaged_items = []
    return {"groups": groups, "unmanaged": unmanaged_items}


def loops_data(entries: list[dict[str, Any]], redact: Callable[[str], str],
               scrub_secrets: Callable[[str], str]) -> dict[str, Any]:
    """The `data` of `nogg api loops`: each loop definition with its state, schedule, last and next
    run, as `nogg loop list` reads them. Loops are not sessions and carry no prompt, no host and
    no person; every string is cleaned."""
    def text(value: Any, limit: int = 120):
        return clean(value, redact, scrub_secrets, limit=limit)

    def moment(value: Any):
        return text(value, 50) if _moment(value) is not None else None

    out = []
    for entry in entries:
        if not isinstance(entry, dict) or not entry.get("name"):
            continue
        schedule = entry.get("schedule") if isinstance(entry.get("schedule"), dict) else {}
        every, at = schedule.get("every"), schedule.get("at")
        when = (f"every {every}" if isinstance(every, str) else
                "at " + ", ".join(str(x) for x in at) if isinstance(at, list) else None)
        out.append({"name": text(entry.get("name")), "state": text(entry.get("state"), 80),
                    "schedule": text(when, 120), "mode": text(entry.get("mode"), 20),
                    "target": text(entry.get("target"), 80),
                    "last_run_at": moment(entry.get("last_run_at")), "last_outcome": text(entry.get("last_outcome"), 40),
                    "next_at": moment(entry.get("next_at"))})
    return {"loops": out}


def not_implemented(verb: str) -> dict[str, Any]:
    return envelope(error={"code": "not_implemented", "message": f"The {verb} API is not implemented yet."})

