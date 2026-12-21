"""Bounded display sanitization of chat message text (TASK-AJI-001).

One owner for the order a transcript text takes before the Console shows it: a bounded input,
the redactor, then the secret scrubber, then the email replacement, line-ending unification and
hidden-character cleaning, and last the UTF-8 byte bound with its cut flag. The unread scanner
uses the same function, so a message counts as unread only if it would display text.
"""

from __future__ import annotations

import re
from typing import Any, Callable

import console_chat_send as cs
import hidden_chars

EMAIL = re.compile(r"[\w.%+\-]{1,64}@[\w\-]{1,63}(?:\.[\w\-]{1,63})+")
MAX_MESSAGE_BYTES = 12 * 1024
# TASK-HS4-002 (console-chat-hub-stage-4 Decision 1): the bound of one message read in full.
MAX_FULL_MESSAGE_BYTES = 128 * 1024


def safe_text_cut(value: Any, redact: Callable[[str], str],
                  scrub_secrets: Callable[[str], str], limit: int = MAX_MESSAGE_BYTES) -> tuple[str, bool]:
    """The display text and whether it was cut at the ``limit`` byte bound (TASK-CX5-004)."""
    if not isinstance(value, str):
        return "", False
    # Secret patterns see a bounded input, then the final display text is bounded by UTF-8 bytes.
    cut = len(value) > limit * 4
    text = scrub_secrets(redact(value[: limit * 4]))
    text = EMAIL.sub("***EMAIL***", text)
    # A CRLF or a lone carriage return becomes one line feed first, as chat.js does.
    text = hidden_chars.clean(cs.unify_line_endings(text), keep_newline=True, keep_tab=True)
    encoded = text.encode("utf-8")
    if len(encoded) > limit:
        cut, encoded = True, encoded[:limit]
    return encoded.decode("utf-8", errors="ignore"), cut


def safe_text(value: Any, redact: Callable[[str], str], scrub_secrets: Callable[[str], str]) -> str:
    return safe_text_cut(value, redact, scrub_secrets)[0]


def sanitize_messages(messages: list[dict], *, redact: Callable[[str], str],
                      scrub_secrets: Callable[[str], str], limit: int = MAX_MESSAGE_BYTES) -> list[dict]:
    """Redact only messages selected for the bounded response, never the full parsed window."""
    safe = []
    for message in messages:
        text, cut = safe_text_cut(message.get("text"), redact, scrub_secrets, limit)
        if text.strip() or message.get("images"):
            item = {**message, "text": text}
            if cut:
                item["cut"] = True
            safe.append(item)
    return safe
