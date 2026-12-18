"""The herdr event stream transport of `nogg api watch` (architecture-improvements-30).

Security-sensitive: the read-only socket checks against the server receipt
(Decision 3 of console-api), the one `events.subscribe` request, and the
size-capped newline framing that refuses malformed or oversized frames. The
watcher's orchestration, subscription policy, reconnects and timers stay in
`console_api_watch`, which re-exports every name here.
"""
from __future__ import annotations

import json
import os
import socket
import stat
import time
from typing import Any, Callable

MAX_FRAME = 1024 * 1024


class HerdrUnavailable(Exception):
    """No verified herdr socket to read from (herdr is down for `watch`)."""


class StreamLost(Exception):
    """The event stream ended: lost events, end of file, an error or a restart."""


class SubscriptionRejected(Exception):
    """herdr refused the subscription, typically because one pane vanished."""

    def __init__(self, code: str, message: str):
        super().__init__(f"{code}: {message}")
        self.code, self.message = code, message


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
