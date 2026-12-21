"""The two source outcomes the console insights and work-record readers share.

`SourceError` says a source could not be read, with a fixed `kind` from `REASONS` (the
exception text is never kept); `Absent` says the source does not exist in this
repository. The module name stays for `api_cli.py`, which loads it by that name.
"""
from __future__ import annotations

REASONS = ("dolt_unreachable", "bd_absent", "bd_error", "busy", "error")

__all__ = ["SourceError", "Absent", "REASONS"]


class SourceError(Exception):
    """A source could not be read. `kind` is a fixed class; the text is never kept."""

    def __init__(self, kind="error"):
        super().__init__(kind)
        self.kind = kind if kind in REASONS else "error"


class Absent(Exception):
    """The source does not exist in this repository: it reads "not available here"."""
