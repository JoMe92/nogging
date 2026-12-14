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
import dashboard_cache as cache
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
        return {"state": "unavailable", "without_time": 0, "floor": stamp(first_bead)}, []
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
    return {"state": "fresh" if events else "absent", "without_time": untimed,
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
    sessions: Callable[[], list[dict[str, Any]]] = lambda: []
    tests: Callable[[], list[dict[str, Any]]] = lambda: []
    commits: Callable[[], dict[str, Any]] = lambda: {"state": "absent", "rows": [], "counted": 0, "total": 0, "tokenless": 0}
    tokens: Callable[[], tuple[dict[str, Any] | None, str | None]] = lambda: (None, "absent")
    now: Callable[[], datetime] = field(default_factory=lambda: (lambda: datetime.now(timezone.utc)))


def _series_floor(dates: list[date], start: date, end: date) -> list[dict[str, Any]]:
    floor = min(dates) if dates else None
    rows, day = [], start
    while day <= end:
        rows.append({"day": day.isoformat(), "value": None if floor is None or day < floor else 0})
        day += timedelta(days=1)
    return rows


def _history(source: InsightsSources, now: datetime, base_states: dict[str, dict[str, Any]], beads: list[dict[str, Any]] | None) -> dict[str, Any]:
    history_states = {}
    results: dict[str, Any] = {}
    for name, reader in (("sessions", source.sessions), ("tests", source.tests), ("git", source.commits)):
        try:
            results[name] = reader()
            state = results[name].get("state") if name == "git" and isinstance(results[name], dict) else "fresh"
            if name in ("sessions", "tests") and not results[name]:
                state = "absent"
            history_states[name] = {"state": state if state in ("fresh", "partial") else "fresh", "as_of": stamp(now)}
            if state == "absent": history_states[name] = {"state": "absent", "as_of": None}
            elif state == "partial": history_states[name] = {"state": "partial", "as_of": stamp(now)}
        except cache.Absent:
            results[name] = None
            history_states[name] = {"state": "absent", "as_of": None}
        except Exception:
            results[name] = None
            history_states[name] = {"state": "unavailable", "as_of": stamp(now), "reason": "error"}
    try:
        token_snapshot, token_reason = source.tokens()
    except Exception:
        token_snapshot, token_reason = None, "unavailable"
    token_state = ("stale" if token_snapshot else "unavailable") if token_reason in ("busy", "unavailable", "stale") else "absent" if token_reason == "absent" else "fresh"
    history_states["tokens"] = {"state": token_state, "as_of": stamp(now) if token_snapshot or token_state == "fresh" else None,
                              **({"reason": "busy" if token_reason == "busy" else "error"} if token_reason in ("busy", "unavailable", "stale") else {})}

    bead_floor, created_floor, closed_floor, session_floor, test_floor, git_floor, token_floors = [], [], [], [], [], [], {}
    sessions = results["sessions"] or []
    tests = results["tests"] or []
    git = results["git"] or {"rows": [], "state": "unavailable", "counted": 0, "total": 0, "tokenless": 0}
    # Work facts are computed from the same Beads read used by the Work page.
    for bead in beads or []:
        for field_name, floor in (("created_at", created_floor), ("closed_at", closed_floor)):
            moment = parse(bead.get(field_name))
            if moment:
                floor.append(day_of(moment))
                bead_floor.append(day_of(moment))
    for session in sessions:
        if session.get("started_at"):
            when = parse(session["started_at"])
            if when:
                session_floor.append(day_of(when))
    for record in tests:
        moment = parse(record.get("at"))
        if moment:
            test_floor.append(day_of(moment))
    commits = [{key: value for key, value in item.items() if key != "identity"} for item in git.get("rows", [])]
    for commit in commits:
        moment = parse(commit.get("at"))
        if moment:
            git_floor.append(day_of(moment))
    # A running source can be partial; unknown counters are not converted to zero.
    token = token_snapshot or {}
    for runtime, floor in (token.get("floors") or {}).items():
        if parse(floor): token_floors[runtime] = day_of(parse(floor))
    all_floors = bead_floor + session_floor + test_floor + git_floor + list(token_floors.values())
    first_day = min(min(all_floors), now.date()) if all_floors else now.date()
    days = [(first_day + timedelta(days=index)).isoformat() for index in range((now.date() - first_day).days + 1)]
    floors = {"created": min(created_floor) if created_floor else None,
              "closed": min(closed_floor) if closed_floor else None,
              "commits": min(git_floor) if git_floor else None,
              "sessions": min(session_floor) if session_floor else None,
              "tests": min(test_floor) if test_floor else None}
    activity = {name: {day: 0 for day in days} for name in floors}
    for bead in beads or []:
        for field_name, bucket_name in (("created_at", "created"), ("closed_at", "closed")):
            moment = parse(bead.get(field_name))
            key = day_of(moment).isoformat() if moment else None
            if key in activity[bucket_name]: activity[bucket_name][key] += 1
    for name, records, field_name in (("sessions", sessions, "started_at"), ("tests", tests, "at"), ("commits", commits, "at")):
        for record in records:
            moment = parse(record.get(field_name))
            key = day_of(moment).isoformat() if moment else None
            if key in activity[name]: activity[name][key] += 1
    token_days = []
    for key in days:
        runtimes = []
        for runtime, floor in token_floors.items():
            if key < floor.isoformat():
                continue
            raw = (token.get("by_day") or {}).get(key, {}).get(runtime)
            if raw is None:
                runtimes.append({"runtime": runtime, "known": 0, "unknown": False, "partial": runtime in (token.get("partial") or [])})
                continue
            unknown = bool((raw.get("unknown_counters") or {}).get("input_tokens") or
                           (raw.get("unknown_counters") or {}).get("output_tokens"))
            counts = raw.get("tokens") or {}
            runtimes.append({"runtime": runtime, "known": (counts.get("input_tokens") or 0) + (counts.get("output_tokens") or 0),
                             "unknown": unknown, "partial": runtime in (token.get("partial") or [])})
        token_days.append({"day": key, "runtimes": runtimes})
    periods = {}
    for period, span in (("30d", 30), ("90d", 90), ("all", None)):
        scoped = [r for r in tests if parse(r.get("at")) and
                  (span is None or day_of(parse(r.get("at"))) >= now.date() - timedelta(days=span - 1))]
        stages = []
        for stage in ("changed", "commit", "bead", "full"):
            found = [r for r in scoped if r.get("stage") == stage]
            values = [r["seconds"] for r in found if r.get("seconds") is not None and r.get("status") in ("passed", "failed")]
            stages.append({"stage": stage, "runs": len(found),
                           "failures": sum(r.get("status") == "failed" for r in found),
                           "total_seconds": round(sum(values), 3) if values else None, "median_seconds": median(values)})
        periods[period] = {"stages": stages}
    stages = periods["90d"]["stages"]
    day_tests = {day: {"seconds": 0.0, "runs": 0, "failures": 0} for day in days}
    for record in tests:
        moment = parse(record.get("at"))
        key = day_of(moment).isoformat() if moment else None
        if key in day_tests:
            item = day_tests[key]
            item["runs"] += 1
            item["failures"] += record.get("status") == "failed"
            if record.get("seconds") is not None and record.get("status") in ("passed", "failed"):
                item["seconds"] += record["seconds"]
    day_rows = [{"day": day, **day_tests[day]} for day in days]
    activity_rows = [{"day": day, **{key: None if floors[key] is None or day < floors[key].isoformat() else values[day]
                                      for key, values in activity.items()}} for day in days]
    # Session duration: ended sessions only; orchestrator is reported separately.
    agents: dict[str, dict[str, Any]] = {}
    daily_hours = {day: 0.0 for day in days}
    orchestrator_hours = 0.0
    running = 0
    for session in sessions:
        agent = session.get("agent") or "unknown"
        entry = agents.setdefault(agent, {"agent": agent, "sessions": 0, "running": 0, "hours": 0.0,
                                          "requested_models": {}, "tiers": {}})
        entry["sessions"] += 1
        is_running = session.get("state") in ("running", "idle")
        entry["running"] += is_running
        running += is_running
        requested = session.get("requested_model") or "Not recorded"
        tier = session.get("selection_tier") or "Not recorded"
        entry["requested_models"][requested] = entry["requested_models"].get(requested, 0) + 1
        entry["tiers"][tier] = entry["tiers"].get(tier, 0) + 1
        began, finished = parse(session.get("started_at")), parse(session.get("ended_at"))
        if began and finished and finished >= began:
            hours = (finished - began).total_seconds() / 3600
            if session.get("role") == "orchestrator": orchestrator_hours += hours
            else:
                entry["hours"] += hours
                key = day_of(finished).isoformat()
                if key in daily_hours: daily_hours[key] += hours
    for entry in agents.values():
        entry["requested_models"] = [{"model": key, "sessions": value} for key, value in sorted(entry["requested_models"].items())]
        entry["tiers"] = [{"tier": key, "sessions": value} for key, value in sorted(entry["tiers"].items())]
        entry["hours"] = round(entry["hours"], 3)
    all_absent = all(history_states.get(name, {}).get("state") == "absent" for name in ("sessions", "tests", "git", "tokens"))
    usage_state = "partial" if git.get("state") == "partial" else "absent" if all_absent else "fresh"
    return {"state": usage_state, "sources": history_states,
            "activity": {"floor": min(all_floors).isoformat() if all_floors else None,
                         "floors": {key: value.isoformat() if value else None for key, value in floors.items()},
                         "days": activity_rows},
            "sessions": {"floor": min(session_floor).isoformat() if session_floor else None, "running": running,
                         "hours": round(sum(daily_hours.values()), 3), "orchestrator_hours": round(orchestrator_hours, 3),
                         "days": [{"day": day, "hours": round(value, 3)} for day, value in daily_hours.items()],
                         "agents": list(agents.values())},
            "tokens": {"floors": {key: value.isoformat() for key, value in token_floors.items()}, "days": token_days,
                       "partial_runtimes": token.get("partial", []), "pending_batches": token.get("pending_batches", 0),
                       "models": token.get("by_model", {})},
            "commits": {"state": git.get("state", "unavailable"), "counted": git.get("counted", len(commits)),
                        "total": git.get("total", len(commits)), "tokenless": git.get("tokenless", 0), "rows": commits},
            "tests": {"floor": min(test_floor).isoformat() if test_floor else None, "stages": stages, "periods": periods, "days": day_rows}}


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
    usage_history = _history(source, now, states, snapshots["beads"])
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
        cached_at = parse(document.get("at"))
        age = datetime.now(timezone.utc) - cached_at if cached_at else None
        if (set(document) == {"root_commit_at", "at"} and age is not None and age < timedelta(hours=24)
                and (document["root_commit_at"] is None or parse(document["root_commit_at"]))):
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


def cache_home(xdg_cache_home: str | None, home: str | Path) -> Path:
    """Use XDG_CACHE_HOME only when it is absolute, as required by the XDG base directory spec."""
    configured = Path(xdg_cache_home).expanduser() if xdg_cache_home else None
    return configured if configured is not None and configured.is_absolute() else Path(home) / ".cache"
