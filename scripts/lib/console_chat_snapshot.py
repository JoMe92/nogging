"""Snapshot and resume rules for the Console chat (TASK-AKA-001, architecture-improvements-47).

From an open transcript, a cursor and an optional ``before``, the one answer the reader returns:
an older page, the snapshot, a resume, a gap or a reset. Like ``console_chat_paging``, this module
imports nothing back from ``console_api_chat``: the byte reader, the line helpers and the three
limits are passed in explicitly, and ``console_api_chat`` keeps ``_answer`` and ``_resume`` as thin
wrappers that read its constants at call time. Every message passes the display sanitizer, with
the redaction and secret scrub, before it leaves.
"""
from __future__ import annotations

from typing import Callable

import console_chat_questions as cq
import console_chat_send as cs
from console_chat_display import sanitize_messages
from console_chat_lines import drop_repeats

Reader = Callable[[int, int, int], bytes]


def answer(fd: int, size: int, record: dict, name: str, cursor: int | None, before: int | None,
           adapter: Callable, redact: Callable[[str], str], scrub_secrets: Callable[[str], str], *,
           pread: Reader, lines: Callable, line_start: Callable, asked_before: Callable,
           page_before: Callable, snapshot_messages: int, snapshot_bytes: int, gap_bytes: int) -> dict:
    """The one answer of a read: older page, snapshot, resume, gap or reset."""
    agent = record.get("agent") or "claude"
    identity = {"session": name, "agent": agent, "role": record.get("role") or "lead",
                "conversation": cs.conversation_of(record)}
    if before is not None and before <= size:
        page, older = page_before(fd, before, adapter, size)
        return {"page": True, "identity": identity, "before": before, "older": older,
                "messages": sanitize_messages(page, redact=redact, scrub_secrets=scrub_secrets)}
    tail_start = max(0, size - snapshot_bytes)
    whole = line_start(fd, tail_start) if tail_start else None
    if whole is not None:
        # The line cut by the window start is read whole, so it shows here and not on the older page.
        tail_start = whole
    tail = pread(fd, tail_start, size - tail_start)
    if tail_start and whole is None:
        newline = tail.find(b"\n")
        if newline >= 0:
            tail_start += newline + 1
            tail = tail[newline + 1:]
    rows = lines(tail, tail_start, adapter, pair=False)
    earlier = asked_before(fd, tail_start, adapter)
    parsed = cq.pair_questions(drop_repeats(rows), earlier)
    tail_messages = parsed[-snapshot_messages:]
    older = (parsed[-snapshot_messages - 1]["cursor"] if len(parsed) > snapshot_messages
             else tail_start if tail_start > 0 else None)
    quiet = not parsed and tail_start > 0
    if quiet:
        # A tail of only tool rows is no reset: the newest messages come from the older-page
        # reader at the file end, so the cursor is never lower than one inside the file.
        parsed, older = page_before(fd, size, adapter, size)
        tail_messages = parsed[-snapshot_messages:]
    if cursor is not None and before is None:
        resumed = resume(tail_messages, older, cursor, identity, redact, scrub_secrets,
                         snapshot_messages=snapshot_messages, gap_bytes=gap_bytes)
        if resumed is not None:
            return resumed
    if len(parsed) > snapshot_messages and not quiet:
        # A snapshot cut between a queued row and its repeat shows the repeat, and the older page
        # (which reads past its boundary) leaves the queued row out, so it shows once.
        parsed = cq.pair_questions(drop_repeats(rows, older), earlier)
        tail_messages = parsed[-snapshot_messages:]
    head = sanitize_messages(
        lines(pread(fd, 0, min(size, gap_bytes)), 0, adapter)[:1],
        redact=redact, scrub_secrets=scrub_secrets,
    )
    messages = sanitize_messages(tail_messages, redact=redact, scrub_secrets=scrub_secrets)
    first = head[0] if head else None
    latest = messages[-1] if messages else first
    current = latest["cursor"] if latest else 0
    floor = messages[0]["cursor"] if messages else 0
    snapshot = {"identity": identity, "first": first, "messages": messages, "latest": latest, "cursor": current,
                "floor": floor, "older": older,
                "truncated": size > snapshot_bytes or len(messages) >= snapshot_messages}
    if before is not None:
        # The transcript shrank below the page boundary: its cursors no longer hold.
        return {"reset": True, **snapshot}
    if cursor is None:
        return snapshot
    if cursor > current:
        return {"reset": True, "gap": False, **snapshot}
    gap = [message for message in messages if message["cursor"] > cursor]
    if ((older is not None and cursor < older) or len(gap) > snapshot_messages
            or sum(len(message["text"].encode("utf-8")) for message in gap) > gap_bytes):
        return {"reset": False, "gap": True, **snapshot}
    return {"reset": False, "gap": False, "identity": identity, "messages": gap,
            "cursor": current, "floor": floor}


def resume(window: list[dict], older: int | None, cursor: int, identity: dict,
           redact: Callable[[str], str], scrub_secrets: Callable[[str], str], *,
           snapshot_messages: int, gap_bytes: int) -> dict | None:
    """A plain resume answer, redacting from the newest message back only what it needs.

    ``None`` when the answer is a snapshot (gap, reset, or a window with no message left after
    redaction); the caller then builds it as a full read does (architecture-improvements-17 Decision 2)."""
    safe: dict[int, dict | None] = {}

    def clean(index: int) -> dict | None:
        if index not in safe:
            found = sanitize_messages([window[index]], redact=redact, scrub_secrets=scrub_secrets)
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
    if len(gap) > snapshot_messages or sum(len(m["text"].encode("utf-8")) for m in gap) > gap_bytes:
        return None
    floor = window[next(i for i in range(newest + 1) if clean(i) is not None)]["cursor"]
    return {"reset": False, "gap": False, "identity": identity, "messages": gap,
            "cursor": current, "floor": floor}
