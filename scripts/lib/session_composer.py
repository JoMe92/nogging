"""The pure half of composer ownership: which unsent composer text is ours.

A send pastes a message into an agent's composer and then submits it. When it
fails between the paste and the submission, the message stays in the composer
and every later send is refused against it (SPEC-hgwg). Before typing, the
sender records a fingerprint of what it is about to paste; this module decides
whether the text a composer shows consists only of such recorded messages, and
how many keys erase exactly them. Anything it cannot account for is someone
else's text and is never erased.

No I/O and no clock: callers pass the composer view, the recorded entries and
the time.
"""
from __future__ import annotations

import hashlib
import re
from typing import Any

# Claude Code shows a long paste as one atomic `[Pasted text #N +M lines]`
# token; one Backspace removes it. Matched with all whitespace removed, because
# the token wraps across composer rows.
PLACEHOLDER = re.compile(r"\[Pastedtext#\d+(?:\+\d+lines?)?\]", re.I)


def _suffixes(word: str) -> str:
    return "(?:" + "|".join(re.escape(word[i:]) for i in range(len(word))) + ")"


# Any tail of a placeholder, for a view whose first row starts inside one that
# scrolled out above it (`lines][Pasted text #12 ...`).
_COUNT = r"(?:\+\d+lines?)"
PLACEHOLDER_TAIL = re.compile(
    rf"(?:{_suffixes('[Pastedtext#')}\d+{_COUNT}?|\d*{_COUNT}?|\+?\d+lines?|\d*lines?"
    rf"|{_suffixes('lines')}|{_suffixes('line')}s?)?\]", re.I)
# Text longer than this is fingerprinted by hash only; it can still be matched
# as a collapsed placeholder.
TEXT_LIMIT = 20000
ENTRIES_KEPT = 64


def _squash(text: str) -> str:
    return re.sub(r"\s+", "", (text or "").replace(" ", " "))


def fingerprint(message: str, at: str) -> dict[str, Any]:
    """What a sender records before it pastes `message`: its hash, its length in
    composer characters and, while bounded, the text without whitespace that a
    composer view is compared with."""
    squashed = _squash(message)
    return {"sha256": hashlib.sha256(message.encode()).hexdigest(),
            "chars": len(message.replace("\r\n", "\n")),
            "text": squashed if len(squashed) <= TEXT_LIMIT else None, "at": at}


def remember(entries: list[dict[str, Any]], entry: dict[str, Any]) -> list[dict[str, Any]]:
    """`entries` with `entry` appended, oldest first, bounded."""
    return (list(entries) + [entry])[-ENTRIES_KEPT:]


def forget(entries: list[dict[str, Any]], message: str) -> list[dict[str, Any]]:
    """`entries` without the newest record of exactly `message`."""
    digest = hashlib.sha256(message.encode()).hexdigest()
    kept = list(entries)
    for index in range(len(kept) - 1, -1, -1):
        if kept[index].get("sha256") == digest:
            del kept[index]
            break
    return kept


def segments(visible: str) -> list[tuple[str, str]]:
    """The composer text as `("paste", token)` and `("text", squashed)` runs."""
    squashed, runs, pos = _squash(visible), [], 0
    for match in PLACEHOLDER.finditer(squashed):
        if match.start() > pos:
            runs.append(("text", squashed[pos:match.start()]))
        runs.append(("paste", match.group(0)))
        pos = match.end()
    if pos < len(squashed):
        runs.append(("text", squashed[pos:]))
    return runs


def placeholders(visible: str) -> int:
    return sum(1 for kind, _ in segments(visible) if kind == "paste")


def owned_tail(visible: str, clipped_above: bool, entries: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Whether the composer text `visible` is made only of recorded messages.

    Walks from the end of the composer back through the entries, newest first:
    a placeholder accounts for one entry, a text run for one or more whole
    entries. In a view clipped at the top, the first visible run may be only the
    end of an entry, or the tail of a placeholder. Returns None when any visible
    text is unaccounted for, else `erase` (Backspaces that remove exactly the
    matched entries), `entries` (how many matched, from the newest) and `whole`
    (the full composer was visible, so it holds nothing else)."""
    runs = segments(visible)
    if not runs or not entries:
        return None
    if clipped_above and runs[0][0] == "text":
        head = runs[0][1]
        end = head.find("]") + 1
        if end and PLACEHOLDER_TAIL.fullmatch(head[:end]):
            runs[0:1] = [("paste", head[:end])] + ([("text", head[end:])] if head[end:] else [])
    index, erase = len(entries) - 1, 0
    for position in range(len(runs) - 1, -1, -1):
        kind, value = runs[position]
        top = position == 0
        if kind == "paste":
            if index < 0:
                return None
            erase += 1
            index -= 1
            continue
        while value:
            if index < 0:
                return None
            text = entries[index].get("text")
            if text and value.endswith(text):
                value = value[:-len(text)]
            elif text and top and clipped_above and text.endswith(value):
                value = ""
            else:
                return None
            erase += int(entries[index].get("chars") or 0)
            index -= 1
    return {"erase": erase, "entries": len(entries) - 1 - index, "whole": not clipped_above}
