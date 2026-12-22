"""The OpenSpec write boundary's decision, shared by `scripts/nogg` and the tool guards.

The Claude write guard and the Antigravity guard compile this module from source on each
call instead of the whole CLI (architecture-improvements-8 Decision 1). It imports only the
standard library and reads no path at import time: a function that needs the repository root
takes it from its caller.
"""
import datetime as dt, json, os, re, socket, subprocess
from pathlib import Path

SESSION_ACTIVE_STATES = {"starting", "running", "idle"}
# The planning lock's owner kinds (t3-foundation Decision 1), in plan-begin's resolution order.
OWNER_KINDS = ("session", "t3-thread", "terminal")
OWNER_LABEL = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
OWNER_LABEL_MAX = 64
# A T3 thread id plan-begin records: no control character reaches a refusal, recover or doctor.
THREAD_ID = re.compile(r"[A-Za-z0-9._:-]{1,128}")
# The lock timestamp the Pi guard accepts too (extended ISO 8601 with a zone), ASCII digits only.
LOCK_CREATED_AT = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?(?:Z|[+-][0-9]{2}:[0-9]{2})")
OWNER_WAYS = ("run it inside a Nogging planning session (NOGG_SESSION_NAME), inside a T3 thread "
              "(T3CODE_THREAD_ID), or name a terminal owner with --owner <label>")

_CANONICAL_STATE = {}
def _worktrees_signature(common_dir):
    """What changes when a worktree is added or removed: the common dir's `worktrees` entry."""
    try:
        info = os.stat(Path(common_dir) / "worktrees")
        return (info.st_mtime_ns, info.st_ino)
    except OSError:
        return None
def canonical_repository_state(cwd):
    """Read Git metadata to resolve durable state without assuming .git layout.
    Resolved once per starting directory within a call and resolved again when a
    worktree is added or removed (architecture-improvements-3 Decision 3)."""
    cwd = Path(cwd).resolve()
    cached = _CANONICAL_STATE.get(str(cwd))
    if cached is not None and cached[0] == _worktrees_signature(cached[1]["common_dir"]):
        return {**cached[1], "checkout_roots": list(cached[1]["checkout_roots"])}
    state = _canonical_repository_state(cwd)
    _CANONICAL_STATE[str(cwd)] = (_worktrees_signature(state["common_dir"]), state)
    return {**state, "checkout_roots": list(state["checkout_roots"])}
def _canonical_repository_state(cwd):
    env = os.environ.copy()
    for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"):
        env.pop(key, None)
    def git(*args):
        try:
            result = subprocess.run(["git", "-C", str(cwd), *args], env=env,
                                    text=True, capture_output=True, timeout=5)
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise RuntimeError("cannot resolve canonical repository state") from exc
        if result.returncode:
            raise RuntimeError("canonical repository state requires a supported non-bare Git checkout")
        return result.stdout.rstrip("\n")
    def combined(*args):
        """One `rev-parse` for several questions (TASK-AID-005); None on any failure or an
        unexpected answer, so the individual questions run and each refusal keeps its message."""
        try:
            result = subprocess.run(["git", "-C", str(cwd), *args], env=env,
                                    text=True, capture_output=True, timeout=5)
        except (OSError, subprocess.TimeoutExpired):
            return None
        return None if result.returncode else result.stdout.rstrip("\n").split("\n")
    answers = combined("rev-parse", "--is-bare-repository", "--is-inside-work-tree",
                       "--path-format=absolute", "--git-common-dir", "--show-toplevel")
    if (answers and len(answers) == 4 and answers[:2] == ["false", "true"]
            and all(answers[2:]) and not any(a.startswith("--") for a in answers)):
        common, toplevel = answers[2], answers[3]
    else:
        common = toplevel = None
    if common is None and git("rev-parse", "--is-bare-repository") != "false":
        raise RuntimeError("canonical repository state does not support bare repositories")
    if common is None and git("rev-parse", "--is-inside-work-tree") != "true":
        raise RuntimeError("canonical repository state requires a working checkout")
    if common is None:
        common = git("rev-parse", "--path-format=absolute", "--git-common-dir")
        # Git 2.30 may echo the unsupported path-format option; resolve its relative
        # common-dir against the command cwd instead of assuming it is absolute.
        if "\n" in common or common.startswith("--"):
            common = git("rev-parse", "--git-common-dir")
    common_dir = (cwd / common).resolve()
    if not common or not common_dir.is_dir():
        raise RuntimeError("canonical Git common directory is missing or unsupported")
    metadata = git("-c", "core.quotePath=false", "worktree", "list", "--porcelain")
    first = metadata.split("\n\n", 1)[0].splitlines()
    if not first or not first[0].startswith("worktree ") or "bare" in first:
        raise RuntimeError("main checkout cannot be resolved from Git worktree metadata")
    raw = first[0][len("worktree "):]
    if not raw or raw.startswith(chr(34)):
        raise RuntimeError("quoted/control-character worktree paths are unsupported")
    main = Path(raw).resolve()
    if not main.is_dir():
        raise RuntimeError("canonical main checkout is unavailable")
    pair = combined("-C", str(main), "rev-parse", "--show-toplevel", "--git-common-dir")
    if not pair or len(pair) != 2 or not all(pair):
        pair = [git("-C", str(main), "rev-parse", "--show-toplevel"),
                git("-C", str(main), "rev-parse", "--git-common-dir")]
    top = Path(pair[0]).resolve()
    main_common = (main / pair[1]).resolve()
    if top != main or main_common != common_dir:
        raise RuntimeError("Git metadata does not identify a supported main checkout")
    checkout_roots = []
    for block in metadata.split("\n\n"):
        lines = block.splitlines()
        if not lines:
            continue
        if not lines[0].startswith("worktree "):
            raise RuntimeError("malformed Git worktree metadata")
        location = lines[0][len("worktree "):]
        if not location or location.startswith(chr(34)):
            raise RuntimeError("quoted/control-character worktree paths are unsupported")
        checkout_roots.append(str(Path(location).resolve()))
    if toplevel is None:
        toplevel = git("rev-parse", "--show-toplevel")
    return {"checkout_root": str(Path(toplevel).resolve()),
            "main_checkout": str(main), "common_dir": str(common_dir),
            "checkout_roots": checkout_roots,
            "state_dir": str(main / ".nogging/state"),
            "locks_dir": str(main / ".nogging/locks"),
            "config_path": str(main / ".nogging/config.json")}

def pid_alive(pid):
    """True if `pid` names a process this user can see. A permission error still
    means the process exists; only 'no such process' counts as dead."""
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False
    return True

def process_start(pid):
    """Linux process birth token prevents a recycled PID from proving ownership."""
    try:
        return Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[19]
    except (OSError, IndexError):
        return None

def pid_namespace(pid="self"):
    """The PID namespace identity of `pid`, or None if it cannot be read."""
    try:
        return os.readlink(f"/proc/{pid}/ns/pid")
    except OSError:
        return None

def planning_lock_live(record):
    if os.environ.get("NOGG_OPENSPEC_FENCED") == "1":
        # Host owner PIDs cannot be disproved from the execution PID namespace.
        return True
    if record.get("host") != socket.gethostname():
        return True  # remote ownership cannot be disproved locally
    owner_ns = record.get("pid_ns")
    if owner_ns and pid_namespace() != owner_ns:
        # An agent's own sandbox (e.g. Codex bwrap) has a private PID namespace
        # in which the host owner PID is invisible, so it cannot be disproved.
        return True
    pid = record.get("pid")
    if type(pid) is not int or pid <= 0:
        return True
    if not pid_alive(pid):
        return False
    birth = record.get("pid_start")
    return not birth or process_start(pid) == birth

def planning_session_context(root, require_workdir=False):
    """The live supervised planning session's ownership context, or None outside one.
    `root` is the caller's repository root (scripts/nogg passes its ROOT)."""
    caller_root = Path(root).resolve()
    name = os.environ.get("NOGG_SESSION_NAME")
    if not name:
        return None
    if os.environ.get("NOGG_SESSION_ROLE") != "planning":
        raise RuntimeError("only the planning role may acquire or release a supervised planning lock")
    root = Path(os.environ.get("NOGG_SESSION_ROOT") or canonical_repository_state(caller_root)["main_checkout"]).resolve()
    try:
        config = json.loads((root / ".nogging/config.json").read_text())
        if not isinstance(config, dict):
            raise ValueError("session configuration is not an object")
        directory = root / config.get("session_state_dir", ".nogging/state/sessions")
        record = json.loads((directory / f"{name}.json").read_text())
    except (ValueError, OSError, TypeError) as exc:
        raise RuntimeError("cannot establish the owning planning session record") from exc
    if (not isinstance(record, dict) or record.get("name") != name or record.get("role") != "planning"
            or record.get("state") not in SESSION_ACTIVE_STATES
            or type(record.get("session_pid")) is not int or not record.get("session_pid_start")):
        raise RuntimeError("planning session ownership is unavailable or not active")
    context = {"session_name": name, "session_root": str(root),
               "working_dir": record.get("working_dir"), "planning_id": record.get("planning_id"),
               "pid": record["session_pid"], "pid_start": record["session_pid_start"],
               "pid_ns": record.get("session_pid_ns"),
               "host": record.get("host", socket.gethostname())}
    if not planning_lock_live(context):
        raise RuntimeError(f"planning session {name} is no longer alive")
    if require_workdir and Path(context.get("working_dir") or "").resolve() != caller_root:
        raise RuntimeError("plan-begin must run in its owning session's dedicated planning worktree")
    return context

INCONSISTENT_SESSION_LOCK = ("the planning lock names no owner it can prove (its owner_kind contradicts its "
                             "session); run plan-end, then plan-begin")

def owner_label_valid(label):
    """A terminal owner label: kebab-case, at most 64 characters."""
    return (isinstance(label, str) and 0 < len(label) <= OWNER_LABEL_MAX
            and OWNER_LABEL.fullmatch(label) is not None)

def thread_id_valid(value):
    """A T3 thread id plan-begin accepts: [A-Za-z0-9._:-], 1 to 128 characters."""
    return isinstance(value, str) and THREAD_ID.fullmatch(value) is not None

def lock_record_malformed(record):
    """Why a planning lock record is malformed, or None: the pid, host and created_at checks the
    Pi guard applies to every lock, so both guards refuse the same records."""
    if not isinstance(record, dict):
        return "it is not an object"
    pid = record.get("pid")
    if type(pid) is not int or pid <= 0:
        return "it names no valid pid"
    host = record.get("host")
    if not isinstance(host, str) or not host.strip():
        return "it names no host"
    created = record.get("created_at")
    if not isinstance(created, str) or LOCK_CREATED_AT.fullmatch(created) is None:
        return "its created_at is not an extended ISO 8601 time with a zone"
    return None

def caller_owner(env=None):
    """Who the caller claims to be, as (kind, id): the Nogging session, else the T3 thread,
    else the terminal (id None). An environment value is a claim, not proof (Decision 1)."""
    env = os.environ if env is None else env
    if env.get("NOGG_SESSION_NAME"):
        return "session", env["NOGG_SESSION_NAME"]
    thread = (env.get("T3CODE_THREAD_ID") or "").strip()
    if thread:
        return "t3-thread", thread
    return "terminal", None

def lock_owner(record):
    """The planning lock's owner as (kind, id), or None for a lock that names no owner (a
    legacy lock) or names one inconsistently. A lock an older plan-begin took for a session
    names its session only, and stays a session lock."""
    if not isinstance(record, dict):
        return None
    kind, owner, session = record.get("owner_kind"), record.get("owner_id"), record.get("session_name")
    if kind is None:
        return ("session", session) if isinstance(session, str) and session else None
    if kind == "session":
        return ("session", session) if isinstance(session, str) and session and owner in (None, session) else None
    if kind in ("t3-thread", "terminal") and not session and isinstance(owner, str) and owner.strip():
        return kind, owner
    return None

def owner_text(owner):
    """`t3-thread A` / `terminal jonas` / `session S`, or `no owner`."""
    return f"{owner[0]} {owner[1]}" if owner else "no owner"

def _inside(target, directory):
    try:
        scope = Path(directory).resolve()
    except (OSError, RuntimeError, TypeError, ValueError):
        return False
    return target == scope or target.is_relative_to(scope)

def owner_refusal(record, target, env=None):
    """Why the owner table refuses a caller outside a session for this lock and target, or None.
    Only a T3-thread or terminal lock admits such a caller, on the lock's host, inside the
    checkout the lock opened. The caller's role, the sentinel and staleness are checked first."""
    owner = lock_owner(record)
    if owner is None:
        return ("the planning lock names no owner (an older plan-begin took it); "
                "run plan-end, then plan-begin")
    checkout = record.get("checkout")
    where = f" in {checkout}" if isinstance(checkout, str) else ""
    held = f"the planning lock is held by {owner_text(owner)}{where}"
    if owner[0] == "session":
        return f"{held}; only that session writes openspec/"
    if caller_owner(env) != (owner[0], owner[1] if owner[0] == "t3-thread" else None):
        return f"{held}; only its owner writes openspec/"
    if record.get("host") != socket.gethostname():
        return f"{held} on host {record.get('host')}, not this host"
    if not isinstance(checkout, str) or not checkout:
        return f"{held}, but the lock names no checkout; run plan-end, then plan-begin"
    if not _inside(Path(target), Path(checkout) / "openspec"):
        return f"{held}; its owner writes only that checkout's openspec/"
    return None

def caller_owns_lock(record, env=None, label=None, checkout=None):
    """Whether the caller may end or re-take this T3-thread or terminal lock on this host. A thread
    is its thread id; a terminal caller also restates the owner's label (`label`) or stands in the
    checkout the lock opened (`checkout`), so one terminal never ends another's lock by accident."""
    owner = lock_owner(record)
    if owner is None or owner[0] == "session" or record.get("host") != socket.gethostname():
        return False
    if caller_owner(env) != (owner[0], owner[1] if owner[0] == "t3-thread" else None):
        return False
    if owner[0] == "t3-thread":
        return True
    return label == owner[1] or (checkout is not None and isinstance(record.get("checkout"), str)
                                 and _inside(Path(checkout).resolve(), record["checkout"]))

def release_command(record, fresh, env=None, checkout=None):
    """The plan-end command that applies to the caller (standing in `checkout`) for this lock."""
    owner = lock_owner(record)
    if owner is None:
        return "nogg plan-end, then nogg plan-begin"
    if owner[0] == "session":
        if caller_owner(env) == owner:
            return "nogg plan-end"
        if fresh:
            return f"its session runs nogg plan-end (or nogg session stop {owner[1]})"
        return f"nogg session stop {owner[1]}, or nogg plan-end --force once it has exited"
    if caller_owns_lock(record, env, checkout=checkout):
        return "nogg plan-end"
    if owner[0] == "terminal" and caller_owner(env)[0] == "terminal" and fresh:
        return f"nogg plan-end in {record.get('checkout')}, or nogg plan-end --owner {owner[1]}"
    if fresh:
        return (f"its owner {owner_text(owner)} runs nogg plan-end; anyone else may run "
                "nogg plan-end --force only once the lock is stale")
    return "nogg plan-end --force"

def openspec_tool_verdict(cwd, target, root=None):
    """Shared early tool signal as (protected, allowed, reason); the execution OS fence remains
    authoritative. The protection check resolves the worktrees afresh: a moved worktree is never
    missed by a cache. `root` is the caller's repository root for the planning-session context;
    it defaults to `cwd`. Order: execution role, sentinel, lock freshness, then the owner table."""
    state = _canonical_repository_state(Path(cwd).resolve())
    target = (Path(cwd) / target).resolve()
    protected = any(target == (Path(root) / 'openspec').resolve()
                    or target.is_relative_to((Path(root) / 'openspec').resolve())
                    for root in state['checkout_roots'])
    if not protected:
        return False, True, None
    role = os.environ.get('NOGG_SESSION_ROLE')
    if role and role != 'planning':
        return True, False, f"a {role} session never writes openspec/"
    if any(path.exists() or path.is_symlink() for path in
           [Path(state['locks_dir']) / 'openspec.readonly', Path(cwd) / '.nogging/locks/openspec.readonly']):
        return True, False, "the read-only sentinel closes openspec/ (no planning lock is open)"
    try:
        config = json.loads(Path(state['config_path']).read_text())
        ttl = config.get('planning_lock_ttl_seconds', 7200)
        if type(ttl) not in (int, float) or not 0 < ttl < float('inf'):
            return True, False, "the planning lock lifetime is not configured validly"
        record = json.loads((Path(state['locks_dir']) / 'planning.lock').read_text())
        malformed = lock_record_malformed(record)
        if malformed:
            return True, False, f"the planning lock is malformed ({malformed})"
        then = dt.datetime.fromisoformat(record['created_at'].replace('Z', '+00:00'))
        age = (dt.datetime.now(dt.timezone.utc) - then).total_seconds()
        if not 0 <= age < ttl:
            return True, False, "the planning lock is stale and confers nothing"
        if record.get('session_name') or os.environ.get('NOGG_SESSION_NAME'):
            if record.get('session_name') and (lock_owner(record) or ("",))[0] != "session":
                return True, False, INCONSISTENT_SESSION_LOCK
            context = planning_session_context(cwd if root is None else root)
            own_scope = (Path(state['checkout_root']) / 'openspec').resolve()
            allowed = bool(planning_lock_owned(record, context) and planning_lock_live(record)
                           and context.get('working_dir') == state['checkout_root']
                           and (target == own_scope or target.is_relative_to(own_scope)))
            if allowed:
                return True, True, None
            owner = lock_owner(record)
            only = "only its owning session writes there" if owner and owner[0] == "session" else \
                "only its owner writes openspec/"
            return True, False, f"the planning lock is held by {owner_text(owner)} in {record.get('checkout')}; {only}"
        reason = owner_refusal(record, target)
        return True, reason is None, reason
    except FileNotFoundError:
        return True, False, "no planning lock is open"
    except (ValueError, OSError, TypeError, KeyError, RuntimeError) as exc:
        return True, False, f"the planning ownership cannot be established ({exc})"

def openspec_tool_decision(cwd, target, root=None):
    """(protected, allowed) of `openspec_tool_verdict`."""
    return openspec_tool_verdict(cwd, target, root)[:2]

def planning_lock_owned(record, context):
    return bool(context and record.get("session_name") and all(
        record.get(key) == context.get(key)
        for key in ("session_name", "session_root", "host", "pid", "pid_start")))

