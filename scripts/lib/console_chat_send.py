"""One confirmed Console message to the recorded Claude or Codex orchestrator (console-chat-send-and-voice
design Decision 2, TASK-CVS-002).

`nogg ticket chat-send --grant <id>` takes every field from the Console's single-use grant: the
target session, its agent and conversation, the length and SHA-256 of the message, and the Console's
idempotency key. The message itself arrives only on standard input (console-chat-ux TASK-CCU-001):
never in the grant file, an argument or the environment. This module holds the pure checks; scripts/nogg delivers once through the
serialized `session send` path. A receipt is kept per idempotency key and holds the target, the
outcome, the length and the digest, never the text, so a repeated key reports the first outcome and
never sends twice. An uncertain delivery is `unverified` and is never retried.

Images (console-chat-images-and-model-switch Decision 1, TASK-CIM-002): a grant may list up to four
image ids. Only the orchestrator takes them. Each id resolves to a regular, non-symlink 0600 file
directly in `<console state>/chat-images/`, within 6 MiB and with the magic bytes of its extension;
one line `[Bild vom Product Owner: <absolute path>]` per image follows the text, in order. A missing
or unfit image refuses the whole message. The receipt and the result hold the count and total bytes.
"""
from __future__ import annotations

import console_ids
import hashlib
import os
import re
from typing import Any

import hidden_chars

AGENTS = ("claude", "codex")
# Planner and Lead targets (console-agent-chat Decision 2, TASK-CAG-002): the recorded roles that take a
# Console message besides the selected orchestrator, and the runtimes whose conversation identity is
# recorded for them. Researcher, specialists and any other role stay refused.
AGENT_ROLES = ("planning", "lead")
ROLE_AGENTS = ("claude", "codex", "pi")
SEND_AGENTS = ROLE_AGENTS
IDENTITY_FIELD = {"claude": "claude_session_id", "codex": "codex_thread_id", "pi": "pi_session_id"}
TEXT_MAX_BYTES = 4096
SESSION_NAME = console_ids.SESSION_NAME
CONVERSATION = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z")
DIGEST = re.compile(r"^[0-9a-f]{64}$")
KEY = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
OUTCOMES = ("started", "queued", "unverified")
IMAGES_DIR = "chat-images"
IMAGE_ID = re.compile(r"^[0-9a-f]{32}\Z")
IMAGES_PER_MESSAGE = 4
IMAGE_MAX_BYTES = 6 * 1024 * 1024
IMAGE_MAGIC = {"jpg": b"\xff\xd8\xff", "png": b"\x89PNG\r\n\x1a\n"}
IMAGE_LINE = "[Bild vom Product Owner: {path}]"


class Refused(Exception):
    """Nothing was sent: a code of the Console's refusal table and a message without the text."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def text_digest(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def unify_line_endings(text: str) -> str:
    """TASK-CCA-003: the one line-ending rule a receipt and the chat read share: CRLF and CR become LF."""
    return text.replace("\r\n", "\n").replace("\r", "\n")


def normal_digest(text: str) -> str:
    """TASK-CX5-003 (design Decision 3): the digest of the text as a transcript shows it: line
    endings unified, outer blank lines and spaces removed."""
    return text_digest(unify_line_endings(text).strip())


# TASK-HS6-004 (design Decision 4): a row exists only after delivery, so a matching ``pending``
# receipt is the Console's own send in flight; a crash leaving ``pending`` equals ``unverified``.
SENT_STATES = frozenset({"pending", "started", "queued", "unverified"})
MAX_SENT_RECEIPTS = 500


def sent_digests(directory: Any, session: str, conversation: Any, *, read: Any,
                 limit: int = MAX_SENT_RECEIPTS) -> tuple[frozenset, frozenset]:
    """The normalised and exact digests of the Console's sends to one session and conversation.

    Reads at most the ``limit`` newest receipts; an unreadable store or receipt matches nothing
    (fail closed). Returns ``(normalised, exact)``; a receipt without a normalised digest (older
    than TASK-CX5-003) adds only its exact digest."""
    normal: set = set()
    exact: set = set()
    if not isinstance(conversation, str) or not conversation or directory is None:
        return frozenset(), frozenset()
    try:
        entries = []
        with os.scandir(directory) as found:
            for entry in found:
                name = entry.name
                if name.endswith(".json") and len(name) == 37 and entry.is_file(follow_symlinks=False):
                    entries.append((entry.stat(follow_symlinks=False).st_mtime_ns, name[:-5]))
    except OSError:
        return frozenset(), frozenset()
    entries.sort(reverse=True)
    for _, issue in entries[:limit]:
        try:
            doc = read(directory, issue)
        except Exception:
            continue
        if not isinstance(doc, dict) or doc.get("state") not in SENT_STATES \
                or doc.get("session") != session or doc.get("conversation") != conversation:
            continue
        if isinstance(doc.get("normal_digest"), str) and DIGEST.fullmatch(doc["normal_digest"]):
            normal.add(doc["normal_digest"])
        elif isinstance(doc.get("digest"), str) and DIGEST.fullmatch(doc["digest"]):
            exact.add(doc["digest"])
    return frozenset(normal), frozenset(exact)


def read_text(stream, *, allow_empty: bool = False) -> str:
    """The message from standard input: raw UTF-8, at most TEXT_MAX_BYTES. A missing, oversized or
    undecodable input is refused before anything else happens. With images (``allow_empty``) the
    text may be empty."""
    if stream is None:
        raise Refused("text_required", "the message must arrive on standard input; nothing was sent")
    raw = stream.read(TEXT_MAX_BYTES + 1)
    if allow_empty and isinstance(raw, (bytes, bytearray)) and not raw:
        return ""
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
    images = fields.get("images", [])
    if not isinstance(images, list) or len(images) > IMAGES_PER_MESSAGE or len(set(map(str, images))) != len(images) \
            or not all(isinstance(item, str) and IMAGE_ID.fullmatch(item) for item in images):
        raise Refused("bad_field", f"a message lists at most {IMAGES_PER_MESSAGE} distinct image ids")
    if not isinstance(text, str) or (not text.strip() and not (images and text == "")):
        raise Refused("bad_field", "the message is empty")
    size = len(text.encode("utf-8"))
    if size > TEXT_MAX_BYTES:
        raise Refused("too_long", f"a message holds at most {TEXT_MAX_BYTES} bytes")
    # Every hidden character (the one rule, hidden_chars) but line feed and tab is refused.
    if hidden_chars.has_hidden(text, keep_newline=True, keep_tab=True):
        raise Refused("bad_field", "the message holds hidden or control characters")
    if text.lstrip()[:1] in ("!", "/"):
        raise Refused("command_prefix", "a message may not start with ! or /: the agent would run it as a command, not read it")
    if isinstance(length, bool) or length != size or not isinstance(digest, str) or not DIGEST.fullmatch(digest) \
            or text_digest(text) != digest:
        raise Refused("bad_grant", "the message does not match its confirmed length and digest")
    return {"session": session, "agent": agent, "conversation": conversation, "text": text,
            "length": size, "digest": digest, "key": key, "images": list(images)}


def resolve_images(directory: Any, ids: list[str]) -> list[tuple[str, int]]:
    """Each image id as ``(absolute path, bytes)``, in order, or a refusal of the whole message. The
    file must lie directly in the image directory (itself a real directory, never a link), be a regular
    non-symlink file of mode 0600, hold at most IMAGE_MAX_BYTES and start with its type's magic bytes."""
    import stat as stat_module
    if not ids:
        return []
    base = os.path.abspath(os.fspath(directory))
    try:
        info = os.lstat(base)
    except OSError:
        raise Refused("missing_image", "an image of this message is gone; nothing was sent") from None
    if not stat_module.S_ISDIR(info.st_mode) or os.path.realpath(base) != base \
            or stat_module.S_IMODE(info.st_mode) != 0o700 or info.st_uid != os.getuid():
        raise Refused("bad_image", "the image directory is not a private directory; nothing was sent")
    found = []
    for image in ids:
        candidates = []
        for ext in IMAGE_MAGIC:
            path = os.path.join(base, f"{image}.{ext}")
            try:
                candidates.append((path, ext, os.lstat(path)))
            except FileNotFoundError:
                continue
            except OSError:
                raise Refused("bad_image", "an image of this message cannot be read; nothing was sent") from None
        if len(candidates) != 1:
            raise Refused("missing_image" if not candidates else "bad_image",
                          "an image of this message is gone; nothing was sent" if not candidates
                          else "an image of this message is ambiguous; nothing was sent")
        path, ext, info = candidates[0]
        if not stat_module.S_ISREG(info.st_mode) or stat_module.S_IMODE(info.st_mode) != 0o600 \
                or info.st_uid != os.getuid() \
                or info.st_size > IMAGE_MAX_BYTES or info.st_size < len(IMAGE_MAGIC[ext]):
            raise Refused("bad_image", "an image of this message is not a private image file; nothing was sent")
        try:
            fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
        except OSError:
            raise Refused("bad_image", "an image of this message cannot be read; nothing was sent") from None
        try:
            opened = os.fstat(fd)
            # The file opened is the one checked: no swap between lstat and open.
            same = (opened.st_ino, opened.st_dev) == (info.st_ino, info.st_dev)
            head = os.read(fd, len(IMAGE_MAGIC[ext])) if same else b""
        finally:
            os.close(fd)
        if head != IMAGE_MAGIC[ext]:
            raise Refused("bad_image", "an image of this message is not of its type; nothing was sent")
        found.append((path, info.st_size))
    return found


def with_image_lines(text: str, images: list[tuple[str, int]]) -> str:
    """The delivered message: the owner's text, then one path line per image, in order."""
    lines = [IMAGE_LINE.format(path=path) for path, _ in images]
    if not lines:
        return text
    return "\n".join(([text] if text else []) + lines)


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
    # TASK-CAI-001: a Planner or Lead takes images too, as private copies in its own worktree.
    if fields.get("images") and role != "orchestrator" and role not in AGENT_ROLES:
        raise Refused("images_not_allowed", "only the orchestrator, a Planner or a Lead takes images; "
                                            "nothing was sent")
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
    doc = {"v": 1, "session": fields["session"], "agent": fields["agent"], "conversation": fields["conversation"],
           "length": fields["length"], "digest": fields["digest"], "state": state, "updated_at": at}
    if isinstance(fields.get("text"), str):
        doc["normal_digest"] = normal_digest(fields["text"])
    if fields.get("images"):
        doc["images"] = len(fields["images"])
        if isinstance(fields.get("image_bytes"), int):
            doc["image_bytes"] = fields["image_bytes"]
    return doc


def result(fields: dict[str, Any], state: str, *, repeat: bool) -> dict[str, Any]:
    doc = {"session": fields["session"], "agent": fields["agent"], "result": state, "repeat": repeat,
           "length": fields["length"], "digest": fields["digest"]}
    if fields.get("images"):
        doc["images"] = len(fields["images"])
    return doc
