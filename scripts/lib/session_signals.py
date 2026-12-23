"""Pure mapping for Nogging's normalized session lifecycle events (schema 2).

No I/O beyond bounded file reads, no clock, no secret store: callers inject the
timestamp and the redaction function. See openspec/changes/session-wake, design
Decision 2.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import stat
from datetime import datetime, timedelta, timezone
from typing import Any, Callable
from zoneinfo import ZoneInfo

SCHEMA = 2
# The one shape session names take (session_backend.safe_session_name): no separator,
# no dot, so a path built from a name never leaves the sessions directory.
SESSION_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,200}$")
SESSION_NAME_RULE = "lower-case letters, digits, `_` and `-`, starting with a letter or digit, at most 201 characters"


def is_session_name(name: Any) -> bool:
    """True when `name` has the shape every session launch gives a name."""
    return isinstance(name, str) and SESSION_NAME_RE.fullmatch(name) is not None
STDIN_LIMIT = 64 * 1024
EVENTS_ROTATE_BYTES = 256 * 1024
EXCERPT_LIMIT = 300
SCAN_FACTOR = 4

EVENTS = ("turn_start", "turn_end", "needs_input", "turn_error", "session_end", "blocked", "done", "guard_continue")
# A signal is a fact an agent states about itself, never a classified state.
SIGNALS = ("blocked", "done")
# A stop the guard turned into a continuation: the turn goes on, so no state changes.
GUARD_CONTINUE = "guard_continue"

# Only these Claude `Notification` types are questions to a person.
QUESTION_NOTIFICATIONS = frozenset({
    "permission_prompt", "elicitation_dialog", "elicitation_url_dialog", "agent_needs_input",
})

STATE_MAP = {
    "turn_start": "working",
    "turn_end": "idle",
    "needs_input": "needs_input",
    "session_end": "ended",
}

SOURCES = {"claude": "claude-hook", "codex": "codex-hook", "pi": "pi-extension"}

_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f-\x9f  ]+")
_EMAIL_RE = re.compile(r"[\w.%+\-]+@[\w\-]+(?:\.[\w\-]+)+")
# `redact` knows this host's values and `name=value`. These give a secret away with
# neither, in text from a pane or an exception of some other tool.
_PRIVATE_KEY_RE = re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|\Z)", re.S)
_SECRET_PAIR_WORDS = r"token|secret|password|passwd|api[_-]?key|private[_-]?key|credential|authorization"
_SECRET_PAIR_RE = re.compile(
    r"""(["']?[\w.-]{0,64}(?:""" + _SECRET_PAIR_WORDS + r""")["']?"""
    r"""\s*[:=]\s*)(?:"[^"]*"|'[^']*'|(?:basic|bearer|token)\s+\S+|\S+)""", re.I)
_SECRET_SHAPES_RE = re.compile(
    r"\b(?:gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,}|glpat-[A-Za-z0-9_-]{16,}|npm_[A-Za-z0-9]{16,}"
    r"|pypi-[A-Za-z0-9_-]{16,}|hf_[A-Za-z0-9]{16,}|sk-[A-Za-z0-9_-]{16,}|[sr]k_(?:live|test)_[A-Za-z0-9]{16,}"
    r"|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[A-Za-z0-9_-]{30,}"
    r"|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_.-]{10,}"
    r"|(?-i:(?=[\w-]*[A-Z])(?=[\w-]*[a-z])(?=[\w-]*\d)[\w-]{32,}))\b"
    r"|\bbearer\s+\S+|(?<=://)[^/\s:@]+:[^/\s@]+(?=@)", re.I)
_FIELD_RE = re.compile(r"[^A-Za-z0-9_.:\-]")


# A pattern is skipped only on text it cannot match (architecture-improvements-3 Decision 3):
# every name-and-value match holds one of these key words, every key block this marker.
_SECRET_PAIR_WORD_RE = re.compile(_SECRET_PAIR_WORDS, re.I)
_PRIVATE_KEY_MARK = "-----BEGIN "


def scrub_secrets(text: str) -> str:
    if _PRIVATE_KEY_MARK in text:
        text = _PRIVATE_KEY_RE.sub("***REDACTED***", text)
    if _SECRET_PAIR_WORD_RE.search(text):
        text = _SECRET_PAIR_RE.sub(lambda match: match.group(1) + "***REDACTED***", text)
    return _SECRET_SHAPES_RE.sub("***REDACTED***", text)


def clean_excerpt(text: Any, redact: Callable[[str], str] | None = None, limit: int = EXCERPT_LIMIT) -> str | None:
    """Single-line, control-free, redacted, email-scrubbed text of at most `limit` characters.
    Only a bounded head goes through the patterns: this text is another agent's, and it
    must not be able to stall a pass or a hook by its size."""
    if not isinstance(text, str):
        return None
    text = text[:limit * SCAN_FACTOR]
    if redact is not None:
        text = redact(text)
    text = _EMAIL_RE.sub("***EMAIL***", scrub_secrets(text))
    text = " ".join(_CONTROL_RE.sub(" ", text).split())
    if len(text) > limit:
        text = text[:limit - 1].rstrip() + "…"
    return text or None


def _token(value: Any) -> str | None:
    """A short identifier field (error kind, notification type), never free text."""
    if not isinstance(value, str):
        return None
    value = _FIELD_RE.sub("", value)[:64]
    return value or None


def background_count(value: Any) -> int:
    """Count of background tasks still in flight from an int or a list of tasks."""
    if isinstance(value, bool):
        return 0
    if isinstance(value, int):
        return max(0, value)
    if isinstance(value, list):
        done = {"completed", "complete", "failed", "killed", "cancelled", "stopped", "exited"}
        return sum(1 for task in value
                   if not (isinstance(task, dict) and str(task.get("status", "")).lower() in done))
    return 0


def read_payload(raw: bytes | str | None) -> dict[str, Any]:
    """Hook JSON from at most STDIN_LIMIT bytes; anything unusable is an empty payload."""
    if not raw:
        return {}
    try:
        if isinstance(raw, bytes):
            raw = raw[:STDIN_LIMIT].decode("utf-8", "replace")
        value = json.loads(raw[:STDIN_LIMIT])
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


def is_recorded(event: str, payload: dict[str, Any]) -> bool:
    """False for a `Notification` that is not a question (for example `idle_prompt`)."""
    if event != "needs_input":
        return True
    kind = payload.get("notification_type")
    return kind is None or kind in QUESTION_NOTIFICATIONS


def build_event(session: str, event: str, payload: dict[str, Any] | None, timestamp: str, agent: str | None = None,
                redact: Callable[[str], str] | None = None) -> dict[str, Any]:
    """One schema 2 line holding the whitelisted fields only."""
    payload = payload if isinstance(payload, dict) else {}
    message = payload.get("last_assistant_message")
    if message is None:
        message = payload.get("last_agent_message")
    return {
        "schema": SCHEMA,
        "timestamp": timestamp,
        "session": session,
        "event": event,
        "source": SOURCES.get(agent or "", "hook"),
        "error": _token(payload.get("error")),
        "notification_type": _token(payload.get("notification_type")),
        "background_tasks": background_count(payload.get("background_tasks")),
        "excerpt": clean_excerpt(message, redact),
    }


def build_signal(session: str, kind: str, reason: str, timestamp: str,
                 redact: Callable[[str], str] | None = None) -> dict[str, Any]:
    """A `blocked` or `done` line: a fact, with the reason as its excerpt."""
    if kind not in SIGNALS:
        raise ValueError(f"unknown signal {kind!r}; choose blocked or done")
    excerpt = clean_excerpt(reason, redact)
    if excerpt is None:
        raise ValueError("a signal needs a non-empty reason")
    return {"schema": SCHEMA, "timestamp": timestamp, "session": session, "event": kind,
            "source": "session-signal", "error": None, "notification_type": None,
            "background_tasks": 0, "excerpt": excerpt}


def event_state(record: dict[str, Any]) -> str | None:
    """The classified state one event implies, or None for a signal (not a state)."""
    kind = record.get("event")
    if kind in SIGNALS or kind == GUARD_CONTINUE:
        return None
    if kind == "turn_end":
        return "waiting_background" if background_count(record.get("background_tasks")) else "idle"
    if kind == "turn_error":
        return "limit" if record.get("error") == "rate_limit" else "idle"
    return STATE_MAP.get(kind, "unknown")


_MONTHS = ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
_MONTH_NAMES = ("jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?"
                "|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?")
# The reset clause of a limit message, and only it: `resets 3:10am (Europe/Berlin)`,
# `resets Dec 15, 9am (…)`, `will reset at 3:30pm`. Any other clock time on the
# screen (`done 1:44 AM`) is not a reset time.
_RESET_RE = re.compile(
    r"\breset(?:s)?\b(?:\s+(?:at|on))?\s+"
    r"(?:(?P<month>" + _MONTH_NAMES + r")\.?\s+(?P<day>\d{1,2})(?:st|nd|rd|th)?,?\s+(?:at\s+)?)?"
    r"(?P<hour>\d{1,2})(?::(?P<minute>\d{2}))?\s*(?P<ampm>[ap]\.?\s?m\.?)?(?![\w:])"
    r"(?:\s*\((?P<zone>[^()\s]{1,64})\))?", re.I)
# A zone named some other way than in parentheses right after the time: read in the
# host's zone instead, it would be off by the difference, so the time is unreadable.
_LOOSE_ZONE_RE = re.compile(r"[^\n]{0,24}?(?:\b[A-Za-z]+/[A-Za-z_]+|\b(?:UTC|GMT)\b|\b(?:on|at)\s+\w+\s+\d)")
_KIND_RE = re.compile(r"hit your ((?:[\w-]+ )*)limit|usage limit reached", re.I)
_FIVE_HOUR_RE = re.compile(r"\b5[- ]hour\b", re.I)
FIVE_HOURS = timedelta(hours=5)
RESET_SCAN_LIMIT = 4096


def _reset_clause(text: str) -> re.Match[str] | None:
    """The first reset clause in `text` that names a time (a minute or am/pm)."""
    for match in _RESET_RE.finditer(text[:RESET_SCAN_LIMIT]):
        if match["minute"] is not None or match["ampm"] is not None:
            return match
    return None


def reset_instant(text: Any, observed_at: Any) -> str | None:
    """The absolute instant a limit message's reset clause names, as ISO 8601 with
    its offset, or None when there is no readable one.

    It is anchored to `observed_at`, the aware moment the error was seen, and read
    in the zone the message names (the host's zone only when it names none, being
    the clock the runtime printed it in). A clock time is the first such wall time at
    or after that moment's minute, except that a 5-hour limit resets at most five
    hours after its error: past that bound it is the occurrence already gone by (a
    late first sighting, or a second error just after the reset minute). A date is
    the nearest one. There is no clock here, so a later check computes the same
    instant from the same error."""
    if not isinstance(text, str) or not isinstance(observed_at, datetime) or observed_at.tzinfo is None:
        return None
    match = _reset_clause(text)
    if not match:
        return None
    hour, minute = int(match["hour"]), int(match["minute"] or 0)
    if match["ampm"]:
        if not 1 <= hour <= 12:
            return None
        hour = hour % 12 + (12 if match["ampm"][0].lower() == "p" else 0)
    if hour > 23 or minute > 59 or (not match["zone"] and _LOOSE_ZONE_RE.match(text, match.end())):
        return None
    try:
        zone = ZoneInfo(match["zone"]) if match["zone"] else None
        start = observed_at.astimezone(zone).replace(second=0, microsecond=0)
        if match["month"]:
            month = _MONTHS.index(match["month"][:3].lower()) + 1
            dates = []
            for year in (start.year - 1, start.year, start.year + 1):
                try:
                    dates.append(start.replace(year=year, month=month, day=int(match["day"]), hour=hour, minute=minute))
                except ValueError:
                    continue   # no such day in that year
            return min(dates, key=lambda candidate: abs(candidate - start)).isoformat() if dates else None
        candidate = start.replace(hour=hour, minute=minute)
        if candidate < start:
            candidate += timedelta(days=1)
        if candidate - start > FIVE_HOURS and _FIVE_HOUR_RE.search(text[:RESET_SCAN_LIMIT]):
            candidate -= timedelta(days=1)
        return candidate.isoformat()
    except (ValueError, OSError, OverflowError, KeyError):
        # An unknown or malformed zone (`ZoneInfoNotFoundError` is a KeyError).
        return None


def limit_key(text: str) -> str:
    """What makes two screens the same limit: its kind and its reset clause, however
    the screen wrapped or redrew around them; the plain text when it has no clause."""
    match = _reset_clause(text)
    if match is None:
        return " ".join(text.split()).lower()
    kind = _KIND_RE.search(text)
    ampm = (match["ampm"] or "")[:1].lower()
    parts = ((kind.group(0) if kind else ""), match["month"] or "", match["day"] or "", match["hour"],
             match["minute"] or "00", ampm, match["zone"] or "")
    return "|".join(" ".join(str(part).split()).lower() for part in parts)


def _moment(stamp: Any) -> datetime | None:
    try:
        moment = datetime.fromisoformat(str(stamp).replace("Z", "+00:00"))
    except (ValueError, OverflowError):
        return None
    return moment if moment.tzinfo else None


def limit_sighting(previous: Any, text: str, moment: datetime, events: list[dict[str, Any]]) -> dict[str, Any]:
    """The first sighting of a limit on the screen, which has no error time of its own:
    `previous` while it is the same limit (`limit_key`), else a new one anchored at
    `moment`. It is the same limit while the key is unchanged and no turn has started
    since it was seen. One whose reset was still unreadable (a partial render) learns
    it from the screen at its own moment. Only a digest of the key is kept, no screen
    text."""
    digest = hashlib.sha256(limit_key(text).encode("utf-8", "replace")).hexdigest()
    if isinstance(previous, dict):
        seen = _moment(previous.get("observed_at"))
        newer = (_moment(record.get("timestamp")) for record in events if record.get("event") == "turn_start")
        if seen is not None and seen <= moment and not any(turn and turn > seen for turn in newer):
            if previous.get("text_sha256") == digest and previous.get("until") is not None:
                return previous
            if previous.get("text_sha256") == digest or previous.get("until") is None:
                return {"text_sha256": digest, "observed_at": previous["observed_at"],
                        "until": reset_instant(text, seen)}
    return {"text_sha256": digest, "observed_at": moment.astimezone(timezone.utc).replace(microsecond=0).isoformat(),
            "until": reset_instant(text, moment)}


def turn_started(events: list[dict[str, Any]]) -> str | None:
    """The newest `turn_start` event's own timestamp, or None when there is none."""
    for record in reversed(events):
        if record.get("event") == "turn_start":
            return record.get("timestamp")
    return None


def resume_covers(marker: Any, anchor: Any, started: Any, until: Any = None) -> bool:
    """Whether the resume `marker` records already answered the limit first seen at
    `anchor` (an aware ISO stamp) with its reset at `until`. It answered the same
    limit and any one seen before it went out. A limit seen after it is a new one once
    a turn has started at or after that resume, the resumed turn that hit the limit
    again, even one whose reset has already passed (a server a little late to reset):
    the limited turn itself always started before the resume. Without a newer turn it
    is the old screen seen anew, its sighting re-anchored by a redraw. `started` is the
    newest `turn_start`, None for a session that records none (Codex, or Claude
    without hooks); for those a limit seen after the resume is new unless its reset
    had already passed by then, since a limit that began after a resume resets after
    it. What cannot be read covers: no resume may depend on it, so a second one never
    goes out on a guess."""
    if marker is None:
        return False
    if not isinstance(marker, dict):
        return True
    sent, seen = _moment(marker.get("sent_at")), _moment(anchor)
    if sent is None or seen is None or marker.get("anchor") == anchor or seen <= sent:
        return True
    if started is not None:
        turn = _moment(started)
        return turn is None or turn < sent
    reset = _moment(until) if until else None
    return reset is not None and reset <= sent


def resume_claim(marker: Any, anchor: Any, started: Any, moment: datetime, until: Any = None) -> dict[str, Any] | None:
    """The marker a resume of the limit seen at `anchor` writes before it is sent, or
    None when `marker` shows that limit already resumed (`resume_covers`)."""
    if resume_covers(marker, anchor, started, until):
        return None
    return {"anchor": anchor, "sent_at": moment.astimezone(timezone.utc).replace(microsecond=0).isoformat()}

def read_events(path: str | os.PathLike[str], limit: int = EVENTS_ROTATE_BYTES) -> list[dict[str, Any]]:
    """Parsed events from the end of a per-session file; junk lines are skipped. The
    file is the session's to replace and an operator's `doctor` reads it, so anything
    but a regular file reads as empty: opening a planted FIFO would block forever."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
        with os.fdopen(fd, "rb") as stream:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                return []
            stream.seek(0, os.SEEK_END)
            size = stream.tell()
            stream.seek(max(0, size - limit))
            data = stream.read()
    except OSError:
        return []
    records = []
    for line in data.splitlines():
        try:
            record = json.loads(line)
        except (ValueError, UnicodeDecodeError, RecursionError):
            continue
        if isinstance(record, dict) and isinstance(record.get("event"), str):
            records.append(record)
    return records


def latest_state(records: list[dict[str, Any]]) -> tuple[str | None, dict[str, Any] | None]:
    """State and event of the newest state-bearing record; signals are skipped."""
    for record in reversed(records):
        state = event_state(record)
        if state is not None:
            return state, record
    return None, None


def current_signal(records: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The newest `blocked`/`done` signal, unless a later turn has started since."""
    for record in reversed(records):
        if record.get("event") == "turn_start":
            return None
        if record.get("event") in SIGNALS:
            return record
    return None


SIGNAL_SOURCE = "session-signal"


def latest_explicit(records: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The newest explicit `blocked`/`done` in append order, whatever turns followed it.

    Unlike `current_signal`, which the guard and `watch` use, a later turn does not
    hide it: a turn is no answer to a blocker. Only `session signal` writes one, so a
    lifecycle excerpt or an inbox acknowledgement that says "done" never counts. `seq`
    counts the earlier signals with the same timestamp, so two in one second stay two
    occurrences in the order they were appended."""
    latest, seq = None, 0
    for record in records:
        if record.get("event") not in SIGNALS or record.get("source") != SIGNAL_SOURCE:
            continue
        stamp = record.get("timestamp")
        seq = seq + 1 if latest is not None and latest.get("timestamp") == stamp else 0
        latest = record
    if latest is None:
        return None
    return {"kind": latest["event"], "reason": latest.get("excerpt"), "at": latest.get("timestamp"), "seq": seq}


GUARDED_AGENTS = ("claude", "codex", "pi")
GAP_TEXT = {
    "dirty": "uncommitted changes",
    "unpushed": "unpushed commits",
    "no-signal": "no completion signal (run `./scripts/nogg session signal done \"PR #<n> open\"` "
                 "once the pull request is open)",
}
GUARD_MESSAGE = ("You are ending your turn with: {gaps}. Commit, push and open the pull request now. "
                 "If you cannot, run `./scripts/nogg session signal blocked \"<why>\"` and stop. "
                 "Do not answer with a plan.")


def this_turn(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The events since the last `turn_end`. Codex hooks report no `turn_start`, so a
    stop must not count a signal from an earlier turn. Only the guard narrows this
    far: a finished Lead that signalled and went idle has no gap."""
    for index in range(len(events) - 1, -1, -1):
        if events[index].get("event") == "turn_end":
            return events[index + 1:]
    return events


def completion_gaps(git: dict[str, Any] | None, events: list[dict[str, Any]]) -> list[str]:
    """`dirty`, `unpushed` and `no-signal` from injected git facts and the session's
    events. `git` is {"dirty", "upstream", "ahead"}, or None when it is unknown."""
    gaps = []
    if git is not None:
        if git.get("dirty"):
            gaps.append("dirty")
        if not git.get("upstream") or git.get("ahead"):
            gaps.append("unpushed")
    if current_signal(events) is None:
        gaps.append("no-signal")
    return gaps


# The pull request reference grammar (scripts/lib/pull_request.py), and a Bead token.
from pull_request import PR_REF  # noqa: E402
BEAD_REF = re.compile(r"\[([A-Za-z][A-Za-z0-9]*-[0-9a-z]+)\]")
DELIVERY_BASE = "develop"
_FULL_SHA = re.compile(r"[0-9a-f]{40}")


def replacement_hint(explicit: dict[str, Any] | None, started_at: Any = None) -> int | None:
    """The pull request a Lead's latest explicit `done` names with `PR #<n>`: only a hint
    for a lookup, never proof. None for a later blocker, no reference, two different
    references, or a signal older than this session instance. `#600` alone is prose:
    in "PR #602 open (supersedes #600)" the hint is 602."""
    if not isinstance(explicit, dict) or explicit.get("kind") != "done" or not isinstance(explicit.get("reason"), str):
        return None
    began, said = _moment(started_at), _moment(explicit.get("at"))
    if began is not None and (said is None or said < began):
        return None
    numbers = {int(number) for number in PR_REF.findall(explicit["reason"])}
    return numbers.pop() if len(numbers) == 1 else None


def replacement_refusal(row: Any, candidate: int, head: Any, bead: Any) -> str | None:
    """Why a provider row does not prove that pull request `candidate` delivers the exact
    `head` of this Lead's Bead, or None when it does: the same number and repository,
    an https link to it, base `develop`, the full head SHA, and open or merged. A title
    that names Bead tokens must name this Bead alone."""
    if not isinstance(row, dict) or row.get("number") != candidate or type(candidate) is not int:
        return "the lookup returned another pull request"
    url = row.get("url")
    if not isinstance(url, str) or not re.fullmatch(rf"https://[^/\s]+/[^/\s]+/[^/\s]+/pull/{candidate}", url):
        return "the pull request link is not trusted"
    if row.get("isCrossRepository") is not False:
        return "the pull request is from a fork or of unknown origin"
    if row.get("baseRefName") != DELIVERY_BASE:
        return f"the pull request does not target {DELIVERY_BASE}"
    if not isinstance(head, str) or not _FULL_SHA.fullmatch(head) or row.get("headRefOid") != head:
        return "the pull request does not carry the current head"
    if row.get("state") not in ("OPEN", "MERGED"):
        return "the pull request is closed without a merge" if row.get("state") == "CLOSED" else "the pull request state is unknown"
    tokens = set(BEAD_REF.findall(row.get("title") or "")) if isinstance(row.get("title"), str) else None
    if tokens is None or (tokens and tokens != {bead}):
        return "the pull request names other work"
    return None


def delivered(observation: Any, head: Any, candidate: Any, age: float | None, max_age: float) -> bool:
    """Whether a cached observation is a verified replacement for `candidate` carrying
    `head` now. Open is fresh only within `max_age` seconds; merged is final."""
    if not isinstance(observation, dict) or not isinstance(head, str) or type(candidate) is not int:
        return False
    proof = observation.get("delivery")
    if not isinstance(proof, dict) or proof.get("pr") != candidate or proof.get("head") != head:
        return False
    if observation.get("pr_number") != candidate or observation.get("head_sha") != head:
        return False
    if observation.get("pr_state") == "MERGED":
        return True
    return observation.get("pr_state") == "OPEN" and age is not None and 0 <= age <= max_age


def without_unpushed(gaps: list[str] | None, proven: bool) -> list[str] | None:
    """`gaps` less only the false `unpushed` a verified delivery disproves."""
    return [gap for gap in gaps if gap != "unpushed"] if gaps is not None and proven else gaps


def guard_message(gaps: list[str]) -> str:
    """The fixed continuation text. It carries gap names only, never agent output."""
    return GUARD_MESSAGE.format(gaps=", ".join(GAP_TEXT[gap] for gap in gaps))


def guard_applies(session: dict[str, Any], events: list[dict[str, Any]], payload: dict[str, Any] | None = None) -> bool:
    """Whether a stop may be continued at all. Only a kicked-off Lead under the
    `autonomous` prompt has the authority to finish; a startup turn before its
    kickoff has no work to complete. A `payload` is a Stop hook's: it blocks only
    when `stop_hook_active` is explicitly False, because that field is the bound on
    Claude and Codex and an unreadable payload must not lose it. `guard_continue`
    backs it up: a stop sequence is never continued twice. Pi passes None."""
    if (session.get("role") != "lead" or session.get("launch_prompt") != "autonomous"
            or session.get("agent") not in GUARDED_AGENTS or not session.get("kickoff_sent_at")):
        return False
    if payload is not None and payload.get("stop_hook_active") is not False:
        return False
    payload = payload or {}
    if payload.get("error") or background_count(payload.get("background_tasks")):
        return False
    # Codex hooks report no `turn_start`, so `turn_end` closes a turn here too: a
    # signal from an earlier turn must not excuse this one.
    for record in reversed(events):
        kind = record.get("event")
        if kind in ("turn_start", "turn_end"):
            return True
        if kind in SIGNALS or kind in ("turn_error", GUARD_CONTINUE):
            return False
    return True


HERDR_STATES = {"blocked": "needs_input", "done": "idle", "idle": "idle", "working": "working"}
# Pane states herdr has no word for; they stay visible when herdr reports a status.
PANE_REFINEMENTS = frozenset({"limit", "waiting_background"})


def herdr_state(status: Any) -> str | None:
    """The classified state herdr's `agent_status` documents, or None.

    `blocked` is an approval UI (needs_input) and `done` an unseen `idle`. Neither
    proves the work is finished, and `unknown` proves nothing."""
    return HERDR_STATES.get(status) if isinstance(status, str) else None


def resolve_state(event: str | None, rollout: str | None, pane: str | None,
                  herdr: str | None = None) -> tuple[str, str]:
    """One evidence order for every agent: event, rollout, herdr, then pane.

    An `idle` from an event or rollout yields to a live `working` herdr status or
    pane, so a turn whose start hook was lost is still seen. `unknown` stays
    `unknown`: no source infers completion. `herdr` is the raw `agent_status`.
    Returns (state, source)."""
    pane = pane if pane not in (None, "unknown") else None
    herdr_live = herdr_state(herdr)
    if herdr_live is not None and pane in PANE_REFINEMENTS:
        herdr_live = None
    live, live_source = (herdr_live, "herdr") if herdr_live is not None else (pane, "pane")
    if event == "ended":
        return event, "event"
    if rollout == "working":
        return "working", "rollout"
    if rollout == "limit":
        # A turn that ended in a usage limit stays `limit` until a new turn starts,
        # which is the rollout turning `working` above. No idle event or pane hides it.
        return "limit", "rollout"
    if event is not None:
        if live is not None and (event == "needs_input" or (event == "idle" and live == "working")):
            return live, live_source
        return event, "event"
    if rollout is not None:
        if rollout == "idle" and live == "working":
            return "working", live_source
        return rollout, "rollout"
    if live is not None:
        return live, live_source
    return "unknown", "none"
