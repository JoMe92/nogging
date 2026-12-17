"""Bounded unread reads for the Console chat (TASK-AJH-001, architecture-improvements-28).

Selects the Orchestrator, Planning and Lead conversations to mark and scans each transcript backwards,
within a byte budget, for the newest agent message that would show. Identity and a cursor only, never
text. Transcript opening, source verification, line parsing and safe text stay with the reader in
``console_api_chat``, which passes them in explicitly (no import back, no second implementation)
and keeps ``unread_data`` and ``newest_agent_cursor`` as its callable seams.
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Callable

# TASK-CX3-004 (console-chat-ux-3 Decision 4): where each conversation's newest agent message is,
# for the unread marks outside the open conversation.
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


def newest_agent_cursor(fd: int, size: int, adapter: Callable, *, pread: Callable[[int, int, int], bytes],
                        lines: Callable[..., list[dict]], safe_text: Callable[..., str],
                        redact: Callable[[str], str], scrub_secrets: Callable[[str], str],
                        chunk: int = UNREAD_CHUNK_BYTES, budget: int = UNREAD_SCAN_BYTES) -> int | None:
    """The cursor of the newest agent message that would show, read backwards within ``budget``.

    ``0`` when the transcript has no agent message; ``None`` (unknown) when the budget ran out first,
    or when a line longer than a chunk was skipped and nothing newer was found (it may be the reply).
    Only complete lines count, as in a chat read, and a partial line is read again with the next chunk."""
    end, scanned, skipped = size, 0, False
    while end > 0:
        if scanned >= budget:
            return None
        start = max(0, end - min(chunk, budget - scanned))
        raw = pread(fd, start, end - start)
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
        for message in reversed(lines(raw, start, adapter, pair=False, images=False)):
            if message["sender"] == "agent" and safe_text(message.get("text"), redact, scrub_secrets).strip():
                return message["cursor"]
        end = start
    return None if skipped else 0


def select(records: list[dict], *, eligible: Callable[[Any], bool], chat_roles: frozenset,
           session_name: Any) -> list[dict]:
    """The selector's order: not ended first, then role, then newest start."""
    chosen = [record for record in records if eligible(record) and (record.get("role") or "lead") in chat_roles
              and isinstance(record.get("name"), str) and session_name.fullmatch(record["name"])]
    chosen.sort(key=lambda record: str(record.get("started_at") or ""), reverse=True)
    chosen.sort(key=lambda record: (record_ended(record), UNREAD_ROLE_ORDER.index(record.get("role") or "lead")))
    return chosen


def unread_data(records: list[dict], *, home: Path, codex_home: Path, deps: dict,
                limit: int = MAX_UNREAD_CONVERSATIONS, scan: Callable[[int, int, Callable], int | None]) -> dict:
    """For at most ``limit`` chosen conversations, each identity and its newest agent-message cursor,
    or ``unknown``. ``deps`` holds the reader's ``eligible``, ``chat_roles``, ``session_name``,
    ``conversation_pattern``, ``conversation_of``, ``source``, ``open`` and ``unavailable``; ``scan``
    reads one open transcript."""
    chosen = select(records, eligible=deps["eligible"], chat_roles=deps["chat_roles"],
                    session_name=deps["session_name"])
    conversations = []
    for record in chosen[:max(0, limit)]:
        agent = record.get("agent") or "claude"
        identity = {"session": record["name"], "agent": agent, "role": record.get("role") or "lead",
                    "conversation": deps["conversation_of"](record)}
        if not (isinstance(identity["conversation"], str)
                and deps["conversation_pattern"].fullmatch(identity["conversation"])):
            identity["conversation"] = None
        newest = None
        try:
            path, adapter = deps["source"](record, home=home, codex_home=codex_home, records=records)
            fd, size = deps["open"](path)
            try:
                newest = scan(fd, size, adapter)
            finally:
                os.close(fd)
        except (deps["unavailable"], OSError):
            newest = None  # one unreadable transcript is unknown and never fails the whole read
        conversations.append({"identity": identity, "newest": newest, "unknown": newest is None})
    return {"conversations": conversations, "limit": limit, "left_out": max(0, len(chosen) - max(0, limit))}
