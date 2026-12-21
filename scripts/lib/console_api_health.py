"""`nogg api health`: the system's health at a glance (console-observability Decision 4).

Like the other `console_api_*` modules this one imports nothing from scripts/nogg: the CLI hands in
every reader, so the data contract stays testable and nothing here can write, fetch or probe. The
few readers that only open local files (`read_slots`, `read_nightly`, `read_pause`,
`loop_entries`, `read_memory`) are here too, so a test can run them on fixtures; each goes through
the module `nogg` itself uses for that state.

Sections, each `{"state": "ok", "level": <level>, ...}` or `{"state": "unavailable", "error":
"source_error"}`. A failing source makes only its own section unavailable (Decision 2):

- `host`: the 1-, 5- and 15-minute load, the cores and the share of memory in use. `watch` when
  the 1-minute load is above the core count.
- `tests`: the heavy test slots held, each with its stage and since when, the queue length and the
  last nightly run. `watch` when more than 2 runs wait or the last nightly run failed.
- `loops`: active, paused and suspended loops, the next due run and the latest failed one, through
  the reader of `nogg loop list --json`. `watch` while a loop's last run failed.
- `pause`: the global pause through the reader of `nogg pause --status --json`: held or not, until
  when, the loops it keeps. `watch` when the pause file cannot be used (it then pauses nothing).
- `sessions`: sessions per group and state (`running`, `idle`, `ended`), counted by the one state
  of `nogg api sessions` (console-flow-and-graph Decision 2), so the counts equal the Agents
  page's for the same read.
- `sync`: local `develop` ahead of and behind `origin/develop`, and when `FETCH_HEAD` was last
  written. `watch` when it is both ahead and behind.

The levels are `ok` and `watch`; the Console shows an unavailable section as `unknown`. Every
string from a file is cleaned; no owner, person, e-mail address or credential is returned.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
from typing import Any, Callable

from spec_ids import COMMIT_ABBREV as HEAD

SECTIONS = ("host", "tests", "loops", "pause", "sessions", "sync")
LEVELS = ("ok", "watch", "act")
SESSION_GROUPS = ("orchestrator", "planning", "execution", "loop")
SESSION_STATES = ("running", "idle", "ended")
QUEUE_WATCH = 2                     # a longer slot queue is `watch`
SOURCE_ERROR = "source_error"
NAME_LIMIT = 80
LISTED_LOOPS = 20
# The outcomes of a loop's last run that are a failure (loop_runner `_failure` and its suspension).
FAILED_OUTCOMES = frozenset({"failed", "stopped-stale", "suspended"})
ACTIVE_LOOP_STATES = frozenset({"enabled", "kept"})
STAGE = re.compile(r"^[a-z0-9-]{1,32}$")
NIGHTLY_MAX_BYTES = 64 * 1024


@dataclass
class HealthSources:
    """The readers of one read. A reader that cannot answer raises; none of them writes.

    `load()` is `os.getloadavg()`, `cores()` the core count, `memory()` `{"total", "available"}` in
    kB; `slots()` is `read_slots`' answer, `nightly()` a valid nightly record or None; `loops()`
    the entries of `nogg loop list --json`, `pause()` the view of `nogg pause --status --json`;
    `sessions()` the `data` of `nogg api sessions`; `sync()` `{"ahead", "behind"}` of local refs
    and `fetched()` the epoch seconds `FETCH_HEAD` was written, or None; `clean(text, limit)`
    cleans one string from a file."""
    load: Callable[[], Any]
    cores: Callable[[], Any]
    memory: Callable[[], dict]
    slots: Callable[[], dict]
    nightly: Callable[[], dict | None]
    loops: Callable[[], list]
    pause: Callable[[], dict]
    sessions: Callable[[], dict]
    sync: Callable[[], dict]
    fetched: Callable[[], float | None]
    clean: Callable[[str, int], str | None]
    now: Callable[[], datetime] = field(default_factory=lambda: (lambda: datetime.now(timezone.utc)))


def _unavailable(error: str = SOURCE_ERROR) -> dict[str, str]:
    return {"state": "unavailable", "error": error}


def _count(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def _iso(moment: datetime | None) -> str | None:
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z") if moment else None


def _epoch_iso(seconds: Any) -> str | None:
    if not isinstance(seconds, (int, float)) or isinstance(seconds, bool) or seconds <= 0:
        return None
    return _iso(datetime.fromtimestamp(seconds, timezone.utc))


def _parse(value: Any) -> datetime | None:
    if not isinstance(value, str) or len(value) > 64:
        return None
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


# --- the sections ------------------------------------------------------------------------------

def host_section(load: Any, cores: Any, memory: dict | None) -> dict[str, Any]:
    """The load, the cores and the memory in use. A busy host (load above the cores) is `watch`."""
    figures = [round(float(x), 2) for x in load] if isinstance(load, (list, tuple)) and len(load) == 3 else None
    if figures is None or any(x < 0 for x in figures):
        raise ValueError("the load is not three numbers")
    cores = _count(cores)
    used = None
    if isinstance(memory, dict):
        total, available = _count(memory.get("total")), _count(memory.get("available"))
        if total and available is not None and available <= total:
            used = round(100.0 * (total - available) / total, 1)
    busy = cores is not None and cores > 0 and figures[0] > cores
    return {"state": "ok", "level": "watch" if busy else "ok", "load": figures, "cores": cores,
            "memory_used_percent": used}


def tests_section(slots: dict, nightly: dict | None, now: datetime) -> dict[str, Any]:
    """The heavy slots held (stage and since when), the queue and the last nightly run. A queue of
    more than 2 or a failed nightly run is `watch`."""
    count, waiting = _count(slots.get("count")), _count(slots.get("waiting"))
    held_rows = slots.get("held")
    if count is None or waiting is None or not isinstance(held_rows, list):
        raise ValueError("the slot state is not counts")
    held = []
    for row in held_rows:
        if not isinstance(row, dict):
            continue
        stage = row.get("stage") if isinstance(row.get("stage"), str) and STAGE.fullmatch(row["stage"]) else "unknown"
        since = _epoch_iso(row.get("since"))
        age = max(0, int((now - _parse(since)).total_seconds())) if since else None
        held.append({"stage": stage, "since": since, "age_seconds": age})
    night = None
    if isinstance(nightly, dict) and nightly.get("status") in ("passed", "failed"):
        head = nightly.get("head")
        night = {"status": nightly["status"], "at": _iso(_parse(nightly.get("at"))),
                 "head": head[:12] if isinstance(head, str) and HEAD.fullmatch(head) else None}
    watch = waiting > QUEUE_WATCH or (night is not None and night["status"] == "failed")
    return {"state": "ok", "level": "watch" if watch else "ok", "slots": count, "held": held, "queue": waiting,
            "nightly": night}


def loops_section(entries: list, clean: Callable[[str, int], str | None]) -> dict[str, Any]:
    """Active, paused and suspended loops, the next due run of an active one and the latest failed
    run. Any loop whose last run failed makes it `watch`."""
    if not isinstance(entries, list):
        raise ValueError("the loop list is not a list")
    counts = {"active": 0, "paused": 0, "suspended": 0, "inactive": 0}
    upcoming, failing = [], []
    for entry in entries:
        if not isinstance(entry, dict) or not isinstance(entry.get("name"), str):
            continue
        name = clean(entry["name"], NAME_LIMIT)
        state = entry.get("state") if isinstance(entry.get("state"), str) else ""
        if state in ACTIVE_LOOP_STATES:
            counts["active"] += 1
            due = _parse(entry.get("next_at"))
            if due is not None:
                upcoming.append((due, name))
        elif state == "suspended":
            counts["suspended"] += 1
        elif state.startswith("paused"):
            counts["paused"] += 1
        else:
            counts["inactive"] += 1
        outcome = entry.get("last_outcome")
        if outcome in FAILED_OUTCOMES or state == "suspended":
            failing.append((_parse(entry.get("last_run_at")), name, outcome if outcome in FAILED_OUTCOMES else "suspended"))
    upcoming.sort(key=lambda pair: pair[0])
    stamp = lambda row: row[0].timestamp() if row[0] else float("-inf")
    failing.sort(key=stamp, reverse=True)
    latest = failing[0] if failing else None
    return {"state": "ok", "level": "watch" if failing else "ok", "total": sum(counts.values()), **counts,
            "next": {"loop": upcoming[0][1], "at": _iso(upcoming[0][0])} if upcoming else None,
            "failing": [row[1] for row in failing][:LISTED_LOOPS],
            "last_failed": {"loop": latest[1], "outcome": latest[2], "at": _iso(latest[0])} if latest else None}


def pause_section(view: dict, clean: Callable[[str, int], str | None]) -> dict[str, Any]:
    """The global pause as `nogg pause --status --json` shows it, without who set it. A pause file
    that cannot be used pauses nothing, which is `watch`."""
    if not isinstance(view, dict) or not isinstance(view.get("paused"), bool):
        raise ValueError("the pause status is not a pause status")
    problem = clean(view["problem"], 200) if isinstance(view.get("problem"), str) else None
    if not view["paused"]:
        return {"state": "ok", "level": "watch" if problem else "ok", "paused": False, "until": None,
                "keep_loops": [], "problem": problem}
    keep = view.get("keep_loops") if isinstance(view.get("keep_loops"), list) else []
    return {"state": "ok", "level": "ok", "paused": True, "until": _iso(_parse(view.get("until"))),
            "keep_loops": [name for name in (clean(x, NAME_LIMIT) for x in keep[:LISTED_LOOPS] if isinstance(x, str)) if name],
            "problem": problem}


def sessions_section(data: dict) -> dict[str, Any]:
    """Sessions per group and state, counted by each entry's one `state` exactly as the Agents page
    counts its badge: every listed session of the group, specialists included."""
    groups = data.get("groups") if isinstance(data, dict) else None
    if not isinstance(groups, dict):
        raise ValueError("the session list has no groups")
    counts = {}
    for group in SESSION_GROUPS:
        row = dict.fromkeys(SESSION_STATES, 0)
        for entry in groups.get(group) or []:
            state = entry.get("state") if isinstance(entry, dict) else None
            if state not in row:
                raise ValueError("a session has no state")
            row[state] += 1
        counts[group] = row
    totals = {state: sum(row[state] for row in counts.values()) for state in SESSION_STATES}
    return {"state": "ok", "level": "ok", "groups": counts, **totals}


def sync_section(counts: dict, fetched: float | None) -> dict[str, Any]:
    """Local `develop` against `origin/develop` and the time of the last fetch; diverged is `watch`."""
    ahead, behind = _count(counts.get("ahead")), _count(counts.get("behind"))
    if ahead is None or behind is None:
        raise ValueError("develop's counts are not counts")
    return {"state": "ok", "level": "watch" if ahead and behind else "ok", "ahead": ahead, "behind": behind,
            "fetched_at": _epoch_iso(fetched)}


# --- the verb ----------------------------------------------------------------------------------

def health_data(src: HealthSources) -> dict[str, Any]:
    """The `data` of `nogg api health`."""
    now = src.now().astimezone(timezone.utc)

    def memory():
        try:
            return src.memory()
        except Exception:
            return None   # the share is left out; the load still answers

    readers = {
        "host": lambda: host_section(src.load(), src.cores(), memory()),
        "tests": lambda: tests_section(src.slots(), src.nightly(), now),
        "loops": lambda: loops_section(src.loops(), src.clean),
        "pause": lambda: pause_section(src.pause(), src.clean),
        "sessions": lambda: sessions_section(src.sessions()),
        "sync": lambda: sync_section(src.sync(), src.fetched()),
    }
    sections: dict[str, Any] = {}
    for name in SECTIONS:
        try:
            sections[name] = readers[name]()
        except Exception:
            sections[name] = _unavailable()
    return {"sections": sections}


# --- the local readers -------------------------------------------------------------------------

def read_slots(slots: Any, root: str, count: int) -> dict[str, Any]:
    """The heavy-slot state through `nogg test`'s own reader (`testing_slots`): the holders with
    their stage and since when, and the waiters. Only reads; a slot directory `nogg test` would
    refuse raises."""
    if not slots.readable(root):
        return {"count": count, "held": [], "waiting": 0}
    return {"count": count, "held": slots.held_slots(root, count), "waiting": slots.waiting(root)}


def read_nightly(state_dir: Path) -> dict | None:
    """The last nightly record as `nogg test nightly` left it, through its own check, or None."""
    import testing_nightly
    path = Path(state_dir) / testing_nightly.RECORD_FILE
    try:
        with path.open("rb") as stream:
            raw = stream.read(NIGHTLY_MAX_BYTES + 1)
    except FileNotFoundError:
        return None
    if len(raw) > NIGHTLY_MAX_BYTES:
        raise ValueError("the nightly record is too large")
    return testing_nightly.valid_record(json.loads(raw))


def read_pause(path: Path, now: datetime) -> tuple[dict, dict | None]:
    """`(view, active)`: the view `nogg pause --status --json` prints and the pause in force (or
    None), which `loop_entries` needs to say which loops it holds."""
    import session_pause
    state, problem = session_pause.read(path, now)
    return session_pause.status(state, now, problem), state if session_pause.is_active(state, now) else None


def loop_entries(main_checkout: Path, definitions: Path, pause: dict | None) -> list:
    """The entries of `nogg loop list --json`, read the way it reads them; no definitions file is
    no loop. A definitions path outside the main checkout is not read."""
    import loop_cli
    import loop_config
    main_checkout, definitions = Path(main_checkout), Path(definitions)
    if not definitions.resolve().is_relative_to(main_checkout.resolve()):
        raise ValueError("the loop definitions lie outside the main checkout")
    config = loop_config.load(definitions)
    return loop_cli.list_entries(main_checkout, definitions, config, pause) if config else []


def read_memory(path: str = "/proc/meminfo") -> dict[str, int]:
    """`{"total", "available"}` in kB from `/proc/meminfo`; raises where there is none."""
    found = {}
    with open(path, encoding="ascii", errors="replace") as stream:
        for line in stream.read(64 * 1024).splitlines():
            key, _, rest = line.partition(":")
            if key in ("MemTotal", "MemAvailable"):
                found["total" if key == "MemTotal" else "available"] = int(rest.split()[0])
    if "total" not in found or "available" not in found:
        raise ValueError("no memory figures")
    return found
