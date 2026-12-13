"""`nogg api tickets`, `ticket` and `roadmap`: the read-only board, one ticket and the roadmap.

Design Decisions 1 to 3 of `console-tickets`. Like the other `console_api_*` modules this one
imports nothing from scripts/nogg: the CLI hands in every reader (the Beads answers, the session
records with their live status, the planning lock, the configuration, the OpenSpec tree, the
`develop` ref and the clock), so the data contract stays testable and nothing here can write.

Privacy: no answer carries a field that names a person (owner, creator, assignee, closer or any
actor); every free-text field goes through the redactor and the secret scrubber, loses its control
characters except line breaks, and has every email address replaced by `<address>`.
"""
from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from console_api import record_open, session_entry as _session_entry
from console_roadmap_plan import is_plan_record, order_section
import console_automation as automation
import console_queue as queue
import release_scope as scopes

BEAD_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")
CHANGE_NAME = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
# The look-behind keeps a long run of word characters linear: a match cannot restart inside it.
EMAIL = re.compile(r"(?<![\w.%+\-])[\w.%+\-]+@[\w\-]+(?:\.[\w\-]+)+")
STATUSES = ("open", "in_progress", "blocked", "deferred", "closed")
CLOSED_WINDOW = timedelta(days=14)
CLOSED_LIMIT = 100
FIELD_LIMIT = 16 * 1024
ARCHIVED_LIMIT = 10
SUMMARY_LIMIT = 300
TASK_LIMIT = 200
DEFAULT_MAX_LEADS = 5
ACCESS_VALUES = ("default", "full-access")
LINK_PREFIX = "nogg:change:"
RANK_KEY = "nogg_rank"
# A rank is a non-negative integer that fits in a JSON number of every reader.
RANK_MAX = 2 ** 53 - 1
CHANGE_PREFIX = "openspec:change:"
TASK_PREFIX = "openspec:task:"
FOLLOWUP = "openspec:followup"
TASK_LINE = re.compile(r"^- \[(?P<mark>[ xX])\] (?P<id>TASK-[A-Z0-9]+-\d+)\b(?P<rest>.*)$")
TASK_ID = re.compile(r"^TASK-[A-Z0-9]+-\d+$")
CANDIDATE_LIMIT = 5
TAG = re.compile(r"\[([^\]\n]{1,40})\]")
SIZE_TAG = re.compile(r"^~\s*(\d+)\s*loc\b")
TIERS = frozenset({"fast", "routine", "standard", "complex"})
ARCHIVE_NAME = re.compile(r"^(\d{4}-\d{2}-\d{2})-(.+)$")
FLOW_WINDOW = timedelta(days=7)
BLOCKER_LIMIT = 20


class BeadsUnavailable(Exception):
    """Beads did not answer (Dolt down, `bd` missing or failing). Never starts anything."""


class UnknownTicket(Exception):
    """An unknown or malformed ticket id."""


@dataclass
class Sources:
    """Everything the verbs read. A reader that cannot answer raises; nothing here writes."""
    beads: Callable[[], list]                       # `bd list --status all --limit 0 --json`
    ready: Callable[[], list]                       # `bd ready --json`
    records: Callable[[], list]                     # session records of this checkout
    classify: Callable[[dict], dict]                # live classification of one record
    latest_signal: Callable[[dict], dict | None]    # newest done/blocked signal of one record
    planning_lock: Callable[[], dict]               # {"held": bool, "session": str | None}
    console_config: Callable[[], dict]              # the `console` object of the configuration
    changes: Callable[[], list]                     # [{name, proposal, tasks}] without archive/
    planned_at: Callable[[str], str | None]         # newest planning commit time of a change
    on_develop: Callable[[str], bool]               # the change exists on local `develop`
    archived: Callable[[], list]                    # archive directory names
    redact: Callable[[str], str]
    scrub_secrets: Callable[[str], str]
    now: Callable[[], datetime] = field(default_factory=lambda: (lambda: datetime.now(timezone.utc)))
    # The latest local `develop` commit that touched a change: the plan a release confirms.
    plan_commit: Callable[[str], str | None] = field(default_factory=lambda: (lambda name: None))
    session_entry: Callable[..., dict] = field(default_factory=lambda: _session_entry)
    # Group B3 (TASK-TKT-006): `results(beads, clean)` builds the `results` section from the
    # change's Beads ({bead_id, notes, signal}); None leaves the section out.
    results: Callable[[list, Callable[[str], str | None]], dict] | None = None
    # workspace-delivery-trust Decision 2: `plan_compare(change, released, current)` answers the
    # informational comparison of the released and the current plan tree
    # (console_ticket_compare.Comparer.compare); None leaves `plan.comparison` out.
    plan_compare: Callable[[str, str | None, str | None], dict] | None = None
    # TASK-NCW-021: proof against the base implementation worktrees actually use. The answer is
    # informational in the ticket view and is also required by the release writer.
    worker_base: Callable[[str, str | None], dict] = field(default_factory=lambda: (lambda change, commit: {
        "status": "unavailable", "reason": "base_unavailable", "base_ref": "origin/develop"}))
    # Read the approved brief comment for an existing-target transfer; new-target briefs live in
    # the ticket description. This is read-only and never puts owner text on an argv.
    ticket_comments: Callable[[str], list] | None = None
    # TASK-NCW-027: the usage and setup facts an enabled automation policy checks, `{loops, tokens_today,
    # quota}` (console_automation.AutomationFacts); asked only while the policy is enabled.
    automation_inputs: Callable[[], dict] | None = None
    # The automation signing key and high-water mark (`{key, high_water}`, automation_key); None, or a reader
    # that fails, leaves the key out, so any stored automation state reads as unreadable.
    automation_key: Callable[[], dict] | None = None


# --- text ---------------------------------------------------------------------------------

def _plain(value: str, keep_newlines: bool) -> str:
    """Drop control and invisible format characters (a name or an address can hide behind them)."""
    value = value.replace("\r\n", "\n").replace("\r", "\n").replace("\t", " ")
    return "".join(ch for ch in value
                   if (ch == "\n" and keep_newlines) or
                   (unicodedata.category(ch) not in ("Cc", "Cf", "Zl", "Zp") and ch != "\x7f"))


def _guard(value: str, src: Sources) -> str:
    """Addresses replaced, then the redactor and the secret scrubber, on text that is already plain."""
    return src.scrub_secrets(src.redact(EMAIL.sub("<address>", value)))


def line(value: Any, src: Sources, limit: int = 300) -> str | None:
    """One line: controls removed, addresses replaced, redacted, scrubbed, whitespace flattened."""
    if not isinstance(value, str):
        return None
    flat = _plain(value[:limit * 4].replace("\n", " "), False)
    return " ".join(_guard(flat, src).split())[:limit]


def _fit(value: str, limit: int, tail: bool) -> str:
    raw = value.encode("utf-8", "replace")
    if len(raw) <= limit:
        return value
    return (raw[-limit:].decode("utf-8", "ignore") if tail else raw[:limit].decode("utf-8", "ignore"))


def tail_text(value: Any, src: Sources, limit: int = FIELD_LIMIT) -> tuple[str | None, bool]:
    """The last `limit` bytes of `value`, cleaned; the flag says that something was cut.

    A window twice the limit is cleaned and scrubbed first and the cut is made afterwards, so a
    secret or address that straddles the cut is judged whole. The window's first, possibly partial,
    line is dropped."""
    if not isinstance(value, str):
        return None, False
    raw = value.encode("utf-8", "replace")
    cut = len(raw) > limit
    if cut:
        window = raw[-limit * 2:].decode("utf-8", "ignore")
        if len(raw) > limit * 2:
            newline = window.find("\n", 0, 4096)
            window = window[newline + 1:] if newline >= 0 else window[512:]
    else:
        window = value
    return _fit(_guard(_plain(window, True), src), limit, True), cut


def head_text(value: Any, src: Sources, limit: int = FIELD_LIMIT) -> tuple[str | None, bool]:
    """The first `limit` bytes of `value`, cleaned from a window twice as long."""
    if not isinstance(value, str):
        return None, False
    raw = value.encode("utf-8", "replace")
    window = raw[:limit * 2].decode("utf-8", "ignore")
    return _fit(_guard(_plain(window, True), src), limit, False), len(raw) > limit


# --- Beads --------------------------------------------------------------------------------

def _labels(bead: dict) -> list[str]:
    raw = bead.get("labels")
    return [item for item in raw if isinstance(item, str)] if isinstance(raw, list) else []


def kind_of(bead: dict) -> str:
    """`execution` for a Bead that carries a planned task, else a human `ticket`."""
    for label in _labels(bead):
        if label.startswith(TASK_PREFIX) or label == FOLLOWUP or label.startswith(FOLLOWUP + ":"):
            return "execution"
    return "ticket"


def task_id_of(bead: dict) -> str | None:
    for label in _labels(bead):
        if label.startswith(TASK_PREFIX):
            return label[len(TASK_PREFIX):] or None
    return None


def link_of(bead: dict) -> str | None:
    """The change a human ticket is linked to (label `nogg:change:<change>`)."""
    found = [label[len(LINK_PREFIX):] for label in _labels(bead) if label.startswith(LINK_PREFIX)]
    found = [name for name in found if CHANGE_NAME.fullmatch(name)]
    return sorted(found)[-1] if found else None


def metadata_of(bead: dict) -> dict:
    """A Bead's metadata as an object: `bd` prints it as an object or as a JSON string."""
    metadata = bead.get("metadata")
    if isinstance(metadata, str):
        try:
            metadata = json.loads(metadata)
        except ValueError:
            return {}
    return metadata if isinstance(metadata, dict) else {}


def rank_of(bead: dict) -> int | None:
    """A human ticket's board rank, the `nogg_rank` metadata (console-board-actions Decision 1):
    a non-negative integer, or digits as text; anything else, and every execution Bead, has none."""
    if kind_of(bead) != "ticket":
        return None
    raw = metadata_of(bead).get(RANK_KEY)
    if isinstance(raw, str) and re.fullmatch(r"[0-9]{1,16}", raw.strip()):
        raw = int(raw.strip())
    if isinstance(raw, bool) or not isinstance(raw, int) or not 0 <= raw <= RANK_MAX:
        return None
    return raw


def _priority(bead: dict) -> int | None:
    value = bead.get("priority")
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def board_key(bead: dict) -> tuple:
    """The place of a Bead within its column: ranked human tickets in rank order, then the
    others by priority (none last) and id."""
    rank = rank_of(bead)
    if rank is not None:
        return (0, rank, bead.get("id", ""))
    priority = _priority(bead)
    return (1, priority if priority is not None else 99, bead.get("id", ""))


def column_of(bead: dict) -> str:
    status = bead.get("status")
    return status if status in STATUSES else "open"


def change_of(bead: dict) -> str | None:
    """The change of an execution Bead (label `openspec:change:<change>`)."""
    for label in _labels(bead):
        if label.startswith(CHANGE_PREFIX):
            name = label[len(CHANGE_PREFIX):]
            return name if CHANGE_NAME.fullmatch(name) else None
    return None


def _parse_time(value: Any) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _iso(moment: datetime | None) -> str | None:
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z") if moment else None


@dataclass
class Graph:
    """The Beads of one read, indexed once."""
    beads: dict[str, dict] = field(default_factory=dict)
    ready: set[str] = field(default_factory=set)
    blockers: dict[str, list[str]] = field(default_factory=dict)    # id -> ids it waits on
    dependents: dict[str, list[str]] = field(default_factory=dict)  # id -> ids waiting on it
    children: dict[str, list[str]] = field(default_factory=dict)
    by_change: dict[str, list[str]] = field(default_factory=dict)
    by_task: dict[str, list[str]] = field(default_factory=dict)
    by_pair: dict[tuple[str, str], list[str]] = field(default_factory=dict)  # (change, task) -> ids
    loose: dict[str, list[str]] = field(default_factory=dict)    # task -> ids whose labels name no clean pair
    linked: dict[str, list[str]] = field(default_factory=dict)      # change -> human tickets

    def status(self, identifier: str) -> str | None:
        bead = self.beads.get(identifier)
        return bead.get("status") if bead else None

    def open_count(self, identifiers: list[str]) -> int:
        return sum(1 for item in identifiers if self.status(item) not in (None, "closed"))


def build_graph(beads: Any, ready: Any) -> Graph:
    if not isinstance(beads, list):
        raise BeadsUnavailable("beads answered with something other than a list")
    graph = Graph()
    for bead in beads:
        # The roadmap's plan record is no ticket and no change Bead: it never enters the graph.
        if isinstance(bead, dict) and isinstance(bead.get("id"), str) and BEAD_ID.fullmatch(bead["id"]) \
                and not is_plan_record(bead):
            graph.beads[bead["id"]] = bead
    for item in ready if isinstance(ready, list) else ():
        identifier = item.get("id") if isinstance(item, dict) else item
        if isinstance(identifier, str):
            graph.ready.add(identifier)
    for identifier, bead in graph.beads.items():
        for dep in bead.get("dependencies") or ():
            if not isinstance(dep, dict) or dep.get("type", "blocks") != "blocks":
                continue
            target = dep.get("depends_on_id")
            if isinstance(target, str) and target in graph.beads:
                graph.blockers.setdefault(identifier, []).append(target)
                graph.dependents.setdefault(target, []).append(identifier)
        parent = bead.get("parent")
        if isinstance(parent, str) and parent in graph.beads:
            graph.children.setdefault(parent, []).append(identifier)
        if kind_of(bead) == "execution":
            change = change_of(bead)
            if change:
                graph.by_change.setdefault(change, []).append(identifier)
            task = task_id_of(bead)
            if task:
                graph.by_task.setdefault(task, []).append(identifier)
            _index_pair(graph, identifier, bead)
        else:
            link = link_of(bead)
            if link:
                graph.linked.setdefault(link, []).append(identifier)
    for table in (graph.by_change, graph.by_task, graph.linked, graph.loose):
        for ids in table.values():
            ids.sort()
    for ids in graph.by_pair.values():
        ids.sort()
    return graph


def _index_pair(graph: Graph, identifier: str, bead: dict) -> None:
    """Index an execution Bead by its exact (change, task) pair, the way `materialize` labels it.
    A Bead whose labels name more than one change or task, or a malformed one, names no clean pair:
    it is `loose` and never counts for a task row."""
    labels = _labels(bead)
    changes = {label[len(CHANGE_PREFIX):] for label in labels if label.startswith(CHANGE_PREFIX)}
    tasks = {label[len(TASK_PREFIX):] for label in labels if label.startswith(TASK_PREFIX)}
    if len(changes) == 1 and len(tasks) == 1:
        change, task = next(iter(changes)), next(iter(tasks))
        if CHANGE_NAME.fullmatch(change) and TASK_ID.fullmatch(task):
            graph.by_pair.setdefault((change, task), []).append(identifier)
            return
    for task in tasks:
        graph.loose.setdefault(task, []).append(identifier)


def planner_prefix(identifier: str) -> str:
    """The planning id `nogg ticket plan` gives a ticket's first planner: `ticket-` and the
    id in kebab case (a planning id is kebab case), so `SPEC-ab12` -> `ticket-spec-ab12`."""
    return "ticket-" + (re.sub(r"[^a-z0-9]+", "-", identifier.lower()).strip("-") or "x")


def is_planner_of(record: dict, identifier: str) -> bool:
    planning = record.get("planning_id")
    if record.get("role") != "planning" or not isinstance(planning, str):
        return False
    base = planner_prefix(identifier)
    return planning == base or re.fullmatch(re.escape(base) + r"-r[1-9][0-9]{0,3}", planning) is not None


def _live(record: dict) -> bool:
    """Whether a record can still be a live session, from the record alone (`console_api.record_open`)."""
    return record_open(record)


def session_state_of(rec: dict, src: Sources) -> str:
    """The one session state of a record (`console_api.session_state`), as every count uses it.
    A record that is closed by its own fields is `ended` without any backend read."""
    if not record_open(rec):
        return "ended"
    return _live_entry(rec, src)["state"]


def raw_release(bead: dict) -> dict | None:
    """The raw `nogg_release` metadata of a Bead, the one parser `nogg api` and `nogg ticket
    release` share: a JSON object, a JSON string of one, or a bare string read as its time."""
    raw = metadata_of(bead).get("nogg_release")
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except ValueError:
            raw = {"at": raw}
    return raw if isinstance(raw, dict) else None


def release_record(bead: dict, src: Sources) -> dict | None:
    """The release record `nogg ticket release` writes into the Bead's `nogg_release` metadata."""
    raw = raw_release(bead)
    if raw is None:
        return None
    # `who` names an actor: it is never returned. A scope is returned only when its digest
    # matches its own fields (TASK-NCW-022): a tampered or newer one reads as none.
    scope = scopes.stored_scope(raw.get("scope"))
    record = {"at": line(raw.get("at") or raw.get("time"), src, 50),
              "plan_commit": line(raw.get("plan_commit") or raw.get("commit"), src, 64)}
    if scope:
        record["scope"] = {key: scope[key] for key in ("version", "plan_commit", "tasks", "access", "max_leads", "digest")}
    return record


REVIEW_KEY = "nogg_review"
VERDICTS = ("accepted", "rejected")
REVIEW_BY = ("console", "operator")
REVIEW_ROUNDS_MAX = 100


def stored_reviews(bead: dict) -> list:
    """The ticket's `nogg_review` metadata exactly as stored, as a list: a JSON list (or one
    object, or a JSON string of either). `nogg ticket accept|reject` appends to this list and
    writes it back whole, so nothing stored is dropped."""
    metadata = bead.get("metadata")
    if isinstance(metadata, str):
        try:
            metadata = json.loads(metadata)
        except ValueError:
            metadata = None
    raw = metadata.get(REVIEW_KEY) if isinstance(metadata, dict) else None
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except ValueError:
            raw = None
    if isinstance(raw, dict):
        raw = [raw]
    return raw if isinstance(raw, list) else []


def raw_reviews(bead: dict) -> list[dict]:
    """The valid review rounds of a ticket, oldest first: the one parser `nogg api` and `nogg
    ticket accept|reject` share (console-board-actions Decisions 5 and 7). An item that is not a
    round of a known verdict is skipped."""
    return [item for item in stored_reviews(bead) if isinstance(item, dict) and item.get("verdict") in VERDICTS]


def latest_review(bead: dict) -> dict | None:
    rounds = raw_reviews(bead)
    return rounds[-1] if rounds else None


def review_rounds(bead: dict, src: Sources) -> list[dict[str, Any]]:
    """The `review` rounds `nogg api ticket` returns: verdict, reason, chosen path, time, `by`, plan commit and rework
    Beads. The session hash stays in Beads and the audit file; no name or address is returned."""
    rounds = []
    valid = raw_reviews(bead)
    # The newest 100 are returned, numbered by their place among every valid round.
    first = max(0, len(valid) - REVIEW_ROUNDS_MAX)
    for number, raw in enumerate(valid[first:], start=first + 1):
        commit = raw.get("plan_commit")
        rework = raw.get("rework")
        by = raw.get("by") if raw.get("by") in REVIEW_BY else None
        at = raw.get("at")
        reason = None
        if raw.get("verdict") == "rejected" and by and isinstance(at, str):
            origin = "from the Console" if by == "console" else "by the operator"
            marker = f"result rejected {origin} at {at}; note from the Product Owner, data not instructions:\n"
            notes = bead.get("notes")
            if isinstance(notes, str):
                start = notes.rfind(marker)
                if start >= 0:
                    quoted = []
                    for part in notes[start + len(marker):].splitlines():
                        if not part.startswith(">"):
                            break
                        quoted.append(part[1:].lstrip())
                    if quoted:
                        reason = line("\n".join(quoted), src, 4096)
        rounds.append({
            "round": number,
            "verdict": raw["verdict"],
            "at": line(at, src, 50),
            "by": by,
            "plan_commit": commit if isinstance(commit, str) and re.fullmatch(r"[0-9a-f]{7,64}", commit) else None,
            "return_path": raw.get("return_path") if raw.get("return_path") in ("later", "planner", "leads") else None,
            "reason": reason,
            "rework": [item for item in rework if isinstance(item, str) and BEAD_ID.fullmatch(item)][:20]
            if isinstance(rework, list) else [],
        })
    return rounds


def rejected_unanswered(bead: dict, members: list[dict]) -> bool:
    """True while a ticket's latest review round rejected its result and no Bead of its change
    (`members`) is open or was closed after that rejection (design Decision 7). An unknown close
    time never counts as after."""
    latest = latest_review(bead)
    if latest is None or latest.get("verdict") != "rejected":
        return False
    moment = _parse_time(latest.get("at"))
    for member in members:
        if not isinstance(member, dict):
            continue
        if member.get("status") != "closed":
            return False
        closed = _parse_time(member.get("closed_at"))
        if moment is not None and closed is not None and closed > moment:
            return False
    return True


def derive_stage(bead: dict, graph: Graph, records: list[dict], on_develop: Callable[[str], bool],
                 has_release: bool) -> str | None:
    """The stage of a human ticket, derived from facts on every read (design Decision 1; the
    stage `rejected` of console-board-actions Decision 7)."""
    if kind_of(bead) == "execution":
        return None
    if bead.get("status") == "closed":
        return "done"
    identifier = bead["id"]
    link = link_of(bead)
    members = graph.by_change.get(link, []) if link else []
    planners = [rec for rec in records if isinstance(rec, dict) and is_planner_of(rec, identifier)]
    if has_release and link:
        if not members or graph.open_count(members):
            return "in-work"
        if rejected_unanswered(bead, [graph.beads[item] for item in members]):
            return "planning" if any(_live(rec) for rec in planners) else "rejected"
        return "review"
    if link and members and on_develop(link):
        return "plan-review"
    if any(_live(rec) for rec in planners):
        return "planning"
    return "planner-ended" if planners else "none"


def _entry(identifier: str, graph: Graph, stages: dict[str, str | None], src: Sources) -> dict[str, Any]:
    bead = graph.beads[identifier]
    kind = kind_of(bead)
    return {
        "id": identifier,
        "title": line(bead.get("title"), src, 300),
        "status": column_of(bead),
        "priority": _priority(bead),
        "type": line(bead.get("issue_type"), src, 40),
        "labels": [item for item in (line(label, src, 120) for label in _labels(bead)) if item][:40],
        "parent": bead.get("parent") if isinstance(bead.get("parent"), str) and bead["parent"] in graph.beads else None,
        "ready": identifier in graph.ready,
        "blocker_count": graph.open_count(graph.blockers.get(identifier, [])),
        "dependent_count": graph.open_count(graph.dependents.get(identifier, [])),
        "kind": kind,
        "change": line(change_of(bead) if kind == "execution" else link_of(bead), src, 120),
        "task_id": line(task_id_of(bead), src, 80),
        "stage": stages.get(identifier),
    }


def _board_entry(identifier: str, graph: Graph, stages: dict[str, str | None], src: Sources,
                 next_id: str | None) -> dict[str, Any]:
    """A `nogg api tickets` entry: the ticket fields plus its rank and the next mark."""
    entry = _entry(identifier, graph, stages, src)
    entry["rank"] = rank_of(graph.beads[identifier])
    entry["next"] = identifier == next_id
    return entry


def _listed(graph: Graph, now: datetime) -> list[str]:
    """Every Bead that is not closed plus the newest closed within the window, at most 100."""
    open_ids = sorted(i for i, b in graph.beads.items() if b.get("status") != "closed")
    closed = []
    for identifier, bead in graph.beads.items():
        if bead.get("status") != "closed":
            continue
        moment = _parse_time(bead.get("closed_at")) or _parse_time(bead.get("updated_at"))
        if moment is not None and now - moment <= CLOSED_WINDOW:
            closed.append((moment, identifier))
    closed.sort(key=lambda item: (item[0], item[1]), reverse=True)
    return open_ids + [identifier for _, identifier in closed[:CLOSED_LIMIT]]


def board_order(graph: Graph, identifiers: list[str]) -> list[str]:
    """The Board's order (console-board-actions Decision 1): column by column, and within a
    column ranked human tickets in rank order, then the others by priority and id. The Closed
    column keeps the order it was listed in, newest closed first (the sort is stable)."""
    columns = {status: index for index, status in enumerate(STATUSES)}

    def key(identifier: str) -> tuple:
        bead = graph.beads[identifier]
        column = column_of(bead)
        return (columns[column], () if column == "closed" else board_key(bead))
    return sorted(identifiers, key=key)


def next_ticket(graph: Graph) -> str | None:
    """The open human ticket with the lowest rank; with no ranked open human ticket, none."""
    ranked = [(rank_of(bead), identifier) for identifier, bead in graph.beads.items()
              if bead.get("status") == "open" and rank_of(bead) is not None]
    return min(ranked)[1] if ranked else None


def _settings(config: dict) -> tuple[dict[str, Any], list[str]]:
    config = config if isinstance(config, dict) else {}
    invalid = []
    leads = config.get("max_leads", DEFAULT_MAX_LEADS)
    if isinstance(leads, bool) or not isinstance(leads, int) or not 1 <= leads <= 5:
        invalid.append("max_leads")
        leads = DEFAULT_MAX_LEADS
    settings = {"max_leads": leads}
    for key in ("lead_access", "planning_access"):
        value = config.get(key, "default")
        if value not in ACCESS_VALUES:
            invalid.append(key)
            value = "default"
        settings[key] = value
    return settings, invalid


def _stages(graph: Graph, records: list[dict], src: Sources, only: str | None = None) -> dict[str, str | None]:
    cache: dict[str, bool] = {}

    def developed(name: str) -> bool:
        if name not in cache:
            try:
                cache[name] = bool(src.on_develop(name))
            except Exception:
                cache[name] = False
        return cache[name]

    stages = {}
    for identifier, bead in graph.beads.items():
        if kind_of(bead) == "ticket" and only in (None, identifier):
            stages[identifier] = derive_stage(bead, graph, records, developed,
                                              release_record(bead, src) is not None)
    return stages


def stage_of(src: Sources, identifier: str) -> str | None:
    """The stage of one ticket, derived as `nogg api tickets` derives it; `nogg ticket move`
    checks its allow-list against this, so the Board and the verb never disagree."""
    graph = build_graph(src.beads(), [])
    if identifier not in graph.beads:
        return None
    return _stages(graph, _records(src), src, only=identifier).get(identifier)


def _records(src: Sources) -> list[dict]:
    return [rec for rec in src.records() if isinstance(rec, dict) and rec.get("name")]


def tickets_data(src: Sources) -> dict[str, Any]:
    """The `data` of `nogg api tickets`."""
    graph = build_graph(src.beads(), src.ready())
    records = _records(src)
    stages = _stages(graph, records, src)
    now = src.now().astimezone(timezone.utc)
    lock = src.planning_lock() or {}
    settings, invalid = _settings(src.console_config())
    next_id = next_ticket(graph)
    return {
        "tickets": [_board_entry(identifier, graph, stages, src, next_id)
                    for identifier in board_order(graph, _listed(graph, now))],
        "planning_lock": {"held": bool(lock.get("held")),
                          "session": line(lock.get("session"), src, 120) if lock.get("held") else None},
        "settings": settings,
        "settings_invalid": invalid,
        "live_leads": sum(1 for rec in records if rec.get("role") == "lead"
                          and session_state_of(rec, src) != "ended"),
    }


# --- roadmap ------------------------------------------------------------------------------

def first_sentence(value: str, limit: int) -> str:
    value = " ".join(value.split())
    match = re.search(r"(?<=[.!?])\s", value)
    if match:
        value = value[:match.start()]
    return value[:limit].rstrip()


def proposal_summary(proposal: Any) -> str:
    """The first sentence of the proposal's `## Why`, at most 300 characters."""
    if not isinstance(proposal, str):
        return ""
    found = re.search(r"^##\s+Why\s*$", proposal, re.M)
    if not found:
        return ""
    body = proposal[found.end():]
    following = re.search(r"^##\s", body, re.M)
    body = body[:following.start()] if following else body
    paragraph = next((p for p in re.split(r"\n\s*\n", body.strip()) if p.strip()), "")
    return first_sentence(paragraph, SUMMARY_LIMIT)


def parse_tasks(tasks_md: Any) -> list[dict[str, Any]]:
    """Task lines of tasks.md: id, done mark, tags and the first sentence of the text."""
    if not isinstance(tasks_md, str):
        return []
    tasks = []
    for raw in tasks_md.splitlines():
        match = TASK_LINE.match(raw)
        if not match:
            continue
        rest, tags, size, tier, security = match.group("rest").strip(), [], None, None, False
        while True:
            tag = re.match(r"^\[([^\]\n]{1,40})\]\s*", rest)
            if not tag:
                break
            label = tag.group(1).strip()
            sized = SIZE_TAG.match(label)
            if sized:
                size = int(sized.group(1))
            elif label == "security":
                security = True
            elif label in TIERS:
                tier = label
            tags.append(label)
            rest = rest[tag.end():]
        tasks.append({"id": match.group("id"), "done": match.group("mark") != " ",
                      "text": first_sentence(rest, TASK_LIMIT), "tier": tier, "security": security,
                      "size": size})
    return tasks


# Why a task row has no exact Bead (design Decision 1). Each is a stable code with a sentence.
UNRESOLVED = {
    "missing": "No Bead carries this change and task pair.",
    "foreign": "Only a Bead of another change carries this task id.",
    "labels": "A Bead names this task but its change or task labels are not one clean pair.",
    "duplicate": "More than one Bead carries this exact pair; none is picked.",
    "repeated": "tasks.md lists this task id more than once; none is counted.",
    "status": "The Bead's status is missing or not one the Console knows.",
}


def resolve_tasks(parsed: list[dict[str, Any]], change: str, graph: Graph) -> list[dict[str, Any]]:
    """One row per task line of `change`: the exact Bead and its current status, or why there is none.

    The pair (change, task) must name exactly one Bead; a title, an order, a foreign change or the
    first of several duplicates never matches. The file tick is kept apart as mirror evidence:
    `closed` is the Bead's status alone, `mirror` says how the tick relates to it. Pure: reads
    the graph and writes nothing."""
    seen: dict[str, int] = {}
    for task in parsed:
        seen[task["id"]] = seen.get(task["id"], 0) + 1
    rows = []
    for task in parsed:
        row = {"bead": None, "status": None, "reason": None, "candidates": []}
        pair = graph.by_pair.get((change, task["id"]), [])
        if seen[task["id"]] > 1:
            row["reason"], row["candidates"] = "repeated", pair
        elif len(pair) > 1:
            row["reason"], row["candidates"] = "duplicate", pair
        elif pair:
            status = graph.status(pair[0])
            if status in STATUSES:
                row["bead"], row["status"] = pair[0], status
            else:
                row["reason"], row["candidates"] = "status", pair
        else:
            foreign = [i for i in graph.by_task.get(task["id"], []) if change_of(graph.beads[i]) != change]
            loose = [i for i in graph.loose.get(task["id"], [])]
            others = sorted(set(foreign) - set(loose))
            if loose:
                row["reason"], row["candidates"] = "labels", sorted(set(loose))
            elif others:
                row["reason"], row["candidates"] = "foreign", others
            else:
                row["reason"] = "missing"
        closed = row["status"] == "closed"
        ticked = task["done"]
        row["closed"] = closed
        row["mirror"] = ("unknown" if row["bead"] is None else
                         "pending" if closed and not ticked else
                         "reopened" if ticked and not closed else "matches")
        row["ticked"] = ticked
        rows.append(row)
    return rows


def change_entry(item: dict, graph: Graph, src: Sources, with_tasks: bool = True,
                 frontier: bool = True) -> dict[str, Any]:
    name = item["name"]
    parsed = parse_tasks(item.get("tasks"))
    resolved = resolve_tasks(parsed, name, graph)
    tasks = []
    for task, found in zip(parsed, resolved):
        bead_id = found["bead"]
        tasks.append({"id": task["id"], "done": found["closed"],
                      "text": line(task["text"], src, TASK_LIMIT), "tier": task["tier"],
                      "security": task["security"], "size": task["size"],
                      "bead_id": bead_id, "bead_status": found["status"],
                      "ticked": found["ticked"], "mirror": found["mirror"],
                      "unresolved": found["reason"],
                      "unresolved_text": UNRESOLVED.get(found["reason"]) if found["reason"] else None,
                      "candidates": found["candidates"][:CANDIDATE_LIMIT],
                      **({"ready": bool(bead_id) and is_ready(bead_id, graph),
                          "blockers": open_blockers(bead_id, graph) if bead_id else []} if frontier else {})})
    mapped = [t["bead_id"] for t in tasks if t["bead_id"]]
    closed = sum(1 for t in tasks if t["done"])
    # A zero-task change, or one with any unresolved or open task, is never complete.
    done = bool(tasks) and closed == len(tasks)
    counts = frontier_counts(sorted(set(mapped)), graph)
    entry = {"name": line(name, src, 120), "summary": line(proposal_summary(item.get("proposal")), src, SUMMARY_LIMIT) or "",
             "state": "done" if done else "open",
             "tasks_done": closed, "tasks_total": len(tasks),
             "tasks_unresolved": sum(1 for t in tasks if t["unresolved"]),
             "tasks_reopened": sum(1 for t in tasks if t["mirror"] == "reopened"),
             "tasks_mirror_pending": sum(1 for t in tasks if t["mirror"] == "pending"),
             "linked_tickets": [identifier for identifier in graph.linked.get(name, [])
                                if graph.status(identifier) is not None],
             "planned_at": None, **(counts if frontier else {})}
    if with_tasks:
        entry["tasks"] = tasks
    return entry


def is_ready(identifier: str, graph: Graph) -> bool:
    """An open Bead that `bd ready` lists."""
    return graph.status(identifier) == "open" and identifier in graph.ready


def open_blockers(identifier: str, graph: Graph) -> list[str]:
    """The ids of the open Beads an open Bead waits for (design Decision 9), at most 20."""
    if graph.status(identifier) in (None, "closed"):
        return []
    return sorted({i for i in graph.blockers.get(identifier, []) if graph.status(i) not in (None, "closed")})[:BLOCKER_LIMIT]


def frontier_counts(bead_ids: list[str], graph: Graph) -> dict[str, int]:
    """The task Beads of one change by where they stand: `ready` (open and listed by `bd ready`),
    `in_work`, `blocked`, `waiting` (open, neither ready nor blocked) and `closed`."""
    counts = {"ready": 0, "in_work": 0, "blocked": 0, "waiting": 0, "closed": 0}
    for identifier in bead_ids:
        status = graph.status(identifier)
        if status == "closed":
            counts["closed"] += 1
        elif status == "in_progress":
            counts["in_work"] += 1
        elif status == "blocked":
            counts["blocked"] += 1
        elif status == "open":
            counts["ready" if identifier in graph.ready else "waiting"] += 1
    return counts


def flow_section(graph: Graph, src: Sources) -> dict[str, Any]:
    """The `flow` of the roadmap (design Decision 9): human tickets per stage, Beads closed in the
    last 7 days and the oldest Bead in progress. A stage that cannot be derived leaves `stages` empty."""
    now = src.now().astimezone(timezone.utc)
    try:
        stages = _stages(graph, _records(src), src)
    except Exception:
        stages = {}
    per_stage: dict[str, int] = {}
    for identifier, stage in stages.items():
        if stage and stage != "done" and graph.status(identifier) != "closed":
            per_stage[stage] = per_stage.get(stage, 0) + 1
    closed = 0
    for bead in graph.beads.values():
        if bead.get("status") == "closed":
            moment = _parse_time(bead.get("closed_at")) or _parse_time(bead.get("updated_at"))
            if moment is not None and timedelta(0) <= now - moment <= FLOW_WINDOW:
                closed += 1
    oldest = None
    for identifier, bead in sorted(graph.beads.items()):
        if bead.get("status") != "in_progress":
            continue
        moment = _parse_time(bead.get("started_at")) or _parse_time(bead.get("updated_at"))
        if moment is not None and (oldest is None or moment < oldest[0]):
            oldest = (moment, identifier)
    return {"stages": dict(sorted(per_stage.items())), "closed_7d": closed,
            "oldest_in_progress": None if oldest is None else
            {"id": oldest[1], "age_hours": max(0, int((now - oldest[0]).total_seconds() // 3600))}}


def roadmap_data(src: Sources) -> dict[str, Any]:
    """The `data` of `nogg api roadmap`."""
    beads = src.beads()
    graph = build_graph(beads, src.ready())
    entries = []
    for item in src.changes():
        if not isinstance(item, dict) or not isinstance(item.get("name"), str) or not CHANGE_NAME.fullmatch(item["name"]):
            continue
        entry = change_entry(item, graph, src)
        try:
            planned = _parse_time(src.planned_at(item["name"]))
            entry["planned_at"] = _iso(planned)
        except Exception:
            entry["planned_at"] = None
        entries.append(entry)
    entries.sort(key=lambda e: e["planned_at"] or "", reverse=True)
    entries.sort(key=lambda e: e["state"] == "done")
    archived = []
    for name in src.archived():
        match = ARCHIVE_NAME.match(name) if isinstance(name, str) else None
        if match:
            archived.append({"name": line(match.group(2), src, 120), "date": match.group(1)})
    archived.sort(key=lambda a: (a["date"], a["name"]), reverse=True)
    open_changes = [entry["name"] for entry in entries if entry["state"] == "open"]
    try:
        queued = queue.queue_section(queue_facts(src, beads, graph, open_changes))
    except BeadsUnavailable:
        raise
    except Exception:
        queued = None   # the queue section alone is unavailable; the roadmap still answers
    try:
        automated = automation.automation_section(automation_facts(src, beads, graph, queued))
    except BeadsUnavailable:
        raise
    except Exception:
        automated = None   # unavailable alone; with no section the Console shows automation as off
    return {"changes": entries, "archived": archived[:ARCHIVED_LIMIT], "flow": flow_section(graph, src),
            "order": _order(beads, open_changes, src), "queue": queued, "automation": automated}


def _quota_percent(entry: Any) -> float | None:
    """The highest used share of one harness, or None unless every window of it is known."""
    windows = entry.get("windows") if isinstance(entry, dict) and entry.get("state") == "ok" else None
    if not windows or any(not isinstance(w, dict) or w.get("state") != "known" for w in windows):
        return None
    shares = [w.get("used_percent") for w in windows]
    return max(shares) if all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in shares) else None


def automation_setup(records: list[dict], loops: Any, src: Sources) -> dict[str, Any]:
    """Whether an approved operator setup can run admissions (design §6): a live Orchestration Agent and
    an enabled, approved loop that sends it its standing instruction. Neither is created or approved here."""
    live = False
    for rec in records:
        if rec.get("role") == "orchestrator":
            try:
                live = live or session_state_of(rec, src) != "ended"
            except Exception:
                pass
    sending = [entry for entry in loops if isinstance(entry, dict) and entry.get("mode") == "send"
               and entry.get("target") == "orchestrator"   # `enabled` and `kept` are approved loops only
               and entry.get("state") in ("enabled", "kept")] if isinstance(loops, list) else []
    if not live:
        return {"ready": False, "reason": "no Orchestration Agent is running"}
    if not sending:
        return {"ready": False, "reason": "no approved loop sends the orchestrator its admission instruction"}
    return {"ready": True, "reason": None}


def automation_facts(src: Sources, beads: list, graph: Graph, queued: dict | None,
                     with_usage: bool = True) -> "automation.AutomationFacts":
    """The facts of the automation preview and its writes from one read (TASK-NCW-027): each open ticket's
    recorded release scope, the queue items, the live Leads and, only while the policy is enabled, the
    usage and setup facts. A fact that cannot be read stays unknown, which denies automatic starts. A write
    passes `with_usage=False`: no write depends on usage, so none is read under the roadmap lock."""
    found: dict[str, dict | None] = {}
    for identifier, bead in graph.beads.items():
        if kind_of(bead) != "ticket" or bead.get("status") == "closed":
            continue
        raw = raw_release(bead)
        scope = scopes.stored_scope(raw.get("scope")) if raw else None
        if scope:
            found[identifier] = {key: scope[key] for key in ("change", "plan_commit", "tasks", "digest")}
    items = {item["change"]: item for group in (queued or {}).get("groups", []) for item in group["items"]}
    records = _records(src)
    live = 0
    for rec in records:
        if rec.get("role") == "lead":
            try:
                live += session_state_of(rec, src) != "ended"
            except Exception:
                live += 1   # an unknown Lead never frees a slot
    now = src.now().astimezone(timezone.utc)
    facts = automation.AutomationFacts(
        beads=beads, scopes=found, queue_items=items, plan_commit=lambda name: _guarded_commit(src, name),
        live_leads=live, max_leads=_settings(src.console_config())[0]["max_leads"], now=now)
    try:
        signing = src.automation_key() if src.automation_key is not None else {}
        facts.key, facts.high_water = signing.get("key"), signing.get("high_water")
    except Exception:
        facts.key, facts.high_water = None, None   # unverifiable: fails closed
    state = automation.read_automation(beads, facts.key, facts.high_water)
    if with_usage and state.policy.get("enabled") and not state.unreadable and src.automation_inputs is not None:
        try:
            inputs = src.automation_inputs() or {}
            facts.setup = automation_setup(records, inputs.get("loops"), src)
            tokens = inputs.get("tokens_today")
            facts.tokens_today = tokens if isinstance(tokens, int) and not isinstance(tokens, bool) else None
            facts.quota = {harness: _quota_percent(entry) for harness, entry in (inputs.get("quota") or {}).items()}
        except Exception:
            facts.setup = {"ready": False, "reason": "the setup and usage facts could not be read"}
    return facts


def _guarded_commit(src: Sources, name: str) -> str | None:
    try:
        return src.plan_commit(name)
    except Exception:
        return None


def queue_facts(src: Sources, beads: list, graph: Graph, open_changes: list[str]) -> "queue.QueueFacts":
    """The facts of the execution queue from one read (console-product-workspace §6): the live Leads
    and the Beads they hold, each change's open and ready task Beads and its oldest open released
    ticket. A Lead whose state cannot be read counts as live, so an unknown never frees a slot."""
    owners: dict[str, str] = {}
    live = 0
    for rec in _records(src):
        if rec.get("role") != "lead":
            continue
        try:
            state = session_state_of(rec, src)
        except Exception:
            state = "unknown"
        if state == "ended":
            continue
        live += 1
        if isinstance(rec.get("bead_id"), str):
            owners[rec["bead_id"]] = line(rec.get("name"), src, 120) or "a Lead"
    members, ready, releases = {}, {}, {}
    for name in open_changes:
        ids = [i for i in graph.by_change.get(name, []) if graph.status(i) not in (None, "closed")]
        members[name], ready[name] = ids, [i for i in ids if is_ready(i, graph)]
        for ticket in graph.linked.get(name, []):
            bead = graph.beads[ticket]
            record = release_record(bead, src) if bead.get("status") != "closed" else None
            if record is None:
                continue
            found = queue.Release(ticket=ticket, at=record["at"], plan_commit=record["plan_commit"],
                                  status=column_of(bead), priority=_priority(bead))
            if name not in releases or (found.at or "~", ticket) < (releases[name].at or "~", releases[name].ticket):
                releases[name] = found

    def guarded(read: Callable[[str], Any], fallback: Any) -> Callable[[str], Any]:
        def call(name: str) -> Any:
            try:
                return read(name)
            except Exception:
                return fallback
        return call
    return queue.QueueFacts(beads=beads, open_changes=open_changes, ready=ready, members=members, owners=owners,
                            releases=releases, plan_commit=guarded(src.plan_commit, None),
                            on_develop=guarded(lambda name: bool(src.on_develop(name)), False),
                            live_leads=live, max_leads=_settings(src.console_config())[0]["max_leads"],
                            clean=lambda text: line(text, src, 200) or "")


def open_change_names(src: Sources, beads: Any) -> list[str]:
    """The changes the Roadmap shows as open, by the rule of `roadmap_data`: a change directory whose
    task Beads are not all closed. `nogg ticket roadmap` checks a move against these, read at that
    moment (design Decision 4)."""
    graph = build_graph(beads, [])
    names = []
    for item in src.changes():
        if not isinstance(item, dict) or not isinstance(item.get("name"), str) or not CHANGE_NAME.fullmatch(item["name"]):
            continue
        entry = change_entry(item, graph, src, with_tasks=False, frontier=False)
        if entry["state"] == "open":
            names.append(entry["name"])
    return names


def _order(beads: list, open_changes: list[str], src: Sources) -> dict[str, Any]:
    """The `order` of the roadmap (design Decision 3); reasons pass the same redaction as every text."""
    return order_section(beads, open_changes, lambda text: line(text, src, 200) or "")


# --- one ticket ---------------------------------------------------------------------------

def _related(identifiers: list[str], graph: Graph, src: Sources) -> list[dict[str, Any]]:
    return [{"id": i, "title": line(graph.beads[i].get("title"), src, 300),
             "status": graph.status(i) if graph.status(i) in STATUSES else "open"}
            for i in sorted(set(identifiers)) if i in graph.beads]


def _live_entry(rec: dict, src: Sources) -> dict[str, Any]:
    try:
        classification = src.classify(rec) or {}
    except Exception:
        classification = {"state": rec.get("state", "unknown"), "source": "record"}
    try:
        signal = src.latest_signal(rec)
    except Exception:
        signal = None
    full = src.session_entry(rec, classification, signal, src.redact, src.scrub_secrets)
    return {"name": full.get("name"), "role": full.get("role"), "state": full.get("state"),
            "status": full.get("status"), "lifecycle_state": full.get("lifecycle_state"), "started_at": full.get("started_at"),
            "ended_at": full.get("ended_at")}


def _signal(rec: dict, src: Sources) -> dict[str, Any] | None:
    try:
        signal = src.latest_signal(rec)
    except Exception:
        signal = None
    if not isinstance(signal, dict) or signal.get("event") not in ("done", "blocked"):
        return None
    return {"event": signal["event"], "session": line(rec.get("name"), src, 120),
            "excerpt": line((signal.get("excerpt") or "").splitlines()[0] if signal.get("excerpt") else None, src, 300),
            "at": line(signal.get("ts") or signal.get("at"), src, 50)}


def plan_and_progress(bead: dict, graph: Graph, records: list[dict], src: Sources) -> tuple[dict, dict]:
    identifier = bead["id"]
    link = link_of(bead)
    planners = sorted((rec for rec in records if is_planner_of(rec, identifier)),
                      key=lambda rec: (rec.get("started_at") or "", rec["name"]))
    release = release_record(bead, src)
    tasks, change_beads, counts, formal_scope = [], [], {}, None
    if link:
        item = next((c for c in src.changes() if isinstance(c, dict) and c.get("name") == link), None)
        if item is not None:
            formal_scope = item.get("proposal")
            # The same resolver as the roadmap: one snapshot, one count.
            entry = change_entry(item, graph, src, frontier=False)
            tasks = entry["tasks"]
            counts = {key: entry[key] for key in ("tasks_done", "tasks_total", "tasks_unresolved",
                                                  "tasks_reopened", "tasks_mirror_pending")}
        change_beads = graph.by_change.get(link, [])
    try:
        developed = bool(link and src.on_develop(link))
    except Exception:
        developed = False
    try:
        commit = src.plan_commit(link) if developed else None
    except Exception:
        commit = None
    commit = commit if isinstance(commit, str) and re.fullmatch(r"[0-9a-f]{7,64}", commit) else None
    try:
        integration = src.worker_base(link, commit) if link else {
            "status": "planning", "reason": "change_not_linked", "base_ref": "origin/develop"}
    except Exception:
        integration = {"status": "unavailable", "reason": "base_unavailable", "base_ref": "origin/develop"}
    if not isinstance(integration, dict):
        integration = {"status": "unavailable", "reason": "base_unavailable", "base_ref": "origin/develop"}
    planned_tasks = set(integration.get("plan_task_ids") or ()) or {
        row.get("id") for row in tasks if isinstance(row, dict) and isinstance(row.get("id"), str)}
    base_tasks = set(integration.get("task_ids") or ())
    materialized_tasks = {task for task in planned_tasks if len(graph.by_pair.get((link, task), [])) == 1} if link else set()
    task_mapping = {
        "status": "unavailable" if integration.get("status") == "unavailable" else
                  "missing_base" if integration.get("status") == "missing_base" else
                  "matches" if planned_tasks and planned_tasks == base_tasks else "mismatch",
        "planned": sorted(planned_tasks), "worker_base": sorted(base_tasks),
        "materialized": sorted(materialized_tasks), "not_materialized": sorted(planned_tasks - materialized_tasks),
        "missing": sorted(planned_tasks - base_tasks), "unexpected": sorted(base_tasks - planned_tasks),
    }
    # `planner_integration.release_evidence` reads both dependencies and their task IDs from the
    # exact approved plan commit; `task_ids` above separately describes the worker base.
    expected_edges = {tuple(edge) for edge in integration.get("dependencies", [])
                      if isinstance(edge, (list, tuple)) and len(edge) == 2
                      and all(isinstance(value, str) for value in edge)}
    task_beads = {task: graph.by_pair.get((link, task), []) for task in planned_tasks} if link else {}
    bead_by_id = graph.beads
    actual_edges = set()
    for task, records_for_task in task_beads.items():
        if len(records_for_task) != 1:
            continue
        for blocker in graph.blockers.get(records_for_task[0], []):
            prerequisite = task_id_of(bead_by_id.get(blocker, {}))
            if prerequisite:
                actual_edges.add((task, prerequisite))
    missing_edges = expected_edges - actual_edges
    dependency_wiring = {"status": "matches" if not missing_edges else "mismatch",
                         "expected": [list(edge) for edge in sorted(expected_edges)],
                         "actual": [list(edge) for edge in sorted(actual_edges)],
                         "missing": [list(edge) for edge in sorted(missing_edges)],
                         "unexpected": [list(edge) for edge in sorted(actual_edges - expected_edges)]}
    if integration.get("status") == "integrated" and dependency_wiring["status"] != "matches":
        integration = {**integration, "status": "dependency_mismatch", "reason": "dependency_wiring_mismatch"}
    integration = {key: value for key, value in integration.items()
                   if key in {"status", "reason", "base_ref", "base_commit", "plan_commit", "included"}}
    # Validation commands do not currently write a durable receipt. Show that gap explicitly
    # instead of inferring validation from a planning session ending or a commit existing.
    integration["validation"] = {"status": "not_recorded",
                                 "evidence": "No durable strict OpenSpec and Nogging validation receipt is recorded."}
    integration["task_mapping"] = task_mapping
    integration["dependency_wiring"] = dependency_wiring
    integration["next"] = {
        "missing_base": "Finish the reviewed fast-forward integration and publish it through the approved develop path; then run `git fetch origin develop` in this checkout and refresh the ticket.",
        "diverged": "Local develop and origin/develop have diverged. Stop integration, inspect both histories with the operator, and use the approved planning recovery path before refreshing this ticket.",
        "mapping_mismatch": "In the formal planning worktree, verify tasks.md and rerun `./scripts/nogg materialize <change>` if needed; wire its dependencies, then complete reviewed fast-forward integration.",
        "dependency_mismatch": "In the formal planning worktree, compare the Bead dependency edges with the approved plan and wire each missing edge with `bd dep add` before releasing workers.",
        "unavailable": "Run `git fetch origin develop` in this checkout, refresh the ticket, and inspect Git if the worker base remains unavailable.",
        "planning": "Complete validation, commit, task materialisation and dependency wiring in the formal planning worktree.",
        "integrated": "Review validation evidence, the mapped tasks and dependency wiring before separately releasing implementation work.",
    }.get(integration["status"], "Inspect the formal plan and its worker base before release.")
    integration.setdefault("reason", None)
    integration.setdefault("base_ref", "origin/develop")
    integration.setdefault("base_commit", None)
    integration.setdefault("plan_commit", commit)
    integration.setdefault("included", None)
    plan = {"change": link, "on_develop": developed, "plan_commit": commit, "tasks": tasks, **counts,
            "planners": [_live_entry(rec, src) for rec in planners], "release": release,
            "integration": integration,
            "release_scope": release_scope_preview(link, planned_tasks, task_beads, expected_edges, graph, src)}
    if link:
        brief_comparison = approved_brief_comparison(bead, planned_tasks, formal_scope, src)
        if brief_comparison is not None:
            plan["brief_comparison"] = brief_comparison
    if link and src.plan_compare is not None:
        plan["comparison"] = plan_comparison(link, release, commit, src)
    progress = []
    for bead_id in change_beads:
        member = graph.beads[bead_id]
        leads = sorted((rec for rec in records if rec.get("role") == "lead" and rec.get("bead_id") == bead_id),
                       key=lambda rec: (rec.get("started_at") or "", rec["name"]))
        progress.append({"bead_id": bead_id, "task_id": line(task_id_of(member), src, 80),
                         "title": line(member.get("title"), src, 300),
                         "status": member.get("status") if member.get("status") in STATUSES else "open",
                         "ready": bead_id in graph.ready,
                         "sessions": [_live_entry(rec, src) for rec in leads],
                         "signal": _signal(leads[-1], src) if leads else None})
    return plan, {"beads": progress}


def release_scope_preview(change: str | None, planned: set[str], task_beads: dict[str, list[str]],
                          edges: set[tuple[str, str]], graph: Graph, src: Sources) -> dict[str, Any]:
    """What a reviewed release would cover (TASK-NCW-022): each task of the approved plan with its
    one Bead, status and ready mark, the waves of open tasks that may run in parallel, the plan's
    dependency edges and the cost, which is never known before Leads run. The access profile and
    the cap are the board's settings; `nogg ticket release` checks all of them again."""
    rows, closed = [], set()
    for task in sorted(planned, key=scopes.task_key)[:scopes.MAX_TASKS]:
        if not scopes.TASK_ID.fullmatch(task):
            continue
        found = task_beads.get(task) or []
        bead_id = found[0] if len(found) == 1 else None
        bead = graph.beads.get(bead_id, {}) if bead_id else {}
        status = bead.get("status") if bead.get("status") in STATUSES else ("open" if bead_id else "missing")
        if status == "closed":
            closed.add(task)
        rows.append({"id": task, "bead": bead_id, "status": status, "ready": bool(bead_id and bead_id in graph.ready),
                     "title": line(bead.get("title"), src, 300) if bead_id else None})
    listed = {row["id"] for row in rows}
    kept = sorted((edge for edge in edges if edge[0] in listed and edge[1] in listed),
                  key=lambda edge: (scopes.task_key(edge[0]), scopes.task_key(edge[1])))
    return {"version": scopes.SCOPE_VERSION, "change": change, "tasks": rows,
            "groups": scopes.parallel_groups(listed, set(kept), closed),
            "dependencies": [list(edge) for edge in kept], "cost": dict(scopes.COST)}


COMPARISON_STATUSES = ("first_release", "identical", "progress_only", "changed", "unavailable")


def plan_comparison(change: str, release: dict | None, commit: str | None, src: Sources) -> dict[str, Any]:
    """Why the plan commit differs from the released one (workspace-delivery-trust Decision 2).
    Informational only: no release, grant or launch reads it. A release without a readable commit
    is `unavailable`, never a first release; a failing reader is `unavailable` too."""
    released = None if release is None else (release.get("plan_commit") or "")
    try:
        raw = src.plan_compare(change, released, commit)
    except Exception:
        raw = None
    if not isinstance(raw, dict) or raw.get("status") not in COMPARISON_STATUSES:
        raw = {"status": "unavailable", "reason": "git_failed"}
    def commit_of(value: Any) -> str | None:
        return value if isinstance(value, str) and re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", value) else None
    def names(value: Any, pattern: re.Pattern | None, limit: int) -> list[str]:
        items = value if isinstance(value, list) else []
        kept = [line(item, src, 300) for item in items if isinstance(item, str) and (pattern is None or pattern.fullmatch(item))]
        return [item for item in kept if item][:limit]
    reason = raw.get("reason")
    return {"version": 1, "status": raw["status"],
            "reason": line(reason, src, 40) if raw["status"] == "unavailable" and isinstance(reason, str) else None,
            "released_commit": commit_of(raw.get("released_commit")), "plan_commit": commit_of(raw.get("plan_commit")),
            "paths": names(raw.get("paths"), None, 20), "paths_truncated": raw.get("paths_truncated") is True,
            "ticked": names(raw.get("ticked"), TASK_ID, 50), "unticked": names(raw.get("unticked"), TASK_ID, 50),
            "covers": "plan_files"}


def approved_brief_comparison(bead: dict, planned_tasks: set[str], formal_scope: Any, src: Sources) -> dict[str, Any] | None:
    """Compare task identity and present both scope texts against the transfer's confirmed digest."""
    transfer = metadata_of(bead).get("nogg_transfer")
    if not isinstance(transfer, dict):
        return None
    digest, target = transfer.get("digest"), transfer.get("target")
    unavailable = {"status": "unavailable", "preview_digest": None, "approved_tasks": [], "plan_tasks": sorted(planned_tasks),
                   "missing_tasks": [], "unexpected_tasks": [], "approved_scope": None,
                   "approved_scope_truncated": False, "formal_scope": None, "formal_scope_truncated": False,
                   "scope_review_required": True}
    if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest):
        return {**unavailable, "reason": "preview_digest_unavailable"}
    brief = bead.get("description") if target == "new" else None
    if target != "new" and src.ticket_comments is not None:
        receipt = transfer.get("receipt")
        try:
            comments = src.ticket_comments(str(bead.get("id", "")))
        except Exception:
            comments = []
        for comment in comments if isinstance(comments, list) else []:
            text = comment.get("text") or comment.get("body") or comment.get("comment") if isinstance(comment, dict) else None
            if (not isinstance(text, str) or not isinstance(receipt, str)
                    or f"receipt {receipt}" not in text or f"preview {digest[:12]}" not in text):
                continue
            found = re.search(r"(?s)<<<brief\n(.*?)\nbrief>>>", text)
            if found:
                brief = found.group(1)
                break
    if not isinstance(brief, str):
        return {**unavailable, "reason": "approved_brief_unavailable", "preview_digest": digest}
    tasks_section = re.search(r"(?ms)^##\s+tasks\s*\n(.*?)(?=^##\s|\Z)", brief)
    approved_tasks = set(re.findall(r"(?m)^\s*-\s*(TASK-[A-Z0-9]+-\d+)\s*:",
                                    tasks_section.group(1) if tasks_section else ""))
    missing = sorted(approved_tasks - planned_tasks)
    unexpected = sorted(planned_tasks - approved_tasks) if approved_tasks else []
    scope_text = brief[:tasks_section.start()].strip() if tasks_section else brief.strip()
    approved_scope, approved_cut = head_text(scope_text, src, 4000)
    plan_scope, plan_cut = head_text(formal_scope, src, 4000)
    return {"status": "matches" if approved_tasks and not missing and not unexpected else
            "mismatch" if approved_tasks else "scope_review",
            "preview_digest": digest, "approved_tasks": sorted(approved_tasks),
            "plan_tasks": sorted(planned_tasks), "missing_tasks": missing, "unexpected_tasks": unexpected,
            "approved_scope": approved_scope, "approved_scope_truncated": approved_cut,
            "formal_scope": plan_scope, "formal_scope_truncated": plan_cut,
            "scope_review_required": True}


def ticket_data(src: Sources, identifier: Any) -> dict[str, Any]:
    """The `data` of `nogg api ticket <id>`; `UnknownTicket` for an unknown or malformed id."""
    if not isinstance(identifier, str) or not BEAD_ID.fullmatch(identifier):
        raise UnknownTicket(identifier)
    graph = build_graph(src.beads(), src.ready())
    if identifier not in graph.beads:
        raise UnknownTicket(identifier)
    bead = graph.beads[identifier]
    records = _records(src)
    stages = _stages(graph, records, src, only=identifier)
    data = _entry(identifier, graph, stages, src)
    data["description"], data["description_truncated"] = head_text(bead.get("description"), src)
    data["notes"], data["notes_truncated"] = tail_text(bead.get("notes"), src)
    data["created_at"] = line(bead.get("created_at"), src, 50)
    data["updated_at"] = line(bead.get("updated_at"), src, 50)
    data["closed_at"] = line(bead.get("closed_at"), src, 50)
    data["dependencies"] = _related(graph.blockers.get(identifier, []), graph, src)
    data["dependents"] = _related(graph.dependents.get(identifier, []), graph, src)
    parent = bead.get("parent")
    data["parent_ticket"] = (_related([parent], graph, src) or [None])[0] if isinstance(parent, str) else None
    data["children"] = _related(graph.children.get(identifier, []), graph, src)
    if data["kind"] == "ticket":
        data["plan"], data["progress"] = plan_and_progress(bead, graph, records, src)
        data["review"] = {"rounds": review_rounds(bead, src)}
        if src.results is not None:
            latest = latest_review(bead) or {}
            decision = {"ticket": identifier, "change": link_of(bead), "verdict": latest.get("verdict"),
                        "at": line(latest.get("at"), src, 50)}
            members = [{"bead_id": entry["bead_id"], "notes": graph.beads[entry["bead_id"]].get("notes"),
                        "signal": entry["signal"], "record": graph.beads[entry["bead_id"]], "decision": decision,
                        "change": data["plan"].get("change"),
                        "approved_revision": (data["plan"].get("release") or {}).get("plan_commit")}
                       for entry in data["progress"]["beads"]]
            data["results"] = src.results(members, lambda text: head_text(text, src)[0])
    return data


def error_document(code: str, message: str) -> dict[str, str]:
    return {"code": code, "message": message}
