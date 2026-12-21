"""Transcript lookup for the Console chat (TASK-AJZ-001, architecture-improvements-46).

From a recorded session to the one transcript file and the row adapter that reads it. [security]:
these rules confine which file a conversation may read. The reader's ``ChatUnavailable`` error and
bounded ``_read_at`` are passed in explicitly by ``console_api_chat`` (no import back, no second
implementation), which keeps ``_pi_path``, ``_codex_path`` and ``_source`` as thin wrappers.
"""
from __future__ import annotations

import json
import os
import re
from datetime import datetime, timedelta
from pathlib import Path
from typing import Callable

from console_chat_adapters import claude_message, codex_message, pi_message
from console_chat_send import IDENTITY_FIELD, SESSION_NAME as PI_SESSION_ID

UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)
MAX_CODEX_FILES = 2000
MAX_CODEX_HEADER = 1024 * 1024  # TASK-HS6-001: a rollout header line may be far over 16 KiB
HEADER_CHUNK = 64 * 1024


def pi_path(record: dict, identity: str, working_dir: str, *, home: Path, records: list[dict] = (),
            unavailable: type[Exception], read_at: Callable[[Path, int, int], bytes]) -> Path:
    """The exact recorded Pi transcript, or refusal: no directory is searched.

    The file must resolve inside Pi's sessions root (``~/.pi/agent/sessions``), so a symlinked
    parent directory cannot lead elsewhere, and no other record may claim the same file or ID."""
    recorded = record.get("pi_session_file")
    if not isinstance(recorded, str) or not recorded.startswith("/"):
        raise unavailable("pi_identity_unverified")
    path = Path(recorded)
    if not path.name.endswith(f"_{identity}.jsonl") or ".." in path.parts:
        raise unavailable("pi_identity_unverified")
    root = os.path.realpath(home / ".pi" / "agent" / "sessions")
    real = os.path.realpath(path)
    if os.path.commonpath([root, real]) != root or real == root:
        raise unavailable("pi_identity_unverified")
    for other in records:
        if other is record or not isinstance(other, dict) or other.get("name") == record.get("name"):
            continue
        if (other.get("agent") == "pi" and other.get("pi_session_id") == identity) or \
                (isinstance(other.get("pi_session_file"), str)
                 and os.path.realpath(other["pi_session_file"]) == real):
            raise unavailable("pi_identity_unverified")
    first = read_at(path, 0, 16 * 1024).split(b"\n", 1)[0]
    try:
        header = json.loads(first.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise unavailable("pi_identity_unverified") from None
    cwd = header.get("cwd") if isinstance(header, dict) else None
    if (not isinstance(header, dict) or header.get("type") != "session" or header.get("id") != identity
            or not isinstance(cwd, str) or os.path.realpath(cwd) != os.path.realpath(working_dir)
            or header.get("parentSession")):
        raise unavailable("pi_identity_unverified")
    return path


def _first_line(path: Path, read_at: Callable[[Path, int, int], bytes]) -> bytes | None:
    """The first line up to its newline, or None when it is longer than ``MAX_CODEX_HEADER``."""
    data = b""
    while len(data) <= MAX_CODEX_HEADER:
        chunk = read_at(path, len(data), HEADER_CHUNK)
        cut = chunk.find(b"\n")
        if cut >= 0:
            data += chunk[:cut]
            break
        data += chunk
        if len(chunk) < HEADER_CHUNK:
            break
    return data if len(data) <= MAX_CODEX_HEADER else None


def _codex_match(path: Path, conversation: str, working_dir: str, *, unavailable: type[Exception],
                 read_at: Callable[[Path, int, int], bytes]) -> bool:
    try:
        line = _first_line(path, read_at)
        header = json.loads(line) if line is not None else None
    except (unavailable, OSError, json.JSONDecodeError, UnicodeDecodeError):
        return False
    payload = header.get("payload") if isinstance(header, dict) else None
    return (isinstance(header, dict) and header.get("type") == "session_meta" and isinstance(payload, dict)
            and payload.get("id") == conversation and payload.get("cwd") == working_dir)


def _day_dirs(root: Path, started_at: object) -> list[Path]:
    """The rollout day directory of the start date and its neighbours (a start near midnight)."""
    if not isinstance(started_at, str):
        return []
    try:
        day = datetime.fromisoformat(started_at.replace("Z", "+00:00"))
    except ValueError:
        return []
    return [root / (day + timedelta(days=d)).strftime("%Y/%m/%d") for d in (0, -1, 1)]


def codex_path(codex_home: Path, conversation: str, working_dir: str, *, unavailable: type[Exception],
               read_at: Callable[[Path, int, int], bytes], started_at: object = None) -> Path | None:
    root = codex_home / "sessions"
    suffix = f"-{conversation}.jsonl"
    kw = {"unavailable": unavailable, "read_at": read_at}
    found: list[Path] = []
    for directory in _day_dirs(root, started_at):
        try:
            with os.scandir(directory) as entries:
                for entry in entries:
                    if entry.name.endswith(suffix) and entry.is_file(follow_symlinks=False) \
                            and _codex_match(Path(entry.path), conversation, working_dir, **kw):
                        found.append(Path(entry.path))
        except OSError:
            continue
    if found:
        return found[0] if len(found) == 1 else None
    visited = 0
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
                    elif entry.is_file(follow_symlinks=False) and entry.name.endswith(suffix) \
                            and _codex_match(Path(entry.path), conversation, working_dir, **kw):
                        found.append(Path(entry.path))
                except OSError:
                    continue
    if len(found) != 1:
        return None
    return found[0]


def source(record: dict, *, home: Path, codex_home: Path, records: list[dict] = (),
           unavailable: type[Exception], read_at: Callable[[Path, int, int], bytes]) -> tuple[Path, Callable]:
    agent = record.get("agent") or "claude"
    identity = record.get(IDENTITY_FIELD.get(agent, ""))
    working_dir = record.get("working_dir")
    if agent not in IDENTITY_FIELD or not isinstance(identity, str):
        raise unavailable("pi_identity_unverified" if agent == "pi" else "transcript_unavailable")
    if not (PI_SESSION_ID if agent == "pi" else UUID).fullmatch(identity):
        raise unavailable("pi_identity_unverified" if agent == "pi" else "transcript_unavailable")
    if not isinstance(working_dir, str) or not working_dir.startswith("/"):
        raise unavailable("transcript_unavailable")
    if agent == "pi":
        return pi_path(record, identity, working_dir, home=home, records=records,
                       unavailable=unavailable, read_at=read_at), pi_message
    if agent == "claude":
        project = re.sub(r"[^A-Za-z0-9]", "-", working_dir)
        return home / ".claude" / "projects" / project / f"{identity}.jsonl", claude_message
    path = codex_path(codex_home, identity, working_dir, unavailable=unavailable, read_at=read_at,
                      started_at=record.get("started_at"))
    if path is None:
        raise unavailable("transcript_missing")
    return path, codex_message
