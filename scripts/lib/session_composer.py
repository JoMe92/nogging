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
# A run or wake id (`20261209T063000Z`) differs between two copies of one
# message; it is compared as one token, so a known message matches any run.
_STAMP = re.compile(r"\d{8}T\d{6}Z")
# The shortest head of a message that counts as its interrupted start.
PREFIX_MIN = 8


def _squash(text: str) -> str:
    return _STAMP.sub("@", re.sub(r"\s+", "", (text or "").replace(" ", " ")))


def fingerprint(message: str, at: str) -> dict[str, Any]:
    """What a sender records before it pastes `message`: its hash, its length in
    composer characters and, while bounded, the text without whitespace that a
    composer view is compared with."""
    squashed = _squash(message)
    return {"sha256": hashlib.sha256(message.encode()).hexdigest(),
            "chars": len(message.replace("\r\n", "\n")),
            "text": squashed if len(squashed) <= TEXT_LIMIT else None, "at": at}


def loop_message(name: str, prompt: str) -> dict[str, Any]:
    """The fingerprint of any run of send loop `name`, whose message is
    `[nogg loop <name> run <name>-<stamp>]` and its prompt: a known message a
    composer view can be matched with although nobody recorded that copy."""
    return fingerprint(f"[nogg loop {name} run {name}-20000101T000000Z]\n{prompt}", "")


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


def _interrupted(value: str, candidates: list[dict[str, Any]], inside: bool, least: int) -> int | None:
    """Where the end of `value` starts a candidate's text cut short: the start of
    the longest such head of at least `least` characters, or None. With
    `inside`, all of `value` may be a middle part of one candidate (its head
    scrolled out above, its end never typed)."""
    best = None
    for entry in candidates:
        text = entry["text"]
        if inside and value in text:
            return 0
        for start in range(0, len(value) - min(least, len(text)) + 1):
            if best is not None and start >= best:
                break
            if text.startswith(value[start:]):
                best = start
                break
    return best


def owned_tail(visible: str, clipped_above: bool, entries: list[dict[str, Any]],
               known: list[dict[str, Any]] = (), prefix_min: int = PREFIX_MIN) -> dict[str, Any] | None:
    """Whether the composer text `visible` is made only of our messages.

    Walks the text runs from the end of the composer back to its start, then
    counts the placeholders. A placeholder accounts for one recorded entry, a
    text run for whole messages: each recorded entry once, a `known` message
    (one this host sends, recorded or not) any number of times. The end of the composer may be the head of a message whose typing
    stopped short, at least `prefix_min` characters long. In a view clipped at
    the top, the first visible run may be only the end of a message, or the tail
    of a placeholder.

    Returns None when any visible text is unaccounted for, else `whole` (the full
    composer was visible, so it holds nothing else), `consumed` (the indexes of
    the recorded entries matched whole), `entries` (their count), `partial` (the
    end was a message cut short) and `erase`: the Backspaces that remove at most
    the matched text. For a cut-short end in a clipped view that is only a lower
    bound for that head, and the view must be read again after erasing it."""
    runs = segments(visible)
    known = [entry for entry in known if entry.get("text")]
    if not runs or not (entries or known):
        return None
    if clipped_above and runs[0][0] == "text":
        head = runs[0][1]
        end = head.find("]") + 1
        if end and PLACEHOLDER_TAIL.fullmatch(head[:end]):
            runs[0:1] = [("paste", head[:end])] + ([("text", head[end:])] if head[end:] else [])
    pool = list(range(len(entries) - 1, -1, -1))
    consumed, erase, partial, cut = [], 0, False, 0

    def take(predicate):
        for i in pool:
            if i not in consumed and predicate(entries[i]):
                consumed.append(i)
                return entries[i]
        return None

    # Text runs first: a placeholder can stand for any recorded entry, a text
    # run only for its own.
    for position in range(len(runs) - 1, -1, -1):
        kind, value = runs[position]
        top = position == 0
        inside = top and clipped_above
        if kind == "paste":
            continue
        if position == len(runs) - 1:
            candidates = [entries[i] for i in pool if i not in consumed and entries[i].get("text")] + known
            if not any(value.endswith(entry["text"]) for entry in candidates):
                start = _interrupted(value, candidates, inside, prefix_min)
                if start is not None:
                    cut = len(value) - start
                    value, partial = value[:start], True
        while value:
            ends = lambda entry: bool(entry.get("text")) and value.endswith(entry["text"])
            starts = lambda entry: bool(entry.get("text")) and inside and entry["text"].endswith(value)
            match = (take(ends) or take(starts) or next((e for e in known if ends(e)), None)
                     or next((e for e in known if starts(e)), None))
            if match is None:
                return None
            value = value[:-len(match["text"])] if ends(match) else ""
            erase += int(match.get("chars") or 0)
    for kind, _value in runs:
        if kind == "paste":
            if take(lambda entry: True) is None:
                return None
            erase += 1
    if partial and clipped_above:
        # Erase only the cut-short head, then read the view again.
        return {"erase": cut, "consumed": [], "entries": 0, "partial": True, "whole": False}
    return {"erase": erase + cut, "consumed": consumed, "entries": len(consumed), "partial": partial,
            "whole": not clipped_above}
