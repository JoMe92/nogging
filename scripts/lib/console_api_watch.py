"""`nogg api watch`: a snapshot, then session and agent changes (TASK-CON-004).

Design Decision 3. One long-lived, read-only process prints newline-delimited
JSON events: a `snapshot` first, then `session.changed`, `session.removed`,
`agent.changed` and `heartbeat`. Its inputs are

- herdr, through the small read-only client below: it checks the socket the
  records name against the server receipt (never rewriting the receipt),
  subscribes to pane lifecycle and to the agent status of known panes, and
  treats every frame as a signal to re-read, never as data. Any end of the
  stream counts as lost events: reconnect with capped backoff and print a new
  `snapshot`. It never starts a herdr server;
- a stat check every 2 s of the records directory and of each active session's
  events file, re-classifying only the changed sessions;
- a full re-read every 60 s, so a missed signal costs at most a minute.

Every event is built from re-read state through `console_api.sessions_data`
(CON-001's code). Nothing is written. Standard input closing or SIGTERM ends
the process with exit 0. Every reader is injected; nothing here imports
`scripts/nogg`.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import select
import signal
import socket
import stat
import sys
import time
from typing import Any, Callable

from console_api import record_open

STAT_INTERVAL = 2.0
FULL_INTERVAL = 60.0
HEARTBEAT_INTERVAL = 15.0
BACKOFF_BASE = 0.5
BACKOFF_CAP = 30.0
BACKOFF_RESET_AFTER = 60.0
MAX_FRAME = 1024 * 1024
REJECTED_RETRIES = 3
LIFECYCLE = ("pane.created", "pane.closed", "pane.exited")
AGENT_STATUS = "pane.agent_status_changed"


class HerdrUnavailable(Exception):
    """No verified herdr socket to read from (herdr is down for `watch`)."""


class StreamLost(Exception):
    """The event stream ended: lost events, end of file, an error or a restart."""


class SubscriptionRejected(Exception):
    """herdr refused the subscription, typically because one pane vanished."""

    def __init__(self, code: str, message: str):
        super().__init__(f"{code}: {message}")
        self.code, self.message = code, message


def backoff_delay(attempt: int) -> float:
    """Seconds before reconnect attempt `attempt` (1-based): 0.5, 1, 2, ... capped at 30."""
    return min(BACKOFF_CAP, BACKOFF_BASE * (2 ** max(0, attempt - 1)))


def event_name(frame: Any) -> str | None:
    """herdr names lifecycle events `pane_created` and subscription events
    `pane.agent_status_changed`; both map to the dotted subscription name."""
    name = frame.get("event") if isinstance(frame, dict) else None
    if not isinstance(name, str):
        return None
    return "pane." + name[len("pane_"):] if name.startswith("pane_") else name


def frame_pane(frame: dict[str, Any]) -> str | None:
    data = frame.get("data") if isinstance(frame.get("data"), dict) else {}
    pane = data.get("pane_id") or (data.get("pane") if isinstance(data.get("pane"), dict) else {}).get("pane_id")
    return pane if isinstance(pane, str) else None


def subscriptions(panes) -> list[dict[str, str]]:
    return ([{"type": kind} for kind in LIFECYCLE]
            + [{"type": AGENT_STATUS, "pane_id": pane} for pane in sorted(set(panes))])


def check_socket(path: Any, receipt: Any, *, lstat=os.lstat, uid: Callable[[], int] = os.getuid) -> None:
    """The socket checks of Decision 3, read-only: absolute and under 108 bytes,
    not a symlink, a socket, owned by this user, mode 0600, and the same socket
    (device, inode, change time) the server receipt recorded."""
    if not isinstance(path, str) or not os.path.isabs(path) or len(os.fsencode(path)) >= 108:
        raise HerdrUnavailable("herdr socket path must be absolute and shorter than 108 bytes")
    try:
        info = lstat(path)
    except OSError as exc:
        raise HerdrUnavailable("herdr socket is unavailable") from exc
    if stat.S_ISLNK(info.st_mode):
        raise HerdrUnavailable("herdr socket must not be a symlink")
    if not stat.S_ISSOCK(info.st_mode):
        raise HerdrUnavailable("herdr socket path is not a Unix socket")
    if info.st_uid != uid():
        raise HerdrUnavailable("herdr socket must be owned by the invoking user")
    if stat.S_IMODE(info.st_mode) != 0o600:
        raise HerdrUnavailable("herdr socket mode must be 0600")
    identity = {"dev": info.st_dev, "ino": info.st_ino, "ctime_ns": info.st_ctime_ns}
    if not isinstance(receipt, dict) or {k: receipt.get(k) for k in identity} != identity:
        raise HerdrUnavailable("herdr socket identity does not match the server receipt")


class HerdrEventStream:
    """One connection carrying one `events.subscribe` request. It sends nothing
    else, reads newline-delimited frames with a size cap and never starts a
    server: a missing socket is simply `HerdrUnavailable`."""

    def __init__(self, path: str, receipt: Any, *, timeout: float = 5.0, max_frame: int = MAX_FRAME,
                 check: Callable[[str, Any], None] = check_socket):
        self.path, self.receipt, self.timeout, self.max_frame = path, receipt, timeout, max_frame
        self._check = check
        self._sock: socket.socket | None = None
        self._buffer = b""
        self._ready: list[dict[str, Any]] = []

    def open(self, subs: list[dict[str, str]]) -> None:
        self._check(self.path, self.receipt)
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self._sock = sock
        try:
            sock.settimeout(self.timeout)
            sock.connect(self.path)
            request = {"id": "nogg-api-watch", "method": "events.subscribe",
                       "params": {"subscriptions": subs}}
            sock.sendall((json.dumps(request) + "\n").encode())
            deadline = time.monotonic() + self.timeout
            while True:
                parsed = self._parse()
                for index, frame in enumerate(parsed):
                    if frame.get("id") == request["id"]:
                        error = frame.get("error")
                        if isinstance(error, dict):
                            raise SubscriptionRejected(str(error.get("code", "unknown_error")),
                                                       str(error.get("message", "")))
                        result = frame.get("result")
                        if not isinstance(result, dict) or result.get("type") != "subscription_started":
                            raise StreamLost("unexpected events.subscribe reply")
                        self._ready.extend(parsed[index + 1:])
                        return
                    self._ready.append(frame)
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise StreamLost("events.subscribe timed out")
                sock.settimeout(remaining)
                self._receive()
        except OSError as exc:
            self.close()
            raise HerdrUnavailable(f"herdr socket refused the connection: {exc.__class__.__name__}") from exc
        except (StreamLost, SubscriptionRejected):
            self.close()
            raise

    def fileno(self) -> int:
        if self._sock is None:
            raise StreamLost("stream is closed")
        return self._sock.fileno()

    def pending(self) -> bool:
        return bool(self._ready)

    def frames(self) -> list[dict[str, Any]]:
        """Frames already buffered, else one read of what the socket has."""
        if not self._ready:
            if self._sock is None:
                raise StreamLost("stream is closed")
            try:
                self._sock.settimeout(self.timeout)
                self._receive()
            except OSError as exc:
                raise StreamLost(f"herdr event stream failed: {exc.__class__.__name__}") from exc
            self._ready.extend(self._parse())
        ready, self._ready = self._ready, []
        return ready

    def _receive(self) -> None:
        chunk = self._sock.recv(65536)
        if not chunk:
            raise StreamLost("herdr closed the event stream")
        self._buffer += chunk
        if b"\n" not in self._buffer and len(self._buffer) > self.max_frame:
            raise StreamLost("herdr event frame exceeds the size cap")

    def _parse(self) -> list[dict[str, Any]]:
        frames = []
        while b"\n" in self._buffer:
            raw, self._buffer = self._buffer.split(b"\n", 1)
            if len(raw) > self.max_frame:
                raise StreamLost("herdr event frame exceeds the size cap")
            if not raw.strip():
                continue
            try:
                frame = json.loads(raw)
            except ValueError as exc:
                raise StreamLost("herdr sent a malformed frame") from exc
            if not isinstance(frame, dict):
                raise StreamLost("herdr sent a malformed frame")
            frames.append(frame)
        if len(self._buffer) > self.max_frame:
            raise StreamLost("herdr event frame exceeds the size cap")
        return frames

    def close(self) -> None:
        if self._sock is not None:
            try:
                self._sock.close()
            except OSError:
                pass
        self._sock = None


@dataclass
class Sources:
    """What `watch` reads, injected by the CLI adapter (or by a test)."""
    records: Callable[[], list[dict[str, Any]]]
    classify: Callable[[dict[str, Any]], dict[str, Any]]
    latest_signal: Callable[[dict[str, Any]], dict[str, Any] | None]
    unmanaged: Callable[[set], list[dict[str, Any]]]
    fingerprint: Callable[[list[dict[str, Any]]], dict[Any, Any]]
    herdr_target: Callable[[list[dict[str, Any]]], tuple[str, Any] | None]
    known_panes: Callable[[list[dict[str, Any]]], list[str]]
    redact: Callable[[str], str] = lambda value: value
    scrub_secrets: Callable[[str], str] = lambda value: value
    now: Callable[[], datetime] = lambda: datetime.now(timezone.utc)
    last_output: Callable[[dict[str, Any]], str | None] | None = None
    # Told that a rebuild starts, so the wiring can read session liveness once
    # per rebuild instead of once per classified session (TASK-AIN-001).
    rebuild_started: Callable[[], None] = lambda: None


def stat_fingerprint(records_dir: Path, events_path: Callable[[str], Path],
                     records: list[dict[str, Any]], *, stat_fn=os.stat) -> dict[Any, Any]:
    """Size and mtime of every record file and of each active session's events file."""
    result: dict[Any, Any] = {}
    try:
        paths = sorted(Path(records_dir).glob("*.json"))
    except OSError:
        paths = []
    for path in paths:
        try:
            info = stat_fn(path)
            result[("record", path.name)] = (info.st_size, info.st_mtime_ns)
        except OSError:
            continue
    for rec in records:
        name = rec.get("name") if isinstance(rec, dict) else None
        if not isinstance(name, str) or not record_open(rec):
            continue
        try:
            info = stat_fn(events_path(name))
            result[("events", name)] = (info.st_size, info.st_mtime_ns)
        except (OSError, ValueError, RuntimeError):
            result[("events", name)] = None
    return result


def record_panes(records: list[dict[str, Any]], herdr_session: str | None = None) -> dict[str, set[str]]:
    """pane id -> names of the active herdr sessions that own it."""
    panes: dict[str, set[str]] = {}
    for rec in records:
        ref = rec.get("backend_ref") if isinstance(rec, dict) else None
        if (rec.get("backend") != "herdr" or not record_open(rec)
                or not isinstance(ref, dict) or not isinstance(ref.get("pane_id"), str)):
            continue
        if herdr_session and ref.get("herdr_session", herdr_session) != herdr_session:
            continue
        panes.setdefault(ref["pane_id"], set()).add(rec["name"])
    return panes


def _stamp(now: datetime) -> str:
    return now.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _flatten(data: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {entry["name"]: entry for group in data.get("groups", {}).values()
            for entry in group if isinstance(entry, dict) and entry.get("name")}


def _canonical(value: Any) -> str:
    return json.dumps(value, sort_keys=True)


class Watcher:
    """The event logic, driven by `run`'s loop with an injected monotonic clock."""

    def __init__(self, api, sources: Sources, emit: Callable[[dict[str, Any]], None], *,
                 clock: Callable[[], float] = time.monotonic,
                 stream_factory: Callable[[str, Any], Any] = HerdrEventStream):
        self.api, self.sources, self.emit, self.clock = api, sources, emit, clock
        self.stream_factory = stream_factory
        self.stream = None
        self.records: list[dict[str, Any]] = []
        self.fingerprint: dict[Any, Any] = {}
        self._classified: dict[str, dict[str, Any]] = {}
        self._signals: dict[str, dict[str, Any] | None] = {}
        self._record_text: dict[str, str] = {}
        self.entries: dict[str, dict[str, Any]] = {}
        self.unmanaged: list[dict[str, Any]] = []
        self.herdr_down = True
        self.attempts = 0
        self.connected_at: float | None = None
        self.next_stat = self.next_full = self.next_heartbeat = 0.0
        self.next_reconnect: float | None = None

    # -- reading ---------------------------------------------------------
    def _read_records(self) -> set[str]:
        """Re-read the records; return the names whose record changed."""
        records = [rec for rec in self.sources.records() if isinstance(rec, dict) and rec.get("name")]
        text = {rec["name"]: _canonical(rec) for rec in records}
        changed = {name for name, value in text.items() if self._record_text.get(name) != value}
        changed |= set(self._record_text) - set(text)
        self.records, self._record_text = records, text
        return changed

    def _build(self, dirty: set[str] | None) -> dict[str, Any]:
        """Sessions data from re-read state; only `dirty` sessions (all when
        None) are classified again, the rest reuse the last classification."""
        self.sources.rebuild_started()
        def classify(rec):
            name = rec["name"]
            if dirty is None or name in dirty or name not in self._classified:
                self._classified[name] = self.sources.classify(rec)
            return self._classified[name]

        def latest_signal(rec):
            name = rec["name"]
            if dirty is None or name in dirty or name not in self._signals:
                self._signals[name] = self.sources.latest_signal(rec)
            return self._signals[name]

        names = {rec["name"] for rec in self.records}
        for cache in (self._classified, self._signals):
            for gone in set(cache) - names:
                del cache[gone]
        return self.api.sessions_data(self.records, classify, latest_signal, self.sources.unmanaged,
                                      self.sources.redact, self.sources.scrub_secrets, self.sources.now,
                                      last_output=self.sources.last_output)

    def _remember(self, data: dict[str, Any]) -> None:
        self.entries = _flatten(data)
        self.unmanaged = list(data.get("unmanaged", []))

    # -- output ----------------------------------------------------------
    def emit_snapshot(self, data: dict[str, Any] | None = None) -> None:
        if data is None:
            self._read_records()
            data = self._build(None)
        self._remember(data)
        self.emit({"api_version": self.api.API_VERSION, "type": "snapshot",
                   "generated_at": _stamp(self.sources.now()),
                   "data": dict(data, herdr_down=self.herdr_down)})

    def emit_changes(self, data: dict[str, Any]) -> None:
        """Print what differs from the last state. An unmanaged agent carries no
        identity, so an agent that vanished or changed in place is sent as a
        fresh snapshot; a new one is an `agent.changed`."""
        new_agents = Counter(_canonical(agent) for agent in data.get("unmanaged", []))
        old_agents = Counter(_canonical(agent) for agent in self.unmanaged)
        if old_agents - new_agents:
            self.emit_snapshot(data)
            return
        entries = _flatten(data)
        version = self.api.API_VERSION
        for name, entry in entries.items():
            if self.entries.get(name) != entry:
                self.emit({"api_version": version, "type": "session.changed", "session": entry})
        for name in sorted(set(self.entries) - set(entries)):
            self.emit({"api_version": version, "type": "session.removed", "name": name})
        for agent in data.get("unmanaged", []):
            if (new_agents - old_agents)[_canonical(agent)] > 0:
                self.emit({"api_version": version, "type": "agent.changed", "agent": agent})
        self._remember(data)

    def heartbeat(self) -> None:
        self.emit({"api_version": self.api.API_VERSION, "type": "heartbeat",
                   "generated_at": _stamp(self.sources.now())})

    # -- herdr -----------------------------------------------------------
    def _herdr_names(self, pane: str | None) -> set[str] | None:
        """Sessions on `pane`; None (all of them) for an unknown pane."""
        owners = record_panes(self.records)
        if pane is None:
            return None
        return owners.get(pane, set())

    def _connect(self):
        target = self.sources.herdr_target(self.records)
        if not target:
            raise HerdrUnavailable("no verified herdr server")
        path, receipt = target
        panes = set(self.sources.known_panes(self.records))
        for _ in range(REJECTED_RETRIES):
            stream = self.stream_factory(path, receipt)
            try:
                stream.open(subscriptions(panes))
                return stream
            except SubscriptionRejected as exc:
                # One unknown pane rejects the whole subscription: drop the
                # panes that vanished (or that the refusal names) and retry.
                named = {pane for pane in panes
                         if re.search(r"(?<![\w:])" + re.escape(pane) + r"(?![\w:])", exc.message)}
                fresh = (set(self.sources.known_panes(self.records)) & panes) - named
                if not panes:
                    break
                panes = fresh if fresh != panes else set()
        raise StreamLost("herdr rejected the event subscription")

    def try_connect(self, now: float) -> None:
        """One reconnect attempt. Success means a fresh snapshot; a failure is
        reported once as a herdr-down snapshot and retried with backoff."""
        try:
            self.stream = self._connect()
        except (HerdrUnavailable, StreamLost, SubscriptionRejected, OSError):
            self.stream = None
            self.attempts += 1
            self.next_reconnect = now + backoff_delay(self.attempts)
            if not self.herdr_down:
                self.herdr_down = True
                self.emit_snapshot()
            return
        self.herdr_down = False
        self.connected_at = now
        self.next_reconnect = None
        self.emit_snapshot()
        self.next_full = now + FULL_INTERVAL

    def lost(self, now: float) -> None:
        """Any end of the stream: schedule a reconnect with capped backoff. The
        backoff only starts again from its base after a connection that lived a
        minute, so a server that accepts and drops at once is not hammered."""
        if self.stream is not None:
            self.stream.close()
        self.stream = None
        if self.connected_at is not None and now - self.connected_at >= BACKOFF_RESET_AFTER:
            self.attempts = 0
        self.connected_at = None
        self.attempts += 1
        self.next_reconnect = now + backoff_delay(self.attempts)

    def on_herdr_readable(self, now: float) -> None:
        try:
            frames = self.stream.frames()
        except StreamLost:
            self.lost(now)
            return
        dirty: set[str] | None = set()
        resubscribe = False
        for frame in frames:
            name = event_name(frame)
            if name is None:
                # A lost-events notice, an error or anything unknown.
                self.lost(now)
                return
            if name == "pane.created":
                resubscribe = True
            elif name in ("pane.closed", "pane.exited", AGENT_STATUS):
                owners = self._herdr_names(frame_pane(frame))
                dirty = None if owners is None or dirty is None else dirty | owners
        if resubscribe:
            # A new pane needs a status subscription: resubscribe, then re-read
            # everything that may have changed while no stream was open.
            self.stream.close()
            self._read_records()
            try:
                self.stream = self._connect()
            except (HerdrUnavailable, StreamLost, SubscriptionRejected, OSError):
                self.stream = None
                self.lost(now)
                return
            self.fingerprint = self.sources.fingerprint(self.records)
            self.emit_changes(self._build(None))
            return
        self.emit_changes(self._build(dirty))

    # -- timers ----------------------------------------------------------
    def start(self) -> None:
        now = self.clock()
        self._read_records()
        self.fingerprint = self.sources.fingerprint(self.records)
        try:
            self.stream = self._connect()
            self.herdr_down = False
            self.connected_at = now
        except (HerdrUnavailable, StreamLost, SubscriptionRejected, OSError):
            self.stream = None
            self.attempts = 1
            self.next_reconnect = now + backoff_delay(1)
        self.emit_snapshot(self._build(None))
        self.next_stat = now + STAT_INTERVAL
        self.next_full = now + FULL_INTERVAL
        self.next_heartbeat = now + HEARTBEAT_INTERVAL

    def stat_check(self) -> None:
        fingerprint = self.sources.fingerprint(self.records)
        if fingerprint == self.fingerprint:
            return
        changed_events = {key[1] for key in set(fingerprint) | set(self.fingerprint)
                          if key[0] == "events" and fingerprint.get(key) != self.fingerprint.get(key)}
        dirty = self._read_records() | changed_events
        # A new record or events file may only now be visible: take its stat too.
        self.fingerprint = self.sources.fingerprint(self.records)
        self.emit_changes(self._build(dirty))

    def full(self) -> None:
        self._read_records()
        self.fingerprint = self.sources.fingerprint(self.records)
        self.emit_changes(self._build(None))

    def tick(self, now: float) -> None:
        if self.next_reconnect is not None and now >= self.next_reconnect and self.stream is None:
            self.try_connect(now)
        if now >= self.next_stat:
            self.stat_check()
            self.next_stat = now + STAT_INTERVAL
        if now >= self.next_full:
            self.full()
            self.next_full = now + FULL_INTERVAL
        if now >= self.next_heartbeat:
            self.heartbeat()
            self.next_heartbeat = now + HEARTBEAT_INTERVAL

    def next_deadline(self) -> float:
        deadlines = [self.next_stat, self.next_full, self.next_heartbeat]
        if self.next_reconnect is not None and self.stream is None:
            deadlines.append(self.next_reconnect)
        return min(deadlines)


class _Terminate(Exception):
    pass


def _terminate(_signum, _frame):
    raise _Terminate()


def run(api, sources: Sources, *, stdin_fd: int = 0, write: Callable[[str], None] | None = None,
        clock: Callable[[], float] = time.monotonic,
        stream_factory: Callable[[str, Any], Any] = HerdrEventStream) -> int:
    """Stream until standard input closes or SIGTERM; both exit 0. A reader that
    goes away (a broken pipe) ends it the same way."""
    def emit(event):
        line = json.dumps(event, ensure_ascii=False) + "\n"
        if write is not None:
            write(line)
        else:
            sys.stdout.write(line)
            sys.stdout.flush()

    previous = signal.signal(signal.SIGTERM, _terminate)
    watcher = Watcher(api, sources, emit, clock=clock, stream_factory=stream_factory)
    try:
        watcher.start()
        while True:
            if watcher.stream is not None and watcher.stream.pending():
                watcher.on_herdr_readable(clock())
            readable = [stdin_fd] + ([watcher.stream] if watcher.stream is not None else [])
            timeout = max(0.0, watcher.next_deadline() - clock())
            try:
                ready, _, _ = select.select(readable, [], [], timeout)
            except (OSError, ValueError):
                return 0  # standard input is not open at all
            if stdin_fd in ready:
                try:
                    if not os.read(stdin_fd, 4096):
                        return 0
                except OSError:
                    return 0
            if watcher.stream is not None and watcher.stream in ready:
                watcher.on_herdr_readable(clock())
            watcher.tick(clock())
    except (_Terminate, BrokenPipeError, KeyboardInterrupt):
        return 0
    finally:
        if watcher.stream is not None:
            watcher.stream.close()
        signal.signal(signal.SIGTERM, previous)
