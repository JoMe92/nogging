"""Per-agent concurrent-session ceilings for one project on one host.

`session_limits` in `.nogging/config.json` is optional:

    "session_limits": {"max_sessions": {"claude": 3, "codex": 2},
                       "exclude_roles": ["orchestrator"]}

An agent without a ceiling is not limited. A ceiling counts the project's
managed sessions of that agent on this host: active records whose backend
session is live or whose liveness is unknown, plus launches admitted but not
yet running. It is not an account-wide or cross-host quota, it does not read
provider usage and it does not touch test slots.

Admission happens under one exclusive lock in the canonical checkout. A
pending launch holds a kernel lock on its owner file, so a launcher that dies
releases its claim on the next admission; an entry this module cannot read is
kept and counted, never guessed away. Nothing here stops a session: a lowered
ceiling only refuses further starts.
"""
import fcntl
import json
import os
import tempfile
import uuid
from pathlib import Path

AGENTS = ("claude", "codex", "antigravity", "pi")
ROLE_GROUPS = ("lead", "planning", "specialist", "loop", "orchestrator")
DEFAULT_EXCLUDE = ["orchestrator"]
MAX_CEILING = 64
ACTIVE_STATES = ("starting", "running", "idle")
SCOPE = "this project on this host; not an account-wide or cross-host quota"


class LimitDenied(RuntimeError):
    """A launch the ceiling of its agent refuses."""


def limits_config(raw):
    """The validated `session_limits` block. Absent means no ceiling at all;
    a defect raises ValueError so a launch refuses instead of running unlimited."""
    if raw is None:
        return {"max_sessions": {}, "exclude_roles": list(DEFAULT_EXCLUDE)}
    if not isinstance(raw, dict):
        raise ValueError("session_limits must be an object")
    unknown = sorted(k for k in raw if k not in ("max_sessions", "exclude_roles", "//"))
    if unknown:
        raise ValueError(f"unknown key {unknown[0]!r}")
    caps = raw.get("max_sessions", {})
    if not isinstance(caps, dict):
        raise ValueError("max_sessions must map an agent to a positive integer")
    for agent, cap in caps.items():
        if agent not in AGENTS:
            raise ValueError(f"max_sessions: unknown agent {agent!r} (one of {', '.join(AGENTS)})")
        if isinstance(cap, bool) or not isinstance(cap, int) or not 1 <= cap <= MAX_CEILING:
            raise ValueError(f"max_sessions.{agent} must be an integer from 1 to {MAX_CEILING}, got {cap!r}")
    excluded = raw.get("exclude_roles", DEFAULT_EXCLUDE)
    if not isinstance(excluded, list) or any(role not in ROLE_GROUPS for role in excluded):
        raise ValueError(f"exclude_roles must list roles from {', '.join(ROLE_GROUPS)}")
    return {"max_sessions": dict(caps), "exclude_roles": list(dict.fromkeys(excluded))}


def role_group(role):
    role = role or "lead"
    return "specialist" if role.startswith("specialist:") else role


def ceiling(config, agent, role):
    """The ceiling that covers a launch of `agent` in `role`, or None."""
    if role_group(role) in config["exclude_roles"]:
        return None
    return config["max_sessions"].get(agent)


def counted_sessions(records, alive, unknown, agent, config):
    """`(live, uncertain)` names of the sessions a ceiling of `agent` counts:
    covered active records whose backend reports them live, and those whose
    liveness is unknown. A record proved gone counts nothing."""
    live, uncertain = set(), set()
    for rec in records:
        name = rec.get("name")
        if (not name or (rec.get("agent") or "claude") != agent
                or rec.get("state") not in ACTIVE_STATES
                or role_group(rec.get("role")) in config["exclude_roles"]):
            continue
        if name in alive:
            live.add(name)
        elif name in unknown:
            uncertain.add(name)
    return live, uncertain - live


def describe_denial(agent, used, cap, uncertain=0, pending=0):
    parts = [f"{used} of {cap} {agent} session(s) in use"]
    detail = []
    if pending:
        detail.append(f"{pending} starting")
    if uncertain:
        detail.append(f"{uncertain} with unknown liveness counted as live")
    if detail:
        parts.append(f"({', '.join(detail)})")
    return (f"session limit: {' '.join(parts)} ({SCOPE}); "
            f"session_limits.max_sessions.{agent} refuses another {agent} launch; "
            f"stop or let one end, or raise the ceiling; no other agent is chosen and nothing is queued")


class Ledger:
    """Pending launch reservations, serialized under `root/ledger.lock`."""

    def __init__(self, root):
        self.root = Path(root)
        self.pending = {}

    def _owner_alive(self, owner):
        """True while the launcher holds its owner lock; a missing owner file
        or a lock this process can take proves the launcher gone."""
        try:
            descriptor = os.open(self.root / owner, os.O_RDONLY)
        except FileNotFoundError:
            return False
        except OSError:
            return True
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return False
        except BlockingIOError:
            return True
        finally:
            os.close(descriptor)

    @staticmethod
    def _understood(entry):
        return (isinstance(entry, dict) and entry.get("agent") in AGENTS
                and isinstance(entry.get("owner"), str)
                and os.path.basename(entry["owner"]) == entry["owner"]
                and entry["owner"].endswith(".owner")
                and (entry.get("session") is None or isinstance(entry.get("session"), str)))

    def _transaction(self, action, readonly=False):
        ledger = self.root / "ledger.json"
        if readonly and not ledger.exists():
            return action({}, [])
        if not readonly:
            self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        lock_path = self.root / "ledger.lock"
        if readonly:
            fd = os.open(lock_path if lock_path.exists() else ledger, os.O_RDONLY)
        else:
            fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
        with os.fdopen(fd, "r" if readonly else "a+") as lock:
            fcntl.flock(lock, fcntl.LOCK_SH if readonly else fcntl.LOCK_EX)
            try:
                entries = json.loads(ledger.read_text())
            except FileNotFoundError:
                entries = {}
            except (OSError, ValueError):
                entries = None
            if not isinstance(entries, dict):
                raise RuntimeError(f"session limit ledger {ledger} is unreadable; launch refused "
                                   "(it is kept as evidence: inspect it, then remove it once no launch is running)")
            kept, opaque, dropped = {}, [], []
            for token, entry in entries.items():
                if not self._understood(entry):
                    kept[token] = entry          # ambiguous evidence: retained and counted
                    opaque.append(token)
                elif self._owner_alive(entry["owner"]):
                    kept[token] = entry
                else:
                    dropped.append(entry["owner"])
            result = action(kept, opaque)
            if readonly:
                return result
            temporary = None
            try:
                with tempfile.NamedTemporaryFile("w", dir=self.root, delete=False) as stream:
                    temporary = Path(stream.name)
                    json.dump(kept, stream, sort_keys=True)
                    stream.flush()
                    os.fsync(stream.fileno())
                os.replace(temporary, ledger)
                temporary = None
            finally:
                if temporary:
                    temporary.unlink(missing_ok=True)
            for owner in dropped:
                (self.root / owner).unlink(missing_ok=True)
            return result

    @staticmethod
    def _pending(entries, opaque, agent, counted):
        """Pending reservations of `agent` not already counted as a record, plus
        every entry that cannot be read, whatever its agent."""
        return [token for token, entry in entries.items()
                if token in opaque or (entry["agent"] == agent and entry.get("session") not in counted)]

    def usage(self, agent, counter):
        """Read-only `(live, uncertain, pending)` counts for diagnostics."""
        def action(entries, opaque):
            live, uncertain = counter()
            return len(live), len(uncertain), len(self._pending(entries, opaque, agent, live | uncertain))
        try:
            return self._transaction(action, readonly=True)
        except FileNotFoundError:
            live, uncertain = counter()
            return len(live), len(uncertain), 0

    def admit(self, agent, role, cap, counter):
        """Reserve one slot of `agent` or raise LimitDenied. `counter` is called
        under the lock and returns the `(live, uncertain)` session names, so the
        recheck of live state and the reservation are one step."""
        def action(entries, opaque):
            live, uncertain = counter()
            pending = self._pending(entries, opaque, agent, live | uncertain)
            used = len(live) + len(uncertain) + len(pending)
            if used >= cap:
                raise LimitDenied(describe_denial(agent, used, cap, len(uncertain), len(pending)))
            token = uuid.uuid4().hex
            owner = f"{token}.owner"
            descriptor = os.open(self.root / owner, os.O_CREAT | os.O_EXCL | os.O_RDWR, 0o600)
            try:
                fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BaseException:
                os.close(descriptor)
                (self.root / owner).unlink(missing_ok=True)
                raise
            self.pending[token] = descriptor
            entries[token] = {"agent": agent, "role": role_group(role), "owner": owner, "session": None}
            return {"decision": "admitted", "reservation_id": token, "agent": agent,
                    "max_sessions": cap, "in_use": used}
        return self._transaction(action)

    def bind(self, token, name):
        """Name the session record a reservation became, so the record and the
        reservation are counted once while the session starts."""
        def action(entries, _opaque):
            if token in entries:
                entries[token]["session"] = name
        self._transaction(action)

    def release(self, token):
        """Drop a reservation: the launch failed, or its session record now
        counts on its own. The owner lock goes last, so no other admission
        ever sees the slot free while the reservation is still listed."""
        def action(entries, _opaque):
            entry = entries.pop(token, None)
            return entry and entry["owner"]
        try:
            owner = self._transaction(action)
        finally:
            descriptor = self.pending.pop(token, None)
            if descriptor is not None:
                os.close(descriptor)
        if owner:
            (self.root / owner).unlink(missing_ok=True)

