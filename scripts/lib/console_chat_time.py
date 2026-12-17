"""Normalize a recorded chat source timestamp (TASK-AJC-001, architecture-improvements-23).

Pure and independent of transcript access: ``console_api_chat`` re-exports ``source_time`` so every
runtime adapter keeps one rule.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any


def source_time(*values: Any) -> str | None:
    """The first usable source timestamp, as UTC ISO 8601 with milliseconds, or ``None``.

    Accepts an ISO 8601 string or epoch milliseconds as the transcript recorded it. Nothing is
    derived from file offsets or the clock: an unusable value is ``None`` (shown as unavailable)."""
    for value in values:
        moment = None
        if isinstance(value, str) and 0 < len(value) <= 64:
            text = value.strip()
            if text.endswith(("Z", "z")):
                text = text[:-1] + "+00:00"
            try:
                moment = datetime.fromisoformat(text)
            except ValueError:
                moment = None
            if moment is not None and moment.tzinfo is None:
                moment = None  # A local time without zone cannot be placed honestly.
        elif isinstance(value, (int, float)) and not isinstance(value, bool) and 0 < value < 1e14:
            try:
                moment = datetime.fromtimestamp(value / 1000, tz=timezone.utc)
            except (OverflowError, OSError, ValueError):
                moment = None
        if moment is not None and 2000 <= moment.astimezone(timezone.utc).year <= 9999:
            utc = moment.astimezone(timezone.utc)
            return utc.strftime("%Y-%m-%dT%H:%M:%S.") + f"{utc.microsecond // 1000:03d}Z"
    return None
