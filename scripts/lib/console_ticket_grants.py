"""The write gate of `nogg ticket` (console-tickets design Decision 5).

Pure decisions with every fact passed in: the caller class (from the same
computation as `nogg api caller`), the caller's proven session record, the
grant directory and the clock. The module has no dependency on scripts/nogg;
`scripts/nogg` holds only the wiring.

A grant is a file `<console_state_dir>/grants/<32 hex>.json` that the Console
writes exclusively, mode 0600 in a 0700 directory, just before it runs `nogg
ticket <verb> --grant <id>`. Since console-board-actions Decision 2 it also holds the
act's own fields (`params`): the text of a create travels here, never in an argument vector, and
a command-line field must equal the grant's. It proves a human act in a logged-in browser:
only the Console writes into its state directory, and the launch profiles keep
agents out of it. `claim_grant` takes the file by an atomic rename, so a second
use finds nothing, checks every field against its own arguments and the clock,
and deletes it whatever the outcome.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import console_ids
from spec_ids import COMMIT_ABBREV as PLAN_COMMIT
import json
import os
from pathlib import Path
import re
import secrets
import stat as stat_module
from typing import Any, Callable

GRANT_ID = re.compile(r"^[0-9a-f]{32}\Z")
GRANT_TTL_SECONDS = 120
GRANT_MAX_BYTES = 32 * 1024
# Clock skew between the Console and nogg is tolerated this much, never more.
CLOCK_SKEW_SECONDS = 5
BEAD_ID = console_ids.BEAD_ID
GRANT_VERBS = ("plan", "release", "create", "move", "order", "accept", "reject", "rework", "settings", "roadmap", "queue",
               "answer", "intervene", "transfer", "automation", "chat-send", "orchestrator-model",
               "session-start", "session-stop")
ACTIONS = {"plan": "ticket.plan", "release": "ticket.release", "create": "ticket.create",
           "move": "ticket.move", "order": "ticket.order", "accept": "ticket.accept", "reject": "ticket.reject",
           "rework": "ticket.rework", "settings": "ticket.settings", "roadmap": "ticket.roadmap",
           "queue": "ticket.queue", "answer": "ticket.answer", "intervene": "ticket.intervene",
           "transfer": "ticket.transfer", "automation": "ticket.automation", "chat-send": "chat.send",
           "orchestrator-model": "ticket.orchestrator-model",
           "session-start": "session.start", "session-stop": "session.stop"}
TICKET_VERBS = ("plan", "release", "link", "create", "move", "order", "accept", "reject", "rework", "settings", "roadmap",
                "queue", "answer", "intervene", "transfer", "automation", "chat-send", "orchestrator-model", "session-start",
                "session-stop")
# Verbs that act on no existing ticket: their grant holds `ticket: null`.
NEW_TICKET_VERBS = ("create", "settings", "roadmap", "queue", "answer", "intervene", "transfer", "automation",
                    "chat-send", "orchestrator-model", "session-start", "session-stop")
# The fields a grant may carry in `params`, per action (design Decision 2).
GRANT_PARAMS = {
    "ticket.plan": (),
    # A reviewed release scope (console-product-workspace TASK-NCW-022): the tasks the owner
    # selected and the Lead access profile and cap the confirmation showed; nogg requires all three.
    "ticket.release": ("tasks", "access", "max_leads"),
    "ticket.create": ("title", "description", "type", "priority", "key"),
    "ticket.move": ("to", "reason"),
    "ticket.order": ("position", "other", "priority"),
    "ticket.accept": (),
    "ticket.reject": ("note", "key"),
    "ticket.rework": (),
    # A settings request (console-settings-and-polish Decision 3): one tier and harness, the
    # requested model and effort (a value or `table`), whether a Lead starts, and the key.
    "ticket.settings": ("tier", "agent", "model", "effort", "start_lead", "key"),
    # A move on the Roadmap's order of work (console-flow-and-graph Decision 6): the change, the
    # placement (`join`, `before`, `after`), the step it names and the plan version it was made on.
    "ticket.roadmap": ("change", "placement", "step", "version"),
    # A queue write (console-product-workspace §6): adopt the previewed roadmap revision, or move one
    # eligible change among its peers; each names the queue version it was made on.
    "ticket.queue": ("op", "version", "roadmap_version", "change", "position", "other"),
    # An answer to one worker question (console-product-workspace §7): the target the owner confirmed
    # (session, instance, Bead, observation) and the answer, an option's number or the owner's text.
    "ticket.answer": ("session", "instance", "bead", "observation", "kind", "option", "text"),
    # One confirmed same-task instruction or explicit stop, always bound to one live Lead launch.
    "ticket.intervene": ("action", "session", "instance", "bead", "task", "confirmed", "text", "worktree"),
    # A planner transfer (console-product-workspace TASK-NCW-020): the Console's receipt, the preview
    # digest the owner confirmed, the project, the target (`new` or the previewed ticket), the title
    # and the brief, the preview's exact shared text, which never travels in an argument.
    "ticket.transfer": ("receipt", "digest", "project", "target", "title", "brief"),
    # An automation write (console-product-workspace TASK-NCW-027): the op and the automation version it
    # was read at, then the op's own fields: the whole policy, a pause reason, or the ticket and the
    # release scope digest an enrolment binds. The target ticket travels here, never as `--ticket`.
    "ticket.automation": ("op", "version", "policy", "reason", "target", "digest"),
    # A planning-chat turn (console-product-workspace TASK-NCW-008): the chat, the client's request
    # id, the model and effort, and the SHA-256 of the message, which itself arrives on stdin.
    # A turn of another client than Pi (TASK-NCW-012) also names it: `runtime` (GRANT_PARAMS_OPTIONAL).
    "planner.turn": ("chat", "request", "provider", "model", "thinking", "message_sha256", "runtime"),
    # A query-only grant lets the owner preview one public query without granting general network access.
    "planner.research": ("chat", "query_sha256"),
    # One confirmed message to the recorded orchestrator (console-chat-send-and-voice Decision 2): the
    # target, the length and SHA-256 of the text, and the Console's idempotency key. The text itself
    # arrives only on standard input (console-chat-ux TASK-CCU-001); a grant that holds it is refused.
    # TASK-CIM-002: `images`, the ids of up to four images the owner attached (orchestrator only).
    "chat.send": ("session", "agent", "conversation", "length", "digest", "key", "images"),
    # The PO's orchestrator model choice: the tier (or `default`) travels only here, with the
    # owner's confirmation.
    "ticket.orchestrator-model": ("choice", "confirmed"),
    # A Planner session started from the Console (console-chat-images-and-model-switch Decision 3): the
    # agent, the tier, the length and SHA-256 of the first message and the key; the text arrives only on
    # standard input. Its stop names the session, the launch the owner saw and the confirmation.
    "session.start": ("agent", "tier", "length", "digest", "key"),
    "session.stop": ("session", "instance", "confirmed"),
}
# Fields an action may hold beside the ones GRANT_PARAMS_REQUIRED demands.
GRANT_PARAMS_OPTIONAL = {"planner.turn": ("runtime",), "chat.send": ("images",)}
# Actions whose grant must hold every one of its fields: the grant alone decides the act.
GRANT_PARAMS_REQUIRED = ("ticket.roadmap", "ticket.transfer", "planner.turn", "planner.research", "chat.send",
                         "ticket.orchestrator-model", "session.start", "session.stop")
# An answer's grant must name its whole target; the answer itself is `option` or `text`.
GRANT_PARAMS_TARGET = {"ticket.answer": ("session", "instance", "bead", "observation", "kind"),
                       "ticket.automation": ("op", "version"),
                       "ticket.intervene": ("action", "session", "instance", "bead", "task", "confirmed")}


class GateRefused(Exception):
    """A refusal with an error code of design Decision 6 and its extra fields."""

    def __init__(self, code: str, message: str, **extra: Any):
        super().__init__(message)
        self.code = code
        self.message = message
        self.extra = extra

    def document(self) -> dict[str, Any]:
        return {"code": self.code, "message": self.message, **self.extra}


def planning_id_owns_ticket(planning_id: Any, ticket: str) -> bool:
    """True when a planning id is the one `nogg ticket plan` gives this ticket:
    `ticket-<id>`, or `ticket-<id>-r<N>` for a retry (Decision 7), with the id in kebab
    case as every planning id is (`SPEC-ab12` -> `ticket-spec-ab12`). The same rule as
    the board's stage (console_api_tickets.is_planner_of), so the two never disagree."""
    if not isinstance(planning_id, str) or not BEAD_ID.match(ticket):
        return False
    from console_api_tickets import is_planner_of
    return is_planner_of({"role": "planning", "planning_id": planning_id}, ticket)


def check_gate(verb: str, caller_class: str, *, ticket: str | None, record: dict[str, Any] | None = None,
               grant_id: str | None = None, claim: Callable[[], dict[str, Any]] | None = None) -> str:
    """Run the class table of Decision 5 for one `nogg ticket` call.

    Returns how the call was let through (`operator`, `grant` or `planner`), or
    raises GateRefused. `claim` claims and checks the grant; it runs only for the
    `unknown` class, so a refused class never touches (or uses up) a grant.
    """
    if verb not in TICKET_VERBS:
        raise GateRefused("usage", f"not a ticket verb: {verb}")
    if verb in NEW_TICKET_VERBS:
        if ticket is not None:
            raise GateRefused("usage", f"nogg ticket {verb} takes no ticket id")
    elif not isinstance(ticket, str) or not BEAD_ID.match(ticket):
        raise GateRefused("unknown_ticket", "that is not a ticket id")
    if caller_class == "operator":
        return "operator"
    if verb in GRANT_VERBS and caller_class == "unknown":
        if not grant_id:
            raise GateRefused("not_allowed", f"nogg ticket {verb} needs the operator or a Console grant",
                              **{"class": "unknown"})
        if claim is None:
            raise GateRefused("bad_grant", "the grant cannot be checked")
        claim()
        return "grant"
    if verb == "link" and caller_class == "session" and isinstance(record, dict) \
            and record.get("role") == "planning" and planning_id_owns_ticket(record.get("planning_id"), ticket):
        return "planner"
    shown = caller_class if caller_class in ("operator", "unknown", "session", "orchestrator") else "unrecognised"
    raise GateRefused("not_allowed", f"nogg ticket {verb} is refused for the caller class {shown}",
                      **{"class": shown})


def _parse_time(value: Any) -> datetime | None:
    if not isinstance(value, str) or len(value) > 40:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo is not None else None


def _private_dir(path: Path, uid: int) -> None:
    try:
        info = os.lstat(path)
    except OSError:
        raise GateRefused("bad_grant", "there is no grant directory") from None
    if not stat_module.S_ISDIR(info.st_mode):
        raise GateRefused("bad_grant", "the grant directory is not a directory")
    if info.st_uid != uid or info.st_mode & 0o077:
        raise GateRefused("bad_grant", "the grant directory is not private to this user")


def claim_grant(grants_dir: Path, grant_id: str, *, action: str, ticket: str | None, plan_commit: str | None,
                now: Callable[[], datetime], uid: int | None = None) -> dict[str, Any]:
    """Claim, check and delete one grant; return its document or raise GateRefused.

    The order matters: the id is checked before any path is built; the file is
    renamed away before it is read, so two callers cannot both use it; the
    renamed file is opened without following a link and checked again by its
    descriptor; it is deleted before any field is judged, so a refused grant is
    gone as well.
    """
    if not isinstance(grant_id, str) or not GRANT_ID.match(grant_id):
        raise GateRefused("bad_grant", "a grant id is 32 lower-case hex characters")
    uid = os.getuid() if uid is None else uid
    grants_dir = Path(grants_dir)
    _private_dir(grants_dir, uid)
    path = grants_dir / f"{grant_id}.json"
    try:
        info = os.lstat(path)
    except OSError:
        raise GateRefused("bad_grant", "no such grant; it was used, has expired or was never made") from None
    if not stat_module.S_ISREG(info.st_mode):
        raise GateRefused("bad_grant", "the grant is not a regular file")
    if info.st_uid != uid or info.st_mode & 0o077:
        raise GateRefused("bad_grant", "the grant is not private to this user")
    claimed = grants_dir / f".claimed-{grant_id}-{secrets.token_hex(8)}"
    try:
        os.rename(path, claimed)
    except OSError:
        raise GateRefused("bad_grant", "no such grant; it was used, has expired or was never made") from None
    try:
        fd = os.open(claimed, os.O_RDONLY | os.O_NOFOLLOW | getattr(os, "O_NONBLOCK", 0))
    except OSError:
        _unlink(claimed)
        raise GateRefused("bad_grant", "the grant cannot be opened safely") from None
    try:
        held = os.fstat(fd)
        if not stat_module.S_ISREG(held.st_mode) or held.st_uid != uid or held.st_mode & 0o077:
            raise GateRefused("bad_grant", "the grant is not a private regular file")
        raw = os.read(fd, GRANT_MAX_BYTES + 1)
    finally:
        os.close(fd)
        _unlink(claimed)
    if len(raw) > GRANT_MAX_BYTES:
        raise GateRefused("bad_grant", "the grant is too large")
    try:
        doc = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise GateRefused("bad_grant", "the grant is not a JSON document") from None
    check_grant(doc, action=action, ticket=ticket, plan_commit=plan_commit, now=now())
    return doc


def check_grant(doc: Any, *, action: str, ticket: str | None, plan_commit: str | None, now: datetime) -> None:
    """Every field of a claimed grant against the call's own arguments and the clock."""
    if not isinstance(doc, dict):
        raise GateRefused("bad_grant", "the grant is not a JSON object")
    if doc.get("action") != action:
        raise GateRefused("bad_grant", "the grant was made for another action")
    if doc.get("ticket") != ticket:
        raise GateRefused("bad_grant", "the grant was made for another ticket")
    params = doc.get("params", {})
    if not isinstance(params, dict) or set(params) - set(GRANT_PARAMS.get(action, ())):
        raise GateRefused("bad_grant", "the grant holds fields its action does not take")
    optional = set(GRANT_PARAMS_OPTIONAL.get(action, ()))
    if action in GRANT_PARAMS_REQUIRED and set(params) - optional != set(GRANT_PARAMS[action]) - optional:
        raise GateRefused("bad_grant", "the grant does not hold every field of its action")
    if not set(GRANT_PARAMS_TARGET.get(action, ())) <= set(params):
        raise GateRefused("bad_grant", "the grant does not name its whole target")
    granted_commit = doc.get("plan_commit")
    if action == ACTIONS["release"]:
        # A release grant is consent to one plan commit: without one, a call without
        # --plan-commit would match it (None == None) and its scope would bind no plan.
        if granted_commit is None:
            raise GateRefused("bad_grant", "a release grant names the plan commit it was confirmed for")
        if not isinstance(granted_commit, str) or not PLAN_COMMIT.match(granted_commit):
            raise GateRefused("bad_grant", "the grant holds a malformed plan commit")
        if granted_commit != plan_commit:
            raise GateRefused("bad_grant", "the grant was made for another plan commit")
    elif granted_commit is not None:
        raise GateRefused("bad_grant", "a plan grant holds no plan commit")
    created, expires = _parse_time(doc.get("created_at")), _parse_time(doc.get("expires_at"))
    if created is None or expires is None:
        raise GateRefused("bad_grant", "the grant holds no valid times")
    now = now.astimezone(timezone.utc)
    deadline = min(expires, created + timedelta(seconds=GRANT_TTL_SECONDS))
    if (created - now).total_seconds() > CLOCK_SKEW_SECONDS:
        raise GateRefused("bad_grant", "the grant was made in the future")
    if now >= deadline:
        raise GateRefused("bad_grant", "the grant has expired")


def _unlink(path: Path) -> None:
    try:
        os.unlink(path)
    except OSError:
        pass


def _same(given: Any, granted: Any) -> bool:
    # A flag is text; a grant's priority is a JSON integer: "1" equals 1, and nothing else does.
    if isinstance(granted, int) and not isinstance(granted, bool) and isinstance(given, str):
        return given == str(granted)
    return given == granted


def bind_params(doc: dict[str, Any] | None, given: dict[str, Any]) -> dict[str, Any]:
    """The act's fields (design Decision 2). Without a grant they are the command-line fields.
    With one they are the grant's `params`, and any field also given on the command line must
    equal the grant's, or the answer is `bad_grant`: a grant cannot be replayed for another act."""
    if doc is None:
        return dict(given)
    granted = doc.get("params", {})
    if not isinstance(granted, dict):
        raise GateRefused("bad_grant", "the grant holds no fields")
    for name, value in given.items():
        if name not in granted or not _same(value, granted[name]):
            raise GateRefused("bad_grant", f"the {name} on the command line is not the grant's")
    return dict(granted)
