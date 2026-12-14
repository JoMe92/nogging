"""Cleanup and diagnostics for the retired standalone dashboard.

This module deliberately contains only the durable unit paths, audit append,
unit-state lookup and read-only control-socket probe needed to end an exposure.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import shutil
import socket
import stat
import subprocess
from dataclasses import dataclass
from pathlib import Path

EX_CONFIG = 78
JOURNAL_TAG = "nogg-dashboard"
SOCKET_TIMEOUT = 0.25


class Refused(RuntimeError):
    def __init__(self, message, code=1):
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class Paths:
    state: Path
    unit_dir: Path
    slug: str

    @property
    def consent(self):
        return self.state / "consent.json"

    @property
    def secret(self):
        return self.state / "secret"

    @property
    def audit(self):
        return self.state / "audit.jsonl"

    @property
    def control(self):
        return self.state / "control.sock"

    @property
    def unit_name(self):
        return f"nogg-dashboard-{self.slug}.service"

    @property
    def unit_path(self):
        return self.unit_dir / self.unit_name


@dataclass
class Host:
    run: object = subprocess.run
    which: object = shutil.which

    def systemctl(self, *args):
        try:
            return self.run(["systemctl", "--user", *args], text=True,
                            capture_output=True, timeout=60, check=False)
        except (OSError, subprocess.SubprocessError) as exc:
            return subprocess.CompletedProcess(args, 127, "", str(exc))

    def has_systemctl(self):
        return self.which("systemctl") is not None


def unit_state(paths, host):
    if not host.has_systemctl():
        return "unknown", "unknown"
    result = []
    for action in ("is-enabled", "is-active"):
        reply = host.systemctl(action, paths.unit_name)
        text = (reply.stdout or "").strip()
        result.append(text.splitlines()[-1] if text else "unknown")
    return tuple(result)


def server_answers(path, *, timeout=SOCKET_TIMEOUT, connect=socket.socket):
    """Probe without unlinking or otherwise changing the control socket."""
    try:
        info = os.lstat(path)
    except OSError:
        return False
    if not stat.S_ISSOCK(info.st_mode):
        return False
    sock = connect(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        sock.settimeout(timeout)
        sock.connect(str(path))
        sock.sendall(b'{"op":"status"}\n')
        reply = b""
        while b"\n" not in reply and len(reply) < 1024:
            part = sock.recv(1024 - len(reply))
            if not part:
                break
            reply += part
        try:
            value = json.loads(reply.split(b"\n", 1)[0].decode("utf-8"))
        except (ValueError, UnicodeError):
            return False
        return isinstance(value, dict) and value.get("ok") is True
    except OSError:
        return False
    finally:
        sock.close()


def stale_control_socket(path, *, timeout=SOCKET_TIMEOUT, connect=socket.socket):
    """Only a refused connection proves that a socket path is stale."""
    try:
        info = os.lstat(path)
    except OSError:
        return False
    if not stat.S_ISSOCK(info.st_mode):
        return False
    sock = connect(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        sock.settimeout(timeout)
        sock.connect(str(path))
        return False
    except (ConnectionRefusedError, FileNotFoundError):
        return True
    except OSError:
        return False
    finally:
        sock.close()


def audit_append(path, event, fields=None, *, clock=None):
    fields = fields or {}
    if event != "revoked" or set(fields) != {"caller"}:
        raise ValueError("retirement audit accepts only revoked with caller")
    now = clock() if clock else dt.datetime.now(dt.timezone.utc)
    at = now.astimezone(dt.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    line = json.dumps({"at": at, "event": event, **fields}, separators=(",", ":"))
    path = Path(path)
    path.parent.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.mkdir(path.parent, 0o700)
    except FileExistsError:
        pass
    directory = os.lstat(path.parent)
    if not stat.S_ISDIR(directory.st_mode) or stat.S_IMODE(directory.st_mode) & 0o077:
        raise OSError(f"{path.parent} must be a directory with mode 0700")
    fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid():
            raise OSError(f"{path} is not a regular file of the operator")
        if stat.S_IMODE(info.st_mode) & 0o077:
            os.fchmod(fd, 0o600)
        data = (line + "\n").encode()
        if os.write(fd, data) != len(data):
            raise OSError(f"{path} took a partial line")
    finally:
        os.close(fd)
    return line


def _caller_label(caller):
    session = caller.get("session") if isinstance(caller, dict) else None
    if session is not None:
        if caller.get("session_error"):
            raise Refused(f"refusing `nogg dashboard service disable`: {caller['session_error']}")
        if session.get("role") == "orchestrator":
            return f"orchestrator:{session.get('name')}"
        raise Refused("refusing `nogg dashboard service disable` inside a supervised session: only the operator at a terminal or the Orchestration Agent ends the dashboard exposure")
    if caller.get("session_error") or caller.get("refusal"):
        reason = caller.get("session_error") or caller.get("refusal")
        raise Refused(f"refusing `nogg dashboard service disable` outside an operator terminal: {reason}")
    return "operator"


def disable(paths, host, caller, *, out, stale_probe=stale_control_socket, audit=audit_append):
    """Stop and remove the old unit and revoke every durable browser credential."""
    label = _caller_label(caller)
    enabled, active = unit_state(paths, host)
    unit_loaded = (os.path.lexists(paths.unit_path) or enabled in ("enabled", "enabled-runtime")
                   or active == "active")
    cleanup_paths = (paths.consent, paths.secret)
    stale_socket = False
    if os.path.lexists(paths.control):
        stale_socket = stale_probe(paths.control)
    changed = unit_loaded or any(os.path.lexists(path) for path in cleanup_paths) or stale_socket
    if not changed:
        print("the dashboard exposure is already disabled; nothing to change", file=out)
        return False
    if unit_loaded and host.has_systemctl():
        result = host.systemctl("disable", "--now", paths.unit_name)
        if result.returncode != 0:
            details = f"{result.stdout or ''}\n{result.stderr or ''}".lower()
            unit_missing = any(marker in details for marker in
                               ("not-found", "not found", "does not exist", "not loaded"))
            if not unit_missing:
                raise Refused(f"`systemctl --user disable --now {paths.unit_name}` failed: "
                              f"{(result.stderr or '').strip() or 'no reason given'}")
        if os.path.lexists(paths.control):
            stale_socket = stale_socket or stale_probe(paths.control)
    for path in (paths.unit_path, *cleanup_paths):
        try:
            os.unlink(path)
        except FileNotFoundError:
            pass
    if stale_socket:
        try:
            os.unlink(paths.control)
        except FileNotFoundError:
            pass
    if host.has_systemctl():
        host.systemctl("daemon-reload")
    audit(paths.audit, "revoked", {"caller": label})
    print(f"disabled {paths.unit_name}: unit, consent and dashboard secret removed; "
          "the exposure is revoked", file=out)
    return True


def doctor_lines(paths, host, *, probe=server_answers):
    """Return WARNs for any retired exposure or credentials that remain."""
    audit_only = os.path.lexists(paths.audit)
    has_unit = os.path.lexists(paths.unit_path)
    enabled, active = unit_state(paths, host)
    has_unit = has_unit or enabled in ("enabled", "enabled-runtime") or active == "active"
    answers = probe(paths.control)
    has_credentials = os.path.lexists(paths.secret) or os.path.lexists(paths.consent)
    remedy = "run `nogg dashboard service disable`"
    if has_unit or answers:
        return [f"WARN: retired dashboard exposure remains; {remedy}"], []
    if has_credentials:
        return [f"WARN: retired dashboard credentials remain; {remedy}"], []
    if audit_only:
        return [], []
    return [], []


def status(paths, host, *, out, probe=server_answers):
    """The retained read-only status command; it never creates or removes state."""
    print(f"consent: {'recorded' if os.path.lexists(paths.consent) else 'no exposure is consented'}", file=out)
    enabled, active = unit_state(paths, host)
    print(f"unit: {paths.unit_name} {'exists' if paths.unit_path.exists() else 'absent'}, "
          f"enabled={enabled}, active={active}", file=out)
    print(f"service: {'answers on the control socket' if probe(paths.control) else 'not answering'}", file=out)
    try:
        with paths.audit.open("rb") as handle:
            handle.seek(0, os.SEEK_END)
            handle.seek(max(0, handle.tell() - 64 * 1024))
            events = [line for line in handle.read().decode("utf-8", "replace").splitlines() if line.strip()][-10:]
    except OSError:
        events = []
    print("last events:" if events else "last events: none recorded", file=out)
    for event in events:
        print(f"  {event}", file=out)
