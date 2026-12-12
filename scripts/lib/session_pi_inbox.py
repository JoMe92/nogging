"""The `scripts/nogg` side of a supervised Pi session's inbox.

pi-harness-parity design Decisions 7, 14 and 16. The Pi lifecycle extension
(.pi/extensions/nogging-lifecycle.ts) owns the reader. This module writes a
message into the session's owner-only inbox and decides from what the reader
leaves behind: an acknowledgement (`started`, `queued` or `unknown`), a
rejection, or its ledger entry. A message that was never taken is withdrawn
when the bound runs out or the wait is interrupted, and it carries an expiry
the reader enforces should its sender die first. One that was taken without an
acknowledgement is reported as such, and is never written, typed or sent again.

The decisions take an injected clock and an injected view of the inbox, so
they are tested without a filesystem or a session. Message text goes only into
the message file; nothing here returns, prints or raises it.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import secrets
import stat
import time
from pathlib import Path
from typing import Any, Callable, NamedTuple

INBOX_SUFFIX = ".pi-inbox"
MAX_BYTES = 64 * 1024
READY_MARKER = "ready.json"
LEDGER_FILE = "ledger.json"
LEDGER_MAX_BYTES = 256 * 1024
SMALL_FILE_BYTES = 4096
PROTOCOL = 1
LIFECYCLE_PATH = Path(".pi/extensions/nogging-lifecycle.ts")
PROTOCOL_RE = re.compile(r"^export const INBOX_PROTOCOL = (\d+);$", re.M)
ID_RE = re.compile(r"^\d{1,20}-[0-9a-f]{8,64}$")
OUTCOME_FILE_RE = re.compile(r"^(\d{1,20}-[0-9a-f]{8,64})\.(ack|rejected)\.json$")
# The one shape session names take (session_backend.safe_session_name): no
# separator, no dot, so an inbox path never leaves the sessions directory.
SESSION_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,200}$")
# The extension refuses an expiry further ahead than this (INBOX_MAX_HORIZON_MS).
MAX_EXPIRY_SECONDS = 600.0
DELIVERED = ("started", "queued")
# A message outlives its sender's wait by this much before the reader refuses
# it as expired, should the sender die without withdrawing it.
EXPIRY_MARGIN_SECONDS = 5.0
# The reader refreshes the marker's time every second; a marker older than this
# has no reader behind it (for instance a reload that failed to load the extension).
HEARTBEAT_STALE_SECONDS = 15.0
MAX_PID = 2 ** 22   # Linux's highest possible process ID
CONTROL_RE = re.compile(r"[\x00-\x1f\x7f-\x9f]")


class Outcome(NamedTuple):
    """What became of one message: `delivered` (detail: started or queued),
    `unknown`, `rejected` (detail: the reader's reason), `withdrawn` (never
    taken, now removed) or `taken` (taken, no acknowledgement)."""
    status: str
    detail: str | None = None


# --- launch ------------------------------------------------------------------

def inbox_dir(record_path: str | os.PathLike[str], name: str) -> Path:
    """A session's inbox sits beside its record in the canonical session state.
    A name that is not a session name (a separator, `..`) is refused."""
    if not isinstance(name, str) or not SESSION_NAME_RE.fullmatch(name):
        raise RuntimeError("not a valid session name for a Pi inbox; nothing was read, written or removed")
    return Path(record_path).parent / f"{name}{INBOX_SUFFIX}"


def lifecycle_protocol(workdir: str | os.PathLike[str],
                       extension: str | os.PathLike[str] | None = None) -> int | None:
    """The inbox protocol the lifecycle extension a launch in `workdir` loads
    (or the file `extension`, such as its launch-snapshot copy) declares, or
    None for an older payload (which keeps the pane path)."""
    path = Path(extension) if extension is not None else Path(workdir) / LIFECYCLE_PATH
    try:
        with path.open("r", encoding="utf-8", errors="replace") as fh:
            found = PROTOCOL_RE.search(fh.read(1024 * 1024))
    except OSError:
        return None
    return int(found.group(1)) if found and int(found.group(1)) == PROTOCOL else None


def ensure_inbox(path: str | os.PathLike[str]) -> Path:
    """Create the inbox owner-only, or prove an existing one is this user's own
    directory. A link, another owner or a non-directory is refused, never repaired."""
    path = Path(path)
    try:
        os.mkdir(path, 0o700)
    except FileExistsError:
        pass
    # Checked and tightened through a descriptor opened without following a
    # link, so a link swapped in after the check is never chmodded.
    try:
        fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | getattr(os, "O_NOFOLLOW", 0))
    except OSError:
        raise RuntimeError(f"the Pi inbox {path.name} is not a directory") from None
    try:
        st = os.fstat(fd)
        if not stat.S_ISDIR(st.st_mode):
            raise RuntimeError(f"the Pi inbox {path.name} is not a directory")
        if st.st_uid != os.getuid():
            raise RuntimeError(f"the Pi inbox {path.name} belongs to another user")
        if stat.S_IMODE(st.st_mode) & 0o077:
            os.fchmod(fd, 0o700)
    finally:
        os.close(fd)
    return path


# --- reading what the reader left ----------------------------------------------

def read_own_json(path: str | os.PathLike[str], limit: int = SMALL_FILE_BYTES) -> Any:
    """Parse an owner-only regular file, opened without following a link.
    Returns None for anything else: absent, a link, another owner, too large."""
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
    except OSError:
        return None
    try:
        st = os.fstat(fd)
        if (not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid()
                or st.st_mode & 0o022 or st.st_nlink != 1 or st.st_size > limit):
            return None
        data = os.read(fd, limit + 1)
    except OSError:
        return None
    finally:
        os.close(fd)
    if len(data) > limit:
        return None
    try:
        return json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        return None


class InboxFiles:
    """The inbox as the decisions see it; tests pass a fake with these methods."""

    def __init__(self, path: str | os.PathLike[str]):
        self.path = Path(path)

    def _record(self, name: str) -> dict | None:
        found = read_own_json(self.path / name)
        return found if isinstance(found, dict) else None

    def ack(self, msg_id: str) -> str | None:
        """The acknowledged status, counted only when the reader has taken the
        message (it no longer waits) and its ledger records the same status:
        an acknowledgement planted beside a waiting message proves nothing."""
        found = self._record(f"{msg_id}.ack.json")
        status = (found or {}).get("status")
        if status not in (*DELIVERED, "unknown") or found.get("id") != msg_id:
            return None
        if self.pending(msg_id) or self.ledger_state(msg_id) != status:
            return None
        return status

    def rejected(self, msg_id: str) -> str | None:
        found = self._record(f"{msg_id}.rejected.json")
        if not found or found.get("id") != msg_id:
            return None
        reason = found.get("reason")
        # Printed to the operator's terminal: no control characters or escapes.
        reason = CONTROL_RE.sub("", reason)[:200] if isinstance(reason, str) else ""
        return reason or "no reason given"

    def ledger_state(self, msg_id: str) -> str | None:
        found = read_own_json(self.path / LEDGER_FILE, LEDGER_MAX_BYTES)
        entries = found.get("entries") if isinstance(found, dict) else None
        for entry in entries if isinstance(entries, list) else []:
            if isinstance(entry, dict) and entry.get("id") == msg_id:
                return entry.get("state") if isinstance(entry.get("state"), str) else None
        return None

    def pending(self, msg_id: str) -> bool:
        """Whether the message still waits, untaken."""
        return os.path.lexists(self.path / f"{msg_id}.msg.json")

    def withdraw(self, msg_id: str) -> bool:
        """Remove the untaken message. False when the reader claimed it first:
        a rename and an unlink of one name cannot both succeed."""
        try:
            os.unlink(self.path / f"{msg_id}.msg.json")
        except FileNotFoundError:
            return False
        return True

    def consume(self, msg_id: str) -> None:
        for suffix in (".ack.json", ".rejected.json", ".msg.rejected"):
            try:
                os.unlink(self.path / f"{msg_id}{suffix}")
            except (FileNotFoundError, IsADirectoryError, PermissionError):
                pass

    def leftovers(self) -> list[str]:
        """IDs with an acknowledgement or rejection nobody has reported yet."""
        try:
            names = os.listdir(self.path)
        except OSError:
            return []
        return sorted({m.group(1) for m in map(OUTCOME_FILE_RE.match, names) if m})


# --- decisions -------------------------------------------------------------------

def settled(files: Any, msg_id: str, *, ledger: bool = True) -> Outcome | None:
    """The outcome the reader has recorded for `msg_id`, or None while none has.
    The ledger is consulted only with `ledger`: while waiting, an outcome is
    settled by its acknowledgement file alone, so no late file is left over."""
    status = files.ack(msg_id)
    if status in DELIVERED:
        return Outcome("delivered", status)
    if status == "unknown":
        return Outcome("unknown")
    reason = files.rejected(msg_id)
    if reason:
        return Outcome("rejected", reason)
    if not ledger:
        return None
    state = files.ledger_state(msg_id)
    if state in DELIVERED:   # an acknowledgement that could not be written
        return Outcome("delivered", state)
    if state == "unknown":
        return Outcome("unknown")
    return None


def await_outcome(files: Any, msg_id: str, timeout: float, *, clock: Callable[[], float],
                  sleep: Callable[[float], None], interval: float,
                  on_interrupt_withdrawn: Callable[[], None] | None = None) -> Outcome:
    """Wait at most `timeout` for the reader's outcome. Past the bound, withdraw
    an untaken message, or report a taken one without an acknowledgement; never
    write it again. A settled outcome's files are consumed. An interrupted wait
    (Ctrl-C, an error) withdraws the untaken message before it propagates and
    then calls `on_interrupt_withdrawn`, so nothing is delivered behind the sender's back."""
    try:
        deadline = clock() + timeout
        while True:
            found = settled(files, msg_id, ledger=False)
            if found:
                files.consume(msg_id)
                return found
            remaining = deadline - clock()
            if remaining <= 0:
                break
            sleep(max(0.0, min(interval, remaining)))
    except BaseException:
        if files.withdraw(msg_id) and on_interrupt_withdrawn:
            on_interrupt_withdrawn()
        raise
    if files.withdraw(msg_id):
        return Outcome("withdrawn")
    found = settled(files, msg_id)   # it may have landed as the bound ran out
    if found:
        files.consume(msg_id)
        return found
    return Outcome("taken")


def recheck(files: Any, msg_id: str) -> Outcome | None:
    """An earlier attempt's outcome from its acknowledgement or the ledger, the
    message still waiting (None), or `taken` when neither says more."""
    found = settled(files, msg_id)
    if found:
        files.consume(msg_id)
        return found
    return None if files.pending(msg_id) else Outcome("taken")


def earlier_outcomes(files: Any, exclude: str | None = None) -> list[tuple[str, Outcome]]:
    """Outcomes nobody reported yet (a late acknowledgement, `unknown` after a
    restart, a rejection), consumed as they are returned."""
    found = []
    for msg_id in files.leftovers():
        if msg_id == exclude:
            continue
        outcome = settled(files, msg_id)
        if outcome:
            found.append((msg_id, outcome))
        files.consume(msg_id)
    return found


def describe(outcome: Outcome) -> str:
    """The report for an outcome. `delivered` means Pi accepted it, never that
    the work is done."""
    if outcome.status == "delivered" and outcome.detail == "queued":
        return ("delivered (queued): Pi runs it after the current turn, and it may still run "
                "if that turn is aborted")
    if outcome.status == "delivered":
        return "delivered (started)"
    if outcome.status == "unknown":
        return ("delivery unknown: Pi took it but never showed that it queued it or started a run "
                "(it may have refused it, or restarted); it is never resent")
    if outcome.status == "rejected":
        return f"rejected ({outcome.detail}); it was not delivered"
    if outcome.status == "withdrawn":
        return "unverified: Pi never took it, so it was withdrawn"
    return "taken, no acknowledgement; it was not typed or sent again"


# --- the readiness marker ------------------------------------------------------------

def _instant(value: Any) -> dt.datetime | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=dt.timezone.utc)


def process_parent(pid: int) -> int | None:
    """The parent process ID of `pid` from /proc, or None."""
    try:
        return int(Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[1])
    except (OSError, IndexError, ValueError):
        return None


def descends_from(pid: int, ancestor: int, parent_of: Callable[[int], int | None], depth: int = 32) -> bool:
    """Whether `ancestor` is `pid` or one of its ancestors."""
    for _ in range(depth):
        if pid == ancestor:
            return True
        parent = parent_of(pid)
        if not parent or parent == pid:
            return False
        pid = parent
    return False


def locate_in_namespace(pid: int, ns: str, proc: str | os.PathLike[str] = "/proc") -> int | None:
    """The PID this /proc shows for the process that is `pid` inside PID
    namespace `ns`, or None when no such process is visible from here.

    A PID namespace's processes stay visible, under other PIDs, from every
    ancestor namespace: a Pi inside the OpenSpec fence's own namespace is seen
    by the host under its host PID. A process's `NSpid` line lists its PID in
    each namespace from this /proc's down to its own, so the last entry is the
    PID it reports for itself in its marker."""
    root, wanted = Path(proc), str(pid)
    try:
        entries = os.scandir(root)
    except OSError:
        return None
    with entries:
        for entry in entries:
            if not entry.name.isdigit():
                continue
            try:
                if os.readlink(root / entry.name / "ns" / "pid") != ns:
                    continue
                status = (root / entry.name / "status").read_text()
            except (OSError, UnicodeDecodeError):
                continue
            for line in status.splitlines():
                if line.startswith("NSpid:"):
                    ids = line.split()[1:]
                    if ids and ids[-1] == wanted:
                        return int(entry.name)
                    break
    return None


def marker_age(inbox: str | os.PathLike[str], now: Callable[[], float] = time.time) -> float | None:
    """Seconds since the reader last refreshed the marker, or None without one."""
    try:
        return max(0.0, now() - os.lstat(Path(inbox) / READY_MARKER).st_mtime)
    except OSError:
        return None


def judge_marker(marker: Any, record: dict, *, alive: Callable[[int], bool],
                 start_of: Callable[[int], str | None], pid_ns: str | None,
                 parent_of: Callable[[int], int | None] | None = None,
                 age: float | None = None,
                 locate: Callable[[int, str], int | None] | None = None) -> tuple[str, str | None]:
    """("ready", None) when the marker counts, else ("stale", why). It counts only
    for a live process with the recorded start time that is the session's own
    process (it descends from the recorded session process when `parent_of` is
    given), the record's Pi session ID when the record has one, written after
    the session's last launch and refreshed by its reader within the last
    HEARTBEAT_STALE_SECONDS (when `age` is given).

    A marker written in another PID namespace (an OpenSpec-fenced Pi writes its
    fence's) is checked through `locate`, which maps its PID to the one this
    namespace sees, and then exactly as one written here. When `locate` finds
    no such process and the session was launched from this namespace, whose
    descendants it can all see, the process is gone; otherwise it cannot be
    checked from here."""
    if not isinstance(marker, dict) or marker.get("protocol") != PROTOCOL:
        return "stale", "it is not a readiness marker of this protocol"
    pid = marker.get("pid")
    if type(pid) is not int or not 0 < pid <= MAX_PID:
        return "stale", "it names no process"
    if not isinstance(marker.get("start_time"), str) or not marker["start_time"]:
        return "stale", "it carries no process start time"
    if marker.get("pid_ns") and pid_ns and marker["pid_ns"] != pid_ns:
        here = locate(pid, marker["pid_ns"]) if locate else None
        if here is None:
            if locate and record.get("session_pid_ns") == pid_ns:
                return "stale", "its process is gone (nothing in its PID namespace has its process ID)"
            return "stale", "its process is in another PID namespace and cannot be checked from here"
        pid = here
    if not alive(pid):
        return "stale", "its process is gone"
    if start_of(pid) != marker["start_time"]:
        return "stale", "its process start time differs (the process ID was reused)"
    root = record.get("session_pid")
    if parent_of and type(root) is int and 0 < root <= MAX_PID:
        recorded = record.get("session_pid_start")
        if (recorded and start_of(root) != recorded) or not descends_from(pid, root, parent_of):
            return "stale", ("its process is not the session's own Pi (another Pi started in the "
                             "session's terminal, perhaps)")
    expected = record.get("pi_session_id")
    if expected and marker.get("pi_session_id") != expected:
        return "stale", "it names another Pi session"
    written, launched = _instant(marker.get("written_at")), _instant(record.get("started_at"))
    if not written or (launched and written.replace(microsecond=0) < launched):
        return "stale", "it predates the session's last launch"
    if age is not None and age > HEARTBEAT_STALE_SECONDS:
        return "stale", (f"its reader stopped refreshing it {age:.0f}s ago "
                         "(Pi may have failed to load the lifecycle extension)")
    return "ready", None


def read_marker(inbox: str | os.PathLike[str]) -> Any:
    """The marker as written, or None when there is none."""
    path = Path(inbox) / READY_MARKER
    if not os.path.lexists(path):
        return None
    found = read_own_json(path)
    return found if found is not None else {"unreadable": True}


# --- writing a message ------------------------------------------------------------------

def new_message_id(clock: Callable[[], float], token: Callable[[int], str] = secrets.token_hex) -> str:
    return f"{int(clock() * 1000)}-{token(8)}"


def write_message(inbox: str | os.PathLike[str], msg_id: str, text: str, *,
                  wait: float | None = None, now: Callable[[], float] = time.time) -> Path:
    """Write one message owner-only: a fresh temporary file, then a rename, so the
    reader never sees a partial file. Refuses text over the 64 KiB cap. With
    `wait`, the sender's bound, the message expires shortly after it, so a sender
    that dies without withdrawing it never has it delivered late."""
    if not ID_RE.fullmatch(msg_id):
        raise ValueError("invalid message ID")
    message: dict[str, Any] = {"id": msg_id, "text": text, "deliver": "prompt"}
    if wait is not None:
        ahead = min(wait + EXPIRY_MARGIN_SECONDS, MAX_EXPIRY_SECONDS - EXPIRY_MARGIN_SECONDS)
        message["expires_at"] = int((now() + ahead) * 1000)
    body = json.dumps(message, ensure_ascii=False).encode("utf-8")
    if len(body) > MAX_BYTES:
        raise RuntimeError("the message is larger than the Pi inbox's 64 KiB limit; nothing was written or typed")
    inbox = Path(inbox)
    temporary = inbox / f".{msg_id}.tmp"
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)
    try:
        try:
            view = memoryview(body)
            while view:
                view = view[os.write(fd, view):]
            os.fsync(fd)
        finally:
            os.close(fd)
        target = inbox / f"{msg_id}.msg.json"
        os.rename(temporary, target)
    except BaseException:
        temporary.unlink(missing_ok=True)
        raise
    return target
