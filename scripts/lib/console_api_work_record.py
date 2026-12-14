"""One Bead's Work record for ``nogg api work-record <id>`` (TASK-CDB-003).

The answer has four blocks: the commits whose subject carries ``[<id>]``, the Bead's session
records on this host, its known tokens and its test seconds per stage. Each block carries its
own source state (``fresh``, ``stale``, ``unavailable`` or ``absent``) and time, so one source
that cannot be read never hides the others. A Bead with no usage event has no token figures,
which is not the same as zero. The id is checked before any reader runs, so a malformed id
starts no ``bd``, ``git`` or Dolt process.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable

# The Bead id pattern of `nogg api ticket` (console_api_tickets.BEAD_ID); the first character is
# never `-` or `.`, so an id can never be an option or a path step.
BEAD_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")
EMAIL = re.compile(r"(?<![\w.%+\-])[\w.%+\-]+@[\w\-]+(?:\.[\w\-]+)+")
STAGES = ("changed", "commit", "bead", "full")
RAN = ("passed", "failed")
OPEN_STATES = frozenset({"starting", "running", "idle"})
REASONS = ("busy", "cache", "timeout", "git_unavailable", "store_unavailable", "error")
GIT_TIMEOUT = 6
TOKEN_BUDGET = 6.0
SESSION_TEXT = {"name": 100, "agent": 64, "requested_model": 100, "reasoning_effort": 32,
                "selection_tier": 32, "role": 32, "state": 32}
SUBJECT_LIMIT = 300


class UnknownTicket(Exception):
    """The id does not match the Bead id pattern."""


class Absent(Exception):
    """The source does not exist here (no token store, no test records)."""


class Stale(Exception):
    """The source could not be read now; `value` is the last cached answer, or None."""

    def __init__(self, reason: str, value: Any = None):
        super().__init__(reason)
        self.reason, self.value = reason, value


class Busy(Stale):
    """The source is held by its writer; the figures may be stale."""

    def __init__(self, value: Any = None):
        super().__init__("busy", value)


class SourceError(Exception):
    """A fixed, safe failure reason; raw process output is never retained."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason if reason in REASONS else "error"


def stamp(moment: datetime | None) -> str | None:
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z") if moment else None


def parse(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    text = value[:-1] + "+00:00" if value.endswith(("Z", "z")) else value
    try:
        moment = datetime.fromisoformat(text)
    except ValueError:
        return None
    return moment.replace(tzinfo=timezone.utc) if moment.tzinfo is None else moment.astimezone(timezone.utc)


def check_id(bead_id: Any) -> str:
    if not isinstance(bead_id, str) or not BEAD_ID.fullmatch(bead_id):
        raise UnknownTicket()
    return bead_id


@dataclass
class WorkRecordSources:
    """Readers supplied by the CLI. Each takes nothing and reads only what it names."""
    commits: Callable[[], list[dict[str, Any]]]
    sessions: Callable[[], list[dict[str, Any]]]
    tokens: Callable[[], dict[str, Any] | None]
    tests: Callable[[], list[dict[str, Any]]]
    clean: Callable[[str], str | None]
    now: Callable[[], datetime] = field(default_factory=lambda: (lambda: datetime.now(timezone.utc)))


def _read(reader: Callable[[], Any], at: str) -> tuple[Any, dict[str, Any]]:
    try:
        return reader(), {"state": "fresh", "as_of": at}
    except Absent:
        return None, {"state": "absent", "as_of": at}
    except Stale as exc:
        return exc.value, {"state": "stale", "as_of": at, "reason": exc.reason}
    except SourceError as exc:
        return None, {"state": "unavailable", "as_of": at, "reason": exc.reason}
    except Exception:
        return None, {"state": "unavailable", "as_of": at, "reason": "error"}


def _text(clean: Callable[[str], str | None], value: Any, limit: int) -> str | None:
    if not isinstance(value, str) or not value.strip():
        return None
    shown = clean(EMAIL.sub("<address>", value))
    return shown[:limit] if isinstance(shown, str) and shown else None


def _count(value: Any) -> int:
    return value if type(value) is int and value >= 0 else 0


def commits_block(found: Any, state: dict[str, Any], clean) -> dict[str, Any]:
    progress = {}
    if isinstance(found, dict):
        if found.get("counted", 0) < found.get("total", 0) and state["state"] == "fresh":
            state = {**state, "state": "partial"}
            progress = {"counted": found["counted"], "total": found["total"]}
        found = found.get("rows", [])
    items = []
    # Git lists newest first; reversed, a stable sort by time keeps commits of one second in order.
    for commit in reversed(found or []):
        sha = commit.get("sha") if isinstance(commit, dict) else None
        if not isinstance(sha, str) or not re.fullmatch(r"[0-9a-f]{7,64}", sha):
            continue
        at = commit.get("at")
        moment = datetime.fromtimestamp(at, timezone.utc) if type(at) in (int, float) else parse(at)
        items.append({"sha": sha, "subject": _text(clean, commit.get("subject"), SUBJECT_LIMIT) or "",
                      "at": stamp(moment), "production_lines": _count(commit.get("production_lines")),
                      "test_lines": _count(commit.get("test_lines"))})
    items.sort(key=lambda item: item["at"] or "")
    totals = {"commits": len(items), "production_lines": sum(i["production_lines"] for i in items),
              "test_lines": sum(i["test_lines"] for i in items)}
    return {**state, **progress, "items": items if found is not None else [], "totals": totals if found is not None else None}


def duration(session: dict[str, Any], now: datetime) -> tuple[int | None, str | None]:
    """Seconds and a word: "Running" while the session is open, "Not recorded" without times."""
    start, end = parse(session.get("started_at")), parse(session.get("ended_at"))
    if start and end and end >= start:
        return int((end - start).total_seconds()), None
    if start and not end and session.get("state") in OPEN_STATES:
        return int(max((now - start).total_seconds(), 0)), "Running"
    return None, "Not recorded"


def sessions_block(bead_id: str, records: list[dict[str, Any]] | None, state: dict[str, Any], clean,
                   now: datetime) -> dict[str, Any]:
    items = []
    for raw in records or []:
        if not isinstance(raw, dict) or raw.get("bead_id") != bead_id or not isinstance(raw.get("name"), str):
            continue
        # Allow-listed: never the command, prompt, working directory, log, host, process ids or grants.
        item = {name: _text(clean, raw.get(name), limit) for name, limit in SESSION_TEXT.items()}
        item["started_at"] = stamp(parse(raw.get("started_at")))
        item["ended_at"] = stamp(parse(raw.get("ended_at")))
        item["duration_seconds"], item["duration_word"] = duration(raw, now)
        items.append(item)
    items.sort(key=lambda item: (item["started_at"] or "", item["name"] or ""))
    if records is not None and state["state"] == "fresh" and not items:
        state = {**state, "state": "absent"}
    return {**state, "host_local": True, "items": items}


def tokens_block(found: dict[str, Any] | None, state: dict[str, Any]) -> dict[str, Any]:
    if state["state"] not in ("fresh", "stale") or (state["state"] == "stale" and found is None):
        return {**state, "usage": None, "events": None, "tokens": None, "unknown": None}
    if not found or found.get("events") == 0:
        return {**state, "usage": "no_usage_event", "events": 0, "tokens": None, "unknown": None}
    tokens = {key: _count(value) for key, value in (found.get("tokens") or {}).items() if isinstance(key, str)}
    unknown = any(_count(value) for value in (found.get("unknown_counters") or {}).values())
    events = found.get("events")
    return {**state, "usage": "known", "events": events if type(events) is int else None, "tokens": tokens, "unknown": unknown}


def tests_block(bead_id: str, records: list[dict[str, Any]] | None, state: dict[str, Any]) -> dict[str, Any]:
    stages = {stage: {"stage": stage, "seconds": None, "runs": 0} for stage in STAGES}
    for record in records or []:
        if not isinstance(record, dict) or record.get("bead") != bead_id or record.get("stage") not in STAGES:
            continue
        seconds = record.get("seconds")
        if record.get("status") not in RAN or type(seconds) not in (int, float) or seconds < 0:
            continue
        row = stages[record["stage"]]
        row["runs"] += 1
        row["seconds"] = round((row["seconds"] or 0.0) + seconds, 3)
    rows = [row for row in stages.values() if row["runs"]]
    if records is not None and state["state"] == "fresh" and not rows:
        state = {**state, "state": "absent"}
    return {**state, "stages": rows}


def work_record_data(bead_id: Any, source: WorkRecordSources) -> dict[str, Any]:
    bead_id = check_id(bead_id)
    now = source.now().astimezone(timezone.utc)
    at = stamp(now)
    commits, commits_state = _read(source.commits, at)
    sessions, sessions_state = _read(source.sessions, at)
    tokens, tokens_state = _read(source.tokens, at)
    tests, tests_state = _read(source.tests, at)
    return {"bead_id": bead_id,
            "commits": commits_block(commits, commits_state, source.clean),
            "sessions": sessions_block(bead_id, sessions, sessions_state, source.clean, now),
            "tokens": tokens_block(tokens, tokens_state),
            "tests": tests_block(bead_id, tests, tests_state)}


# --- readers: the cached insights readers of TASK-CDB-002, narrowed to one Bead -------------

def commits_from_insights(read_git: Callable[[], dict[str, Any]], cache: Any, bead_id: str) -> dict[str, Any]:
    """The Bead's rows of the cached git line counts (console_api_insights_sources.read_git). A
    read that ran out of its budget leaves the block `partial` with how far it counted."""
    try:
        snapshot = read_git()
    except cache.Absent:
        return {"rows": [], "counted": 0, "total": 0}
    except cache.SourceError:
        raise SourceError("git_unavailable") from None
    rows = [row for row in snapshot.get("rows", []) if isinstance(row, dict) and bead_id in row.get("beads", ())]
    return {"rows": rows, "counted": _count(snapshot.get("counted")), "total": _count(snapshot.get("total"))}


def tokens_from_insights(read_tokens: Callable[[], tuple[Any, str | None]], bead_id: str) -> dict[str, Any] | None:
    """The Bead's known work from the cached token reduction (console_api_insights_sources.read_tokens).
    A busy or stale store serves the cached figures as `stale`; the store is not touched again."""
    snapshot, flag = read_tokens()
    if flag == "absent":
        raise Absent()
    if flag == "unavailable" or (flag and snapshot is None and flag != "busy"):
        raise SourceError("store_unavailable")
    work = (snapshot or {}).get("by_bead", {}).get(bead_id) if snapshot else None
    found = {"events": None, "tokens": work["tokens"], "unknown_counters": work.get("unknown_counters", {})} if work else None
    if flag in ("busy", "stale"):
        raise Stale("busy" if flag == "busy" else "cache", found if snapshot else None)
    return found
