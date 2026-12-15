"""One confirmed Console message to the recorded Claude or Codex orchestrator (console-chat-send-and-voice
design Decision 2, TASK-CVS-002).

`nogg ticket chat-send --grant <id>` takes every field from the Console's single-use grant: the
target session, its agent and conversation, the length and SHA-256 of the message, and the Console's
idempotency key. The message itself arrives only on standard input (console-chat-ux TASK-CCU-001):
never in the grant file, an argument or the environment. This module holds the pure checks; scripts/nogg delivers once through the
serialized `session send` path. A receipt is kept per idempotency key and holds the target, the
outcome, the length and the digest, never the text, so a repeated key reports the first outcome and
never sends twice. An uncertain delivery is `unverified` and is never retried.
"""
from __future__ import annotations

import hashlib
import re
import unicodedata
from typing import Any

AGENTS = ("claude", "codex")
# Planner and Lead targets (console-agent-chat Decision 2, TASK-CAG-002): the recorded roles that take a
# Console message besides the selected orchestrator, and the runtimes whose conversation identity is
# recorded for them. Researcher, specialists and any other role stay refused.
AGENT_ROLES = ("planning", "lead")
ROLE_AGENTS = ("claude", "codex", "pi")
SEND_AGENTS = ROLE_AGENTS
IDENTITY_FIELD = {"claude": "claude_session_id", "codex": "codex_thread_id", "pi": "pi_session_id"}
TEXT_MAX_BYTES = 4096
SESSION_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
CONVERSATION = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$")
DIGEST = re.compile(r"^[0-9a-f]{64}$")
KEY = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
# Format characters (Unicode category Cf, as the Console's \p{Cf}) hide or reorder text; other
# controls but line feed and tab are refused.
CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029]")
OUTCOMES = ("started", "queued", "unverified")


class Refused(Exception):
    """Nothing was sent: a code of the Console's refusal table and a message without the text."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def text_digest(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def read_text(stream) -> str:
    """The message from standard input: raw UTF-8, at most TEXT_MAX_BYTES. A missing, oversized or
    undecodable input is refused before anything else happens."""
    if stream is None:
        raise Refused("text_required", "the message must arrive on standard input; nothing was sent")
    raw = stream.read(TEXT_MAX_BYTES + 1)
    if not isinstance(raw, (bytes, bytearray)) or not raw:
        raise Refused("text_required", "the message must arrive on standard input; nothing was sent")
    if len(raw) > TEXT_MAX_BYTES:
        raise Refused("too_long", f"a message holds at most {TEXT_MAX_BYTES} bytes")
    try:
        return bytes(raw).decode("utf-8")
    except UnicodeDecodeError:
        raise Refused("bad_field", "the message is not UTF-8 text") from None


def check_fields(fields: dict[str, Any]) -> dict[str, Any]:
    """The grant's fields, checked: the target, a bounded message matching its length and digest."""
    session, agent, conversation = fields.get("session"), fields.get("agent"), fields.get("conversation")
    text, length, digest, key = fields.get("text"), fields.get("length"), fields.get("digest"), fields.get("key")
    if not isinstance(session, str) or not SESSION_NAME.fullmatch(session):
        raise Refused("bad_field", "the target session is not a session name")
    if agent not in SEND_AGENTS:
        raise Refused("unsupported_agent", "only a Claude or Codex orchestrator or a Claude, Codex or Pi "
                      "Planner or Lead takes a Console message")
    if not isinstance(conversation, str) or not CONVERSATION.fullmatch(conversation):
        raise Refused("bad_field", "the target conversation is not recorded")
    if not isinstance(key, str) or not KEY.fullmatch(key):
        raise Refused("bad_field", "the idempotency key is not a lower-case UUID")
    if not isinstance(text, str) or not text.strip():
        raise Refused("bad_field", "the message is empty")
    size = len(text.encode("utf-8"))
    if size > TEXT_MAX_BYTES:
        raise Refused("too_long", f"a message holds at most {TEXT_MAX_BYTES} bytes")
    if any(unicodedata.category(char) == "Cf" for char in text) or CONTROL.search(text):
        raise Refused("bad_field", "the message holds hidden or control characters")
    if text.lstrip()[:1] in ("!", "/"):
        raise Refused("command_prefix", "a message may not start with ! or /: the agent would run it as a command, not read it")
    if isinstance(length, bool) or length != size or not isinstance(digest, str) or not DIGEST.fullmatch(digest) \
            or text_digest(text) != digest:
        raise Refused("bad_grant", "the message does not match its confirmed length and digest")
    return {"session": session, "agent": agent, "conversation": conversation, "text": text,
            "length": size, "digest": digest, "key": key}


def conversation_of(record: dict[str, Any]) -> str | None:
    agent = record.get("agent") or "claude"
    field = IDENTITY_FIELD.get(agent)
    value = record.get(field) if field else None
    return value if isinstance(value, str) and value else None


def check_target(record: dict[str, Any] | None, fields: dict[str, Any], *, orchestrator_name: str,
                 state: str | None) -> None:
    """The final recorded-target and readiness check, just before delivery."""
    if not isinstance(record, dict) or record.get("name") != fields["session"]:
        raise Refused("unknown_session", "no recorded session has that name")
    role = record.get("role") or "lead"
    agent = record.get("agent") or "claude"
    if role == "orchestrator":
        if record.get("name") != orchestrator_name:
            raise Refused("not_orchestrator", "only the selected orchestrator session takes a Console message")
        if agent not in AGENTS:
            raise Refused("unsupported_agent", "only a Claude or Codex orchestrator takes a Console message")
    elif role in AGENT_ROLES:
        if agent not in ROLE_AGENTS:
            raise Refused("unsupported_agent", "only a Claude, Codex or Pi Planner or Lead takes a Console message")
    else:
        raise Refused("unsupported_role", "only the orchestrator, a Planner or a Lead session takes a Console message")
    if agent != fields["agent"] or conversation_of(record) != fields["conversation"]:
        raise Refused("stale_target", "the target session changed after the message was confirmed; nothing was sent")
    if state != "running":
        raise Refused("not_ready", "the target session is not running; nothing was sent")


def receipt_issue(key: str) -> str:
    return hashlib.sha256(f"console-chat-send\0{key}".encode("utf-8")).hexdigest()[:32]


def prior_outcome(prior: dict[str, Any] | None, fields: dict[str, Any]) -> str | None:
    """The outcome a repeated key reports, or None for a first send. A pending receipt (an
    interrupted attempt) is `unverified`: it is never sent again."""
    if prior is None:
        return None
    if any(prior.get(name) != fields[name] for name in ("session", "agent", "conversation", "digest")):
        raise Refused("idempotency_conflict", "this idempotency key was used for another message")
    state = prior.get("state")
    return state if state in OUTCOMES else "unverified"


def outcome_of(route: Any) -> str:
    """What the delivery route acknowledged: started, queued, or unverified."""
    if not isinstance(route, str) or "unverified" in route:
        return "unverified"
    if route == "codex queue" or "(queued)" in route:
        return "queued"
    return "started"


def receipt(fields: dict[str, Any], state: str, at: str) -> dict[str, Any]:
    """A receipt: the target, the outcome, length and digest. There is no field for the text."""
    return {"v": 1, "session": fields["session"], "agent": fields["agent"], "conversation": fields["conversation"],
            "length": fields["length"], "digest": fields["digest"], "state": state, "updated_at": at}


def result(fields: dict[str, Any], state: str, *, repeat: bool) -> dict[str, Any]:
    return {"session": fields["session"], "agent": fields["agent"], "result": state, "repeat": repeat,
            "length": fields["length"], "digest": fields["digest"]}
