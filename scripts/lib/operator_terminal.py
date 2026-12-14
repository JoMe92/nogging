"""The operator-terminal proof and secret file-mode check shared by Nogging callers.

This module has no dashboard dependency. Host facts are supplied by the CLI so the
terminal decision remains small and testable without a live session server.
"""
from __future__ import annotations

import os
import re
import stat
from pathlib import Path


_SESSION_SCOPE = re.compile(r"^session-[A-Za-z0-9_.-]+\.scope$")


def systemd_cgroup(text):
    """The systemd cgroup path in `/proc/<pid>/cgroup`, for v1, hybrid or unified."""
    unified = None
    for line in (text or "").splitlines():
        parts = line.split(":", 2)
        if len(parts) != 3:
            continue
        if parts[1] == "name=systemd":
            return parts[2]
        if parts[0] == "0" and parts[1] == "":
            unified = parts[2]
    return unified


def login_scope(path):
    """Whether a cgroup path ends in a logind session scope."""
    return bool(path) and _SESSION_SCOPE.match(path.rstrip("/").rsplit("/", 1)[-1]) is not None


def terminal_refusal(*, session_problem, stdin_tty, servers, ancestry, cgroup):
    """Which condition of the operator-terminal test fails, or None when it passes.

    Facts are injected. Cheap conditions run first; host readers are called only if
    the previous conditions pass. `cgroup=None` means that condition is unavailable.
    """
    if session_problem:
        return session_problem
    if not stdin_tty:
        return "stdin is not a terminal, as under nohup, systemd-run, setsid or an agent's tool call"
    running = servers()
    if isinstance(running, str):
        return f"it cannot tell whether it runs under the shared Nogging session server: {running}"
    parents = set(ancestry())
    for label, pid, start in running:
        if any(seen == pid and (start is None or born == start) for seen, born in parents):
            return f"it runs under the shared Nogging session server ({label}, pid {pid})"
    text = cgroup()
    if text is not None:
        path = systemd_cgroup(text)
        if not login_scope(path):
            return (f"its cgroup {path or '(none)'} is not a logind session scope (session-<id>.scope), "
                    "as under `systemd-run --user --pty`, a service, or a tmux built with systemd support, "
                    "which moves each pane into its own scope")
    return None


def terminal_refusal_message(address, reason):
    """Refusal text for a non-loopback dashboard bind that fails the terminal test."""
    return (f"refusing --bind {address} outside an operator terminal: a network bind runs in the "
            "foreground on a login terminal, or as the consented service (`nogg dashboard service "
            f"enable` on a terminal); here {reason}. From another host, run it with `ssh -t`")


def read_login_cgroup(path=Path("/proc/self/cgroup"), systemd=Path("/run/systemd/system")):
    """Cgroup text, or None where a host without systemd skips this condition.

    A hidden `/run/systemd` does not skip the check if the cgroup itself shows systemd
    slices. An unreadable cgroup reads as empty and therefore fails closed.
    """
    if not path.is_file():
        return None
    try:
        text = path.read_text()
    except OSError:
        return ""
    if systemd.is_dir() or ".slice/" in (systemd_cgroup(text) or ""):
        return text
    return None


def mode_problem(path):
    """Why the secret at `path` is too open, or None. `doctor` shares this check."""
    try:
        info = os.lstat(path)
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(info.st_mode):
        return f"{path} is not a regular file"
    if stat.S_IMODE(info.st_mode) & 0o077:
        return f"{path} has mode {stat.S_IMODE(info.st_mode):04o}, wider than the required 0600"
    return None
