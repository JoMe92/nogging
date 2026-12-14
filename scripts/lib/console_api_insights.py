"""Read-only Work history for ``nogg api insights``.

This module keeps the metric rules independent of the CLI. Its readers return only
allow-listed Bead fields and a cached root commit date; failures are represented per
source so one unavailable source does not hide the other.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import subprocess
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Any, Callable

import console_api_evidence as evidence
import dashboard_model as model

STATUSES = ("open", "in_progress", "blocked", "deferred", "closed")
RANGES = {"30d": 30, "90d": 90, "all": None}
DEFAULT_RANGE = "30d"
TOP_CHANGES = 10
BINS = ((3600, "< 1 h"), (4 * 3600, "1-4 h"), (12 * 3600, "4-12 h"),
        (86400, "12-24 h"), (3 * 86400, "1-3 d"), (7 * 86400, "3-7 d"),
        (14 * 86400, "7-14 d"), (None, "14 d +"))
BEAD_STATUSES = "open,in_progress,blocked,deferred,closed"
BD_TIMEOUT = 12
DOLT_DOWN = re.compile(r"(?i)connection refused|can'?t connect|cannot connect|unable to connect|dial tcp|"
                       r"server (?:is )?not running|not reachable|unreachable|no such host|failed to connect")


class SourceError(Exception):
    """A fixed, safe failure reason; raw process output is never retained."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason if reason in ("dolt_unreachable", "bd_absent", "bd_error", "git_unavailable", "error") else "error"


def parse(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    text = value[:-1] + "+00:00" if value.endswith(("Z", "z")) else value
    try:
        moment = datetime.fromisoformat(text)
    except ValueError:
        return None
    return moment.replace(tzinfo=timezone.utc) if moment.tzinfo is None else moment.astimezone(timezone.utc)


def stamp(moment: datetime | None) -> str | None:
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z") if moment else None


def day_of(moment: datetime) -> date:
    return moment.astimezone(timezone.utc).date()


def median(values: list[float]) -> float | None:
    ordered = sorted(values)
    if not ordered:
        return None
    mid = len(ordered) // 2
    return ordered[mid] if len(ordered) % 2 else (ordered[mid - 1] + ordered[mid]) / 2


def percentile(values: list[float], share: float) -> float | None:
    ordered = sorted(values)
    return ordered[max(1, math.ceil(share * len(ordered))) - 1] if ordered else None


def histogram(values: list[float]) -> list[dict[str, Any]]:
    counts = [0] * len(BINS)
    for value in values:
        for index, (upper, _) in enumerate(BINS):
            if upper is None or value < upper:
                counts[index] += 1
                break
    return [{"label": label, "upper_seconds": upper, "count": counts[i]}
            for i, (upper, label) in enumerate(BINS)] if values else []


def status_block(beads: list[dict[str, Any]] | None) -> dict[str, Any]:
    if beads is None:
        return {"state": "unavailable"}
    counts = {name: 0 for name in STATUSES}
    other = 0
    for bead in beads:
        status = bead.get("status")
        if status in counts:
            counts[status] += 1
        else:
            other += 1
    return {"state": "fresh", "counts": counts, "other": other, "total": len(beads)}


def project_block(beads: list[dict[str, Any]] | None, root_commit_at: str | None, now: datetime) -> dict[str, Any]:
    first = min((moment for moment in (parse(b.get("created_at")) for b in beads or []) if moment), default=None)
    root = parse(root_commit_at)
    basis = "root_commit" if root else "first_bead" if first else None
    since = root or first
    if since is None:
        return {"state": "absent", "root_commit_at": None, "first_bead_at": stamp(first), "age_days": None, "basis": None}
    return {"state": "fresh", "root_commit_at": stamp(root), "first_bead_at": stamp(first),
            "age_days": max(0, (day_of(now) - day_of(since)).days), "basis": basis}


def _change(bead: dict[str, Any], clean: Callable[[str], str | None]) -> str | None:
    for label in bead.get("labels") or []:
        prefix = "openspec:change:"
        if isinstance(label, str) and label.startswith(prefix) and len(label) > len(prefix):
            return clean(label[len(prefix):])
    return None


def _days(counts: dict[str, int], floor: date | None, start: date, end: date) -> list[dict[str, Any]]:
    result = []
    current = start
    while current <= end:
        key = current.isoformat()
        result.append({"day": key, "value": None if floor is None or current < floor else counts.get(key, 0)})
        current += timedelta(days=1)
    return result


def _duration(beads: list[dict[str, Any]] | None, start_field: str, since: datetime | None) -> dict[str, Any]:
    if beads is None:
        return {"state": "unavailable", "count": 0, "excluded": {"no_start": 0, "backwards": 0},
                "median_seconds": None, "p90_seconds": None, "bins": []}
    values, no_start, backwards = [], 0, 0
    for bead in beads:
        if bead.get("status") != "closed":
            continue
        closed = parse(bead.get("closed_at"))
        if closed is None or (since and closed < since):
            continue
        began = parse(bead.get(start_field))
        if began is None:
            no_start += 1
        elif closed < began:
            backwards += 1
        else:
            values.append((closed - began).total_seconds())
    return {"state": "fresh" if values else "absent", "count": len(values),
            "excluded": {"no_start": no_start, "backwards": backwards},
            "median_seconds": median(values), "p90_seconds": percentile(values, 0.9), "bins": histogram(values)}


def _closed(beads: list[dict[str, Any]] | None, since: datetime | None,
            first_bead: datetime | None, now: datetime, clean: Callable[[str], str | None]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    if beads is None:
        return {"state": "unavailable", "events": [], "without_time": 0, "floor": stamp(first_bead)}, []
    events, untimed, counts = [], 0, {}
    for bead in beads:
        if bead.get("status") != "closed":
            continue
        closed = parse(bead.get("closed_at"))
        if closed is None:
            untimed += 1
        elif since is None or closed >= since:
            events.append({"closed_at": stamp(closed), "change": _change(bead, clean)})
            key = day_of(closed).isoformat()
            counts[key] = counts.get(key, 0) + 1
    last = day_of(now)
    all_closes = [parse(bead.get("closed_at")) for bead in beads if bead.get("status") == "closed"]
    known_closes = [moment for moment in all_closes if moment]
    floor = day_of(min(known_closes)) if known_closes else None
    first = day_of(since) if since else floor or last
    first = min(first, last)
    rows = _days(counts, floor, first, last)
    return {"state": "fresh" if events else "absent", "events": events, "without_time": untimed,
            "floor": datetime.combine(floor, time.min, timezone.utc).isoformat().replace("+00:00", "Z") if floor else None,
            "since": stamp(since), "until": stamp(now),
            "days": rows}, events


def _by_change(events: list[dict[str, Any]], available: bool) -> dict[str, Any]:
    if not available:
        return {"state": "unavailable", "rows": [], "other": None}
    counts: dict[str | None, int] = {}
    for event in events:
        name = event.get("change")
        counts[name] = counts.get(name, 0) + 1
    changes = sorted(((name, n) for name, n in counts.items() if name is not None), key=lambda x: (-x[1], x[0]))
    top, rest = changes[:TOP_CHANGES], changes[TOP_CHANGES:]
    rows = [{"change": name, "closed": n} for name, n in top]
    if None in counts:
        rows.append({"change": None, "closed": counts[None]})
    return {"state": "fresh" if rows or rest else "absent", "rows": rows,
            "other": {"changes": len(rest), "closed": sum(n for _, n in rest)} if rest else None}


def range_start(name: str, now: datetime) -> datetime | None:
    if name not in RANGES:
        raise ValueError(f"unknown range: {name}")
    days = RANGES[name]
    return None if days is None else datetime.combine(day_of(now) - timedelta(days=days - 1), time.min, timezone.utc)


def work_view(beads: list[dict[str, Any]] | None, root_commit_at: str | None, now: datetime,
              clean: Callable[[str], str | None] = lambda text: text) -> dict[str, Any]:
    project = project_block(beads, root_commit_at, now)
    first_bead = parse(project["first_bead_at"])
    ranges = {}
    for name in RANGES:
        since = range_start(name, now)
        closed, events = _closed(beads, since, first_bead, now, clean)
        ranges[name] = {"since": stamp(since), "until": stamp(now), "closed": closed,
                        "by_change": _by_change(events, beads is not None),
                        "cycle": _duration(beads, "started_at", since),
                        "lead": _duration(beads, "created_at", since)}
    return {"status": status_block(beads), "project": project, "ranges": ranges}


@dataclass
class InsightsSources:
    """Readers and text cleaning supplied by the CLI; each source fails independently."""
    beads: Callable[[], list[dict[str, Any]]]
    root_commit_at: Callable[[], str | None]
    clean: Callable[[str], str | None]
    now: Callable[[], datetime] = field(default_factory=lambda: (lambda: datetime.now(timezone.utc)))


def insights_data(source: InsightsSources) -> dict[str, Any]:
    now = source.now().astimezone(timezone.utc)
    snapshots: dict[str, Any] = {}
    states: dict[str, dict[str, Any]] = {}
    for name, reader in (("beads", source.beads), ("git", source.root_commit_at)):
        try:
            value = reader()
            snapshots[name] = value
            states[name] = {"state": "fresh", "as_of": stamp(now)}
        except SourceError as exc:
            snapshots[name] = None
            states[name] = {"state": "unavailable", "as_of": stamp(now), "reason": exc.reason}
        except Exception:
            snapshots[name] = None
            states[name] = {"state": "unavailable", "as_of": stamp(now), "reason": "error"}
    work = work_view(snapshots["beads"], snapshots["git"], now, source.clean)
    work["sources"] = states
    # TASK-CDB-002 fills this stable section while preserving the one-document API contract.
    usage_history = {"state": "absent", "sources": {}}
    return {"work": work, "usage_history": usage_history}


def read_beads(command: str | list[str], home: str | Path, run: Callable[..., Any] = subprocess.run) -> list[dict[str, Any]]:
    """One read-only, sandboxed Beads query. It never starts Dolt or asks for people fields."""
    argv = [*([command] if isinstance(command, str) else command), "--readonly", "--sandbox",
            "list", "--status", BEAD_STATUSES, "--limit", "0", "--json"]
    env = {**os.environ, "BEADS_DOLT_AUTO_START": "0", "GIT_OPTIONAL_LOCKS": "0", "DOLT_DISABLE_EVENT_FLUSH": "1"}
    try:
        done = run(argv, cwd=home, env=env, encoding="utf-8", errors="replace", capture_output=True,
                   timeout=BD_TIMEOUT, stdin=subprocess.DEVNULL)
    except FileNotFoundError:
        raise SourceError("bd_absent") from None
    except (subprocess.TimeoutExpired, OSError):
        raise SourceError("bd_error") from None
    if done.returncode:
        raise SourceError("dolt_unreachable" if DOLT_DOWN.search(done.stderr or "") else "bd_error")
    try:
        raw = json.loads(done.stdout or "null")
    except (ValueError, RecursionError):
        raise SourceError("bd_error") from None
    if not isinstance(raw, list):
        raise SourceError("bd_error")
    # The metric engine only needs these fields. In particular no owner/creator/assignee or
    # free text enters its snapshots.
    result = []
    for bead in raw:
        if not isinstance(bead, dict) or not model.BEAD_ID.fullmatch(str(bead.get("id", ""))):
            continue
        result.append({"id": bead["id"], "status": bead.get("status"), "labels": bead.get("labels", []),
                       "created_at": model.utc_iso(bead.get("created_at")),
                       "started_at": model.utc_iso(bead.get("started_at")),
                       "closed_at": model.utc_iso(bead.get("closed_at"))})
    return result


def root_commit_reader(root: str | Path, cache_dir: str | Path, run: Callable[..., Any] = subprocess.run) -> str | None:
    """Read the root commit timestamp, caching only that timestamp in the private insights cache."""
    root = Path(root).resolve()
    key = hashlib.sha256(str(root).encode()).hexdigest()[:24]
    cache = evidence.PrCache(Path(cache_dir) / "console-insights" / key, lambda: datetime.now(timezone.utc))
    cached = cache.read_document("root.json", limit=4096)
    if cached:
        document, _ = cached
        if set(document) == {"root_commit_at", "at"} and (document["root_commit_at"] is None or parse(document["root_commit_at"])):
            return document["root_commit_at"]
    try:
        done = run(["git", "-C", str(root), "rev-list", "--max-parents=0", "--format=%cI", "HEAD"],
                   capture_output=True, text=True, timeout=5, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        raise SourceError("git_unavailable") from None
    if done.returncode:
        raise SourceError("git_unavailable")
    dates = [parse(line) for line in done.stdout.splitlines() if parse(line)]
    value = stamp(min(dates)) if dates else None
    cache.write_document("root.json", {"root_commit_at": value})
    return value
