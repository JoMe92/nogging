"""Compact, filterable reads of supervised sessions (repair-operator-workflows, design 5).

Pure: no I/O, no clock (callers inject `now`), no secret store (callers inject the
redaction function). `session list --running/--brief/--bead/--role/--json` and
`session log --tail/--since/--summary` are thin wrappers over this module. Nothing here
parses free log prose as permission, proof of delivery or a current status: the summary
reads only structured lifecycle events and the session record.
"""
from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any, Callable, Iterable

import session_signals as signals

SCHEMA = 1
ACTIVE_STATES = ("starting", "running", "idle")
RECENT_STOPS = 5               # stopped sessions an unflagged terminal listing still shows
TAIL_DEFAULT = 40
TAIL_MAX = 500                 # lines a `--tail` may ask for
TAIL_LINE_CHARS = 400          # one sanitised line
TAIL_BYTES = 64 * 1024         # one sanitised tail, in total
TAIL_SCAN_BYTES = 1024 * 1024  # how much of the end of a log a bounded read looks at
OLD_SIGNAL_SECONDS = 6 * 3600
FIELD_CHARS = 120

_ANSI_RE = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Z0-9]|\x1b[@-Z\\-_=>]")
_STAMP_RE = re.compile(r"^\[?(\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:[.,]\d+)?)(Z|[+-]\d\d:?\d\d)?\]?")
_PR_RE = re.compile(r"\bPR\s*#(\d+)|/pull/(\d+)", re.I)

Redact = Callable[[str], str]


def clean(value: Any, redact: Redact | None = None, limit: int = FIELD_CHARS) -> str:
    """One printable, redacted, bounded line for a field of someone's record or log."""
    return signals.clean_excerpt(value if isinstance(value, str) else ("" if value is None else str(value)),
                                 redact, limit) or ""


def moment(text: Any) -> datetime | None:
    """A timezone-aware instant from an ISO 8601 string, else None. A string without a
    zone is not an instant of this host's clock, so it is never guessed."""
    if not isinstance(text, str):
        return None
    text = text.strip()
    if text.endswith(("Z", "z")):
        text = text[:-1] + "+00:00"
    try:
        value = datetime.fromisoformat(text.replace(",", "."))
    except ValueError:
        return None
    return value if value.tzinfo is not None else None


def age_seconds(then: Any, now: datetime) -> int | None:
    """Whole seconds since `then`, None when unreadable or in the future (a clock that
    does not match this host's)."""
    when = moment(then)
    if when is None:
        return None
    delta = int((now - when).total_seconds())
    return delta if delta >= 0 else None


def age_text(seconds: int | None) -> str:
    if seconds is None:
        return "unknown"
    if seconds < 90:
        return f"{seconds}s"
    if seconds < 90 * 60:
        return f"{round(seconds / 60)}m"
    if seconds < 48 * 3600:
        return f"{round(seconds / 3600)}h"
    return f"{round(seconds / 86400)}d"


# --- session list -----------------------------------------------------------

def role_label(rec: dict[str, Any]) -> str:
    role = rec.get("role") or ""
    return f"loop:{rec['loop_name']}" if role == "loop" and rec.get("loop_name") else role


def row(rec: dict[str, Any], state: str, uncertain: bool, now: datetime, redact: Redact | None = None) -> dict[str, Any]:
    """The complete sanitised view of one record: every value a plain string, number,
    boolean or None, and nothing from the record's command line or environment."""
    started = rec.get("started_at")
    return {
        "name": clean(rec.get("name"), redact),
        "bead_id": clean(rec.get("bead_id"), redact) or None,
        "role": clean(role_label(rec), redact),
        "agent": clean(rec.get("agent") or "claude", redact),
        "tier": clean(rec.get("selection_tier"), redact) or None,
        "state": state,
        "liveness_unknown": bool(uncertain),
        "active": state in ACTIVE_STATES,
        "started_at": clean(started, redact) or None,
        "age_seconds": age_seconds(started, now),
        "ended_at": clean(rec.get("ended_at"), redact) or None,
        "owner": clean(rec.get("owner"), redact),
        "backend": clean(rec.get("backend") or "tmux", redact),
        "working_dir": clean(rec.get("working_dir"), redact, 300),
    }


def _role_matches(wanted: str, actual: str) -> bool:
    return actual == wanted or actual.split(":", 1)[0] == wanted


def keep(item: dict[str, Any], running: bool = False, bead: str | None = None, role: str | None = None) -> bool:
    """The filters combine by intersection. An uncertain liveness is still running."""
    if running and not item["active"]:
        return False
    if bead is not None and item["bead_id"] != bead:
        return False
    if role is not None and not _role_matches(role, item["role"]):
        return False
    return True


def order_pairs(pairs: Iterable[tuple[Any, dict[str, Any]]]) -> list[tuple[Any, dict[str, Any]]]:
    """(record, row) pairs, active rows first by name, then the rest newest first
    (ties by name) so output is stable."""
    pairs = sorted(pairs, key=lambda p: p[1]["name"])
    stopped = sorted((p for p in pairs if not p[1]["active"]),
                     key=lambda p: p[1]["ended_at"] or p[1]["started_at"] or "", reverse=True)
    return [p for p in pairs if p[1]["active"]] + stopped


def order(rows: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    return [r for _, r in order_pairs((None, r) for r in rows)]


def window(rows: list[dict[str, Any]], recent: int = RECENT_STOPS) -> tuple[list[dict[str, Any]], int]:
    """Every active row and the newest `recent` stopped ones; the number left out.
    An active row is never hidden to meet a size target."""
    rows = order(rows)
    shown = [r for r in rows if r["active"]]
    shown += [r for r in rows if not r["active"]][:max(0, recent)]
    return shown, len(rows) - len(shown)


def omitted_line(count: int) -> str:
    return f"... {count} older session(s) not shown; use --all for the full history"


def brief_lines(rows: list[dict[str, Any]]) -> list[str]:
    """name, Bead, role, agent, tier, state and age: one short line per session."""
    if not rows:
        return ["no matching sessions"]
    width = {key: max([len(key)] + [len(str(r[key] or "-")) for r in rows]) for key in ("name", "bead_id", "role", "agent", "tier")}
    head = (f"{'NAME':<{width['name']}}  {'BEAD':<{width['bead_id']}}  {'ROLE':<{width['role']}}  "
            f"{'AGENT':<{width['agent']}}  {'TIER':<{width['tier']}}  {'STATE':<8}  AGE")
    lines = [head]
    for r in rows:
        state = r["state"] + ("?" if r["liveness_unknown"] else "")
        lines.append(f"{r['name']:<{width['name']}}  {(r['bead_id'] or '-'):<{width['bead_id']}}  {r['role']:<{width['role']}}  "
                     f"{r['agent']:<{width['agent']}}  {(r['tier'] or '-'):<{width['tier']}}  {state:<8}  {age_text(r['age_seconds'])}")
    if any(r["liveness_unknown"] for r in rows):
        lines.append("? liveness could not be confirmed; the recorded state is shown")
    return lines


def document(rows: list[dict[str, Any]], warnings: list[str]) -> dict[str, Any]:
    """The complete `--json` answer: stable order, no cap, every field a plain value."""
    return {"schema": SCHEMA, "warnings": list(warnings), "count": len(rows),
            "sessions": sorted(rows, key=lambda r: (r["started_at"] or "", r["name"]))}


# --- session log ------------------------------------------------------------

def strip_screen(text: str) -> str:
    """Drop terminal escape sequences; a pane log is a recording of a screen."""
    return _ANSI_RE.sub("", text)


def tail_lines(text: str, count: int, redact: Redact | None = None) -> tuple[list[str], list[str]]:
    """The last `count` non-blank sanitised lines of `text` and the notes about what was
    cut. Each line is redacted and bounded; the whole answer stays under TAIL_BYTES."""
    notes: list[str] = []
    lines = []
    for raw in strip_screen(text).replace("\r\n", "\n").split("\n"):
        line = clean(raw.replace("\r", " "), redact, TAIL_LINE_CHARS)
        if line:
            lines.append(line)
    if len(lines) > count:
        notes.append(f"showing the last {count} of {len(lines)} readable lines")
        lines = lines[-count:]
    used, kept = 0, []
    for line in reversed(lines):
        used += len(line.encode("utf-8")) + 1
        if used > TAIL_BYTES:
            notes.append(f"output capped at {TAIL_BYTES // 1024} KiB")
            break
        kept.append(line)
    return kept[::-1], notes


def since_lines(text: str, since: datetime) -> tuple[list[str], list[str]]:
    """Lines of `text` stamped at or after `since`. A line that starts with an ISO time
    carries its own clock; an unstamped line follows the line above it. A stamp without
    a zone cannot be matched to `since` and is counted, never guessed."""
    out, notes = [], []
    include, stamped, unzoned, orphaned = False, 0, 0, 0
    for raw in strip_screen(text).replace("\r", "\n").split("\n"):
        if not raw.strip():
            continue
        match = _STAMP_RE.match(raw)
        if match:
            when = moment(match.group(1).replace(" ", "T", 1) + (match.group(2) or "")) if match.group(2) else None
            if when is None:
                unzoned += 1
                include = False
                continue
            stamped += 1
            include = when >= since
        elif not stamped and not unzoned:
            orphaned += 1
            continue
        if include:
            out.append(raw)
    if not stamped:
        notes.append("no line of this log carries a timestamp with a zone; --since matched nothing (use --tail)")
    if unzoned:
        notes.append(f"{unzoned} timestamp(s) had no zone and were not compared")
    if orphaned:
        notes.append(f"{orphaned} line(s) before the first timestamp were left out")
    return out, notes


def pull_request(text: Any) -> str | None:
    match = _PR_RE.search(text) if isinstance(text, str) else None
    return f"#{match.group(1) or match.group(2)}" if match else None


def summary(rec: dict[str, Any], state: str, events: list[dict[str, Any]], now: datetime,
            truncated: bool = False, redact: Redact | None = None) -> list[str]:
    """A short last-event and last-signal summary from structured lifecycle events only.

    The signal is what the session said about itself, labelled with its age; nothing
    here turns it, or the absence of one, into a verdict about the work."""
    lines = [f"session {clean(rec.get('name'), redact)} ({clean(role_label(rec), redact) or '-'}, "
             f"bead {clean(rec.get('bead_id'), redact) or '-'}): recorded state {state}"]
    stamped = [e for e in events if moment(e.get("timestamp")) is not None]
    if not events:
        lines.append("last event: unknown (no readable event stream)")
    elif not stamped:
        lines.append("last event: unknown (no event carries a readable timestamp)")
    else:
        last = max(stamped, key=lambda e: moment(e["timestamp"]))
        age = age_seconds(last["timestamp"], now)
        lines.append(f"last event: {clean(last.get('event'), redact, 40)} "
                     f"{age_text(age) + ' ago' if age is not None else 'at an unmatched clock (' + clean(last['timestamp'], None, 40) + ')'}")
    signal = signals.latest_explicit(events)
    if signal is None:
        lines.append("last signal: none recorded")
    else:
        age = age_seconds(signal["at"], now)
        reason = clean(signal.get("reason"), redact, 160)
        ref = pull_request(reason)
        when = f"{age_text(age)} ago" if age is not None else "at an unmatched clock"
        old = " (old)" if age is not None and age > OLD_SIGNAL_SECONDS else ""
        lines.append(f"last signal: {clean(signal['kind'], None, 20)} {when}{old}"
                     + (f", {ref}" if ref else "") + (f": {reason}" if reason else "")
                     + " [stated by the session, not verified]")
    if truncated:
        lines.append("note: the event stream was read from its newest part only; older events may exist")
    return lines
