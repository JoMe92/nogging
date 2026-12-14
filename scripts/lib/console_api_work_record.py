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
import subprocess
import time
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
REASONS = ("busy", "timeout", "git_unavailable", "store_unavailable", "error")
GIT_TIMEOUT = 6
TOKEN_BUDGET = 6.0
SESSION_TEXT = {"name": 100, "agent": 64, "requested_model": 100, "reasoning_effort": 32,
                "selection_tier": 32, "role": 32, "state": 32}
SUBJECT_LIMIT = 300


class UnknownTicket(Exception):
    """The id does not match the Bead id pattern."""


class Absent(Exception):
    """The source does not exist here (no token store, no test records)."""


class Busy(Exception):
    """The source is held by its writer; the figures may be stale."""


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
    except Busy:
        return None, {"state": "stale", "as_of": at, "reason": "busy"}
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


def commits_block(found: list[dict[str, Any]] | None, state: dict[str, Any], clean) -> dict[str, Any]:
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
    return {**state, "items": items if found is not None else [], "totals": totals if found is not None else None}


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
    if state["state"] != "fresh":
        return {**state, "usage": None, "events": None, "tokens": None, "unknown": None}
    if not found or not _count(found.get("events")):
        return {**state, "usage": "no_usage_event", "events": 0, "tokens": None, "unknown": None}
    tokens = {key: _count(value) for key, value in (found.get("tokens") or {}).items() if isinstance(key, str)}
    unknown = any(_count(value) for value in (found.get("unknown_counters") or {}).values())
    return {**state, "usage": "known", "events": _count(found.get("events")), "tokens": tokens, "unknown": unknown}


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


# --- readers -----------------------------------------------------------------------------

def read_commits(report: Any, home: Any, bead_id: str, run: Callable[..., Any] = subprocess.run) -> list[dict[str, Any]]:
    """The commits whose subject carries `[<id>]`, through the token report's git reader."""
    found = report.bead_commits(home, {bead_id}, GIT_TIMEOUT, run)
    if found is None:
        raise SourceError("git_unavailable")
    return [commit for commit in found["commits"] if bead_id in commit.get("beads", ())]


def read_tokens(store: Any, report: Any, bead_id: str, clock: Callable[[], float] = time.monotonic) -> dict[str, Any] | None:
    """The Bead's known work, or None without a usage event. The store is read under the shared
    non-blocking lease; a collector inside makes it `Busy`, and the read stops after 6 seconds."""
    if not (store.database / ".dolt").exists():
        raise Absent()
    end = clock() + TOKEN_BUDGET

    def left():
        rest = end - clock()
        if rest <= 0:
            raise report.StoreTimeout("the usage read passed its cap", TOKEN_BUDGET)
        return rest
    try:
        with store.read_lease():
            meta, facts = report.load_facts(store, timeout=left)
    except report.LeaseAbsent:
        raise Absent() from None
    except report.LeaseBusy:
        raise Busy() from None
    except report.StoreTimeout:
        raise SourceError("timeout") from None
    except report.StoreError:
        raise SourceError("store_unavailable") from None
    if meta is None:
        raise Absent()
    start, stop = report.WHOLE_HISTORY
    rows = [row for row in report.report(facts, meta, start, stop, "bead", {}, datetime.now(timezone.utc))["beads"]
            if row.get("bead") == bead_id]
    if not rows:
        return None
    work = rows[0]["work"]
    return {"events": sum(row["events"] for row in rows), "tokens": work["tokens"],
            "unknown_counters": work["unknown_counters"]}
