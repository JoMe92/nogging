"""The one Bead id rule of the CLI (architecture-improvement-verb-groups Decision 2).

A Bead id is a letter or digit, then letters, digits, `.`, `_` or `-`, with no bound. The Bead
token in a commit subject or a signal (`[<id>]`, scripts/lib/session_signals.py `BEAD_REF`) is a
narrower rule for a different text and stays apart. Callers keep their own refusal texts and any
extra refusal (the worktree path also refuses `..`).
"""
import re

BEAD_ID_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")


def is_bead_id(value):
    """True for a string that full-matches the rule; a trailing newline or a non-string never does."""
    return isinstance(value, str) and BEAD_ID_RE.fullmatch(value) is not None
