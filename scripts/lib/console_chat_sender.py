"""The sender of a user-role chat row and the Claude paste-wrapper rule (TASK-AJE-001).

Extracted unchanged from ``console_api_chat``, which re-exports every name, so reader imports and
the callable seams stay. The shown sender is a trust signal: this module only classifies text; it
reads no transcript, matches no receipt and sends nothing.
"""
from __future__ import annotations

import re

import console_chat_send as cs
import hidden_chars


# TASK-CPX-003 (design Decision 3): a user-role row is shown as the owner unless it has one of these
# exact machine-made shapes. The shown sender is a trust signal: an assistant row is never
# reclassified, and only the shapes below move a user row to ``system``.
# TASK-HS6-002 (design Decision 2): a tag may carry attributes, and a cross-session message counts.
_HARNESS_OPEN = re.compile(r"<(system-reminder|task-notification|cross-session-message|command-[a-z-]+"
                           r"|local-command-[a-z-]+)(?:\s[^<>]{0,512})?>")
_INJECTED_PREFIXES = ("[nogg ", "# AGENTS.md instructions", "<environment_context>", "<user_instructions>")


# Blank-rendering characters outside the hidden-character categories: Hangul fillers, the Braille
# blank, the combining grapheme joiner, the Khmer inherent vowels and the (Mongolian free) variation
# selectors. Removed for the sender decision only.
_BLANK_LOOKING = re.compile("[\u115f\u1160\u3164\uffa0\u2800\u034f\u17b4\u17b5\u180b-\u180d\u180f\ufe00-\ufe0f\U000e0100-\U000e01ef]")


def _shown(text: str) -> str:
    """TASK-CX5-001 (design Decision 1): the text as the reader sees it, for the sender rule only.

    Hidden characters (the one rule of ``hidden_chars``) are removed, keeping line feeds and tabs as
    the display does, so a character the reader cannot see cannot move a row to the owner."""
    text = hidden_chars.clean(cs.unify_line_endings(text), keep_newline=True, keep_tab=True)
    return _BLANK_LOOKING.sub("", text)


# TASK-HS6-002 (design Decision 2): a Codex user row starting with one of these is machine-made.
_CODEX_MACHINE_PREFIXES = ("<recommended_plugins>", "<codex_internal_context>", "<hook_prompt>",
                           "<send_user_message_queue>")


def codex_machine(text: str) -> bool:
    """True when a Codex user text, as shown, starts with a known machine tag."""
    return _shown(text).lstrip().startswith(_CODEX_MACHINE_PREFIXES)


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
