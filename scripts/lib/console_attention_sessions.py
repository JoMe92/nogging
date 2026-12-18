"""The session reader of `nogg api attention`: needs-input, blocked and usage-limit items.

Moved unchanged out of `console_api_attention`. The item builder is injected by the caller, so this
module never imports the attention module back; it keeps the record filter, the 24-hour boundary,
the classifier and signal fallbacks, the decision precedence, the identifier checks and the
redaction of the blocked detail exactly as they were. It reads only; nothing here writes.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Callable

import console_api_tickets as tk
import console_ids
from console_api import signal_decides

RECENT = timedelta(hours=24)
SESSION_NAME = console_ids.SESSION_NAME

ItemBuilder = Callable[..., dict[str, Any]]


def session_items(base: tk.Sources, now: datetime, item: ItemBuilder) -> list[dict[str, Any]]:
    """`session-needs-input`, `session-blocked` and `session-limit`, from live sessions and from
    sessions that ended within the last day (a Lead that signalled `blocked` and ended still waits)."""
    now = now.astimezone(timezone.utc)
    items = []
    for rec in tk._records(base):
        live = tk.record_open(rec)
        if not live:
            ended = tk._parse_time(rec.get("ended_at"))
            if ended is None or now - ended > RECENT:
                continue
        try:
            classification = base.classify(rec) or {}
        except Exception:
            classification = {"state": rec.get("state", "unknown"), "source": "record"}
        try:
            signal = base.latest_signal(rec)
        except Exception:
            signal = None
        entry = base.session_entry(rec, classification, signal, base.redact, base.scrub_secrets)
        name, status = entry.get("name"), entry.get("status")
        if not isinstance(name, str) or not SESSION_NAME.fullmatch(name):
            continue
        href = f"#/session/{name}"
        bead = entry.get("bead_id")
        bead = bead if isinstance(bead, str) and tk.BEAD_ID.fullmatch(bead) else None
        started = rec.get("started_at")
        instance = started if isinstance(started, str) and started else None
        suffix = f" ({bead})" if isinstance(bead, str) and bead else ""
        if (isinstance(signal, dict) and signal.get("event") == "blocked"
                and signal_decides(classification, signal)):
            excerpt = (signal.get("excerpt") or "").splitlines()
            items.append(item("session-blocked", name, f"{name} signalled blocked{suffix}",
                              tk._parse_time(signal.get("timestamp") or signal.get("ts") or signal.get("at")),
                              href, tk.line(excerpt[0] if excerpt else None, base, 300), instance=instance, bead=bead))
        elif live and status == "needs_input":
            items.append(item("session-needs-input", name, f"{name} waits for input{suffix}",
                              tk._parse_time(classification.get("evidence_at")), href, instance=instance, bead=bead))
        elif live and status == "limit":
            until = entry.get("limit_reset_at")
            items.append(item("session-limit", name, f"{name} reached a usage limit{suffix}",
                              tk._parse_time(classification.get("at")), href,
                              f"Resets at {until}" if isinstance(until, str) and until else None,
                              instance=instance, bead=bead))
    return items
