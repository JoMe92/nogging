"""Read a bounded text transcript for one recorded Claude or Codex orchestrator.

This module receives the canonical session records from ``scripts/nogg`` and has no path back to
its writer. It reads only the selected record's runtime transcript, never a pane, and returns a
common message shape. The Console calls it through the versioned read-only ``nogg api`` boundary.
"""
from __future__ import annotations

import json
import os
import re
import stat
from pathlib import Path
from typing import Any, Callable

SESSION_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)
CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]")
EMAIL = re.compile(r"[\w.%+\-]{1,64}@[\w\-]{1,63}(?:\.[\w\-]{1,63})+")
MAX_SNAPSHOT_MESSAGES = 100
MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024
MAX_GAP_BYTES = 256 * 1024
MAX_MESSAGE_BYTES = 12 * 1024
MAX_LINE_BYTES = 256 * 1024
MAX_CODEX_FILES = 2000


class ChatUnavailable(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _read_at(path: Path, start: int, length: int) -> bytes:
    if length <= 0:
        return b""
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    try:
        fd = os.open(path, flags)
    except FileNotFoundError as exc:
        raise ChatUnavailable("transcript_missing") from exc
    except OSError as exc:
        raise ChatUnavailable("transcript_unavailable") from exc
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise ChatUnavailable("transcript_unavailable")
        os.lseek(fd, start, os.SEEK_SET)
        chunks = bytearray()
        while len(chunks) < length:
            chunk = os.read(fd, min(length - len(chunks), 64 * 1024))
            if not chunk:
                break
            chunks.extend(chunk)
        return bytes(chunks)
    except OSError as exc:
        raise ChatUnavailable("transcript_unavailable") from exc
    finally:
        os.close(fd)


def _size(path: Path) -> int:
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
        return info.st_size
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


def _safe_text(value: Any, redact: Callable[[str], str], scrub_secrets: Callable[[str], str]) -> str:
    if not isinstance(value, str):
        return ""
    # Secret patterns see a bounded input, then the final display text is bounded by UTF-8 bytes.
    text = scrub_secrets(redact(value[: MAX_MESSAGE_BYTES * 4]))
    text = EMAIL.sub("***EMAIL***", text)
    text = CONTROL.sub("", text).replace("\r\n", "\n").replace("\r", "\n")
    encoded = text.encode("utf-8")[:MAX_MESSAGE_BYTES]
    return encoded.decode("utf-8", errors="ignore")


def claude_message(row: Any) -> dict | None:
    if not isinstance(row, dict):
        return None
    message = row.get("message") if isinstance(row.get("message"), dict) else {}
    role = message.get("role") or row.get("type")
    if role not in ("user", "assistant"):
        return None
    text = _content_text(message.get("content", row.get("content")))
    return {"sender": "owner" if role == "user" else "agent", "text": text} if text.strip() else None


def codex_message(row: Any) -> dict | None:
    if not isinstance(row, dict):
        return None
    payload = row.get("payload") if isinstance(row.get("payload"), dict) else {}
    role = content = None
    if row.get("type") == "response_item" and payload.get("type") == "message":
        role, content = payload.get("role"), payload.get("content")
    elif row.get("type") == "event_msg" and payload.get("type") == "user_message":
        role, content = "user", payload.get("message")
    if role not in ("user", "assistant"):
        return None
    text = _content_text(content)
    return {"sender": "owner" if role == "user" else "agent", "text": text} if text.strip() else None


def _lines(raw: bytes, start: int, adapter: Callable[[Any], dict | None], *, drop_partial: bool = True) -> list[dict]:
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
        if not line or len(line) > MAX_LINE_BYTES:
            continue
        try:
            row = json.loads(line.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            continue
        message = adapter(row)
        if message:
            result.append({"cursor": absolute_end, **message})
    return result


def _sanitize_messages(messages: list[dict], *, redact: Callable[[str], str],
                       scrub_secrets: Callable[[str], str]) -> list[dict]:
    """Redact only messages selected for the bounded response, never the full parsed window."""
    safe = []
    for message in messages:
        text = _safe_text(message.get("text"), redact, scrub_secrets)
        if text.strip():
            safe.append({**message, "text": text})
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


def _source(record: dict, *, home: Path, codex_home: Path) -> tuple[Path, Callable]:
    agent = record.get("agent") or "claude"
    identity = record.get("claude_session_id") if agent == "claude" else record.get("codex_thread_id")
    working_dir = record.get("working_dir")
    if agent not in {"claude", "codex"} or not isinstance(identity, str) or not UUID.fullmatch(identity):
        raise ChatUnavailable("transcript_unavailable")
    if not isinstance(working_dir, str) or not working_dir.startswith("/"):
        raise ChatUnavailable("transcript_unavailable")
    if agent == "claude":
        project = re.sub(r"[^A-Za-z0-9]", "-", working_dir)
        return home / ".claude" / "projects" / project / f"{identity}.jsonl", claude_message
    path = _codex_path(codex_home, identity, working_dir)
    if path is None:
        raise ChatUnavailable("transcript_missing")
    return path, codex_message


def chat_data(records: list[dict], name: Any, *, cursor: Any = None, home: Path,
              codex_home: Path, redact: Callable[[str], str],
              scrub_secrets: Callable[[str], str]) -> dict:
    if not isinstance(name, str) or not SESSION_NAME.fullmatch(name):
        raise ChatUnavailable("unknown_session")
    record = next((item for item in records if isinstance(item, dict) and item.get("name") == name), None)
    if not isinstance(record, dict) or record.get("role") != "orchestrator":
        raise ChatUnavailable("unknown_session")
    path, adapter = _source(record, home=home, codex_home=codex_home)
    size = _size(path)
    head = _sanitize_messages(
        _lines(_read_at(path, 0, min(size, MAX_GAP_BYTES)), 0, adapter)[:1],
        redact=redact, scrub_secrets=scrub_secrets,
    )
    tail_start = max(0, size - MAX_SNAPSHOT_BYTES)
    tail = _read_at(path, tail_start, size - tail_start)
    if tail_start:
        newline = tail.find(b"\n")
        if newline >= 0:
            tail_start += newline + 1
            tail = tail[newline + 1:]
    tail_messages = _lines(tail, tail_start, adapter)[-MAX_SNAPSHOT_MESSAGES:]
    messages = _sanitize_messages(tail_messages, redact=redact, scrub_secrets=scrub_secrets)
    first = head[0] if head else None
    latest = messages[-1] if messages else first
    current = latest["cursor"] if latest else 0
    floor = messages[0]["cursor"] if messages else 0
    agent = record.get("agent") or "claude"
    snapshot = {"identity": {"session": name, "agent": agent,
                              "conversation": record.get("claude_session_id") if agent == "claude"
                              else record.get("codex_thread_id")},
                "first": first, "messages": messages, "latest": latest, "cursor": current,
                "floor": floor, "truncated": size > MAX_SNAPSHOT_BYTES or len(messages) >= MAX_SNAPSHOT_MESSAGES}
    if cursor is None:
        return snapshot
    if isinstance(cursor, bool) or not isinstance(cursor, int) or cursor < 0:
        raise ChatUnavailable("bad_cursor")
    if cursor > current or (floor > 0 and cursor < floor):
        return {"reset": True, **snapshot}
    gap = [message for message in messages if message["cursor"] > cursor]
    if len(gap) > MAX_SNAPSHOT_MESSAGES or sum(len(message["text"].encode("utf-8")) for message in gap) > MAX_GAP_BYTES:
        return {"reset": True, **snapshot}
    return {"reset": False, "identity": snapshot["identity"], "messages": gap,
            "cursor": current, "floor": floor}
