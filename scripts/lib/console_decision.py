"""Answer one current worker question with a verified receipt (console-product-workspace §7).

Pure decisions with every fact handed in: the session record, its events, whether it is live,
the stored receipt and the clock. Nothing here reads a file, sends, or imports scripts/nogg;
`nogg api question` and `nogg ticket answer` hold the wiring.

A question is the newest `blocked` signal or `needs_input` event of a live Lead's current
launch that no later turn has cleared. Its observation id binds the session name, the launch
identity (a replacement session that claims the same Bead has another), the event's time, kind
and text, so an answer prepared for one question can never reach another worker or a later
question. One answer per observation: the receipt is keyed by that issue, a repeat with the same
content returns the recorded outcome, a different one is refused, and an outcome that is not
known is reconciled from evidence, never sent again.

The answer text is the owner's: it goes into the message for the worker and nowhere else. A
receipt holds digests and transport evidence, never the text.
"""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime
from typing import Any

SCHEMA = 1
ANSWER_BYTES = 4096
OPTION_LIMIT = 4
OPTION_CHARS = 160
SUPPORTED_AGENTS = ("claude", "codex", "pi")
# A `needs_input` is a dialog of the runtime (a permission prompt, an elicitation, a question tool):
# text typed into it would be key injection, and the verified send holds while a session awaits
# input. Only a `blocked` signal, after which the Lead waits at its prompt, takes a typed answer;
# a dialog is shown read-only and answered at the terminal.
ANSWERABLE_KINDS = frozenset({"blocked"})
CLEARS = {"blocked": frozenset({"turn_start", "session_end"}),
          "needs_input": frozenset({"turn_start", "turn_end", "turn_error", "session_end"})}
KINDS = ("option", "free")
# Persisted receipt states. `pending` is written just before the transport's first effect and
# reads as `unknown` until evidence settles it; `resolved` is derived on read, never stored.
STATES = ("pending", "queued", "started", "unknown")
SHOWN_STATES = ("queued", "started", "unknown", "resolved")
OBSERVATION = re.compile(r"^[0-9a-f]{24}$")
INSTANCE = re.compile(r"^[0-9a-f]{16}$")
SESSION_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
BEAD_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")
INVISIBLE = re.compile("[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]")
CONTROL = re.compile("[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029]")
# `1. a 2. b`, `(1) a (2) b`, `A) a B) b`: a marker at the start or after a space.
TOKEN = re.compile(r"^[a-z_]{1,40}$")
_MARKER = re.compile(r"(?:(?<=\s)|^)\(?([1-9]|[A-D])[).:](?=\s)")


class Refused(Exception):
    """A refusal with a machine-readable code; nothing was sent."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message

    def document(self) -> dict[str, str]:
        return {"code": self.code, "message": self.message}


def _digest(*parts: str) -> str:
    return hashlib.sha256("\0".join(parts).encode("utf-8")).hexdigest()


def instance_of(rec: dict[str, Any]) -> str:
    """The opaque id of one launch of a session name: a replacement launch has another."""
    launch = "|".join(str(rec.get(key) or "") for key in ("started_at", "session_pid_start"))
    return _digest("instance", str(rec.get("name") or ""), launch)[:16]


def observation_of(rec: dict[str, Any], event: dict[str, Any]) -> str:
    return _digest("observation", str(rec.get("name") or ""), instance_of(rec), str(event.get("timestamp") or ""),
                   str(event.get("event") or ""), str(event.get("excerpt") or ""))[:24]


def current_event(events: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The newest `blocked` or `needs_input` event that no later event has cleared."""
    later: set[str] = set()
    for event in reversed(events):
        kind = event.get("event") if isinstance(event, dict) else None
        if kind in CLEARS:
            return None if later & CLEARS[kind] else event
        if isinstance(kind, str):
            later.add(kind)
    return None


def parse_options(text: str | None) -> list[str]:
    """Up to OPTION_LIMIT options the question itself lists as `1. …  2. …` or `A) …  B) …`.
    Markers must run in order from 1 or A; anything else is no list, and the owner answers freely."""
    if not text:
        return []
    marks = list(_MARKER.finditer(text))
    for start in range(len(marks)):
        first = marks[start].group(1)
        if first not in ("1", "A"):
            continue
        run = [marks[start]]
        for mark in marks[start + 1:]:
            if ord(mark.group(1)) == ord(run[-1].group(1)) + 1:
                run.append(mark)
        if len(run) < 2:
            continue
        options = []
        for index, mark in enumerate(run[:OPTION_LIMIT]):
            end = run[index + 1].start() if index + 1 < len(run) else len(text)
            option = " ".join(text[mark.end():end].split()).rstrip(" ,;")
            if index + 1 == len(run):
                option = re.split(r"(?<=[.?!])\s", option, maxsplit=1)[0]
            if not option:
                return []
            options.append(option[:OPTION_CHARS])
        return options
    return []


def question_view(rec: dict[str, Any], events: list[dict[str, Any]], *, live: bool,
                  task: str | None = None) -> dict[str, Any]:
    """What the Inbox may show and answer for one session: the target, its current question and
    whether a reviewed answer can reach it, with the first reason it cannot."""
    name = rec.get("name") if isinstance(rec.get("name"), str) else ""
    role = rec.get("role") or "lead"
    agent = rec.get("agent") or "claude"
    bead = rec.get("bead_id") if isinstance(rec.get("bead_id"), str) and BEAD_ID.fullmatch(rec["bead_id"]) else None
    event = current_event(events) if live else None
    question = None
    if event is not None:
        # The events file is the session's own: only the excerpt is free text (cleaned by the caller,
        # never put into the message), and every other field is kept only in its expected shape.
        text = event.get("excerpt") if isinstance(event.get("excerpt"), str) else ""
        asked = _time(event.get("timestamp"))
        notification = event.get("notification_type")
        question = {"observation": observation_of(rec, event), "kind": event.get("event"),
                    "notification": notification if isinstance(notification, str) and TOKEN.fullmatch(notification) else None,
                    "asked_at": asked.isoformat() if asked else None,
                    "text": text, "options": parse_options(text)}
    reason = None
    if not live:
        reason = "ended"
    elif role != "lead":
        reason = "not_lead"
    elif not bead:
        reason = "no_bead"
    elif agent not in SUPPORTED_AGENTS or rec.get("control") == "happier":
        reason = "unsupported_agent"
    elif question is None:
        reason = "no_question"
    elif question["kind"] not in ANSWERABLE_KINDS:
        reason = "dialog_question"
    return {"session": name, "instance": instance_of(rec), "role": role, "agent": agent, "bead": bead,
            "task": task, "question": question, "answerable": reason is None, "reason": reason}


def clean_answer(fields: dict[str, Any], options: list[str]) -> tuple[str, str]:
    """The kind and the exact answer text of a request, or Refused. An option answers with that
    option's own words; a free answer is the owner's text, bounded and free of hidden characters."""
    kind = fields.get("kind")
    if kind == "option":
        index = fields.get("option")
        if not isinstance(index, int) or isinstance(index, bool) or not 1 <= index <= len(options):
            raise Refused("bad_field", "that option is not one the question lists")
        return kind, f"Option {index}: {options[index - 1]}"
    if kind != "free":
        raise Refused("bad_field", "an answer is an option or a free answer")
    text = fields.get("text")
    if not isinstance(text, str) or not text.strip():
        raise Refused("bad_field", "a free answer needs text")
    if len(text.encode("utf-8")) > ANSWER_BYTES:
        raise Refused("too_long", f"an answer holds at most {ANSWER_BYTES} bytes")
    if INVISIBLE.search(text) or CONTROL.search(text):
        raise Refused("bad_field", "an answer may not hold control or invisible characters")
    return kind, text.strip()


def check_target(view: dict[str, Any], fields: dict[str, Any]) -> None:
    """Refuse unless the request names exactly this view's live target and current question."""
    if not view["answerable"] and view["reason"] not in ("no_question", "ended"):
        raise Refused("not_eligible", f"this session cannot take an answer ({view['reason']})")
    question = view["question"] or {}
    if (not view["answerable"] or fields.get("session") != view["session"] or fields.get("instance") != view["instance"]
            or fields.get("bead") != view["bead"] or fields.get("observation") != question.get("observation")):
        raise Refused("stale", "the question changed or another session now holds this work; "
                               "nothing was sent. Read the Inbox again")


def action_digest(view: dict[str, Any], kind: str, answer: str) -> str:
    """The hash of the canonical validated payload: what the owner confirmed."""
    canonical = json.dumps({"session": view["session"], "instance": view["instance"], "bead": view["bead"],
                            "observation": (view["question"] or {}).get("observation"), "kind": kind,
                            "answer": answer}, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def launch_key(session: str, instance: str) -> str:
    """The first half of every issue key of one launch: its receipts are found by this prefix."""
    return _digest("launch", session, instance)[:16]


def issue_key(view: dict[str, Any]) -> str:
    return launch_key(view["session"], view["instance"]) + _digest(
        "issue", view["session"], view["instance"], (view["question"] or {}).get("observation") or "")[:16]


def compose(view: dict[str, Any], answer: str) -> str:
    """The one message the worker receives: a header naming the question it answers, then the
    owner's answer quoted as one line. Besides that answer it holds only values nogg made or checked
    (the observation id and a Bead id of its pattern), never the question excerpt from the session's
    events file."""
    question = view["question"]
    if not OBSERVATION.fullmatch(question.get("observation") or "") or not BEAD_ID.fullmatch(view.get("bead") or ""):
        raise Refused("not_eligible", "the question cannot be named safely; nothing was sent")
    quoted = " / ".join(line.strip() for line in answer.splitlines() if line.strip())
    return (f"[nogg console answer {question['observation']}] The Product Owner answers your blocked signal "
            f"on {view['bead']}: \"{quoted}\". This answers that question only; it does not widen your task.")


def prior_decision(receipt: dict[str, Any] | None, digest: str) -> str:
    """`send` for a question not answered yet, `repeat` for the same answer again (its recorded
    outcome stands, reconciled if unknown) and `conflict` for a different answer."""
    if receipt is None:
        return "send"
    if not isinstance(receipt, dict) or receipt.get("state") not in STATES:
        raise Refused("source_error", "the receipt of this question is unreadable; nothing was sent")
    return "repeat" if receipt.get("digest") == digest else "conflict"


def outcome_state(route: str | None) -> str:
    """The receipt state of a finished transport call, from the route the verified send reports."""
    if not isinstance(route, str):
        return "unknown"
    if route.startswith("pi inbox: delivered (queued)"):
        return "queued"
    if route.startswith("pi inbox: delivered (started)") or route in ("codex queue", "pane"):
        return "started"
    return "unknown"


def _time(value: Any) -> datetime | None:
    if not isinstance(value, str) or len(value) > 40:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else None


def turn_started_after(events: list[dict[str, Any]], at: Any) -> bool:
    since = _time(at)
    return since is not None and any(
        isinstance(e, dict) and e.get("event") == "turn_start" and (_time(e.get("timestamp")) or since) > since
        for e in events)


def reconcile(receipt: dict[str, Any], events: list[dict[str, Any]]) -> str:
    """A queued answer (the transport accepted it for after the current turn) becomes `started` once
    a turn began after it. An unknown one changes only on the transport's own evidence of this
    answer (the caller rechecks it), never on some later turn, which may have another cause.
    Nothing is ever sent again to find out."""
    state = receipt.get("state")
    if state == "queued" and turn_started_after(events, receipt.get("attempted_at")):
        return "started"
    return "unknown" if state == "pending" else state


def shown_receipt(receipt: dict[str, Any] | None, view: dict[str, Any], events: list[dict[str, Any]],
                  observation: str | None) -> dict[str, Any] | None:
    """The receipt as the Inbox shows it. `resolved` needs new evidence: the worker started a turn
    after the answer and the answered question is no longer its current one."""
    if not isinstance(receipt, dict) or receipt.get("state") not in STATES:
        return None
    state = reconcile(receipt, events)
    current = (view.get("question") or {}).get("observation")
    if state == "started" and current != observation and turn_started_after(events, receipt.get("attempted_at")):
        state = "resolved"
    return {"state": state, "kind": receipt.get("kind"), "attempted_at": receipt.get("attempted_at"),
            "updated_at": receipt.get("updated_at"), "route": receipt.get("route"),
            "observation": observation, "digest": receipt.get("digest")}


def new_receipt(view: dict[str, Any], kind: str, digest: str, message: str, at: str) -> dict[str, Any]:
    return {"schema": SCHEMA, "issue": issue_key(view), "session": view["session"], "instance": view["instance"],
            "bead": view["bead"], "observation": view["question"]["observation"], "kind": kind,
            "digest": digest, "message_sha256": hashlib.sha256(message.encode("utf-8")).hexdigest(),
            "attempt": 1, "state": "pending", "attempted_at": at, "updated_at": at, "route": None}
