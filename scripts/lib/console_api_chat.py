"""Read a bounded text transcript for one recorded supervised Claude, Codex or Pi session.

Eligible records are Orchestrator, Planning, Lead and specialist sessions. A Pi record is read only
from its recorded ``pi_session_file``, named for its ``pi_session_id`` and whose session header
names that ID and the recorded working directory; nothing is searched, and any mismatch fails closed.

This module receives the canonical session records from ``scripts/nogg`` and has no path back to
its writer. It reads only the selected record's runtime transcript, never a pane, and returns a
common message shape. The Console calls it through the versioned read-only ``nogg api`` boundary.

Every adapter (Claude conversation, queued and answer rows, Codex, Pi) gets a row's sender from one
entry point, ``adapter_message``. The receipt match (``sent_only``) is the only step after the
adapter that can change a sender.
"""
from __future__ import annotations

import json
import os
import re
import stat
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import hidden_chars

SESSION_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)
EMAIL = re.compile(r"[\w.%+\-]{1,64}@[\w\-]{1,63}(?:\.[\w\-]{1,63})+")
MAX_SNAPSHOT_MESSAGES = 100
MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024
MAX_GAP_BYTES = 256 * 1024
MAX_MESSAGE_BYTES = 12 * 1024
MAX_LINE_BYTES = 256 * 1024
# TASK-CX5-004 (console-chat-ux-5 Decision 4): a line made large by inline images is read whole up
# to this bound, and its image data is dropped before parsing; the rest must fit MAX_LINE_BYTES.
MAX_IMAGE_LINE_BYTES = 8 * 1024 * 1024
MAX_IMAGES = 20
LINE_START_CHUNK_BYTES = 64 * 1024
IMAGE_TYPES = frozenset({"image", "input_image"})
# The inline data of an image block: a base64 ``data`` value (Claude ``source.data``, Pi ``data``)
# or a ``data:image/…;base64,`` URL (Codex ``image_url`` and ``images``). Each pattern is one
# run of one class or an escaped slash, which never overlap, so the scan is linear in the line.
_IMAGE_DATA = re.compile(rb'("data"\s*:\s*)"(?:[A-Za-z0-9+/=]|\\/){64,}"')
_IMAGE_URL = re.compile(rb'"data:image/[A-Za-z0-9.+-]{1,40};base64,(?:[A-Za-z0-9+/=]|\\/)*"')
MAX_CODEX_FILES = 2000
# History pages toward older messages (``before``): at most this many messages per page, read
# backwards in bounded chunks with a total scan budget per request; ``older`` names where to resume.
MAX_PAGE_MESSAGES = 50
PAGE_CHUNK_BYTES = 512 * 1024
MAX_PAGE_SCAN_BYTES = 8 * 1024 * 1024
PI_SESSION_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
CHAT_ROLES = frozenset({"orchestrator", "planning", "lead"})
IDENTITY_FIELD = {"claude": "claude_session_id", "codex": "codex_thread_id", "pi": "pi_session_id"}


def eligible(record: Any) -> bool:
    """A recorded Orchestrator, Planning, Lead or specialist session of a supported runtime."""
    if not isinstance(record, dict):
        return False
    role = record.get("role") or "lead"
    agent = record.get("agent") or "claude"
    return (isinstance(role, str) and (role in CHAT_ROLES or role.startswith("specialist"))
            and agent in IDENTITY_FIELD)


class ChatUnavailable(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _open(path: Path) -> tuple[int, int]:
    """One safe read-only descriptor on a regular file, and its size."""
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    try:
        fd = os.open(path, flags)
    except FileNotFoundError as exc:
        raise ChatUnavailable("transcript_missing") from exc
    except OSError as exc:
        raise ChatUnavailable("transcript_unavailable") from exc
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise ChatUnavailable("transcript_unavailable")
        return fd, info.st_size
    except BaseException:
        os.close(fd)
        raise


def _pread(fd: int, start: int, length: int) -> bytes:
    if length <= 0:
        return b""
    try:
        chunks = bytearray()
        while len(chunks) < length:
            chunk = os.pread(fd, min(length - len(chunks), 64 * 1024), start + len(chunks))
            if not chunk:
                break
            chunks.extend(chunk)
        return bytes(chunks)
    except OSError as exc:
        raise ChatUnavailable("transcript_unavailable") from exc


def _read_at(path: Path, start: int, length: int) -> bytes:
    if length <= 0:
        return b""
    fd, _ = _open(path)
    try:
        return _pread(fd, start, length)
    finally:
        os.close(fd)


def _content_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if not isinstance(content, list):
        return ""
    parts = []
    for item in content:
        if (isinstance(item, dict) and item.get("type") in {"text", "input_text", "output_text"}
                and isinstance(item.get("text"), str)):
            parts.append(item["text"])
    return "\n".join(parts)


def strip_image_data(line: bytes) -> bytes:
    """The line without the inline data of its image blocks, by one linear scan."""
    return _IMAGE_URL.sub(b'"data:image/x;base64,"', _IMAGE_DATA.sub(rb'\1""', line))


def _image_count(content: Any, extra: Any = None) -> int:
    count = 0
    if isinstance(content, list):
        count = sum(1 for item in content if isinstance(item, dict) and item.get("type") in IMAGE_TYPES)
    if isinstance(extra, list):
        count += len(extra)
    return min(count, MAX_IMAGES)


def _with_images(message: dict | None, count: int) -> dict | None:
    if message is not None and count > 0:
        message["images"] = count
    return message


def safe_text_cut(value: Any, redact: Callable[[str], str],
                  scrub_secrets: Callable[[str], str]) -> tuple[str, bool]:
    """The display text and whether it was cut at the ``MAX_MESSAGE_BYTES`` bound (TASK-CX5-004)."""
    if not isinstance(value, str):
        return "", False
    # Secret patterns see a bounded input, then the final display text is bounded by UTF-8 bytes.
    cut = len(value) > MAX_MESSAGE_BYTES * 4
    text = scrub_secrets(redact(value[: MAX_MESSAGE_BYTES * 4]))
    text = EMAIL.sub("***EMAIL***", text)
    # A CRLF or a lone carriage return becomes one line feed first, as chat.js does.
    text = hidden_chars.clean(text.replace("\r\n", "\n").replace("\r", "\n"), keep_newline=True, keep_tab=True)
    encoded = text.encode("utf-8")
    if len(encoded) > MAX_MESSAGE_BYTES:
        cut, encoded = True, encoded[:MAX_MESSAGE_BYTES]
    return encoded.decode("utf-8", errors="ignore"), cut


def _safe_text(value: Any, redact: Callable[[str], str], scrub_secrets: Callable[[str], str]) -> str:
    return safe_text_cut(value, redact, scrub_secrets)[0]


def source_time(*values: Any) -> str | None:
    """The first usable source timestamp, as UTC ISO 8601 with milliseconds, or ``None``.

    Accepts an ISO 8601 string or epoch milliseconds as the transcript recorded it. Nothing is
    derived from file offsets or the clock: an unusable value is ``None`` (shown as unavailable)."""
    for value in values:
        moment = None
        if isinstance(value, str) and 0 < len(value) <= 64:
            text = value.strip()
            if text.endswith(("Z", "z")):
                text = text[:-1] + "+00:00"
            try:
                moment = datetime.fromisoformat(text)
            except ValueError:
                moment = None
            if moment is not None and moment.tzinfo is None:
                moment = None  # A local time without zone cannot be placed honestly.
        elif isinstance(value, (int, float)) and not isinstance(value, bool) and 0 < value < 1e14:
            try:
                moment = datetime.fromtimestamp(value / 1000, tz=timezone.utc)
            except (OverflowError, OSError, ValueError):
                moment = None
        if moment is not None and 2000 <= moment.astimezone(timezone.utc).year <= 9999:
            utc = moment.astimezone(timezone.utc)
            return utc.strftime("%Y-%m-%dT%H:%M:%S.") + f"{utc.microsecond // 1000:03d}Z"
    return None


# TASK-CPX-003 (design Decision 3): a user-role row is shown as the owner unless it has one of these
# exact machine-made shapes. The shown sender is a trust signal: an assistant row is never
# reclassified, and only the shapes below move a user row to ``system``.
_HARNESS_OPEN = re.compile(r"<(system-reminder|task-notification|command-[a-z-]+|local-command-[a-z-]+)>")
_INJECTED_PREFIXES = ("[nogg ", "# AGENTS.md instructions", "<environment_context>", "<user_instructions>")


# Blank-rendering characters outside the hidden-character categories: Hangul fillers, the Braille
# blank, the combining grapheme joiner, the Khmer inherent vowels and the (Mongolian free) variation
# selectors. Removed for the sender decision only.
_BLANK_LOOKING = re.compile("[\u115f\u1160\u3164\uffa0\u2800\u034f\u17b4\u17b5\u180b-\u180d\u180f\ufe00-\ufe0f\U000e0100-\U000e01ef]")


def _shown(text: str) -> str:
    """TASK-CX5-001 (design Decision 1): the text as the reader sees it, for the sender rule only.

    Hidden characters (the one rule of ``hidden_chars``) are removed, keeping line feeds and tabs as
    the display does, so a character the reader cannot see cannot move a row to the owner."""
    text = hidden_chars.clean(text.replace("\r\n", "\n").replace("\r", "\n"), keep_newline=True, keep_tab=True)
    return _BLANK_LOOKING.sub("", text)


def user_sender(text: str, *, machine_flag: bool = False) -> str:
    """``system`` for a machine-made user-role row, otherwise ``owner``.

    Machine-made: the runtime flagged it (meta or compaction summary), it starts with a Nogging
    delivery (``[nogg ``) or an injected instruction block, or its text is only harness tags."""
    if machine_flag:
        return "system"
    text = _shown(text)
    lead = text.lstrip()
    if lead.startswith(_INJECTED_PREFIXES):
        return "system"
    return "system" if _only_harness_tags(text) else "owner"


def _only_harness_tags(text: str) -> bool:
    """True when the text is one or more closed harness tags with only blanks between.

    A forward scan (TASK-AIJ-001): each position is visited a bounded number of times, so the time
    grows with the length, unlike a lazy dot-all pattern retried at every opener."""
    pos, end, seen = 0, len(text), False
    while True:
        while pos < end and text[pos].isspace():
            pos += 1
        if pos == end:
            return seen
        opener = _HARNESS_OPEN.match(text, pos)
        if opener is None:
            return False
        close = text.find(f"</{opener.group(1)}>", opener.end())
        if close < 0:
            return False
        pos, seen = close + len(opener.group(1)) + 3, True


# TASK-CX4-001 (design Decision 1): Claude Code records a pasted input inside a paste wrapper. A text
# holding complete wrappers has each replaced by its content before the sender rule; an unmatched or
# malformed wrapper stays text. Only the Claude adapter applies it.
_PASTE_OPEN = re.compile(r'<pasted_content id="([A-Za-z0-9_-]{1,64})">')


def unwrap_pastes(text: str) -> str:
    """Replace each complete paste wrapper by its content; leave the text unchanged otherwise."""
    if "<pasted_content " not in text:
        return text
    parts, pos = [], 0
    while True:
        opener = _PASTE_OPEN.search(text, pos)
        if opener is None:
            break
        closer = f'</pasted_content id="{opener.group(1)}">'
        close = text.find(closer, opener.end())
        if close < 0:
            return text
        inner = text[opener.end():close]
        if "<pasted_content " in inner or "</pasted_content " in inner:
            return text  # A nested or crossed wrapper is malformed: keep the text as it is.
        parts.append(text[pos:opener.start()])
        parts.append(inner.strip("\n"))
        pos = close + len(closer)
    if not parts:
        return text
    rest = text[pos:]
    if any("pasted_content " in part for part in parts[0::2] + [rest]):
        return text  # A stray or unrecognised tag outside the wrappers is malformed.
    parts.append(rest)
    return "".join(parts).strip()


_PASTE_TAG = re.compile(r"</?pasted_content\b[^<>]{0,128}>")


def paste_sender(text: str, *, machine_flag: bool = False) -> str:
    """The sender rule for a Claude user text after ``unwrap_pastes``.

    A malformed wrapper stays as text, but its leading paste tags never decide the sender: they are
    skipped first (one forward scan), and a leading paste tag that does not parse makes the row
    ``system``, so a text led by a wrapper fails closed instead of defaulting to the owner."""
    text = _shown(text)
    pos, end = 0, len(text)
    while True:
        while pos < end and text[pos].isspace():
            pos += 1
        tag = _PASTE_TAG.match(text, pos)
        if tag is None:
            break
        pos = tag.end()
    if text.startswith(("<pasted_content", "</pasted_content"), pos):
        return "system"
    return user_sender(text[pos:], machine_flag=machine_flag)


def adapter_message(role: str, text: str, images: int, time: str | None, *,
                    machine_flag: bool = False, paste: bool = False) -> dict | None:
    """TASK-CCA-002 (design Decision 2): the one sender entry point of every adapter.

    Returns ``None`` for an empty row, the agent for an assistant row and the sender rule's answer
    for a user row. ``paste`` skips leading paste tags (Claude only); Codex and Pi do not."""
    if not _shown(text).strip() and not images:
        return None
    if role != "user":
        sender = "agent"
    elif paste:
        sender = paste_sender(text, machine_flag=machine_flag)
    else:
        sender = user_sender(text, machine_flag=machine_flag)
    return _with_images({"sender": sender, "text": text, "time": time}, images)


def _claude_queued(row: dict) -> dict | None:
    """TASK-CX3-001 (design Decision 1): a prompt the runtime queued during a turn is a user-role row.

    Only the prompt mode counts; a queued slash command or shell escape is not a message. The text
    passes the same sender rule as every user row, so a delivery or harness tag stays ``system``."""
    attachment = row.get("attachment")
    if not isinstance(attachment, dict) or attachment.get("type") != "queued_command":
        return None
    if attachment.get("commandMode") != "prompt":
        return None
    text = unwrap_pastes(_content_text(attachment.get("prompt")))
    result = adapter_message("user", text, 0, source_time(row.get("timestamp")), paste=True)
    if result is not None:
        result["queued"] = True
    return result


# TASK-CX3-003 (design Decision 3): a runtime question dialog. Only the question tool block and the
# tool result that answers it are read; every other tool block and tool result stays hidden.
QUESTION_TOOL = "AskUserQuestion"
ANSWER_PREFIX = "Your questions have been answered:"
MAX_QUESTIONS = 4
MAX_CHOICES = 8
MAX_QUESTION_CHARS = 1000
MAX_LABEL_CHARS = 200
MAX_DESCRIPTION_CHARS = 500
TOOL_ID = re.compile(r"^[A-Za-z0-9_-]{1,128}$")


def _short(value: Any, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    text = " ".join(value.split())
    return text if len(text) <= limit else text[: limit - 1] + "\u2026"


def _question_text(block: dict) -> str:
    """The questions of one question tool block as plain Markdown: each question, then its choices."""
    data = block.get("input") if isinstance(block.get("input"), dict) else {}
    questions = data.get("questions") if isinstance(data.get("questions"), list) else []
    parts = []
    for item in questions[:MAX_QUESTIONS]:
        if not isinstance(item, dict):
            continue
        asked = _short(item.get("question"), MAX_QUESTION_CHARS)
        if not asked:
            continue
        lines = [asked]
        options = item.get("options") if isinstance(item.get("options"), list) else []
        for option in options[:MAX_CHOICES]:
            if not isinstance(option, dict):
                continue
            label = _short(option.get("label"), MAX_LABEL_CHARS)
            if not label:
                continue
            description = _short(option.get("description"), MAX_DESCRIPTION_CHARS)
            lines.append(f"- {label}" + (f" \u2014 {description}" if description else ""))
        parts.append("\n".join(lines))
    return "\n\n".join(parts)


def _claude_question(content: Any) -> dict | None:
    """A question tool block in an assistant row: its text and its tool id, or ``None``."""
    if not isinstance(content, list):
        return None
    for item in content:
        if (isinstance(item, dict) and item.get("type") == "tool_use" and item.get("name") == QUESTION_TOOL
                and isinstance(item.get("id"), str) and TOOL_ID.fullmatch(item["id"])):
            text = _question_text(item)
            if text.strip():
                return {"text": text, "question_id": item["id"]}
    return None


def _claude_answer(content: Any) -> dict | None:
    """The tool result that answers a question: its text and the tool id it answers, or ``None``."""
    if not isinstance(content, list):
        return None
    for item in content:
        if not isinstance(item, dict) or item.get("type") != "tool_result" or item.get("is_error") is True:
            continue
        target = item.get("tool_use_id")
        text = _content_text(item.get("content"))
        if isinstance(target, str) and TOOL_ID.fullmatch(target) and _shown(text).lstrip().startswith(ANSWER_PREFIX):
            return {"text": text.strip(), "answer_to": target}
    return None


def pair_questions(messages: list[dict], earlier: Callable[[str], bool] | None = None) -> list[dict]:
    """Keep an answer once, only after the question it answers; drop the tool ids from what is shown.

    ``earlier(tool_id)`` says whether that question lies before this read (a page or snapshot
    boundary between question and answer), so the owner's answer is not lost at the boundary."""
    asked: set[str] = set()
    answered: set[str] = set()
    result = []
    for message in messages:
        question, answer = message.get("question_id"), message.get("answer_to")
        if answer is not None:
            if answer in answered or (answer not in asked and not (earlier and earlier(answer))):
                continue
            answered.add(answer)
        if question is not None:
            asked.add(question)
        result.append({key: value for key, value in message.items() if key not in ("question_id", "answer_to")})
    return result


def claude_message(row: Any) -> dict | None:
    if not isinstance(row, dict):
        return None
    if row.get("type") == "attachment":
        return _claude_queued(row)
    if row.get("type") not in ("user", "assistant"):
        return None  # TASK-CX4-001: only conversation rows; an api-request-blob copy yields nothing.
    message = row.get("message") if isinstance(row.get("message"), dict) else {}
    role = message.get("role") or row.get("type")
    if role not in ("user", "assistant"):
        return None
    content = message.get("content", row.get("content"))
    time = source_time(row.get("timestamp"))
    if role == "assistant":
        question = _claude_question(content)
        if question:
            said = _content_text(content).strip()
            text = (said + "\n\n" if said else "") + question["text"]
            return {"sender": "agent", "text": text, "time": time, "kind": "question",
                    "question_id": question["question_id"]}
    elif not (row.get("isMeta") is True or row.get("isCompactSummary") is True):
        answer = _claude_answer(content)
        said = answer and adapter_message("user", answer["text"], 0, time)
        if said and said["sender"] == "owner":
            return {"sender": "owner", "text": answer["text"], "time": time, "kind": "answer",
                    "answer_to": answer["answer_to"]}
    text = _content_text(content)
    if role == "user":
        text = unwrap_pastes(text)
    flagged = row.get("isMeta") is True or row.get("isCompactSummary") is True
    result = adapter_message(role, text, _image_count(content), time, machine_flag=flagged, paste=True)
    if result is not None and role == "assistant" and row.get("isApiErrorMessage") is True:
        # TASK-CX5-002: Claude Code's own error (login expiry, usage limit) is a notice of the
        # runtime, not the agent's reply. The sender stays the agent so it is still announced.
        result["kind"] = "runtime"
    return result


def codex_message(row: Any) -> dict | None:
    if not isinstance(row, dict):
        return None
    payload = row.get("payload") if isinstance(row.get("payload"), dict) else {}
    role = content = extra = None
    if row.get("type") == "response_item" and payload.get("type") == "message":
        role, content = payload.get("role"), payload.get("content")
    elif row.get("type") == "event_msg" and payload.get("type") == "user_message":
        role, content, extra = "user", payload.get("message"), payload.get("images")
    if role not in ("user", "assistant"):
        return None
    return adapter_message(role, _content_text(content), _image_count(content, extra),
                           source_time(row.get("timestamp")))


def pi_message(row: Any) -> dict | None:
    if not isinstance(row, dict) or row.get("type") != "message":
        return None
    message = row.get("message") if isinstance(row.get("message"), dict) else {}
    role = message.get("role")
    if role not in ("user", "assistant"):
        return None
    return adapter_message(role, _content_text(message.get("content")), _image_count(message.get("content")),
                           source_time(row.get("timestamp"), message.get("timestamp")))


def _pi_path(record: dict, identity: str, working_dir: str, *, home: Path,
             records: list[dict] = ()) -> Path:
    """The exact recorded Pi transcript, or refusal: no directory is searched.

    The file must resolve inside Pi's sessions root (``~/.pi/agent/sessions``), so a symlinked
    parent directory cannot lead elsewhere, and no other record may claim the same file or ID."""
    recorded = record.get("pi_session_file")
    if not isinstance(recorded, str) or not recorded.startswith("/"):
        raise ChatUnavailable("pi_identity_unverified")
    path = Path(recorded)
    if not path.name.endswith(f"_{identity}.jsonl") or ".." in path.parts:
        raise ChatUnavailable("pi_identity_unverified")
    root = os.path.realpath(home / ".pi" / "agent" / "sessions")
    real = os.path.realpath(path)
    if os.path.commonpath([root, real]) != root or real == root:
        raise ChatUnavailable("pi_identity_unverified")
    for other in records:
        if other is record or not isinstance(other, dict) or other.get("name") == record.get("name"):
            continue
        if (other.get("agent") == "pi" and other.get("pi_session_id") == identity) or \
                (isinstance(other.get("pi_session_file"), str)
                 and os.path.realpath(other["pi_session_file"]) == real):
            raise ChatUnavailable("pi_identity_unverified")
    first = _read_at(path, 0, 16 * 1024).split(b"\n", 1)[0]
    try:
        header = json.loads(first.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise ChatUnavailable("pi_identity_unverified") from None
    cwd = header.get("cwd") if isinstance(header, dict) else None
    if (not isinstance(header, dict) or header.get("type") != "session" or header.get("id") != identity
            or not isinstance(cwd, str) or os.path.realpath(cwd) != os.path.realpath(working_dir)
            or header.get("parentSession")):
        raise ChatUnavailable("pi_identity_unverified")
    return path


def _lines(raw: bytes, start: int, adapter: Callable[[Any], dict | None], *, drop_partial: bool = True,
           pair: bool = True, images: bool = True) -> list[dict]:
    """The messages of the complete lines in ``raw``; with ``images``, a line above the line bound
    is parsed when it fits after its image data is dropped (TASK-CX5-004)."""
    limit = MAX_IMAGE_LINE_BYTES if images else MAX_LINE_BYTES
    result = []
    offset = 0
    while offset < len(raw):
        newline = raw.find(b"\n", offset)
        if newline < 0 and drop_partial:
            break
        end = len(raw) if newline < 0 else newline
        line_end = len(raw) if newline < 0 else newline + 1
        line = raw[offset:end]
        absolute_end = start + line_end
        offset = line_end
        if not line or len(line) > limit:
            continue
        if len(line) > MAX_LINE_BYTES:
            line = strip_image_data(line)
            if len(line) > MAX_LINE_BYTES:
                continue
        try:
            row = json.loads(line.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            continue
        message = adapter(row)
        if message:
            result.append({"cursor": absolute_end, **message})
    return pair_questions(drop_repeats(result)) if pair else result


def drop_repeats(messages: list[dict], *boundaries: int | None) -> list[dict]:
    """TASK-CX3-001: a queued row and the user-role row that repeats it show once, at the queued cursor.

    Only the next user-role row after queued rows with the same sender and text is a repeat, so no
    sender can be swapped. A ``boundary`` splits what a newer read shows (above it) from what this or an
    older read shows: a repeat above it with its queued row at or below shows, and the queued row is
    the one left out."""
    pending: list[int] = []
    dropped: set[int] = set()
    for index, message in enumerate(messages):
        if message.get("queued"):
            pending.append(index)
        elif message["sender"] != "agent":
            match = next((i for i in pending if (messages[i]["sender"], messages[i]["text"])
                          == (message["sender"], message["text"])), None)
            pending = []
            if match is not None:
                if any(b is not None and messages[match]["cursor"] <= b < message["cursor"] for b in boundaries):
                    dropped.add(match)
                else:
                    dropped.add(index)
    return [{key: value for key, value in message.items() if key != "queued"}
            for index, message in enumerate(messages) if index not in dropped]


def _sanitize_messages(messages: list[dict], *, redact: Callable[[str], str],
                       scrub_secrets: Callable[[str], str]) -> list[dict]:
    """Redact only messages selected for the bounded response, never the full parsed window."""
    safe = []
    for message in messages:
        text, cut = safe_text_cut(message.get("text"), redact, scrub_secrets)
        if text.strip() or message.get("images"):
            item = {**message, "text": text}
            if cut:
                item["cut"] = True
            safe.append(item)
    return safe


def _codex_path(codex_home: Path, conversation: str, working_dir: str) -> Path | None:
    root = codex_home / "sessions"
    visited = 0
    found: list[Path] = []
    stack = [(root, 0)]
    while stack and visited <= MAX_CODEX_FILES and len(found) < 2:
        if visited >= MAX_CODEX_FILES:
            return None
        directory, depth = stack.pop()
        if depth > 3:
            continue
        try:
            entries = os.scandir(directory)
        except OSError:
            continue
        with entries:
            for entry in entries:
                if visited >= MAX_CODEX_FILES:
                    return None
                visited += 1
                try:
                    if entry.is_dir(follow_symlinks=False) and depth < 3:
                        stack.append((Path(entry.path), depth + 1))
                    elif entry.is_file(follow_symlinks=False) and entry.name.endswith(f"-{conversation}.jsonl"):
                        path = Path(entry.path)
                        try:
                            header = json.loads(_read_at(path, 0, 16 * 1024).split(b"\n", 1)[0])
                        except (ChatUnavailable, json.JSONDecodeError, UnicodeDecodeError):
                            continue
                        payload = header.get("payload") if isinstance(header, dict) else None
                        if (isinstance(header, dict) and header.get("type") == "session_meta" and isinstance(payload, dict)
                                and payload.get("id") == conversation and payload.get("cwd") == working_dir):
                            found.append(path)
                except OSError:
                    continue
    if len(found) != 1:
        return None
    return found[0]


def _source(record: dict, *, home: Path, codex_home: Path, records: list[dict] = ()) -> tuple[Path, Callable]:
    agent = record.get("agent") or "claude"
    identity = record.get(IDENTITY_FIELD.get(agent, ""))
    working_dir = record.get("working_dir")
    if agent not in IDENTITY_FIELD or not isinstance(identity, str):
        raise ChatUnavailable("pi_identity_unverified" if agent == "pi" else "transcript_unavailable")
    if not (PI_SESSION_ID if agent == "pi" else UUID).fullmatch(identity):
        raise ChatUnavailable("pi_identity_unverified" if agent == "pi" else "transcript_unavailable")
    if not isinstance(working_dir, str) or not working_dir.startswith("/"):
        raise ChatUnavailable("transcript_unavailable")
    if agent == "pi":
        return _pi_path(record, identity, working_dir, home=home, records=records), pi_message
    if agent == "claude":
        project = re.sub(r"[^A-Za-z0-9]", "-", working_dir)
        return home / ".claude" / "projects" / project / f"{identity}.jsonl", claude_message
    path = _codex_path(codex_home, identity, working_dir)
    if path is None:
        raise ChatUnavailable("transcript_missing")
    return path, codex_message


PAGE_LOOKAHEAD_BYTES = 64 * 1024
QUESTION_LOOKBACK_BYTES = 1024 * 1024
MAX_QUESTION_LOOKUPS = 8


def _asked_before(fd: int, start: int, adapter: Callable) -> Callable[[str], bool]:
    """Whether a question with a tool id lies in the bounded stretch before ``start``.

    Read once, on the first lookup, and at most ``MAX_QUESTION_LOOKUPS`` ids are looked up.
    Fail closed by design: a question more than ``QUESTION_LOOKBACK_BYTES`` (1 MiB) before the read,
    or a ninth and later answer crossing one boundary, counts as not asked, so that answer is left
    out rather than shown without its question. A read never scans further back for it."""
    found: dict[str, bool] = {}
    window: list[dict] | None = None

    def earlier(tool_id: str) -> bool:
        nonlocal window
        if tool_id in found:
            return found[tool_id]
        if len(found) >= MAX_QUESTION_LOOKUPS or start <= 0:
            return False
        if window is None:
            low = max(0, start - QUESTION_LOOKBACK_BYTES)
            raw = _pread(fd, low, start - low)
            if low > 0:
                raw = raw[raw.find(b"\n") + 1:] if b"\n" in raw else b""
                low = start - len(raw)
            window = [m for m in _lines(raw, low, adapter, pair=False) if m.get("question_id")]
        found[tool_id] = any(m["question_id"] == tool_id for m in window)
        return found[tool_id]
    return earlier


def _line_start(fd: int, pos: int) -> int | None:
    """Where the line holding byte ``pos`` starts, searched back at most ``MAX_IMAGE_LINE_BYTES``;
    ``None`` when that line is longer, so it stays out as before (TASK-CX5-004)."""
    low = max(0, pos - MAX_IMAGE_LINE_BYTES)
    end = pos
    while end > low:
        start = max(low, end - LINE_START_CHUNK_BYTES)
        newline = _pread(fd, start, end - start).rfind(b"\n")
        if newline >= 0:
            return start + newline + 1
        end = start
    return 0 if low == 0 else None


def _page_before(fd: int, before: int, adapter: Callable, size: int | None = None) -> tuple[list[dict], int | None]:
    """Up to ``MAX_PAGE_MESSAGES`` newest messages whose cursor is at most ``before``, and the
    boundary ``older`` below which messages remain (``None`` at the start of the transcript).

    Reads backwards in ``PAGE_CHUNK_BYTES`` chunks and stops after ``MAX_PAGE_SCAN_BYTES``; a page
    that ran out of budget returns what it found and an ``older`` boundary to continue from, so no
    message is ever skipped, only deferred to the next page."""
    end, scanned = before, 0
    collected: list[dict] = []
    while end > 0 and len(collected) <= MAX_PAGE_MESSAGES and scanned < MAX_PAGE_SCAN_BYTES:
        start = max(0, end - PAGE_CHUNK_BYTES)
        whole = _line_start(fd, start) if start > 0 else None
        if whole is not None and whole < start:
            # A line cut by the chunk boundary is read from its start, so it is never lost.
            start = whole
        raw = _pread(fd, start, end - start)
        scanned += end - start
        if start > 0 and whole != start:
            newline = raw.find(b"\n")
            if newline < 0:
                # One line longer than a chunk exceeds MAX_LINE_BYTES and is skipped anyway.
                end = start
                continue
            start += newline + 1
            raw = raw[newline + 1:]
        collected = [m for m in _lines(raw, start, adapter, pair=False) if m["cursor"] <= before] + collected
        end = start
    # A repeat just past the page boundary was shown by a newer read: read a little beyond it so
    # its queued row on this page is left out instead of showing twice.
    ahead = (_lines(_pread(fd, before, min(PAGE_LOOKAHEAD_BYTES, size - before)), before, adapter, pair=False)
             if size is not None and size > before else [])
    rows = collected + ahead
    earlier = _asked_before(fd, end, adapter)
    collected = [m for m in pair_questions(drop_repeats(rows, before), earlier) if m["cursor"] <= before]
    if len(collected) > MAX_PAGE_MESSAGES:
        cut = collected[-MAX_PAGE_MESSAGES - 1]["cursor"]
        collected = [m for m in pair_questions(drop_repeats(rows, before, cut), earlier) if m["cursor"] <= before]
        return collected[-MAX_PAGE_MESSAGES:], cut
    return collected, (end if end > 0 else None)


def sent_only(adapter: Callable, sent_dir: Path | None, name: str, record: dict) -> Callable:
    """TASK-CX5-003 (design Decision 3): in a Planner, Lead or specialist conversation, a row the
    sender rule calls the owner's stays the owner's only when its digest matches a receipt of a
    Console send to this session and conversation; any other gets the sender ``input``. The
    receipts are read once, at the first such row, and an unreadable store matches nothing.

    TASK-CCA-002: this wrapper is the only step after ``adapter_message`` that changes a sender; it
    stays outside the adapter because it needs per-read state the unread read must not pay for."""
    import console_chat_send as cs
    import console_receipts as store
    found: list = []

    def digests() -> tuple:
        if not found:
            found.append(cs.sent_digests(sent_dir, name, cs.conversation_of(record), read=store.read))
        return found[0]

    def wrapped(row: Any) -> dict | None:
        message = adapter(row)
        if isinstance(message, dict) and message.get("sender") == "owner":
            text = message.get("text") if isinstance(message.get("text"), str) else ""
            normal, exact = digests()
            if cs.normal_digest(text) not in normal and cs.text_digest(text) not in exact:
                message = {**message, "sender": "input"}
        return message
    return wrapped


def _whole_int(value: Any) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ChatUnavailable("bad_cursor")
    return value


def chat_data(records: list[dict], name: Any, *, cursor: Any = None, before: Any = None, home: Path,
              codex_home: Path, redact: Callable[[str], str],
              scrub_secrets: Callable[[str], str], sent_dir: Path | None = None) -> dict:
    """The bounded snapshot; with ``cursor``, what follows it; with ``before``, one older page.

    A snapshot carries ``older``: the boundary at or below which messages were left out (``None``
    when it reaches the first message). A resume whose cursor lies below that boundary answers
    ``gap: true`` with the snapshot, so the reader pages the missing range back with ``before``
    before it treats anything as read; a cursor ahead of the transcript answers ``reset: true``."""
    if not isinstance(name, str) or not SESSION_NAME.fullmatch(name):
        raise ChatUnavailable("unknown_session")
    record = next((item for item in records if isinstance(item, dict) and item.get("name") == name), None)
    if not eligible(record):
        raise ChatUnavailable("unknown_session")
    if cursor is not None and before is not None:
        raise ChatUnavailable("bad_cursor")
    if cursor is not None:
        cursor = _whole_int(cursor)
    if before is not None:
        before = _whole_int(before)
    path, adapter = _source(record, home=home, codex_home=codex_home, records=records)
    if record.get("role") != "orchestrator":
        adapter = sent_only(adapter, sent_dir, name, record)
    fd, size = _open(path)
    try:
        return _answer(fd, size, record, name, cursor, before, adapter, redact, scrub_secrets)
    finally:
        os.close(fd)


def _answer(fd: int, size: int, record: dict, name: str, cursor: int | None, before: int | None,
            adapter: Callable, redact: Callable[[str], str], scrub_secrets: Callable[[str], str]) -> dict:
    agent = record.get("agent") or "claude"
    identity = {"session": name, "agent": agent, "role": record.get("role") or "lead",
                "conversation": record.get(IDENTITY_FIELD[agent])}
    if before is not None and before <= size:
        page, older = _page_before(fd, before, adapter, size)
        return {"page": True, "identity": identity, "before": before, "older": older,
                "messages": _sanitize_messages(page, redact=redact, scrub_secrets=scrub_secrets)}
    tail_start = max(0, size - MAX_SNAPSHOT_BYTES)
    whole = _line_start(fd, tail_start) if tail_start else None
    if whole is not None:
        # The line cut by the window start is read whole, so it shows here and not on the older page.
        tail_start = whole
    tail = _pread(fd, tail_start, size - tail_start)
    if tail_start and whole is None:
        newline = tail.find(b"\n")
        if newline >= 0:
            tail_start += newline + 1
            tail = tail[newline + 1:]
    rows = _lines(tail, tail_start, adapter, pair=False)
    earlier = _asked_before(fd, tail_start, adapter)
    parsed = pair_questions(drop_repeats(rows), earlier)
    tail_messages = parsed[-MAX_SNAPSHOT_MESSAGES:]
    older = (parsed[-MAX_SNAPSHOT_MESSAGES - 1]["cursor"] if len(parsed) > MAX_SNAPSHOT_MESSAGES
             else tail_start if tail_start > 0 else None)
    if cursor is not None and before is None:
        resumed = _resume(tail_messages, older, cursor, identity, redact, scrub_secrets)
        if resumed is not None:
            return resumed
    if len(parsed) > MAX_SNAPSHOT_MESSAGES:
        # A snapshot cut between a queued row and its repeat shows the repeat, and the older page
        # (which reads past its boundary) leaves the queued row out, so it shows once.
        parsed = pair_questions(drop_repeats(rows, older), earlier)
        tail_messages = parsed[-MAX_SNAPSHOT_MESSAGES:]
    head = _sanitize_messages(
        _lines(_pread(fd, 0, min(size, MAX_GAP_BYTES)), 0, adapter)[:1],
        redact=redact, scrub_secrets=scrub_secrets,
    )
    messages = _sanitize_messages(tail_messages, redact=redact, scrub_secrets=scrub_secrets)
    first = head[0] if head else None
    latest = messages[-1] if messages else first
    current = latest["cursor"] if latest else 0
    floor = messages[0]["cursor"] if messages else 0
    snapshot = {"identity": identity, "first": first, "messages": messages, "latest": latest, "cursor": current,
                "floor": floor, "older": older,
                "truncated": size > MAX_SNAPSHOT_BYTES or len(messages) >= MAX_SNAPSHOT_MESSAGES}
    if before is not None:
        # The transcript shrank below the page boundary: its cursors no longer hold.
        return {"reset": True, **snapshot}
    if cursor is None:
        return snapshot
    if cursor > current:
        return {"reset": True, "gap": False, **snapshot}
    gap = [message for message in messages if message["cursor"] > cursor]
    if ((older is not None and cursor < older) or len(gap) > MAX_SNAPSHOT_MESSAGES
            or sum(len(message["text"].encode("utf-8")) for message in gap) > MAX_GAP_BYTES):
        return {"reset": False, "gap": True, **snapshot}
    return {"reset": False, "gap": False, "identity": identity, "messages": gap,
            "cursor": current, "floor": floor}


def _resume(window: list[dict], older: int | None, cursor: int, identity: dict,
            redact: Callable[[str], str], scrub_secrets: Callable[[str], str]) -> dict | None:
    """A plain resume answer, redacting from the newest message back only what it needs.

    ``None`` when the answer is a snapshot (gap, reset, or a window with no message left after
    redaction); the caller then builds it as a full read does (architecture-improvements-17 Decision 2)."""
    safe: dict[int, dict | None] = {}

    def clean(index: int) -> dict | None:
        if index not in safe:
            found = _sanitize_messages([window[index]], redact=redact, scrub_secrets=scrub_secrets)
            safe[index] = found[0] if found else None
        return safe[index]

    newest = next((i for i in range(len(window) - 1, -1, -1) if clean(i) is not None), None)
    if newest is None:
        return None
    current = window[newest]["cursor"]
    if cursor > current or (older is not None and cursor < older):
        return None
    gap = []
    for index in range(newest, -1, -1):
        if window[index]["cursor"] <= cursor:
            break
        if clean(index) is not None:
            gap.append(safe[index])
    gap.reverse()
    if len(gap) > MAX_SNAPSHOT_MESSAGES or sum(len(m["text"].encode("utf-8")) for m in gap) > MAX_GAP_BYTES:
        return None
    floor = window[next(i for i in range(newest + 1) if clean(i) is not None)]["cursor"]
    return {"reset": False, "gap": False, "identity": identity, "messages": gap,
            "cursor": current, "floor": floor}


# TASK-CX3-004 (console-chat-ux-3 Decision 4): where each conversation's newest agent message is,
# for the unread marks outside the open conversation. Identity and a cursor only, never text.
MAX_UNREAD_CONVERSATIONS = 12
UNREAD_CHUNK_BYTES = 512 * 1024
UNREAD_SCAN_BYTES = 1024 * 1024
UNREAD_ROLE_ORDER = ("orchestrator", "planning", "lead")
# The session list's terminal lifecycle (console_api.TERMINAL_LIFECYCLE), kept here without the import.
UNREAD_TERMINAL_LIFECYCLE = frozenset({"stopped", "failed", "ended", "exited", "done", "completed", "killed"})


def record_ended(record: dict) -> bool:
    """TASK-CX4-003 (console-chat-ux-4 Decision 3): ended when the record has an end time or a
    terminal lifecycle state, the session list's rule."""
    return bool(record.get("ended_at")) or str(record.get("state") or "").lower() in UNREAD_TERMINAL_LIFECYCLE


def newest_agent_cursor(fd: int, size: int, adapter: Callable, *, redact: Callable[[str], str],
                        scrub_secrets: Callable[[str], str], chunk: int = UNREAD_CHUNK_BYTES,
                        budget: int = UNREAD_SCAN_BYTES) -> int | None:
    """The cursor of the newest agent message that would show, read backwards within ``budget``.

    ``0`` when the transcript has no agent message; ``None`` (unknown) when the budget ran out first,
    or when a line longer than a chunk was skipped and nothing newer was found (it may be the reply).
    Only complete lines count, as in a chat read, and a partial line is read again with the next chunk."""
    end, scanned, skipped = size, 0, False
    while end > 0:
        if scanned >= budget:
            return None
        start = max(0, end - min(chunk, budget - scanned))
        raw = _pread(fd, start, end - start)
        scanned += end - start
        if start > 0:
            newline = raw.find(b"\n")
            if newline < 0 or newline + 1 >= len(raw):
                # No whole line in this chunk: the line is longer than a chunk and is skipped.
                skipped = True
                end = start
                continue
            start += newline + 1
            raw = raw[newline + 1:]
        for message in reversed(_lines(raw, start, adapter, pair=False, images=False)):
            if message["sender"] == "agent" and _safe_text(message.get("text"), redact, scrub_secrets).strip():
                return message["cursor"]
        end = start
    return None if skipped else 0


def unread_data(records: list[dict], *, home: Path, codex_home: Path, redact: Callable[[str], str],
                scrub_secrets: Callable[[str], str], limit: int = MAX_UNREAD_CONVERSATIONS,
                chunk: int = UNREAD_CHUNK_BYTES, budget: int = UNREAD_SCAN_BYTES) -> dict:
    """For at most ``limit`` Orchestrator, Planning and Lead conversations (the selector's order:
    not ended first, then role, then newest start), each identity and its newest agent-message
    cursor, or ``unknown``."""
    chosen = [record for record in records if eligible(record) and (record.get("role") or "lead") in CHAT_ROLES
              and isinstance(record.get("name"), str) and SESSION_NAME.fullmatch(record["name"])]
    chosen.sort(key=lambda record: str(record.get("started_at") or ""), reverse=True)
    chosen.sort(key=lambda record: (record_ended(record), UNREAD_ROLE_ORDER.index(record.get("role") or "lead")))
    conversations = []
    for record in chosen[:max(0, limit)]:
        agent = record.get("agent") or "claude"
        identity = {"session": record["name"], "agent": agent, "role": record.get("role") or "lead",
                    "conversation": record.get(IDENTITY_FIELD[agent])}
        if not (isinstance(identity["conversation"], str) and PI_SESSION_ID.fullmatch(identity["conversation"])):
            identity["conversation"] = None
        newest = None
        try:
            path, adapter = _source(record, home=home, codex_home=codex_home, records=records)
            fd, size = _open(path)
            try:
                newest = newest_agent_cursor(fd, size, adapter, redact=redact, scrub_secrets=scrub_secrets,
                                             chunk=chunk, budget=budget)
            finally:
                os.close(fd)
        except (ChatUnavailable, OSError):
            newest = None  # one unreadable transcript is unknown and never fails the whole read
        conversations.append({"identity": identity, "newest": newest, "unknown": newest is None})
    return {"conversations": conversations, "limit": limit, "left_out": max(0, len(chosen) - max(0, limit))}
