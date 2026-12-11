"""`nogg api session` and `nogg api output` (TASK-CON-006).

Read-only and free of any scripts/nogg import: the CLI hands in the records,
the classifier, the event reader and the text sources. Every emitted string is
redacted, scrubbed of secrets and stripped of control characters.
"""
from __future__ import annotations

import os
import re
import stat
from datetime import datetime
from typing import Any, Callable

NAME_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
DEFAULT_LINES = 200
MAX_LINES = 1000
MAX_BYTES = 64 * 1024
# How much of a log is read before the line and byte caps apply; bounded so a
# large log never costs more than this and the secret patterns see bounded input.
READ_BYTES = 256 * 1024
HISTORY_LIMIT = 50
# A line is clipped before any pattern runs: the secret patterns are quadratic in the
# length of one line (a 100 KB line of `a-a-a-...` takes minutes), and pane or log text is
# another agent's. Clipped, the cost of a whole read stays linear in its size.
MAX_LINE = 2000

_ESCAPE = re.compile(
    r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\|\Z)"      # OSC ... BEL or ST
    r"|\x1b[PX^_][^\x1b]*(?:\x1b\\|\Z)"            # DCS, SOS, PM, APC
    r"|\x1b\[[0-?]*[ -/]*[@-~]"                    # CSI
    r"|\x1b[ -/]*[0-~]"                            # two-byte and charset escapes
    r"|\x1b"                                       # a lone escape
)
_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f  ‎‏‪-‮⁦-⁩]")


# session_signals' address pattern, with bounded parts: unbounded it is quadratic in a long word.
_EMAIL = re.compile(r"[\w.%+\-]{1,64}@[\w\-]{1,63}(?:\.[\w\-]{1,63})+")
_BASE64_ROW = re.compile(r"(?:[A-Za-z0-9+/=]{16,}|\*\*\*REDACTED\*\*\*)")


def valid_name(name: Any) -> bool:
    return isinstance(name, str) and NAME_PATTERN.fullmatch(name) is not None


def plain_text(text: str) -> str:
    """Terminal text without escape or control characters; a carriage return
    keeps what the terminal would finally show (the last segment of its line)."""
    text = _ESCAPE.sub("", text.replace("\r\n", "\n"))
    lines = []
    for line in text.split("\n"):
        segments = [part for part in line.split("\r") if part]
        lines.append(segments[-1] if segments else "")
    text = "\n".join(lines).replace("\t", "    ")
    return _CONTROL.sub("", text)


def clamp_lines(value: Any) -> int:
    if value is None:
        return DEFAULT_LINES
    return max(1, min(int(value), MAX_LINES))


def _seconds(value: Any) -> float | None:
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp()
    except (TypeError, ValueError, OverflowError):
        return None


def find_record(records: list[dict[str, Any]], name: Any) -> dict[str, Any] | None:
    if not valid_name(name):
        return None
    for record in records:
        if isinstance(record, dict) and record.get("name") == name:
            return record
    return None


def _history(record: dict[str, Any], events: list[dict[str, Any]], state_of: Callable[[dict[str, Any]], Any],
             clean: Callable[..., Any]) -> list[dict[str, str]]:
    """State changes with their times, oldest first: the start, each change the
    session's own events imply (a repeat of the same state is not a change), the
    `blocked` and `done` signals, and the end."""
    changes: list[tuple[float, str, str]] = []

    def add(state: Any, stamp: Any) -> None:
        seconds = _seconds(stamp)
        cleaned = clean(state, limit=40)
        if seconds is not None and cleaned and isinstance(stamp, str):
            changes.append((seconds, cleaned, clean(stamp, limit=50)))

    add("started", record.get("started_at"))
    for event in events:
        if event.get("event") in ("blocked", "done"):
            add(event["event"], event.get("timestamp"))
            continue
        state = state_of(event)
        if state is not None:
            add(state, event.get("timestamp"))
    if record.get("ended_at"):
        add(record.get("state") or "ended", record.get("ended_at"))
    changes.sort(key=lambda item: item[0])
    result: list[dict[str, str]] = []
    for _, state, stamp in changes:
        if result and result[-1]["state"] == state:
            continue
        result.append({"state": state, "at": stamp})
    return result[-HISTORY_LIMIT:]


def session_data(records: list[dict[str, Any]], name: Any, *, entry: Callable[..., dict[str, Any]],
                 classify: Callable[[dict[str, Any]], dict[str, Any]],
                 latest_signal: Callable[[dict[str, Any]], dict[str, Any] | None],
                 read_events: Callable[[dict[str, Any]], list[dict[str, Any]]],
                 state_of: Callable[[dict[str, Any]], Any],
                 redact: Callable[[str], str], scrub_secrets: Callable[[str], str],
                 decides: Callable[[dict[str, Any], dict[str, Any] | None], bool] | None = None) -> dict[str, Any] | None:
    """The listed fields of one session, its lifecycle history, its latest signal and
    `signal_is_current` (true when that signal decided the status); None when no record has
    that name. `decides` is the status rule's signal test; without one a signal is current."""
    record = find_record(records, name)
    if record is None:
        return None

    def clean(value: Any, *, limit: int = 300):
        if not isinstance(value, str):
            return None
        value = scrub_secrets(redact(value[:limit * 4]))
        return " ".join(_CONTROL.sub(" ", value).split())[:limit] or None

    signal = latest_signal(record)
    classification = classify(record) or {}
    row = entry(record, classification, signal, redact, scrub_secrets)
    role = str(record.get("role") or "")
    if role.startswith("specialist:"):
        row["parent"] = next((r.get("name") for r in records if isinstance(r, dict) and r.get("role") == "lead"
                              and r.get("bead_id") == record.get("bead_id") and r.get("name") != name), None)
        row["parent"] = clean(row["parent"], limit=120)
    try:
        events = read_events(record)
    except Exception:
        events = []
    latest = None
    if isinstance(signal, dict) and signal.get("event") in ("done", "blocked") and _seconds(signal.get("timestamp")) is not None:
        latest = {"event": signal["event"], "timestamp": clean(signal.get("timestamp"), limit=50),
                  "excerpt": clean(signal.get("excerpt"))}
    return {"session": row, "history": _history(record, events, state_of, clean), "latest_signal": latest,
            "signal_is_current": latest is not None and (decides is None or bool(decides(classification, signal)))}


def _read_tail(path: str, limit: int) -> tuple[bytes, bool] | None:
    """The last `limit` bytes of a regular file and whether earlier bytes were
    left out. A missing file, a link, a FIFO or any error reads as nothing."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    except OSError:
        return None
    try:
        with os.fdopen(fd, "rb") as stream:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                return None
            size = os.fstat(fd).st_size
            start = max(0, size - limit)
            stream.seek(start)
            return stream.read(limit), start > 0
    except OSError:
        return None


def read_log(path: str, depth: int, limit: int = READ_BYTES) -> tuple[str, bool]:
    """The end of a session log across its rotated generations (`path`,
    `path.1`, ... `path.<depth>`, newest first) as text and whether older
    output was left out. Never reads more than `limit` bytes."""
    chunks: list[bytes] = []
    remaining = limit
    cut = False
    generations = [path] + [f"{path}.{n}" for n in range(1, max(depth, 0) + 1)]
    for index, candidate in enumerate(generations):
        if remaining <= 0:
            cut = True
            break
        found = _read_tail(candidate, remaining)
        if found is None:
            continue
        data, partial = found
        chunks.append(data)
        remaining -= len(data)
        if partial:
            cut = True
            break
    if not chunks:
        return "", False
    return b"".join(reversed(chunks)).decode("utf-8", errors="replace"), cut


def _after_partial_block(rows: list[str]) -> list[str]:
    """The rows of a tail read that started mid-file, without what a cut may have
    split: the first (partial) line, and everything up to the next blank line, since a
    multi-line secret such as a PEM key body has no blank line and could otherwise start
    with its header cut off and so escape the scrub. A read with no blank line drops the
    leading rows that look like encoded key material instead, so it is not emptied."""
    rows = rows[1:]
    for index, row in enumerate(rows):
        if not row.strip():
            return rows[index + 1:]
    index = 0
    while index < len(rows) and _BASE64_ROW.fullmatch(rows[index].strip()):
        index += 1
    return rows[index:]


def output_data(name: str, text: str, cut: bool, lines: Any, redact: Callable[[str], str],
                scrub_secrets: Callable[[str], str]) -> dict[str, Any]:
    """At most `lines` lines (and 64 KiB) of `text`, from its end, as plain text."""
    count = clamp_lines(lines)
    rows = [row if len(row) <= MAX_LINE else row[:MAX_LINE - 1] + "…"
            for row in plain_text(text[-READ_BYTES * 4:]).split("\n")]
    text = _EMAIL.sub("***EMAIL***", scrub_secrets(redact("\n".join(rows))))
    rows = text.split("\n")
    if rows and rows[-1] == "":
        rows.pop()
    if cut and rows:
        rows = _after_partial_block(rows)
    truncated = cut
    if len(rows) > count:
        rows, truncated = rows[-count:], True
    size = 0
    kept: list[str] = []
    for row in reversed(rows):
        size += len(row.encode("utf-8")) + 1
        if size > MAX_BYTES:
            truncated = True
            break
        kept.append(row)
    kept.reverse()
    return {"name": name, "lines": kept, "truncated": truncated}


LAST_OUTPUT_LIMIT = 120


def last_output_line(text: str, cut: bool, redact: Callable[[str], str],
                     scrub_secrets: Callable[[str], str]) -> str | None:
    """The last line with words in it of the end of a session's output, plain text, redacted and
    scrubbed like `output_data`, cut to a line a card can show; None when there is none."""
    rows = output_data("", text, cut, 40, redact, scrub_secrets)["lines"]
    for row in reversed(rows):
        row = " ".join(row.split())
        if any(ch.isalnum() for ch in row):
            return row if len(row) <= LAST_OUTPUT_LIMIT else row[:LAST_OUTPUT_LIMIT - 1] + "…"
    return None


def output_for(records: list[dict[str, Any]], name: Any, lines: Any, *,
               live_text: Callable[[dict[str, Any]], str | None],
               log_text: Callable[[dict[str, Any]], tuple[str, bool]],
               redact: Callable[[str], str], scrub_secrets: Callable[[str], str]) -> dict[str, Any] | None:
    """The output document for one session: the live pane when there is one,
    otherwise the end of its log. None when no record has that name."""
    record = find_record(records, name)
    if record is None:
        return None
    text, cut = None, False
    try:
        text = live_text(record)
    except Exception:
        text = None
    if not text:
        try:
            text, cut = log_text(record)
        except Exception:
            text, cut = "", False
    return output_data(record["name"], text or "", cut, lines, redact, scrub_secrets)
