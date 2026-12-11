"""`nogg api discoveries`: the discoveries that wait for the next planning session
(console-observability Decision 8).

The list is what `nogg discoveries` counts as pending: a Bead with the native `discovery` label that
has not been acknowledged, in any status. It is listed in three groups, blocked first, then open and
in progress, then closed and awaiting planning review, with the count per group. Nothing here
acknowledges, closes or edits a discovery: acknowledging stays with the planning session
(`/discovery-review`, `nogg discoveries --ack`). Like the other `console_api_*` modules this one
imports nothing from scripts/nogg; the CLI hands in the readers.

The one source is one section (Decision 2), `{"state": "ok"}` or `{"state": "unavailable", "error":
"<code>"}`. When it is unavailable the counts are 0 and the list is empty, and the section says that
nothing was read, so a page never shows "0 wait" for a read that failed.

Privacy: an item has no owner, author or e-mail address; the title and the note go through the same
cleaning as the ticket verbs (controls removed, addresses replaced, redacted, scrubbed).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable

import console_api_tickets as tk

LIST_CAP = 200
NOTE_LIMIT = 600          # bytes of the latest discovery note
DISCOVERY_LABEL = "discovery"
GROUPS = ("blocked", "open", "closed")
# The statuses `nogg discoveries` reads (BEAD_STATUSES), so both count the same Beads.
STATUSES = ("open", "in_progress", "blocked", "deferred", "closed")
SECTIONS = ("discoveries",)


@dataclass
class DiscoverySources:
    """The readers of one read; a reader that cannot answer raises, and nothing here writes."""
    beads: Callable[[], list]            # the Beads of the repository, any status (read-only)
    acknowledged: Callable[[], set]      # Bead ids a planning session already reviewed
    redact: Callable[[str], str]
    scrub_secrets: Callable[[str], str]
    now: Callable[[], datetime] = field(default_factory=lambda: (lambda: datetime.now(timezone.utc)))


def group_of(bead: dict) -> str:
    """`blocked` (blocks its task), `closed` (awaiting planning review) or `open` (anything else)."""
    status = bead.get("status")
    return "blocked" if status == "blocked" else "closed" if status == "closed" else "open"


def change_of(bead: dict) -> str | None:
    """The change of the Bead's task (label `openspec:change:<change>`), else the one of a ticket."""
    found = [label[len(tk.CHANGE_PREFIX):] for label in tk._labels(bead) if label.startswith(tk.CHANGE_PREFIX)]
    found = [name for name in found if tk.CHANGE_NAME.fullmatch(name)]
    return sorted(found)[-1] if found else tk.link_of(bead)


def _item(bead: dict, src: DiscoverySources) -> dict[str, Any]:
    identifier = bead["id"]
    note, cut = tk.tail_text((bead.get("notes") or "").strip() or None, src, NOTE_LIMIT)
    return {
        "id": identifier,
        "title": tk.line(bead.get("title"), src, 200) or identifier,
        "status": bead.get("status") if isinstance(bead.get("status"), str) else "unknown",
        "group": group_of(bead),
        "change": change_of(bead),
        "since": tk._iso(tk._parse_time(bead.get("updated_at"))),
        "note": note or None,
        "note_cut": bool(cut and note),
        "target": {"kind": "console", "href": f"#/ticket/{identifier}"},
    }


def _error_code(exc: Exception) -> str:
    return "beads_unavailable" if isinstance(exc, tk.BeadsUnavailable) else "source_error"


def discoveries_data(src: DiscoverySources) -> dict[str, Any]:
    """The `data` of `nogg api discoveries`."""
    counts = {group: 0 for group in GROUPS}
    try:
        acknowledged = src.acknowledged()
        pending = [bead for bead in src.beads()
                   if isinstance(bead, dict) and isinstance(bead.get("id"), str) and bead["id"]
                   and bead.get("status") in STATUSES
                   and DISCOVERY_LABEL in tk._labels(bead) and bead["id"] not in acknowledged]
        items = [_item(bead, src) for bead in pending]
    except Exception as exc:
        return {"items": [], "total": 0, "counts": counts,
                "sections": {"discoveries": {"state": "unavailable", "error": _error_code(exc)}}}
    # Blocked first, then open and in progress, then closed; the oldest first inside a group.
    items.sort(key=lambda item: (GROUPS.index(item["group"]), item["since"] is None, item["since"] or "", item["id"]))
    for item in items:
        counts[item["group"]] += 1
    return {"items": items[:LIST_CAP], "total": len(items), "counts": counts,
            "sections": {"discoveries": {"state": "ok"}}}
