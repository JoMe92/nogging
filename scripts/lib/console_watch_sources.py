"""Watch input reads for `nogg api watch` (TASK-AJO-001).

The two standalone reads the watcher polls: a size/mtime fingerprint of the
records directory and of each active session's events file, and the map of
herdr panes to the active sessions that own them. Both only read; scheduling,
transport and comparison live elsewhere. `console_api_watch` re-exports both
names for existing callers.
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Callable

from console_api import record_open


def stat_fingerprint(records_dir: Path, events_path: Callable[[str], Path],
                     records: list[dict[str, Any]], *, stat_fn=os.stat) -> dict[Any, Any]:
    """Size and mtime of every record file and of each active session's events file."""
    result: dict[Any, Any] = {}
    try:
        paths = sorted(Path(records_dir).glob("*.json"))
    except OSError:
        paths = []
    for path in paths:
        try:
            info = stat_fn(path)
            result[("record", path.name)] = (info.st_size, info.st_mtime_ns)
        except OSError:
            continue
    for rec in records:
        name = rec.get("name") if isinstance(rec, dict) else None
        if not isinstance(name, str) or not record_open(rec):
            continue
        try:
            info = stat_fn(events_path(name))
            result[("events", name)] = (info.st_size, info.st_mtime_ns)
        except (OSError, ValueError, RuntimeError):
            result[("events", name)] = None
    return result


def record_panes(records: list[dict[str, Any]], herdr_session: str | None = None) -> dict[str, set[str]]:
    """pane id -> names of the active herdr sessions that own it."""
    panes: dict[str, set[str]] = {}
    for rec in records:
        ref = rec.get("backend_ref") if isinstance(rec, dict) else None
        if (rec.get("backend") != "herdr" or not record_open(rec)
                or not isinstance(ref, dict) or not isinstance(ref.get("pane_id"), str)):
            continue
        if herdr_session and ref.get("herdr_session", herdr_session) != herdr_session:
            continue
        panes.setdefault(ref["pane_id"], set()).add(rec["name"])
    return panes
