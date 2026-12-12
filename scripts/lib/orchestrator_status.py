"""What `orchestrator status`, `session list`, `doctor` and `recover` report about the
orchestrator (dual-runtime-orchestrator, design Decision 6).

Pure: scripts/nogg observes the selection, the trust configuration, the live record and the
usage source, and passes them in as plain values; nothing here reads or writes a file or
runs a runtime. One document (versioned JSON, `schemas/orchestrator-status/v1`) is built
once and rendered three ways: the text of `orchestrator status`, the one line `doctor`
prints and the indented line under an orchestrator record in `session list` and `recover`.
Every surface therefore says the same thing about the same selection.

Honesty rules the document keeps: the authority comes from the live record, never from the
selection alone; a floor is "retained" only when the launch verified its rules; exact resume
is "verified" only for a selection whose resume by recorded ID is verified in this version;
and usage is either attributed to one exact runtime source or reported unknown, never zero
and never another session's totals.
"""
from __future__ import annotations

SCHEMA_VERSION = 1
FLOORS = ("retained", "unverified", "lifted", "none")
READINESS_PARTS = ("process", "backend", "remote")
# What a selection's authority is designed to be, shown while no session is live.
EXPECTED_AUTHORITY = {"claude": "FULL-ACCESS", "codex": "HOST-ACCESS (command floor retained)"}
RESUME_NOTE = ("an established conversation is not resumed after a crash, restart, reboot or switch "
               "back (TASK-DRO-009); start a new one with `scripts/nogg orchestrator start` after "
               "`docs/using-with-codex.md` *Recovery*")
NO_SOURCE = "no attributable usage source"


def floor_state(record: dict | None) -> str:
    """The retained-floor status of a record: `lifted` (Claude's FULL-ACCESS exception),
    `retained` (Codex host access whose launch verified its execpolicy rules),
    `unverified` (host access without that proof) or `none` (an ordinary session, or
    no session)."""
    if not isinstance(record, dict):
        return "none"
    agent = record.get("agent") or "claude"
    if record.get("floor_lifted") and agent == "claude":
        return "lifted"
    authority = record.get("authority")
    if agent == "codex" and isinstance(authority, dict) and authority.get("host_access"):
        rules = authority.get("rules")
        verified = isinstance(rules, dict) and rules.get("loaded") == "verified"
        return "retained" if verified else "unverified"
    return "none"


def usage_block(runtime: str, source_id: str | None, source_kind: str | None = None) -> dict:
    """Usage attribution only: `attributed` to one exact runtime conversation, or `unknown`.
    No token figure is invented or borrowed; a total belongs to `scripts/nogg usage`."""
    if not source_id:
        return {"state": "unknown", "runtime": runtime, "source": None, "reason": NO_SOURCE}
    return {"state": "attributed", "runtime": runtime, "source": source_kind or f"{runtime} conversation",
            "source_id": source_id, "reason": None}


def build(*, selection, source: str, problem: str | None, service: dict, lock: dict, trust,
          prerequisites: list, exact_resume: bool, checkpoint: dict | None,
          stop_unreconciled: str | None, session: dict | None, usage: dict | None) -> dict:
    """The status document. `selection` has `.agent`/`.control`; `trust` has
    `.status`/`.detail`; `session` is None or {record, state, readiness, conversation_id,
    remote_session_id, link, model}; `lock` is {state, host, pid, created_at}."""
    record = session["record"] if session else None
    authority_label = None
    if record:
        from orchestrator_authority import record_label       # one label, one definition
        authority_label = record_label(record)
    expected = EXPECTED_AUTHORITY.get(selection.agent)
    live = None
    if session:
        live = {"name": record.get("name"), "state": session["state"],
                "started_at": record.get("started_at"), "agent": record.get("agent") or "claude",
                "control": record.get("control") or "native", "model": session.get("model"),
                "profile": session.get("profile"),
                "conversation_id": session.get("conversation_id"),
                "remote_session_id": session.get("remote_session_id"), "link": session.get("link"),
                "readiness": session.get("readiness"), "exit_reason": record.get("exit_reason")}
    ready = (live["readiness"] or {}).get("ready") if live else None   # None: not observed
    return {
        "schema_version": SCHEMA_VERSION,
        "selection": {"agent": selection.agent, "control": selection.control, "source": source,
                      "problem": problem},
        "service": {"unit": service.get("unit"), "enabled": service.get("enabled"),
                    "active": service.get("active"), "linger": bool(service.get("linger"))},
        "lock": {"state": lock.get("state"), "host": lock.get("host"), "pid": lock.get("pid"),
                 "created_at": lock.get("created_at")},
        "trust": {"status": trust.status, "ok": bool(trust.ok), "detail": trust.detail},
        "prerequisites": {"met": not prerequisites, "problems": list(prerequisites)},
        "authority": {"label": authority_label, "expected": expected,
                      "floor": floor_state(record)},
        "resume": {"exact_verified": bool(exact_resume),
                   "checkpoint": ({"conversation_id": checkpoint.get("conversation_id"),
                                   "established": bool(checkpoint.get("established"))}
                                  if checkpoint else None),
                   "note": None if exact_resume else RESUME_NOTE},
        "stop": {"unreconciled": stop_unreconciled},
        "session": live,
        "ready": ready,
        "usage": usage or usage_block(selection.agent, None),
    }


# --- text ------------------------------------------------------------------------------

def _selection_text(doc: dict) -> str:
    sel = doc["selection"]
    if sel["source"] == "unusable":
        return f"unusable state ({sel['problem']})"
    return f"{sel['agent']}/{sel['control']}" + (" (none saved)" if sel["source"] == "default" else "")


def _readiness_text(readiness: dict | None) -> str:
    if not readiness:
        return "not observed"
    parts = ", ".join(f"{name} {readiness[name]}" for name in READINESS_PARTS if name in readiness)
    ready = readiness.get("ready")
    return parts + {True: " (ready)", False: " (not ready)"}.get(ready, " (readiness not observed)")


def _authority_text(doc: dict) -> str:
    auth = doc["authority"]
    label = auth["label"] or "none (ordinary)"
    return f"{label}, floor {auth['floor']}"


def _resume_text(doc: dict) -> str:
    sel = doc["selection"]
    if doc["resume"]["exact_verified"]:
        return "exact resume verified"
    return f"exact resume not verified for {sel['agent']}/{sel['control']}"


def _usage_text(usage: dict) -> str:
    if usage["state"] == "attributed":
        return f"attributed to {usage['source']} {usage['source_id']}"
    return f"unknown ({usage['reason']})"


def lines(doc: dict) -> list[str]:
    """The indented detail lines `orchestrator status` prints below its header."""
    out = [f"  selection: {_selection_text(doc)}"]
    trust = doc["trust"]
    out.append(f"  trust:   {trust['status']} ({trust['detail']})")
    pre = doc["prerequisites"]
    out.append("  prerequisites: met" if pre["met"] else
               "  prerequisites: NOT met; `orchestrator start` would refuse:")
    out.extend(f"    - {problem}" for problem in pre["problems"])
    lock = doc["lock"]
    if lock["state"] == "free":
        out.append("  lock:    free")
    elif lock["state"] == "stale":
        out.append(f"  lock:    stale (held by {lock['host'] or '?'} pid {lock['pid'] or '?'})")
    else:
        out.append(f"  lock:    held by {lock['host'] or '?'} pid {lock['pid'] or '?'} "
                   f"(created {lock['created_at'] or '?'})")
    resume = doc["resume"]
    checkpoint = resume["checkpoint"]
    if checkpoint and checkpoint["conversation_id"]:
        out.append(f"  checkpoint: conversation {checkpoint['conversation_id']}"
                   f" ({'established' if checkpoint['established'] else 'not established'})")
    out.append(f"  authority: {_authority_text(doc)}"
               + ("" if doc["authority"]["label"] else f" (designed: {doc['authority']['expected']})"))
    if resume["note"]:
        out.append(f"  exact resume: not verified for {doc['selection']['agent']}/"
                   f"{doc['selection']['control']}: {resume['note']}")
    else:
        out.append("  exact resume: verified")
    if doc["stop"]["unreconciled"]:
        out.append(f"  stop:    unverified; {doc['stop']['unreconciled']}")
    out.append(f"  usage:   {_usage_text(doc['usage'])}")
    return out


def session_lines(doc: dict) -> list[str]:
    """The `session:` block of `orchestrator status`, or its absence."""
    live = doc["session"]
    if not live:
        return ["  session: no live orchestrator session"]
    auth = doc["authority"]
    out = [f"  session: {live['name']} {live['agent']} {auth['label'] or live['profile'] or '-'} {live['state']} "
           f"(started {live['started_at']})",
           f"  model:   {live['model'] or '-'}"]
    wrapped = live["control"] == "happier"
    out.append(f"  {'codex conversation' if wrapped else 'conversation'}: "
               f"{live['conversation_id'] or 'not recorded yet'}")
    if wrapped:
        remote = (live["readiness"] or {}).get("remote")
        out.append(f"  remote:  {live['remote_session_id']} (open exactly this session in Happier)"
                   if live["remote_session_id"] else "  remote:  no Happier session registered yet"
                   if remote == "not-registered" else
                   "  remote:  unknown: Happier could not be asked which session this launch registered")
        if live["link"]:
            out.append(f"  link:    {live['link']}")
    out.append(f"  readiness: {_readiness_text(live['readiness'])}")
    if live["exit_reason"]:
        out.append(f"  exit reason: {live['exit_reason']}")
    return out


def summary(doc: dict) -> str:
    """The one line `doctor` prints and `session list` / `recover` print under the record."""
    live = doc["session"]
    sel = doc["selection"]
    parts = [f"selection {sel['agent']}/{sel['control']}",
             f"trust {doc['trust']['status']}",
             f"authority {doc['authority']['label'] or 'none'}",
             f"floor {doc['authority']['floor']}",
             _resume_text(doc)]
    if live:
        parts.append("ready " + {True: "yes", False: "no"}.get(doc["ready"], "unobserved"))
        if live["conversation_id"]:
            parts.append(f"conversation {live['conversation_id']}")
        if live["remote_session_id"]:
            parts.append(f"remote {live['remote_session_id']}")
        if live["exit_reason"]:
            parts.append(f"exit reason {live['exit_reason']}")
    parts.append(f"usage {doc['usage']['state']}")
    return "; ".join(parts)
