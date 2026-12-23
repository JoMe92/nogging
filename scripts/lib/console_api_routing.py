"""`nogg api routing`: the read-only routing view for the Console's Settings area.

Design Decision 8 (phase a). The module imports nothing from scripts/nogg: the CLI hands
in what it already loads (the routing file through the existing loader, the default
harness and backend from configuration, the model-selection entries with project
overrides, the session records), so the data contract stays testable. Nothing here writes
anything, and a missing or invalid routing file is reported as data, never as a failure.
"""
from __future__ import annotations

import json
from typing import Any, Callable, Iterable

from console_api import clean, record_open

SELECTION_KEYS = ("model", "effort", "provider")
# A settings request Bead (the removed `nogg ticket settings`): its label and its metadata mark.
SETTINGS_LABEL = "nogg:settings"
SETTINGS_KEY = "nogg_settings"


def _text(value: Any, redact, scrub_secrets, limit: int = 200):
    return clean(value, redact, scrub_secrets, limit=limit)


def routing_file_data(routing: dict | None, errors: list[str], *, exists: bool, display_path: str,
                      location: str, redact, scrub_secrets) -> dict[str, Any]:
    """`status` is absent (no file), present (valid) or invalid; the error names the file by
    its display path, never the absolute one."""
    if errors:
        message = "; ".join(str(item).replace(location, display_path) for item in errors[:5])
        if len(errors) > 5:
            message += f"; and {len(errors) - 5} more"
        return {"status": "invalid", "path": display_path,
                "error": _text(message, redact, scrub_secrets, 600)}
    if not exists or routing is None:
        return {"status": "absent", "path": None, "error": None}
    return {"status": "present", "path": display_path, "error": None}


def _selection(raw: Any, redact, scrub_secrets) -> dict[str, Any]:
    raw = raw if isinstance(raw, dict) else {}
    return {key: _text(raw.get(key), redact, scrub_secrets, 120) for key in SELECTION_KEYS
            if raw.get(key) is not None}


def _entry(entry: dict[str, Any], redact, scrub_secrets) -> dict[str, Any]:
    out: dict[str, Any] = {"agent": _text(entry.get("agent"), redact, scrub_secrets, 40),
                           "backend": _text(entry.get("backend"), redact, scrub_secrets, 40)}
    if isinstance(entry.get("tiers"), list):
        out["tiers"] = [_text(t, redact, scrub_secrets, 40) for t in entry["tiers"]]
    if isinstance(entry.get("models"), dict):
        out["models"] = {_text(tier, redact, scrub_secrets, 40): _selection(sel, redact, scrub_secrets)
                         for tier, sel in entry["models"].items()}
    if isinstance(entry.get("allow"), list):
        out["allow"] = [dict(_selection(item, redact, scrub_secrets),
                             **({"efforts": [_text(e, redact, scrub_secrets, 40) for e in item["efforts"]]}
                                if isinstance(item.get("efforts"), list) else {}))
                        for item in entry["allow"] if isinstance(item, dict)]
    out["on_unknown"] = _text(entry.get("on_unknown"), redact, scrub_secrets, 40)
    out["note"] = _text(entry.get("note"), redact, scrub_secrets, 200)
    return out


def roles_data(routing: dict | None, redact, scrub_secrets) -> dict[str, list[dict[str, Any]]]:
    """Per role, the ordered routing entries; an invalid or absent file has none."""
    return {_text(role, redact, scrub_secrets, 40):
            [_entry(entry, redact, scrub_secrets) for entry in entries if isinstance(entry, dict)]
            for role, entries in (routing or {}).items() if isinstance(entries, list)}


def models_data(entries: Iterable[dict[str, Any]] | None, redact, scrub_secrets) -> dict[str, Any]:
    """harness -> tier -> {model, model_source, effort, effort_source, table_effort}, plus
    `table_model` when a model is overridden and Pi's `provider` (its effort is a thinking level),
    its provider `order` with `order_source` and its `rows` keyed by provider. Pi's cell is the
    order's first row; which provider is ready is not probed.
    A source is `project` when a tier_overrides entry in the project config changed the table's
    value, else `table`."""
    out: dict[str, dict[str, Any]] = {}
    for entry in entries or ():
        if not isinstance(entry, dict):
            continue
        harness = _text(entry.get("agent"), redact, scrub_secrets, 40)
        tier = _text(entry.get("tier"), redact, scrub_secrets, 40)
        if not harness or not tier:
            continue
        cell = {
            "model": _text(entry.get("model"), redact, scrub_secrets, 120),
            "model_source": _text(entry.get("model_source") or "table", redact, scrub_secrets, 40),
            "effort": _text(entry.get("effort"), redact, scrub_secrets, 40),
            "effort_source": _text(entry.get("effort_source") or "table", redact, scrub_secrets, 40),
            "table_effort": _text(entry.get("table_effort"), redact, scrub_secrets, 40),
        }
        if cell["model_source"] == "project":
            cell["table_model"] = _text(entry.get("table_model"), redact, scrub_secrets, 120)
        if entry.get("provider") is not None:
            cell["provider"] = _text(entry.get("provider"), redact, scrub_secrets, 64)
        if isinstance(entry.get("order"), list):
            # A Pi tier's provider order and every row; nothing probes readiness here.
            cell["order"] = [_text(p, redact, scrub_secrets, 64) for p in entry["order"]]
            cell["order_source"] = _text(entry.get("order_source") or "table", redact, scrub_secrets, 40)
            cell["rows"] = {
                _text(row.get("provider"), redact, scrub_secrets, 64): {
                    "model": _text(row.get("model"), redact, scrub_secrets, 120),
                    "effort": _text(row.get("effort"), redact, scrub_secrets, 40),
                    "source": _text(row.get("source") or "table", redact, scrub_secrets, 40)}
                for row in entry.get("rows") or () if isinstance(row, dict)}
        out.setdefault(harness, {})[tier] = cell
    return out


def _mark(bead: dict[str, Any]) -> dict[str, Any] | None:
    meta = bead.get("metadata")
    if isinstance(meta, str):
        try:
            meta = json.loads(meta)
        except ValueError:
            return None
    mark = meta.get(SETTINGS_KEY) if isinstance(meta, dict) else None
    return mark if isinstance(mark, dict) else None


def pending_settings(beads: Iterable[dict[str, Any]] | None, records: Iterable[dict[str, Any]], redact,
                     scrub_secrets) -> list[dict[str, Any]] | None:
    """The open settings request Beads (label `nogg:settings`, any status but closed) with the
    requested tier, agent, model and effort, and the name of a live Lead on each. None when the
    Beads could not be read: an unknown list is never shown as an empty one."""
    if beads is None:
        return None
    leads = {}
    for rec in records:
        if isinstance(rec, dict) and rec.get("role") == "lead" and record_open(rec) \
                and isinstance(rec.get("bead_id"), str):
            leads.setdefault(rec["bead_id"], rec.get("name"))
    out = []
    for bead in beads:
        if not isinstance(bead, dict) or bead.get("status") == "closed":
            continue
        labels = bead.get("labels") if isinstance(bead.get("labels"), list) else []
        mark = _mark(bead)
        if SETTINGS_LABEL not in labels or mark is None or not isinstance(bead.get("id"), str):
            continue
        out.append({
            "id": _text(bead["id"], redact, scrub_secrets, 64),
            "tier": _text(mark.get("tier"), redact, scrub_secrets, 40),
            "agent": _text(mark.get("agent"), redact, scrub_secrets, 40),
            "model": _text(mark.get("model"), redact, scrub_secrets, 120),
            "effort": _text(mark.get("effort"), redact, scrub_secrets, 40),
            "status": _text(bead.get("status"), redact, scrub_secrets, 40),
            "lead": _text(leads.get(bead["id"]), redact, scrub_secrets, 120),
        })
    return sorted(out, key=lambda item: item["id"] or "")


def routing_data(*, routing: dict | None, errors: list[str], exists: bool, display_path: str, location: str,
                 default_harness: str, default_backend: str, model_entries: Iterable[dict] | None,
                 records: Iterable[dict], redact: Callable[[str], str],
                 scrub_secrets: Callable[[str], str], settings_beads: Iterable[dict] | None = None) -> dict[str, Any]:
    """The `data` of the routing document. An invalid routing file is shown with its error and
    contributes no roles; the rest of the document is unaffected."""
    records = list(records)
    return {
        "routing_file": routing_file_data(routing, errors, exists=exists, display_path=display_path,
                                          location=location, redact=redact,
                                          scrub_secrets=scrub_secrets),
        "default_harness": _text(default_harness, redact, scrub_secrets, 40) or "claude",
        "default_backend": _text(default_backend, redact, scrub_secrets, 40) or "tmux",
        "roles": {} if errors else roles_data(routing, redact, scrub_secrets),
        "models": models_data(model_entries, redact, scrub_secrets),
        "pending_settings": pending_settings(settings_beads, records, redact, scrub_secrets),
    }
