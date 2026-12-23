"""A Planner session the Product Owner starts from the Console, and its stop
(console-chat-images-and-model-switch design Decision 3, TASK-CIM-005).

`nogg ticket session-start --grant <id>` and `nogg ticket session-stop --grant <id>` decide here, with
every fact and every effect passed in; the wiring left with `nogg ticket` (TASK-T3R-008). The module never
reads a session, launches, sends or stops anything itself.

Start. The grant holds the agent, the tier, the length and SHA-256 of the text and the Console's
idempotency key; the text itself arrives only on standard input, as for a chat-send, and never reaches
an argument vector, a receipt or an audit line. A start is refused while `console.max_chat_sessions`
(an integer 1 to 3, default 2) Console-started sessions are live. It picks the planning id
`console-<8 hex>` and a kebab-case description from the text's first line (hidden characters removed,
at most 120 characters), runs `nogg session launch --role planning ... --agent <a> --tier <t>` (never
`--full-access`; the usage gate and the capacity admission of that launch apply) and then delivers the
text as the session's first message. A receipt under `<console state>/started-sessions/` names the
session, the planning id, the agent, the tier and the time. It is written `pending` before the launch,
so an interrupted call is never launched again: a repeated key answers the first result.

Stop. Only a session with a start receipt, of the planning role and the receipt's planning id, whose
launch (`started_at`) is the one the Product Owner saw, and that does not hold the canonical planning
lock, is stopped. The stop keeps the worktree; the operator or the orchestrator retires it.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import os
import re
import unicodedata
from typing import Any, Callable

import hidden_chars
from console_ids import SESSION_NAME

AGENTS = ("claude", "codex", "pi")
TIERS = ("routine", "standard", "complex")
MAX_CHAT_SESSIONS_DEFAULT = 2
MAX_CHAT_SESSIONS_RANGE = (1, 3)
RECEIPTS_DIR = "started-sessions"
MAX_RECEIPTS = 500
PLANNING_ID = re.compile(r"^console-[0-9a-f]{8}\Z")
TOKEN = re.compile(r"^[0-9a-f]{8}\Z")
DESCRIPTION_LIMIT = 120
DESCRIPTION_FALLBACK = "console-session"
TEXT_MAX_BYTES = 4096
DIGEST = re.compile(r"^[0-9a-f]{64}\Z")
KEY = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\Z")
# The `started_at` of a session record as the session list shows it: the launch the PO saw.
INSTANCE = re.compile(r"^[0-9T:.+\-Z]{1,50}\Z")
# `nogg session launch` exits with EX_TEMPFAIL when the usage gate refuses admission.
USAGE_DENIED_EXIT = 75
RESET = re.compile(r"\breset[s]?\b[^0-9]{0,20}(\d{4}-\d{2}-\d{2}[T ][0-9:]{5,8}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)")
LAUNCHED = re.compile(r"^launched (\S+)\s*$", re.MULTILINE)
EXCERPT_LIMIT = 300
LIVE_STATES = frozenset({"starting", "running", "idle"})


class Refused(Exception):
    """Nothing was started or stopped: a code, a message without the text, and extra fields."""

    def __init__(self, code: str, message: str, **extra: Any):
        super().__init__(message)
        self.code = code
        self.message = message
        self.extra = extra


@dataclass
class LaunchResult:
    code: int
    output: str = ""


def max_chat_sessions_of(config: Any) -> int:
    """`console.max_chat_sessions`: an integer 1 to 3, default 2. Any other value is refused, never replaced."""
    value = config.get("max_chat_sessions", MAX_CHAT_SESSIONS_DEFAULT) if isinstance(config, dict) \
        else MAX_CHAT_SESSIONS_DEFAULT
    low, high = MAX_CHAT_SESSIONS_RANGE
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise Refused("bad_config", f"console.max_chat_sessions in .nogging/config.json must be an integer "
                      f"from {low} to {high}; nothing was started", key="console.max_chat_sessions")
    return value


def description_of(text: Any) -> str:
    """The launch's `--description`: the text's first non-blank line, hidden characters removed, accents
    folded, in kebab case (the form `session launch` requires) and cut at a word to 120 characters."""
    line = next((item for item in str(text or "").splitlines() if item.strip()), "")
    line = hidden_chars.clean(line, replace=" ")
    folded = unicodedata.normalize("NFKD", line).encode("ascii", "ignore").decode("ascii").lower()
    kebab = ""
    for word in re.findall(r"[a-z0-9]+", folded):
        candidate = f"{kebab}-{word}" if kebab else word
        if len(candidate) > DESCRIPTION_LIMIT:
            if not kebab:
                kebab = word[:DESCRIPTION_LIMIT]
            break
        kebab = candidate
    return kebab or DESCRIPTION_FALLBACK


def planning_id_of(token: str) -> str:
    if not isinstance(token, str) or not TOKEN.fullmatch(token):
        raise ValueError("a planning id token is 8 lower-case hex characters")
    return f"console-{token}"


def launch_arguments(planning_id: str, description: str, agent: str, tier: str) -> list[str]:
    """The argument vector after `nogg`: always the supervised planning launch, never `--full-access`,
    and never the text."""
    return ["session", "launch", "--role", "planning", "--planning-id", planning_id,
            "--description", description, "--agent", agent, "--tier", tier]


def text_digest(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def check_start_fields(params: Any, text: Any) -> dict[str, Any]:
    """The grant's fields and the text from standard input, checked: a known agent and tier, a key, and
    a bounded, visible text that matches its confirmed length and digest."""
    if not isinstance(params, dict):
        raise Refused("bad_grant", "the grant holds no fields")
    if "text" in params:
        raise Refused("bad_grant", "a Console grant never holds the text; nothing was started")
    agent, tier, key = params.get("agent"), params.get("tier"), params.get("key")
    if agent not in AGENTS:
        raise Refused("bad_field", "a Console session runs on Claude, Codex or Pi")
    if tier not in TIERS:
        raise Refused("bad_field", "the tier is routine, standard or complex")
    if not isinstance(key, str) or not KEY.fullmatch(key):
        raise Refused("bad_field", "the idempotency key is not a lower-case UUID")
    if not isinstance(text, str) or not text.strip():
        raise Refused("text_required", "the first message is empty; nothing was started")
    size = len(text.encode("utf-8"))
    if size > TEXT_MAX_BYTES:
        raise Refused("too_long", f"a first message holds at most {TEXT_MAX_BYTES} bytes")
    if hidden_chars.has_hidden(text, keep_newline=True, keep_tab=True):
        raise Refused("bad_field", "the first message holds hidden or control characters")
    if text.lstrip()[:1] in ("!", "/"):
        raise Refused("command_prefix", "a message may not start with ! or /: the agent would run it as a command")
    length, digest = params.get("length"), params.get("digest")
    if isinstance(length, bool) or length != size or not isinstance(digest, str) or not DIGEST.fullmatch(digest) \
            or text_digest(text) != digest:
        raise Refused("bad_grant", "the text does not match its confirmed length and digest")
    return {"agent": agent, "tier": tier, "key": key, "length": size, "digest": digest, "text": text}


def receipt_issue(key: str) -> str:
    return hashlib.sha256(f"console-session-start\0{key}".encode("utf-8")).hexdigest()[:32]


def read_receipts(directory: Any, read: Callable[[Any, str], Any], *, limit: int = MAX_RECEIPTS) -> list[dict[str, Any]]:
    """The newest `limit` start receipts of the store; an unreadable one is skipped."""
    found = []
    try:
        with os.scandir(directory) as entries:
            for entry in entries:
                name = entry.name
                if name.endswith(".json") and len(name) == 37 and entry.is_file(follow_symlinks=False):
                    found.append((entry.stat(follow_symlinks=False).st_mtime_ns, name[:-5]))
    except OSError:
        return []
    found.sort(reverse=True)
    docs = []
    for _, issue in found[:limit]:
        try:
            doc = read(directory, issue)
        except Exception:
            continue
        if isinstance(doc, dict):
            docs.append(doc)
    return docs


def receipt_of_session(receipts: list[dict[str, Any]], session: str) -> dict[str, Any] | None:
    """The start receipt that names this session, or None."""
    for doc in receipts:
        if doc.get("state") == "launched" and doc.get("session") == session \
                and isinstance(doc.get("planning_id"), str) and PLANNING_ID.fullmatch(doc["planning_id"]):
            return doc
    return None


def started_digest(directory: Any, session: str, read: Callable[[Any, str], Any]) -> str | None:
    """TASK-HS3-005 (design Decision 4): the SHA-256 of the first message the Console's start receipt
    records for this session, or None. An unreadable store, or no launched receipt naming the session,
    matches nothing (fail closed)."""
    if directory is None or not isinstance(session, str) or not session:
        return None
    try:
        doc = receipt_of_session(read_receipts(directory, read), session)
    except Exception:
        return None
    if not doc or doc.get("first_message") == "failed":
        return None   # an undelivered first message is nobody's row
    digest = doc.get("digest")
    return digest if isinstance(digest, str) and DIGEST.fullmatch(digest) else None


def _when(now: datetime) -> str:
    return now.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _receipt(fields: dict[str, Any], state: str, at: str, **more: Any) -> dict[str, Any]:
    """A receipt: the target and the outcome, the length and digest. There is no field for the text."""
    doc = {"v": 1, "agent": fields["agent"], "tier": fields["tier"], "length": fields["length"],
           "digest": fields["digest"], "state": state, "at": at, **more}
    if fields.get("owner"):
        doc["owner"] = fields["owner"]
    return doc


def owner_of(owner: Any) -> str | None:
    """The login session a start belongs to: the grant's 16-hex session hash, or None."""
    return owner if isinstance(owner, str) and re.fullmatch(r"[0-9a-f]{16}", owner) else None


def repeat_result(prior: dict[str, Any], fields: dict[str, Any], *, owner: Any = None) -> dict[str, Any]:
    """The answer of a repeated key: the first result, and nothing launched. A pending or uncertain
    receipt (an interrupted call) is `unverified`, never launched again. A key of another login session
    (`owner`, the grant's session hash) conflicts."""
    if any(prior.get(name) != fields[name] for name in ("agent", "tier", "digest")) \
            or prior.get("owner") != owner_of(owner):
        raise Refused("idempotency_conflict", "this idempotency key was used for another start")
    state = prior.get("state")
    session = prior.get("session") if isinstance(prior.get("session"), str) else None
    return {"outcome": "repeat" if state == "launched" else "unverified", "session": session,
            "planning_id": prior.get("planning_id"), "agent": prior.get("agent"), "tier": prior.get("tier"),
            "first_message": prior.get("first_message"), "launched": [], "repeat": True}


@dataclass
class StartFacts:
    receipts: list[dict[str, Any]] = field(default_factory=list)
    # Whether a recorded session of this name is live; unknown liveness counts as live.
    live: Callable[[str], bool] = lambda name: True
    console_config: dict[str, Any] = field(default_factory=dict)
    # The recorded session of a planning id, for a pending or uncertain receipt that names none.
    session_of: Callable[[str], str | None] = lambda planning_id: None
    # Whether the runtime is listed and ready for the planning role at this tier (fails closed).
    ready: Callable[[str, str], bool] = lambda agent, tier: False
    now: datetime = field(default_factory=lambda: datetime.now(timezone.utc))


@dataclass
class StartEffects:
    launch: Callable[[list[str]], LaunchResult]
    deliver: Callable[[str, str], bool]
    write: Callable[[dict[str, Any]], None]
    remove: Callable[[], None]
    token: Callable[[], str]


def live_started(receipts: list[dict[str, Any]], live: Callable[[str], bool],
                 session_of: Callable[[str], str | None] = lambda planning_id: None) -> list[str]:
    """The live sessions the Console started: a launched receipt's session, and the recorded session of
    a pending or uncertain receipt's planning id (a start that may have launched one)."""
    names = []
    for doc in receipts:
        state = doc.get("state")
        if state == "launched":
            name = doc.get("session")
        elif state in ("pending", "uncertain") and isinstance(doc.get("planning_id"), str):
            name = session_of(doc["planning_id"])
        else:
            continue
        if isinstance(name, str) and name not in names and live(name):
            names.append(name)
    return names


def start_session(fields: dict[str, Any], facts: StartFacts, effects: StartEffects, *,
                  redact: Callable[[str], str] = lambda s: s, owner: Any = None) -> dict[str, Any]:
    """Start one Planner session and deliver its first message; returns the `data` document or raises
    Refused. The caller holds the start lock and has found no receipt for the key."""
    if not facts.ready(fields["agent"], fields["tier"]):
        raise Refused("agent_not_ready", "this runtime is not listed or not ready for a planning session here; "
                      "nothing was started")
    cap = max_chat_sessions_of(facts.console_config)
    running = live_started(facts.receipts, facts.live, facts.session_of)
    if len(running) >= cap:
        raise Refused("cap_reached", f"{len(running)} sessions started from the Console are live "
                      f"(console.max_chat_sessions is {cap}); stop one first. Nothing was started",
                      max_chat_sessions=cap, live=running)
    planning_id = planning_id_of(effects.token())
    description = description_of(fields["text"])
    at = _when(facts.now)
    if owner_of(owner):
        fields = {**fields, "owner": owner_of(owner)}
    # On record before the launch: an interrupted call is never launched twice.
    effects.write(_receipt(fields, "pending", at, planning_id=planning_id))
    launched = effects.launch(launch_arguments(planning_id, description, fields["agent"], fields["tier"]))
    found = LAUNCHED.search(launched.output or "")
    if launched.code == USAGE_DENIED_EXIT:
        # The usage gate refuses before anything starts: the key is free again.
        effects.remove()
        reset = RESET.search(launched.output or "")
        raise Refused("usage_denied", "the usage gate refused the launch for now; nothing was started",
                      **({"reset": reset.group(1)} if reset else {}))
    if launched.code != 0 or found is None:
        # Any other failure may have started a session: the receipt stays uncertain, so the key never
        # launches again and the cap counts it once its planning id names a live record.
        effects.write(_receipt(fields, "uncertain", at, planning_id=planning_id))
        raise Refused("launch_uncertain", "the launch did not confirm a session; nothing more is started "
                      "for this request. Check the session list", planning_id=planning_id)
    name = found.group(1)
    effects.write(_receipt(fields, "launched", at, planning_id=planning_id, session=name, first_message="pending"))
    try:
        sent = bool(effects.deliver(name, fields["text"]))
    except Exception:
        sent = False
    first = "sent" if sent else "failed"
    effects.write(_receipt(fields, "launched", at, planning_id=planning_id, session=name, first_message=first))
    return {"outcome": "launched", "session": name, "planning_id": planning_id, "description": description,
            "agent": fields["agent"], "tier": fields["tier"], "first_message": first, "launched": [name],
            "repeat": False}


def check_stop_fields(params: Any) -> dict[str, Any]:
    if not isinstance(params, dict) or set(params) != {"session", "instance", "confirmed"}:
        raise Refused("bad_grant", "a stop grant holds exactly the session, its launch and the confirmation")
    session, instance = params.get("session"), params.get("instance")
    if not isinstance(session, str) or not SESSION_NAME.fullmatch(session):
        raise Refused("bad_field", "the session is not a session name")
    if not isinstance(instance, str) or not INSTANCE.fullmatch(instance):
        raise Refused("bad_field", "name the launch the session list showed")
    if params.get("confirmed") is not True:
        raise Refused("confirmation_required", "confirm the stop first")
    return {"session": session, "instance": instance}


def check_stop(fields: dict[str, Any], receipt: dict[str, Any] | None, record: dict[str, Any] | None,
               lock: dict[str, Any] | None) -> None:
    """Refuse a session the Console did not start, a changed launch and the planning lock holder."""
    if receipt is None:
        raise Refused("not_console_started", "only a session the Console started is stopped here; nothing was stopped")
    if not isinstance(record, dict) or record.get("name") != fields["session"]:
        raise Refused("unknown_session", "no recorded session has that name")
    if record.get("role") != "planning" or record.get("planning_id") != receipt.get("planning_id"):
        raise Refused("not_console_started", "this session is not the one the Console started; nothing was stopped")
    if record.get("started_at") != fields["instance"]:
        raise Refused("stale", "the session was launched again after you saw it; nothing was stopped")
    lock = lock if isinstance(lock, dict) else {}
    # A held lock with no named holder may be this session's: refused as well (fail closed).
    if lock.get("held") and lock.get("session") in (fields["session"], None, ""):
        raise Refused("planning_lock_held", "the session holds the planning lock: ask it to run plan-end, or the "
                      "operator ends it. Nothing was stopped")
