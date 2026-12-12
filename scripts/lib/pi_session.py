"""The exact session file of a supervised Pi session, and the proof it is ours.

pi-harness-parity design Decisions 4 and 15. A cold `session launch --agent
pi` starts Pi with `--session-id <uuid>`; `--resume <uuid>` reopens only that
session. Pi's `--session-id` silently creates a new, empty session when it
finds no file, so every refusal here happens before a launch has any side
effect. Nothing is ever chosen by recency.

The file comes from the record's `pi_session_file`, which the session reports
in its readiness marker. Only a record without one uses the fallback resolver,
which follows Pi 1.4.0's own precedence (`dist/main.js`, `core/settings-manager.js`,
`core/session-manager.js`): `--session-dir`, then `PI_CODING_AGENT_SESSION_DIR`,
then the `sessionDir` setting (the project's `.pi/settings.json` over the
global one, a relative value resolved from the session's working directory),
then `<agent dir>/sessions/--<cwd>--/`. A configured directory holds every
session directly; the default one holds a directory per working directory.

The token adapter of TASK-PIH-005 imports `resolve_session_file` from here.
Every decision takes injected process probes, so it is tested without a
session. Nothing here reads past a session file's header line.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import stat
import uuid
from pathlib import Path
from typing import Any, Callable, Iterable, Mapping, Optional
from urllib.parse import unquote, urlparse

ENV_AGENT_DIR = "PI_CODING_AGENT_DIR"
ENV_SESSION_DIR = "PI_CODING_AGENT_SESSION_DIR"
LAUNCH_ENV_KEYS = (ENV_AGENT_DIR, ENV_SESSION_DIR)
HEADER_SCAN_BYTES = 64 * 1024
SMALL_FILE_BYTES = 4096
# The readiness marker the lifecycle extension writes (TASK-PIH-006) sits in
# the session's inbox beside its record.
INBOX_SUFFIX = ".pi-inbox"
READY_MARKER = "ready.json"
ACTIVE_STATES = frozenset({"starting", "running", "idle"})
MAX_PID = 2 ** 22


class PiSessionError(RuntimeError):
    """A refusal. Its text names IDs and paths, never session content."""


def validate_session_id(value: Any) -> str:
    """The canonical lowercase UUID Nogging generates, or a refusal."""
    try:
        if not isinstance(value, str) or str(uuid.UUID(value)) != value:
            raise ValueError(value)
    except ValueError:
        raise PiSessionError("invalid Pi session ID: Nogging starts Pi only under a lowercase, "
                             "hyphenated UUID") from None
    return value


def new_session_id() -> str:
    return str(uuid.uuid4())


# --- where the file is -------------------------------------------------------------

def _expand(value: str, home: str) -> str:
    """Pi's normalizePath: `~`, `~/...` and `file://` URLs."""
    if value == "~":
        return home
    if value.startswith("~/"):
        return os.path.join(home, value[2:])
    if value.startswith("file://"):
        return unquote(urlparse(value).path)
    return value


def _setting(path: Path) -> str | None:
    """A settings file's `sessionDir`, or None when it has none or cannot be read."""
    try:
        data = json.loads(path.read_text())
    except (OSError, ValueError):
        return None
    value = data.get("sessionDir") if isinstance(data, dict) else None
    return value if isinstance(value, str) and value else None


def agent_dir(env: Mapping[str, str], home: str, workdir: str | None = None) -> Path:
    """Pi's agent directory; a relative `PI_CODING_AGENT_DIR` is relative to the
    working directory Pi runs in."""
    value = env.get(ENV_AGENT_DIR)
    if not value:
        return Path(home) / ".pi" / "agent"
    path = Path(_expand(value, home))
    return path if path.is_absolute() or not workdir else Path(workdir) / path


def default_session_dir(workdir: str, env: Mapping[str, str], home: str) -> Path:
    """Pi's own directory for a working directory's sessions:
    `<agent dir>/sessions/--<cwd with / and : as ->--`."""
    resolved = os.path.abspath(workdir)
    safe = "--" + resolved.lstrip("/").replace("/", "-").replace(":", "-") + "--"
    return agent_dir(env, home, workdir) / "sessions" / safe


def session_root(record: Mapping[str, Any], env: Mapping[str, str], home: str) -> tuple[Path, str, str]:
    """`(directory, layout, source)` of the record's effective session root.
    `layout` is `flat` for a configured directory and `per-cwd` for the agent
    directory's `sessions`; `source` names the rule that chose it."""
    workdir = record.get("working_dir")
    if not isinstance(workdir, str) or not workdir:
        raise PiSessionError("the session record names no working directory; resume refused")

    def resolve(value: str) -> Path:
        path = Path(_expand(value, home))
        return path if path.is_absolute() else Path(workdir) / path

    recorded = record.get("pi_session_dir")
    if isinstance(recorded, str) and recorded:
        return resolve(recorded), "flat", "the recorded --session-dir"
    if env.get(ENV_SESSION_DIR):
        return resolve(env[ENV_SESSION_DIR]), "flat", ENV_SESSION_DIR
    project = _setting(Path(workdir) / ".pi" / "settings.json")
    if project:
        return resolve(project), "flat", "the project .pi/settings.json sessionDir"
    agent = agent_dir(env, home, workdir)
    configured = _setting(agent / "settings.json")
    if configured:
        return resolve(configured), "flat", f"the sessionDir of {agent / 'settings.json'}"
    return agent / "sessions", "per-cwd", f"{agent / 'sessions'}"


def find_session_files(root: Path, layout: str, session_id: str) -> list[Path]:
    """Every file named for `session_id` under `root`, in name order. The
    default root is searched across every working directory, so a session that
    belongs to another worktree is found and refused by its header, not missed."""
    pattern = f"*_{session_id}.jsonl" if layout == "flat" else f"*/*_{session_id}.jsonl"
    try:
        return sorted(root.glob(pattern))
    except OSError:
        return []


def launch_env(record: Mapping[str, Any], current: Mapping[str, str]) -> dict[str, str]:
    """The Pi directory variables of the record's launch, or for a record that
    predates them, of the current environment."""
    recorded = record.get("pi_launch_env")
    source = recorded if isinstance(recorded, dict) else current
    return {key: source[key] for key in LAUNCH_ENV_KEYS
            if isinstance(source.get(key), str) and source[key]}


def resolve_session_file(record: Mapping[str, Any], env: Mapping[str, str] | None = None,
                         home: str | None = None) -> Path:
    """The one session file of `record["pi_session_id"]`: the recorded
    `pi_session_file`, else the single file with that ID under the effective
    session root. Refuses a record without an ID, a recorded file that is gone,
    no file and two files. Never chooses by recency."""
    session_id = validate_session_id(record.get("pi_session_id"))
    recorded = record.get("pi_session_file")
    if isinstance(recorded, str) and recorded:
        path = Path(recorded)
        if not path.name.endswith(f"_{session_id}.jsonl"):
            raise PiSessionError(f"the recorded Pi session file {path} is not named for session "
                                 f"{session_id}; resume refused")
        if not os.path.lexists(path):
            raise PiSessionError(f"the recorded Pi session file {path} no longer exists; "
                                 "launch the session cold")
        return path
    env = launch_env(record, os.environ if env is None else env)
    home = home if home is not None else os.path.expanduser("~")
    root, layout, source = session_root(record, env, home)
    found = find_session_files(root, layout, session_id)
    if not found:
        raise PiSessionError(f"Pi session {session_id} has no session file under {root} ({source}): "
                             "this session has no recorded messages, launch it cold")
    if len(found) > 1:
        raise PiSessionError(f"Pi session {session_id} has {len(found)} session files under {root} "
                             f"({', '.join(str(p) for p in found)}); resume refused")
    return found[0]


# --- whose the file is -------------------------------------------------------------

def read_header(path: str | os.PathLike[str]) -> dict[str, Any]:
    """The `session` header of a Pi session file: its first non-empty line.
    Refuses a link, a non-regular file, an empty file and a missing header."""
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0))
    except OSError as exc:
        raise PiSessionError(f"cannot open the Pi session file {path} ({exc.strerror}); "
                             "resume refused") from None
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise PiSessionError(f"the Pi session file {path} is not a regular file; resume refused")
        if info.st_size == 0:
            raise PiSessionError(f"the Pi session file {path} is empty: this session has no "
                                 "recorded messages, launch it cold")
        data = b""
        while len(data) < HEADER_SCAN_BYTES and b"\n" not in data.lstrip():
            chunk = os.read(fd, 4096)
            if not chunk:
                break
            data += chunk
    finally:
        os.close(fd)
    for line in data.split(b"\n"):
        if not line.strip():
            continue
        try:
            header = json.loads(line)
        except ValueError:
            break
        if isinstance(header, dict) and header.get("type") == "session":
            return header
        break
    raise PiSessionError(f"the Pi session file {path} has no session header; resume refused")


def check_pi_lookup(directory: str | os.PathLike[str], session_id: str, workdir: str,
                    file: str | os.PathLike[str], default_dir: str | os.PathLike[str]) -> None:
    """Refuse unless Pi 1.4.0, started with `--session-id <id> --session-dir
    <directory>` in `workdir`, opens exactly `file` (SessionManager.findById):
    Pi reads the header of every `*.jsonl` in the directory, takes one whose ID
    matches, and, when the directory is not its default one for the working
    directory, only one whose `cwd` is the working directory as text. Anything
    else would make Pi silently start a new, empty session under the same ID."""
    matches = []
    for entry in sorted(Path(directory).glob("*.jsonl")):
        try:
            header = read_header(entry)
        except PiSessionError:
            continue
        if header.get("id") == session_id:
            matches.append((entry, header))
    if len(matches) > 1:
        raise PiSessionError(f"{len(matches)} files in {directory} carry Pi session {session_id} in their "
                             f"header ({', '.join(str(entry) for entry, _ in matches)}); resume refused")
    if not matches or os.path.abspath(matches[0][0]) != os.path.abspath(file):
        raise PiSessionError(f"Pi would not open {file} for session {session_id} from {directory}; "
                             "resume refused")
    if os.path.abspath(directory) != os.path.abspath(default_dir):
        cwd = matches[0][1].get("cwd")
        if not isinstance(cwd, str) or os.path.abspath(cwd) != os.path.abspath(workdir):
            raise PiSessionError(f"Pi session {session_id} names {cwd} as its working directory and Pi "
                                 f"compares it with {workdir} as text, so it would start a new session; "
                                 "resume refused")


def _real(path: str) -> str:
    return os.path.realpath(os.path.expanduser(path))


def check_header(header: Mapping[str, Any], session_id: str, workdir: str,
                 path: str | os.PathLike[str], parent: str | None = None) -> None:
    """Refuse a header that names another session, another working directory or
    worktree, or a parent session the record did not launch (`parent`; Nogging
    launches no forks, so any `parentSession` refuses by default)."""
    if header.get("id") != session_id:
        raise PiSessionError(f"the Pi session file {path} belongs to session {header.get('id')!r}, "
                             f"not {session_id}; resume refused")
    cwd = header.get("cwd")
    if not isinstance(cwd, str) or not cwd:
        raise PiSessionError(f"the Pi session file {path} names no working directory; resume refused")
    if _real(cwd) != _real(workdir):
        raise PiSessionError(f"Pi session {session_id} was started in {cwd}, not in this launch's "
                             f"working directory {workdir} (another working directory or worktree); "
                             "resume refused")
    forked = header.get("parentSession")
    if forked and forked != parent:
        raise PiSessionError(f"Pi session {session_id} is a fork of {forked}, which this session did "
                             "not launch; resume refused")


# --- who holds it -----------------------------------------------------------------

def read_owned_json(path: str | os.PathLike[str], limit: int = SMALL_FILE_BYTES) -> Any:
    """A small JSON file this user owns and nobody else can write, never through
    a link; None when it is absent or fails any check."""
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)
                     | getattr(os, "O_NONBLOCK", 0))
    except OSError:
        return None
    try:
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid()
                or info.st_mode & 0o022 or info.st_size > limit):
            return None
        data = os.read(fd, limit + 1)
    except OSError:
        return None
    finally:
        os.close(fd)
    try:
        return json.loads(data)
    except ValueError:
        return None


def marker_path(record_path: str | os.PathLike[str], name: str) -> Path:
    return Path(record_path).parent / f"{name}{INBOX_SUFFIX}" / READY_MARKER


def _instant(value: Any) -> dt.datetime | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        moment = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=dt.timezone.utc)


# Maps a PID of another PID namespace to the one this namespace sees, or None
# (session_pi_inbox.locate_in_namespace).
Locate = Callable[[int, str], Optional[int]]


def marker_alive(marker: Any, alive: Callable[[int], bool], start_of: Callable[[int], str | None],
                 pid_ns: str | None = None, locate: Locate | None = None) -> bool:
    """The marker's process still runs with the start time it recorded. A marker
    of another PID namespace (an OpenSpec-fenced Pi writes its fence's) counts
    only when `locate` maps its PID to one this namespace sees; without that
    it cannot be checked from here."""
    if not isinstance(marker, dict):
        return False
    pid = marker.get("pid")
    if type(pid) is not int or not 0 < pid <= MAX_PID:
        return False
    if marker.get("pid_ns") and pid_ns and marker["pid_ns"] != pid_ns:
        pid = locate(pid, marker["pid_ns"]) if locate else None
        if pid is None:
            return False
    started = marker.get("start_time")
    return isinstance(started, str) and bool(started) and alive(pid) and start_of(pid) == started


def _owns(agent: Mapping[str, Any], session_id: str, file: str | None) -> bool:
    """Whether a herdr agent's reported session (`kind`, `value`) is this one: an
    `id` equal to it, or a path to its file. Any other kind counts when its value
    names the ID or its file, so an unknown report never hides an owner."""
    value = agent.get("value")
    if not isinstance(value, str) or not value:
        return False
    if value == session_id:
        return True
    if agent.get("kind") == "id":
        return False
    return (Path(value).name.endswith(f"_{session_id}.jsonl")
            or (file is not None and _real(value) == _real(file)))


def concurrent_owner(session_id: str, *, records: Iterable[Mapping[str, Any]],
                     markers: Iterable[tuple[str, Any]], herdr_agents: Iterable[Mapping[str, Any]],
                     alive: Callable[[int], bool], start_of: Callable[[int], str | None],
                     file: str | None = None, pid_ns: str | None = None,
                     locate: Locate | None = None) -> str | None:
    """Who else holds `session_id`, or None: an active session record with the
    ID, a live readiness marker of another process that reports it, or a herdr
    pane whose agent state reports it (herdr's own Pi integration, normalized by
    `HerdrBackend.agent_sessions`). A pane or process ID never stands in for the
    session ID."""
    for rec in records:
        if rec.get("pi_session_id") == session_id and rec.get("state") in ACTIVE_STATES:
            return f"session {rec.get('name')} ({rec.get('state')}) already holds Pi session {session_id}"
    for where, marker in markers:
        if (isinstance(marker, dict) and marker.get("pi_session_id") == session_id
                and marker_alive(marker, alive, start_of, pid_ns, locate)):
            return (f"Pi process {marker['pid']} reports Pi session {session_id} in its readiness "
                    f"marker {where}")
    for agent in herdr_agents:
        if _owns(agent, session_id, file):
            pane = agent.get("pane_id") or "?"
            namespace = agent.get("herdr_session")
            where = f"herdr pane {pane}" + (f" (herdr session {namespace})" if namespace else "")
            return f"{where} reports Pi session {session_id} in its agent state"
    return None


def marker_identity(marker: Any, record: Mapping[str, Any], *, alive: Callable[[int], bool],
                    start_of: Callable[[int], str | None],
                    pid_ns: str | None = None, locate: Locate | None = None) -> tuple[str, str | None]:
    """What the session's own readiness marker proves about its identity:
    `("match", session_file)`, `("mismatch", what it opened)`, or
    `("absent", why)` when no marker of the current process exists yet. A
    marker counts only when its process runs with its recorded start time and
    it was written at or after the session's last launch."""
    if marker is None:
        return "absent", "no readiness marker yet"
    if not isinstance(marker, dict) or not marker_alive(marker, alive, start_of, pid_ns, locate):
        return "absent", "its readiness marker names no live process"
    written, launched = _instant(marker.get("written_at")), _instant(record.get("started_at"))
    if not written or (launched and written.replace(microsecond=0) < launched):
        return "absent", "its readiness marker predates the session's last launch"
    expected = record.get("pi_session_id")
    reported = marker.get("pi_session_id")
    if not isinstance(reported, str) or not reported:
        return "absent", "its readiness marker names no session yet"
    if reported != expected:
        return "mismatch", f"session {reported!r}"
    file = marker.get("session_file")
    file = file if isinstance(file, str) and file else None
    recorded = record.get("pi_session_file")
    if file and isinstance(recorded, str) and recorded and _real(file) != _real(recorded):
        return "mismatch", f"session file {file} instead of {recorded}"
    return "match", file


# --- forks and clones it reports -----------------------------------------------------

MAX_FORK_DEPTH = 32


def _named_id(path: str) -> str | None:
    """The session ID a `*_<uuid>.jsonl` file name carries, or None."""
    name = os.path.basename(path)
    if not name.endswith(".jsonl") or "_" not in name:
        return None
    try:
        return validate_session_id(name[:-len(".jsonl")].rsplit("_", 1)[1])
    except PiSessionError:
        return None


def reported_forks(marker: Any, record: Mapping[str, Any], base: str | os.PathLike[str],
                   known: Iterable[str] = ()) -> list[tuple[str, str]]:
    """The forks and clones (`/fork`, `/clone`) of the session file `base` that
    the record's own readiness marker reports, as `[(session_id, file)]`, the
    one nearest `base` first; `[]` when it reports none or proves nothing.

    The marker counts when it was written at or after the session's last launch.
    Its process need not still run: a fork stays this session's work after the
    process ended. The reported file, and every file between it and `base`,
    must be a regular `*_<id>.jsonl` file beside `base` whose header carries
    that ID and the record's working directory and names the next file towards
    `base` as its `parentSession`. The chain ends at `base` or at a file in
    `known` (one followed before). A `/new` session names no parent and is not
    followed. Nothing here reads past a header line."""
    if not isinstance(marker, dict):
        return []
    written, launched = _instant(marker.get("written_at")), _instant(record.get("started_at"))
    if not written or (launched and written.replace(microsecond=0) < launched):
        return []
    workdir, file = record.get("working_dir"), marker.get("session_file")
    if not isinstance(workdir, str) or not workdir or not isinstance(file, str) or not file:
        return []
    base = _real(str(base))
    ends = {base} | {_real(path) for path in known if isinstance(path, str) and path}
    expected = marker.get("pi_session_id")
    chain: list[tuple[str, str]] = []
    while _real(file) not in ends:
        session_id = _named_id(file)
        if (session_id is None or (expected is not None and session_id != expected)
                or len(chain) >= MAX_FORK_DEPTH or not os.path.isabs(file)
                or _real(os.path.dirname(file)) != os.path.dirname(base)
                or any(_real(file) == _real(seen) for _, seen in chain)):
            return []
        try:
            header = read_header(file)
        except PiSessionError:
            return []
        cwd, parent = header.get("cwd"), header.get("parentSession")
        if (header.get("id") != session_id or not isinstance(cwd, str) or not cwd
                or _real(cwd) != _real(workdir) or not isinstance(parent, str) or not parent):
            return []
        chain.append((session_id, file))
        file, expected = parent, None
    return list(reversed(chain))
