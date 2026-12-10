"""The decisions behind `nogg ticket plan` and `nogg ticket link` (console-tickets
design Decisions 6 and 7).

Pure functions with every fact and every effect passed in: the ticket Bead as `bd
show` printed it, the session records and their liveness, the planning lock, the
Console settings, the clock, and the calls that launch, kick off, label and note.
The module has no dependency on scripts/nogg, which holds only the wiring. The
gate of console_ticket_grants runs before any function here.

`plan_ticket` never waits, retries or forces: a live planner of the ticket is the
answer, a held planning lock is a refusal, and anything else launches one planner
through `nogg session launch` (whose routing and usage admission decide the
runtime) and kicks it off with the ticket instruction.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import re
import unicodedata
from typing import Any, Callable

from console_api_tickets import (CHANGE_NAME, LINK_PREFIX, is_planner_of, kind_of, link_of,
                                 planner_prefix)
from console_ticket_grants import BEAD_ID, GateRefused

DESCRIPTION_LIMIT = 40
ACCESS_VALUES = ("default", "full-access")
# `nogg session launch` exits with EX_TEMPFAIL when the usage gate refuses admission.
USAGE_DENIED_EXIT = 75
EXCERPT_LIMIT = 300
LAUNCHED = re.compile(r"^launched (\S+)\s*$", re.MULTILINE)
RESET = re.compile(r"\breset[s]?\b[^0-9]{0,20}(\d{4}-\d{2}-\d{2}[T ][0-9:]{5,8}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)")
# The live record states of a session (console_api_tickets.ACTIVE_STATES).
LIVE_STATES = frozenset({"starting", "running", "idle"})


class Refused(GateRefused):
    """A ticket verb's refusal with an error code of design Decision 6."""


@dataclass
class LaunchResult:
    """What one `nogg session launch` call did: its exit code and printed output."""
    code: int
    output: str = ""


@dataclass
class PlanFacts:
    """Every fact `plan_ticket` decides from."""
    ticket: str
    bead: dict[str, Any] | None
    records: list[dict[str, Any]] = field(default_factory=list)
    planning_lock: dict[str, Any] = field(default_factory=dict)
    console_config: dict[str, Any] = field(default_factory=dict)
    now: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    # How the gate let the call through: `operator` or `grant` (the Console).
    via: str = "operator"
    live: Callable[[dict[str, Any]], bool] = lambda record: record.get("state") in LIVE_STATES


@dataclass
class PlanEffects:
    """The calls `plan_ticket` may make, in this order and only these."""
    launch: Callable[[list[str]], LaunchResult]
    kickoff: Callable[[str, str], bool]
    note: Callable[[str], None]


def kebab_description(title: Any) -> str:
    """The `--description` of a ticket's planner: its title in kebab case, at most 40
    characters, or `ticket` when the title has no letters (Decision 7). Accents are
    folded to their base letter; every other character separates words."""
    text = unicodedata.normalize("NFKD", title if isinstance(title, str) else "")
    text = text.encode("ascii", "ignore").decode("ascii").lower()
    if not re.search(r"[a-z]", text):
        return "ticket"
    words = re.findall(r"[a-z0-9]+", text)
    kebab = ""
    for word in words:
        candidate = f"{kebab}-{word}" if kebab else word
        if len(candidate) > DESCRIPTION_LIMIT:
            if not kebab:
                kebab = word[:DESCRIPTION_LIMIT]
            break
        kebab = candidate
    return kebab or "ticket"


def planner_records(records: list[dict[str, Any]], ticket: str) -> list[dict[str, Any]]:
    """The planning session records of one ticket, oldest first."""
    found = [rec for rec in records if isinstance(rec, dict) and is_planner_of(rec, ticket)]
    return sorted(found, key=lambda rec: (str(rec.get("started_at") or ""), str(rec.get("name") or "")))


def planning_id_for(ticket: str, earlier: int) -> str:
    """`ticket-<id>` for the first planner, `ticket-<id>-r<N>` for a retry, where N
    counts the earlier planner records plus one (Decision 7)."""
    base = planner_prefix(ticket)
    return base if earlier == 0 else f"{base}-r{earlier + 1}"


def access_of(config: dict[str, Any], key: str) -> str:
    """A Console access setting; anything but the two known values is `default`."""
    value = config.get(key, "default") if isinstance(config, dict) else "default"
    return value if value in ACCESS_VALUES else "default"


def launch_arguments(ticket: str, planning_id: str, description: str, access: str) -> list[str]:
    """The argument vector after `nogg`: always the supervised launch path."""
    argv = ["session", "launch", "--role", "planning", "--planning-id", planning_id,
            "--description", description, "--bead", ticket]
    if access == "full-access":
        argv.append("--full-access")
    return argv


def kickoff_text(ticket: str, title: Any) -> str:
    """The planner's first message (Decision 7): the ticket, how to read it, to plan it
    as a change, and to link the change before `plan-end`."""
    shown = " ".join(title.split()) if isinstance(title, str) and title.strip() else "(no title)"
    shown = shown.replace('"', "'")[:200]
    return (f'Plan human ticket {ticket} "{shown}" as an OpenSpec change. '
            f"Read the ticket first with `bd show {ticket}`. Plan it by the usual planning steps. "
            f"After committing the change and before `plan-end`, run "
            f"`./scripts/nogg ticket link {ticket} --change <change>` with the change's name, "
            f"so the ticket shows its plan.")


def _excerpt(output: str, redact: Callable[[str], str]) -> str:
    text = " ".join(redact(output or "").split())
    return text[-EXCERPT_LIMIT:]


def _check_ticket(ticket: str, bead: dict[str, Any] | None) -> dict[str, Any]:
    if not isinstance(ticket, str) or not BEAD_ID.match(ticket) or not isinstance(bead, dict):
        raise Refused("unknown_ticket", "no ticket has that id")
    if bead.get("id") not in (None, ticket):
        raise Refused("unknown_ticket", "Beads answered with another ticket")
    if kind_of(bead) == "execution":
        raise Refused("not_a_ticket", f"{ticket} is an execution Bead of a planned change, not a human ticket")
    if bead.get("status") == "closed":
        raise Refused("ticket_closed", f"ticket {ticket} is closed")
    return bead


def plan_ticket(facts: PlanFacts, effects: PlanEffects, *, redact: Callable[[str], str] = lambda s: s) -> dict[str, Any]:
    """Hand one human ticket to a planner (Decision 7); returns the `data` document or
    raises Refused. Nothing is launched twice and nothing waits."""
    bead = _check_ticket(facts.ticket, facts.bead)
    ticket = facts.ticket
    linked = link_of(bead)
    if linked:
        raise Refused("ticket_linked", f"ticket {ticket} already has a plan: change {linked}", change=linked)
    planners = planner_records(facts.records, ticket)
    access = access_of(facts.console_config, "planning_access")
    running = [rec for rec in planners if facts.live(rec)]
    if running:
        name = str(running[-1].get("name"))
        return {"ticket": ticket, "outcome": "running", "session": name,
                "planning_id": running[-1].get("planning_id"), "launched": [], "access": access}
    lock = facts.planning_lock if isinstance(facts.planning_lock, dict) else {}
    if lock.get("held"):
        owner = lock.get("session") or "unknown"
        raise Refused("planning_lock_held", f"the planning lock is held by {owner}; press again once it is free",
                      owner=owner)
    planning_id = planning_id_for(ticket, len(planners))
    description = kebab_description(bead.get("title"))
    launched = effects.launch(launch_arguments(ticket, planning_id, description, access))
    if launched.code == USAGE_DENIED_EXIT:
        found = RESET.search(launched.output or "")
        extra = {"reset": found.group(1)} if found else {}
        raise Refused("usage_denied", _excerpt(launched.output, redact) or "the usage gate refused the launch",
                      **extra)
    name_match = LAUNCHED.search(launched.output or "")
    if launched.code != 0 or name_match is None:
        raise Refused("launch_failed", _excerpt(launched.output, redact) or "nogg session launch failed")
    name = name_match.group(1)
    kicked = bool(effects.kickoff(name, kickoff_text(ticket, bead.get("title"))))
    when = facts.now.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    source = "from the Console" if facts.via == "grant" else "by the operator"
    note = f"handed to planner {name} {source} at {when}"
    if not kicked:
        note += "; the kickoff did not reach it: send it with `nogg session kickoff`"
    effects.note(note)
    return {"ticket": ticket, "outcome": "launched", "session": name, "planning_id": planning_id,
            "description": description, "launched": [name], "kickoff": "sent" if kicked else "failed",
            "access": access}


@dataclass
class LinkFacts:
    """Every fact `link_ticket` decides from."""
    ticket: str
    change: Any
    bead: dict[str, Any] | None
    # How the gate let the call through: `operator` or `planner`, and the planner's name.
    via: str = "operator"
    session: str | None = None
    change_exists: Callable[[str], bool] = lambda name: False


@dataclass
class LinkEffects:
    """`labels(remove, add)` replaces the link labels in one `bd` call; `note` appends."""
    labels: Callable[[list[str], str], None]
    note: Callable[[str], None]


def link_ticket(facts: LinkFacts, effects: LinkEffects) -> dict[str, Any]:
    """Link a human ticket to its OpenSpec change (Decision 6): a kebab-case name with a
    directory under `openspec/changes/`; every earlier `nogg:change:` label is replaced."""
    change = facts.change
    if not isinstance(change, str) or not CHANGE_NAME.fullmatch(change) or len(change) > 120:
        raise Refused("unknown_change", "a change name is kebab case, like board-filters")
    bead = _check_ticket(facts.ticket, facts.bead)
    if not facts.change_exists(change):
        raise Refused("unknown_change", f"there is no directory openspec/changes/{change}")
    label = LINK_PREFIX + change
    current = [item for item in bead.get("labels") or [] if isinstance(item, str) and item.startswith(LINK_PREFIX)]
    if current == [label]:
        return {"ticket": facts.ticket, "change": change, "changed": False, "replaced": []}
    replaced = [item for item in current if item != label]
    effects.labels(replaced, label)
    who = f"planner {facts.session}" if facts.via == "planner" and facts.session else "the operator"
    effects.note(f"linked to change {change} by {who}")
    return {"ticket": facts.ticket, "change": change, "changed": True,
            "replaced": [item[len(LINK_PREFIX):] for item in replaced]}
