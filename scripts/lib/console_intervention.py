"""Bounded controls for one live Lead (console-product-workspace §7).

This module contains only decisions over facts supplied by the CLI. It never
reads a session, sends text, stops a process or writes a receipt. The CLI must
rebuild the view immediately before every effect and compare the launch,
Bead, task and worktree snapshot with the owner's confirmed preview.
"""
from __future__ import annotations

import hashlib
import json
import re
from typing import Any

SESSION = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
BEAD = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")
TASK = re.compile(r"^TASK-[A-Z0-9-]{1,40}$")
INSTANCE = re.compile(r"^[0-9a-f]{16}$")
TEXT_BYTES = 2048
PATH_CHARS = 180
CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f\u2028\u2029]")
INVISIBLE = re.compile("[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]")


class Refused(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code, self.message = code, message


def owner_matches(record_owner: Any, expected_owner: Any) -> bool:
    """Only a Lead recorded under the Console process's operator identity is actionable."""
    return (isinstance(record_owner, str) and bool(record_owner.strip())
            and isinstance(expected_owner, str) and bool(expected_owner.strip())
            and record_owner == expected_owner)


def stop_failure_receipt(*, refused_before_effect: bool) -> str | None:
    """A known pre-effect refusal is retryable; an ambiguous stop stays consumed."""
    return None if refused_before_effect else "unknown"


def _digest(*parts: str) -> str:
    return hashlib.sha256("\0".join(parts).encode("utf-8")).hexdigest()


def instance_of(record: dict[str, Any]) -> str:
    launch = "|".join(str(record.get(key) or "") for key in ("started_at", "session_pid_start"))
    return _digest("instance", str(record.get("name") or ""), launch)[:16]


def task_of(record: dict[str, Any]) -> str | None:
    labels = record.get("labels")
    tasks = [label[len("openspec:task:"):] for label in labels or []
             if isinstance(label, str) and label.startswith("openspec:task:")]
    return tasks[0] if len(tasks) == 1 and TASK.fullmatch(tasks[0]) else None


def preview(record: dict[str, Any] | None, *, live: bool, owner_known: bool,
            dirty: dict[str, Any] | None = None, task: str | None = None) -> dict[str, Any]:
    """A minimal owner-facing target and stop preview; unknown facts fail closed."""
    reason = None
    name = record.get("name") if isinstance(record, dict) else None
    bead = record.get("bead_id") if isinstance(record, dict) else None
    task = task if task is not None else (task_of(record) if isinstance(record, dict) else None)
    agent = record.get("agent") if isinstance(record, dict) else None
    role = record.get("role") if isinstance(record, dict) else None
    if not isinstance(name, str) or not SESSION.fullmatch(name):
        reason = "unknown_session"
    elif not live:
        reason = "ended"
    elif role != "lead":
        reason = "not_lead"
    elif not isinstance(bead, str) or not BEAD.fullmatch(bead) or task is None:
        reason = "unknown_task"
    elif not owner_known:
        reason = "unknown_ownership"
    elif (agent not in ("claude", "codex", "pi")
          or record.get("control") in ("happier", "pane-unverified")):
        reason = "unsupported_transport"
    elif dirty is None or dirty.get("known") is not True:
        reason = "worktree_unknown"
    paths = dirty.get("paths", []) if isinstance(dirty, dict) else []
    safe_paths = [p[:PATH_CHARS] for p in paths[:30] if isinstance(p, str) and p and not p.startswith("/")]
    return {
        "session": name if isinstance(name, str) else "",
        "instance": instance_of(record) if isinstance(record, dict) else "",
        "bead": bead if isinstance(bead, str) and BEAD.fullmatch(bead) else None,
        "task": task,
        "role": role if isinstance(role, str) else None,
        "agent": agent if isinstance(agent, str) else None,
        "active": reason is None,
        "reason": reason,
        "worktree": {"state": "dirty" if safe_paths else "clean" if dirty and dirty.get("known") else "unknown",
                     "paths": safe_paths,
                     "fingerprint": dirty.get("fingerprint") if isinstance(dirty, dict) else None},
    }


def check_fields(fields: dict[str, Any], *, action: str) -> tuple[dict[str, Any], str | None]:
    """Validate the single named operation and return canonical fields + guidance text."""
    if action not in ("steer", "stop"):
        raise Refused("bad_field", "choose bounded guidance or explicit stop")
    allowed = {"session", "instance", "bead", "task", "confirmed", "text" if action == "steer" else "worktree"}
    if set(fields) != allowed:
        raise Refused("bad_field", "the action contains fields outside its confirmed preview")
    session, instance, bead, task = (fields.get(k) for k in ("session", "instance", "bead", "task"))
    if not isinstance(session, str) or not SESSION.fullmatch(session):
        raise Refused("bad_field", "name one managed Lead")
    if not isinstance(instance, str) or not INSTANCE.fullmatch(instance):
        raise Refused("bad_field", "name the launch shown in the preview")
    if not isinstance(bead, str) or not BEAD.fullmatch(bead) or not isinstance(task, str) or not TASK.fullmatch(task):
        raise Refused("bad_field", "name the Bead and planned task shown in the preview")
    result = {"session": session, "instance": instance, "bead": bead, "task": task}
    if action == "steer":
        text = fields.get("text")
        if not isinstance(text, str) or not text.strip():
            raise Refused("bad_field", "guidance needs text")
        if len(text.encode("utf-8")) > TEXT_BYTES:
            raise Refused("too_long", f"guidance is limited to {TEXT_BYTES} bytes")
        if CONTROL.search(text) or INVISIBLE.search(text):
            raise Refused("bad_field", "guidance cannot contain control or invisible characters")
        if fields.get("confirmed") is not True:
            raise Refused("confirmation_required", "review and confirm the exact guidance first")
        result["text"] = text.strip()
        return result, text.strip()
    if fields.get("confirmed") is not True:
        raise Refused("confirmation_required", "review and confirm the stop and preserved work first")
    fingerprint = fields.get("worktree")
    if not isinstance(fingerprint, str) or not re.fullmatch(r"[0-9a-f]{64}", fingerprint):
        raise Refused("bad_field", "stop needs a known worktree preview")
    result["worktree"] = fingerprint
    return result, None


def digest(action: str, fields: dict[str, Any]) -> str:
    canonical = json.dumps({"action": action, **fields}, sort_keys=True, ensure_ascii=False,
                           separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def receipt_key(session: str, instance: str, action: str, digest_value: str) -> str:
    return _digest("intervention", session, instance, action, digest_value)[:32]


def prior_decision(prior: dict[str, Any] | None, action: str, digest_value: str) -> str:
    """Return a stored outcome or fail closed; an interrupted pending action is never replayed."""
    if prior is None:
        return "send"
    if prior.get("action") != action or prior.get("digest") != digest_value:
        raise Refused("receipt_conflict", "this confirmed action has a conflicting receipt")
    state = prior.get("state")
    if state == "pending" or state not in ("queued", "started", "unknown", "stopped"):
        return "unknown"
    return state


def check_target(view: dict[str, Any], fields: dict[str, Any], *, action: str,
                 current_fingerprint: str | None = None) -> None:
    if not view.get("active"):
        raise Refused(view.get("reason") or "not_eligible", "the Lead or its ownership is no longer verified")
    if any(fields.get(key) != view.get(key) for key in ("session", "instance", "bead", "task")):
        raise Refused("stale", "the worker or task changed; review a fresh preview")
    if action == "stop" and (not current_fingerprint or fields.get("worktree") != current_fingerprint):
        raise Refused("stale_worktree", "the worktree changed after preview; review its current dirty state")


def receipt_message(state: str) -> str:
    return {
        "queued": "Guidance was queued for this Lead and will run after its current turn.",
        "started": "Guidance was delivered to this Lead. This receipt does not prove the task is complete.",
        "unknown": "Delivery is unconfirmed. The guidance will not be sent again; inspect this session's output.",
    }.get(state, "The action finished without a verified delivery receipt.")
