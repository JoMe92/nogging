"""Backward reading rules for the Console chat (TASK-AJW-001, architecture-improvements-43).

The line start of a cut line, the bounded question lookback and the older page. Like
``console_chat_unread``, this module imports nothing back from ``console_api_chat``: the byte reader,
the line parser, repeat removal, question pairing and every size limit are passed in explicitly, and
``console_api_chat`` keeps ``_asked_before``, ``_line_start`` and ``_page_before`` as thin wrappers
that read its constants at call time.
"""
from __future__ import annotations

from typing import Callable

Reader = Callable[[int, int, int], bytes]


def asked_before(fd: int, start: int, adapter: Callable, *, pread: Reader, lines: Callable,
                 lookback: int, max_lookups: int) -> Callable[[str], bool]:
    """Whether a question with a tool id lies in the bounded stretch before ``start``.

    Read once, on the first lookup, and at most ``max_lookups`` ids are looked up.
    Fail closed by design: a question more than ``lookback`` bytes before the read, or an answer
    past the lookup limit crossing one boundary, counts as not asked, so that answer is left
    out rather than shown without its question. A read never scans further back for it."""
    found: dict[str, bool] = {}
    window: list[dict] | None = None

    def earlier(tool_id: str) -> bool:
        nonlocal window
        if tool_id in found:
            return found[tool_id]
        if len(found) >= max_lookups or start <= 0:
            return False
        if window is None:
            low = max(0, start - lookback)
            raw = pread(fd, low, start - low)
            if low > 0:
                raw = raw[raw.find(b"\n") + 1:] if b"\n" in raw else b""
                low = start - len(raw)
            window = [m for m in lines(raw, low, adapter, pair=False) if m.get("question_id")]
        found[tool_id] = any(m["question_id"] == tool_id for m in window)
        return found[tool_id]
    return earlier


def line_start(fd: int, pos: int, *, pread: Reader, max_line: int, chunk: int) -> int | None:
    """Where the line holding byte ``pos`` starts, searched back at most ``max_line`` bytes;
    ``None`` when that line is longer, so it stays out as before (TASK-CX5-004)."""
    low = max(0, pos - max_line)
    end = pos
    while end > low:
        start = max(low, end - chunk)
        newline = pread(fd, start, end - start).rfind(b"\n")
        if newline >= 0:
            return start + newline + 1
        end = start
    return 0 if low == 0 else None


def page_before(fd: int, before: int, adapter: Callable, size: int | None, *, pread: Reader,
                lines: Callable, drop_repeats: Callable, pair_questions: Callable,
                line_start_at: Callable[[int, int], int | None],
                asked_before_at: Callable[[int, int, Callable], Callable[[str], bool]],
                page_messages: int, chunk: int, scan_budget: int, lookahead: int,
                ) -> tuple[list[dict], int | None]:
    """Up to ``page_messages`` newest messages whose cursor is at most ``before``, and the
    boundary ``older`` below which messages remain (``None`` at the start of the transcript).

    Reads backwards in ``chunk``-byte pieces and stops after ``scan_budget`` bytes; a page that ran
    out of budget returns what it found and an ``older`` boundary to continue from, so no message
    is ever skipped, only deferred to the next page."""
    end, scanned = before, 0
    collected: list[dict] = []
    while end > 0 and len(collected) <= page_messages and scanned < scan_budget:
        start = max(0, end - chunk)
        whole = line_start_at(fd, start) if start > 0 else None
        if whole is not None and whole < start:
            # A line cut by the chunk boundary is read from its start, so it is never lost.
            start = whole
        raw = pread(fd, start, end - start)
        scanned += end - start
        if start > 0 and whole != start:
            newline = raw.find(b"\n")
            if newline < 0:
                # One line longer than a chunk exceeds the line limit and is skipped anyway.
                end = start
                continue
            start += newline + 1
            raw = raw[newline + 1:]
        collected = [m for m in lines(raw, start, adapter, pair=False) if m["cursor"] <= before] + collected
        end = start
    # A repeat just past the page boundary was shown by a newer read: read a little beyond it so
    # its queued row on this page is left out instead of showing twice.
    ahead = (lines(pread(fd, before, min(lookahead, size - before)), before, adapter, pair=False)
             if size is not None and size > before else [])
    rows = collected + ahead
    earlier = asked_before_at(fd, end, adapter)
    collected = [m for m in pair_questions(drop_repeats(rows, before), earlier) if m["cursor"] <= before]
    if len(collected) > page_messages:
        cut = collected[-page_messages - 1]["cursor"]
        collected = [m for m in pair_questions(drop_repeats(rows, before, cut), earlier) if m["cursor"] <= before]
        return collected[-page_messages:], cut
    return collected, (end if end > 0 else None)
