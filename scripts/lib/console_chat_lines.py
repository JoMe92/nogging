"""Transcript line processing for the Console chat reader (TASK-AJF-001).

Decodes the bounded JSON lines of one transcript read into messages carrying the byte cursor after
their line, and suppresses a queued row's repeat. The reader in ``console_api_chat`` keeps its size
constants and passes them in, so the limits stay owned (and patchable) there; inline-image removal
stays in ``console_chat_images``. Nothing here opens a file or pairs questions.
"""

from __future__ import annotations

import json
from typing import Any, Callable

from console_chat_images import strip_image_data


def parse_lines(raw: bytes, start: int, adapter: Callable[[Any], dict | None], *, line_limit: int,
                image_line_limit: int, drop_partial: bool = True, images: bool = True) -> list[dict]:
    """The messages of the complete lines in ``raw`` (read at byte ``start``), unpaired.

    A line above ``line_limit`` is parsed, with ``images``, only when it is at most
    ``image_line_limit`` and fits ``line_limit`` after its image data is dropped (TASK-CX5-004).
    Invalid UTF-8 or JSON is skipped; a trailing partial line is dropped unless ``drop_partial`` is off."""
    limit = image_line_limit if images else line_limit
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
        if len(line) > line_limit:
            line = strip_image_data(line)
            if len(line) > line_limit:
                continue
        try:
            row = json.loads(line.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            continue
        message = adapter(row)
        if message:
            result.append({"cursor": absolute_end, **message})
    return result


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
