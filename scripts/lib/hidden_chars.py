"""The one hidden-character rule for owner-facing text (architecture-improvements-9, Decision 4).

A hidden character is any character of Unicode category ``Cc`` (control), ``Cf`` (format:
bidi marks and overrides, zero-width marks, the soft hyphen, U+FEFF, the interlinear
annotation characters and the tag characters), ``Zl`` (line separator) or ``Zp`` (paragraph
separator). Every Python module that cleans or refuses text the Console shows the Product Owner,
or sends to an agent, takes the rule from here and keeps its own choices: whether a line feed or a
tab survives, whether a hidden character is removed, replaced or refuses the input, and its length
limits. ``console/web/hidden-chars.js`` holds the same rule for the Console scripts.
"""

from __future__ import annotations

import re
import unicodedata
from functools import lru_cache

CATEGORIES = frozenset(("Cc", "Cf", "Zl", "Zp"))
# Every hidden character lies outside printable ASCII; the category decides for the rest.
_CANDIDATE = re.compile(r"[^\x20-\x7e]")


@lru_cache(maxsize=4096)
def _hidden(char: str) -> bool:
    return unicodedata.category(char) in CATEGORIES


def _keep(keep_newline: bool, keep_tab: bool) -> str:
    return ("\n" if keep_newline else "") + ("\t" if keep_tab else "")


def is_hidden(char: str, *, keep_newline: bool = False, keep_tab: bool = False) -> bool:
    """True when the one character falls under the rule and is not kept."""
    return char not in _keep(keep_newline, keep_tab) and _hidden(char)


def is_format(char: str) -> bool:
    """True for a format character (``Cf``), for a place that names it apart from a control."""
    return unicodedata.category(char) == "Cf"


def has_hidden(text: str, *, keep_newline: bool = False, keep_tab: bool = False) -> bool:
    """True when the text holds a hidden character that is not kept: a refusing path's test."""
    keep = _keep(keep_newline, keep_tab)
    return any(m.group() not in keep and _hidden(m.group()) for m in _CANDIDATE.finditer(text))


SEPARATORS = ("Zl", "Zp")


def clean(text: str, *, keep_newline: bool = False, keep_tab: bool = False, replace: str = "",
          separator: str | None = None) -> str:
    """Remove every hidden character (or put ``replace`` in its place), keeping a line feed or
    a tab only when asked. ``separator``, when given, replaces a line or paragraph separator
    (``Zl``, ``Zp``) instead, for a place that shows one as a break or a space."""
    keep = _keep(keep_newline, keep_tab)

    def swap(m: re.Match[str]) -> str:
        char = m.group()
        if char in keep or not _hidden(char):
            return char
        if separator is not None and unicodedata.category(char) in SEPARATORS:
            return separator
        return replace

    return _CANDIDATE.sub(swap, text)
