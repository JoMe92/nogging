"""Pure comparison for the Console live watch (`console_api_watch`).

`watch_changes` compares the last emitted state with freshly built sessions
data and selects the incremental events, or returns None when only a fresh
snapshot can resynchronize the client. It reads nothing, keeps no state and
emits nothing; the watcher owns reading, caches, timing, transport and output.
"""

from __future__ import annotations

from collections import Counter
import json
from typing import Any


def canonical(value: Any) -> str:
    """The comparison form of a value: canonical JSON with sorted keys."""
    return json.dumps(value, sort_keys=True)


def flatten(data: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Named session entries of all groups, keyed by name."""
    return {entry["name"]: entry for group in data.get("groups", {}).values()
            for entry in group if isinstance(entry, dict) and entry.get("name")}


def watch_changes(old_entries: dict[str, dict[str, Any]], old_unmanaged: list[dict[str, Any]],
                  data: dict[str, Any], api_version: Any) -> list[dict[str, Any]] | None:
    """The events that move a client from the old state to `data`, in order:
    changed sessions, removed sessions (sorted by name), new unmanaged agents.
    An unmanaged agent carries no identity, so one that vanished or changed in
    place yields None: the caller sends a fresh snapshot instead."""
    new_agents = Counter(canonical(agent) for agent in data.get("unmanaged", []))
    old_agents = Counter(canonical(agent) for agent in old_unmanaged)
    if old_agents - new_agents:
        return None
    entries = flatten(data)
    events: list[dict[str, Any]] = []
    for name, entry in entries.items():
        if old_entries.get(name) != entry:
            events.append({"api_version": api_version, "type": "session.changed", "session": entry})
    for name in sorted(set(old_entries) - set(entries)):
        events.append({"api_version": api_version, "type": "session.removed", "name": name})
    added = new_agents - old_agents
    for agent in data.get("unmanaged", []):
        if added[canonical(agent)] > 0:
            events.append({"api_version": api_version, "type": "agent.changed", "agent": agent})
    return events
