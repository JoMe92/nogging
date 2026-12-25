"""One filter for text that a run controls (change-effect-measurement, Decision 18 item 10).

The agent under test and its container decide a model name, a skill name, a line of error output
and a run's reason. Printed raw, an escape or an operating-system command sequence would act on the
maintainer's terminal and a carriage return or a newline would forge a line. :func:`show` makes
every C0 and C1 control character, DEL and the separators U+2028 and U+2029 visible as a backslash
escape and leaves all other text alone. ``effect run``, ``effect report`` and ``effect plan`` pass
such text through it at the point of output; ``results.jsonl`` keeps the value as it came, since
JSON escapes it.
"""

from __future__ import annotations

from typing import Any

_NAMED = {"\n": "\\n", "\r": "\\r", "\t": "\\t"}


def _hidden(char: str) -> bool:
    code = ord(char)
    return code < 0x20 or 0x7F <= code <= 0x9F or code in (0x2028, 0x2029)


def _escape(char: str) -> str:
    named = _NAMED.get(char)
    if named is not None:
        return named
    code = ord(char)
    return f"\\x{code:02x}" if code <= 0xFF else f"\\u{code:04x}"


def show(value: Any, *, keep_newlines: bool = False) -> str:
    """``value`` as text with every control character shown as a visible escape.

    With ``keep_newlines`` a newline stays a line break: for a message of our own that is already
    several lines, each built from filtered parts.
    """
    text = value if isinstance(value, str) else str(value)
    return "".join(c if (keep_newlines and c == "\n") or not _hidden(c) else _escape(c) for c in text)
