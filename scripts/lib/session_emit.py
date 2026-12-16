"""The event append of `nogg session emit` (architecture-improvements-15 Decision 1).

One definition of what a lifecycle hook writes: the bounded hook input, the field
whitelist (session_signals), the one redaction rule (session_redaction), the store
choice and the rotating, non-following, non-blocking append. scripts/nogg's
`session emit` calls it for every event it does not handle itself (the stop check,
the Antigravity path, an orchestrator's context size), and the launcher calls
`hook` for a plain hook call without compiling scripts/nogg. `hook` leaves every
form it does not know to the full CLI before anything is written.
"""
import datetime as dt
import json
import os
import re
import select
import sys
import time
from pathlib import Path

import read_only
import session_redaction
import session_pause
import session_signals

RUNTIMES = ("claude", "codex", "pi")
DEFAULT_STATE_DIR = ".nogging/state/sessions"


def now():
    """The timestamp scripts/nogg writes: UTC, whole seconds, ISO 8601."""
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()


def read_hook_stdin(limit, wait=1.0):
    """At most `limit` bytes of hook JSON from stdin, or b'' for a terminal, a
    closed stdin or a writer that stays silent for `wait` seconds."""
    try:
        fd = sys.stdin.fileno()
        if os.isatty(fd):
            return b""
        chunks, size, deadline = [], 0, time.monotonic() + wait
        while size < limit:
            remaining = deadline - time.monotonic()
            if remaining <= 0 or not select.select([fd], [], [], remaining)[0]:
                break
            chunk = os.read(fd, limit - size)
            if not chunk:
                break
            chunks.append(chunk)
            size += len(chunk)
        return b"".join(chunks)
    except (OSError, ValueError, AttributeError):
        return b""


def append_event(path, record):
    """Append one event line to `path`, first rotating a file that reached the cap into
    `<name>.events.jsonl.1` so the live file stays small."""
    path = Path(path)
    try:
        if path.stat().st_size >= session_signals.EVENTS_ROTATE_BYTES:
            os.replace(path, path.with_name(path.name + ".1"))
    except OSError:
        pass
    # The hook may run outside the session's sandbox and this file is the session's
    # to replace, so a symlink must never redirect the append and a FIFO must never
    # hold a `Stop` open.
    session_pause.set_aside(path)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW | os.O_NONBLOCK, 0o644)
    with os.fdopen(fd, "a") as fh:
        fh.write(json.dumps(record) + "\n")


def _plain_config(common):
    """True when the common directory's configuration moves no checkout: not bare, no
    `core.worktree`, no include and no per-worktree configuration."""
    if (common / "config.worktree").exists():
        return False
    config = (common / "config").read_text(encoding="utf-8")
    return not re.search(r"(?im)^\s*(?:worktree\s*=|bare\s*=\s*(?:true|yes|on|1)\b|\[\s*include)", config)


def main_checkout(root):
    """The main checkout of the repository at `root`, read from its `.git` files without a
    process, or None when it cannot be told that way (the full CLI asks Git)."""
    root = Path(root)
    dotgit = root / ".git"
    try:
        if dotgit.is_dir() and not dotgit.is_symlink():
            return root if _plain_config(dotgit) else None
        if not dotgit.is_file():
            return None
        line = dotgit.read_text(encoding="utf-8").splitlines()[0].strip()
        if not line.startswith("gitdir:"):
            return None
        gitdir = (root / line[len("gitdir:"):].strip()).resolve()
        common = gitdir / "commondir"
        if not common.is_file():
            return None
        common = (gitdir / common.read_text(encoding="utf-8").splitlines()[0].strip()).resolve()
        main = common.parent
        if common.name != ".git" or not common.is_dir() or (main / ".git").is_symlink():
            return None
        if (main / ".git").resolve() != common or not _plain_config(common):
            return None  # a bare `.git`, `core.worktree` or an include: Git decides
        return main
    except (OSError, IndexError, UnicodeDecodeError, ValueError):
        return None


def events_path(root, cfg, main, name):
    """`<name>.events.jsonl` in the canonical store when the session's own record is there,
    else in this checkout's store, created as scripts/nogg creates it."""
    state = cfg.get("session_state_dir", DEFAULT_STATE_DIR)
    canonical = Path(main) / state
    if (canonical / f"{name}.json").is_file():
        return canonical / f"{name}.events.jsonl"
    local = Path(root) / state
    try:
        local.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise (read_only.read_only_error(exc) or exc) from exc
    return local / f"{name}.events.jsonl"


def record_event(path, name, event, agent, raw):
    """Build and append the event `raw` (the hook input) describes; False when it is
    filtered (a `Notification` that is no question)."""
    payload = session_signals.read_payload(raw)
    if not session_signals.is_recorded(event, payload):
        return False
    append_event(path(), session_signals.build_event(name, event, payload, now(), agent,
                                                     session_redaction.redact))
    return True


def plain_args(args):
    """(event, runtime) for `emit <event> [--runtime <claude|codex|pi>]`, else None."""
    if len(args) not in (2, 4) or args[0] != "emit" or not args[1] or args[1].startswith("-"):
        return None
    if len(args) == 4 and (args[2] != "--runtime" or args[3] not in RUNTIMES):
        return None
    return args[1], (args[3] if len(args) == 4 else None)


def hook(root, cfg, args, env=os.environ):
    """Serve a plain `session emit` hook call; False leaves it to the full CLI, which is
    decided before anything is read from stdin or written."""
    parsed = plain_args(args)
    name, agent = env.get("NOGG_SESSION_NAME"), env.get("NOGG_SESSION_AGENT")
    if parsed is None or not session_signals.is_session_name(name) or agent == "antigravity":
        return False  # an unset or malformed name: the full CLI refuses it
    event, runtime = parsed
    if event == "turn_end" and agent == "claude" and env.get("NOGG_SESSION_ROLE") == "orchestrator":
        return False  # also records the context size
    main = main_checkout(root)
    if main is None:
        return False
    if runtime and agent and runtime != agent:
        return True  # a child of another runtime does not speak for this session
    record_event(lambda: events_path(root, cfg, main, name), name, event, agent,
                 read_hook_stdin(session_signals.STDIN_LIMIT))
    return True
