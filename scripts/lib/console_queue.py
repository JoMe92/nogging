"""The execution queue: which open change starts next and why the others wait (console-product-workspace §6).

Pure, like `console_roadmap_plan`: every fact of one read is handed in as `QueueFacts`, so nothing here
reads Beads, sessions or Git, and a write gets its means as `QueueWrites`. It imports only the plan
module, never `console_api_tickets` (which builds the facts and imports this one).

The queue state lives on the one roadmap plan record, under its own metadata key `nogg_queue` with its
own version, apart from the roadmap's `nogg_roadmap` and from the Board's cosmetic `nogg_rank`:

    {"version": int, "adopted": {"roadmap_version": int, "steps": {change: step}, "at": iso} | null,
     "order": [change, ...], "updated_at": iso}

`adopted` is a confirmed snapshot of the roadmap's displayed steps; until one exists the roadmap stays
intent and nothing is eligible. `order` is the owner's explicit queue position among eligible peers of
one adopted step. No person is stored.

Each change passes the predicates in a fixed order and stops at the first that fails, which names its
group, its reason and the next action: a live Lead (`running`), no release or a stale one
(`unreleased`), then held, not adopted, plan not on `develop`, an unfinished dependency, a recorded
conflict with running work and no ready task (`waiting`). The rest is `eligible`, sorted by adopted
step, explicit position, priority P0-P4, oldest release and name. A waiting item never blocks an
independent peer.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Callable

import console_roadmap_plan as plans

QUEUE_KEY = "nogg_queue"
GROUPS = ("running", "eligible", "waiting", "unreleased")
POSITIONS = ("top", "before", "after")
ORDER_MAX = 500


@dataclass
class Queue:
    """The queue state as recorded; version 0 with nothing adopted while none was written."""
    bead_id: str | None = None
    version: int = 0
    adopted: dict[str, Any] | None = None
    order: list[str] = field(default_factory=list)

    def document(self, now: datetime, **changes: Any) -> dict[str, Any]:
        """The `nogg_queue` value to store, one version up."""
        doc = {"version": self.version + 1, "adopted": self.adopted, "order": list(self.order),
               "updated_at": plans._stamp(now)}
        doc.update(changes)
        return doc


def _whole(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def read_queue(beads: Any) -> Queue:
    """The queue on the plan record (the oldest, as `read_plan` picks it), tolerant of a malformed value."""
    plan = plans.read_plan(beads)
    if plan.bead_id is None:
        return Queue()
    record = next(b for b in beads if isinstance(b, dict) and b.get("id") == plan.bead_id)
    meta = plans._object(plans._object(record.get("metadata")).get(QUEUE_KEY))
    queue = Queue(bead_id=plan.bead_id, version=_whole(meta.get("version")) or 0)
    adopted = meta.get("adopted")
    if isinstance(adopted, dict) and _whole(adopted.get("roadmap_version")) is not None \
            and isinstance(adopted.get("steps"), dict):
        steps = {name: step for name, step in adopted["steps"].items()
                 if isinstance(name, str) and plans.CHANGE_NAME.fullmatch(name)
                 and _whole(step) and step <= plans.STEP_MAX}
        queue.adopted = {"roadmap_version": adopted["roadmap_version"], "steps": steps,
                         "at": adopted.get("at") if isinstance(adopted.get("at"), str) else None}
    seen: set[str] = set()
    for name in (meta.get("order") if isinstance(meta.get("order"), list) else ())[:ORDER_MAX]:
        if isinstance(name, str) and plans.CHANGE_NAME.fullmatch(name) and name not in seen:
            seen.add(name)
            queue.order.append(name)
    return queue


@dataclass
class Release:
    """The release of a change: its released ticket, the time, the plan commit it confirmed and the
    ticket's status and priority."""
    ticket: str
    at: str | None
    plan_commit: str | None
    status: str
    priority: int | None


@dataclass
class QueueFacts:
    """One read. `ready` and `members` are the change's ready and open task Bead ids, `owners`
    maps a Bead id to the live Lead session holding it, `releases` a change to its release (or none),
    `plan_commit(change)` the newest local `develop` commit of the plan and `on_develop(change)`
    whether the plan is on local `develop`."""
    beads: list
    open_changes: list[str]
    ready: dict[str, list[str]]
    members: dict[str, list[str]]
    owners: dict[str, str]
    releases: dict[str, Release]
    plan_commit: Callable[[str], str | None]
    on_develop: Callable[[str], bool]
    live_leads: int
    max_leads: int
    clean: Callable[[str], str] = lambda text: text


def _wait(code: str, reason: str, action: str, **extra: Any) -> dict[str, Any]:
    return {"code": code, "reason": reason, "action": action, **extra}


def _verdict(name: str, facts: QueueFacts, queue: Queue, deps: dict, conflicts: list, running: set[str]) -> tuple[str, dict | None]:
    """(group, the first failing predicate or None) of one open change."""
    holders = sorted({facts.owners[b] for b in facts.members.get(name, ()) if b in facts.owners})
    if holders:
        return "running", _wait("running", f"in work by {', '.join(holders)}", "watch the Lead", sessions=holders)
    release = facts.releases.get(name)
    if release is None:
        return "unreleased", _wait("unreleased", "not released for work", "release its ticket")
    current = facts.plan_commit(name)
    if release.plan_commit and current and not current.startswith(release.plan_commit) \
            and not release.plan_commit.startswith(current):
        return "unreleased", _wait("stale_release", f"the plan changed since {release.ticket} was released",
                                   "review the plan and release it again", ticket=release.ticket)
    if release.status in ("blocked", "deferred"):
        return "waiting", _wait("held", f"{release.ticket} is {release.status}", "reopen the ticket", ticket=release.ticket)
    if queue.adopted is None or name not in queue.adopted["steps"]:
        return "waiting", _wait("not_adopted", "not in the adopted roadmap revision", "adopt the roadmap revision")
    if not facts.on_develop(name):
        return "waiting", _wait("not_on_develop", "the plan is not on develop", "integrate the plan")
    for (waiting, ahead), evidence in sorted(deps.items()):
        if waiting == name:
            return "waiting", _wait("dependency", f"waits on {ahead}: {plans.evidence_text(evidence)}",
                                    f"finish {ahead} first", depends_on=ahead, evidence=evidence)
    for conflict in conflicts:
        pair = (conflict["a"], conflict["b"])
        other = pair[1] if pair[0] == name else pair[0] if pair[1] == name else None
        if other in running:
            reason = facts.clean(conflict["reason"])[:plans.REASON_LIMIT]
            return "waiting", _wait("conflict", f"conflicts with running {other}{f': {reason}' if reason else ''}",
                                    f"wait for {other} to finish", conflicts_with=other)
    if not facts.ready.get(name):
        return "waiting", _wait("no_ready_task", "no task is ready", "resolve its open tasks")
    return "eligible", None


def _key(item: dict[str, Any], queue: Queue) -> tuple:
    """Adopted step, explicit position, P0-P4, oldest release, then name (design §6)."""
    position = queue.order.index(item["change"]) if item["change"] in queue.order else len(queue.order) + ORDER_MAX
    priority = item["priority"] if item["priority"] is not None else 9
    return (item["step"] or plans.STEP_MAX + 1, position, priority, item["released_at"] or "~", item["change"])


def _proposed(facts: QueueFacts) -> tuple[list[str], plans.Plan, dict, dict[str, int]]:
    """The open changes, the plan, the dependencies and the roadmap's latest displayed steps."""
    names = sorted({n for n in facts.open_changes if isinstance(n, str) and plans.CHANGE_NAME.fullmatch(n)})
    plan = plans.read_plan(facts.beads)
    deps = plans.derive_dependencies(facts.beads, names)
    return names, plan, deps, {n: s for n, (s, _how) in plans.displayed_steps(names, deps, plan).items()}


def queue_section(facts: QueueFacts) -> dict[str, Any]:
    """The `queue` of `nogg api roadmap`: the queue version, the adopted revision and its diff to the
    latest proposed order, the four groups in order, the next eligible change and one explanation."""
    names, plan, deps, proposed = _proposed(facts)
    queue = read_queue(facts.beads)
    adopted = queue.adopted["steps"] if queue.adopted else {}
    running = {n for n in names if any(b in facts.owners for b in facts.members.get(n, ()))}
    items = []
    for name in names:
        group, why = _verdict(name, facts, queue, deps, plan.conflicts, running)
        release = facts.releases.get(name)
        items.append({"change": name, "group": group, "step": adopted.get(name),
                      "position": queue.order.index(name) + 1 if name in queue.order else None,
                      "priority": release.priority if release else None,
                      "ticket": release.ticket if release else None,
                      "released_at": release.at if release else None,
                      "ready": len(facts.ready.get(name, ())), "why": why})
    items.sort(key=lambda item: _key(item, queue))
    groups = {group: [item for item in items if item["group"] == group] for group in GROUPS}
    eligible = groups["eligible"]
    diff = [{"change": n, "adopted": adopted.get(n), "proposed": proposed.get(n)}
            for n in names if adopted.get(n) != proposed.get(n)]
    return {
        "version": queue.version,
        "revision": {"adopted": None if queue.adopted is None else
                     {"roadmap_version": queue.adopted["roadmap_version"], "at": queue.adopted["at"]},
                     "roadmap_version": plan.version, "current": bool(queue.adopted) and not diff
                     and queue.adopted["roadmap_version"] == plan.version, "diff": diff},
        "groups": [{"group": group, "items": groups[group]} for group in GROUPS],
        "next": eligible[0]["change"] if eligible else None,
        "capacity": {"live_leads": facts.live_leads, "max_leads": facts.max_leads},
        "explanation": explain(items, eligible, facts, queue),
    }


def explain(items: list[dict], eligible: list[dict], facts: QueueFacts, queue: Queue) -> str:
    """One sentence for the whole queue: what starts next and why an item ahead of it does not."""
    if not items:
        return "No open work is planned."
    if queue.adopted is None:
        return "Nothing is eligible yet: adopt a roadmap revision to let released work start."
    if not eligible:
        first = next((i for i in items if i["group"] == "waiting"), None) or \
            next((i for i in items if i["group"] == "unreleased"), None)
        if first is None:
            return "Everything open is running; nothing else waits."
        return f"Nothing can start now: {first['change']} {first['why']['reason']}. Next: {first['why']['action']}."
    head = eligible[0]
    ahead = next((i for i in items if i["group"] == "waiting" and i["step"] is not None
                  and _key(i, queue) < _key(head, queue)), None)
    text = f"Next: {head['change']} (step {head['step']})"
    if ahead is not None:
        text += f", because {ahead['change']} comes earlier but {ahead['why']['reason']}"
    if facts.live_leads >= facts.max_leads:
        text += f"; it starts when one of {facts.max_leads} Lead slots is free"
    return text + "."


# --- writes: adopt a revision, move a change among its eligible peers -----------------------------

@dataclass
class QueueWrites:
    """`create(doc)` makes the plan record carrying the queue and returns its id; `update(id, doc)`
    replaces its `nogg_queue`."""
    create: Callable[[dict], str]
    update: Callable[[str, dict], None]


def _version(fields: dict, key: str) -> int:
    value = plans._whole(fields.get(key), 0, plans.VERSION_MAX)
    if value is None:
        raise plans.PlanRefused("usage", f"{key} is a whole number")
    return value


def check_fields(fields: Any) -> dict[str, Any]:
    """The fields of one queue write, checked strictly; a rejected value is never echoed."""
    if not isinstance(fields, dict) or fields.get("op") not in ("adopt", "move"):
        raise plans.PlanRefused("usage", "a queue write adopts a revision or moves a change")
    checked = {"op": fields["op"], "version": _version(fields, "version")}
    if fields["op"] == "adopt":
        checked["roadmap_version"] = _version(fields, "roadmap_version")
        return checked
    for key in ("change", "other"):
        value = fields.get(key)
        if value is None and key == "other":
            continue
        if not isinstance(value, str) or len(value) > plans.CHANGE_MAX or not plans.CHANGE_NAME.fullmatch(value):
            raise plans.PlanRefused("usage", f"{key} names one change in kebab case")
        checked[key] = value
    if fields.get("position") not in POSITIONS:
        raise plans.PlanRefused("usage", "a move goes to the top, or before or after another change")
    checked["position"] = fields["position"]
    if (checked["position"] == "top") == ("other" in checked) or checked.get("other") == checked["change"]:
        raise plans.PlanRefused("usage", "before and after name one other change; top names none")
    return checked


def _store(queue: Queue, doc: dict, writes: QueueWrites) -> None:
    if queue.bead_id is None:
        writes.create(doc)
    else:
        writes.update(queue.bead_id, doc)


def write_queue(facts: QueueFacts, fields: Any, writes: QueueWrites, now: datetime) -> dict[str, Any]:
    """Decide one queue write against the facts of this moment, never the browser's view. Checks in
    order: the fields (`usage`), the queue version (`queue_changed`), then for an adoption the roadmap
    version (`plan_changed`) and `unchanged`; for a move, both changes eligible (`not_eligible`, with
    the first failing predicate), the same adopted step (`different_step`) and `unchanged`."""
    checked = check_fields(fields)
    queue = read_queue(facts.beads)
    if checked["version"] != queue.version:
        raise plans.PlanRefused("queue_changed", f"the queue is at version {queue.version}, not "
                                f"{checked['version']}; read it again", version=queue.version)
    section = queue_section(facts)
    if checked["op"] == "adopt":
        revision = section["revision"]
        if checked["roadmap_version"] != revision["roadmap_version"]:
            raise plans.PlanRefused("plan_changed", f"the roadmap is at version {revision['roadmap_version']}; "
                                    "preview the revision again", version=queue.version)
        if revision["current"]:
            raise plans.PlanRefused("unchanged", "that revision is already adopted", version=queue.version)
        steps = _proposed(facts)[3]
        doc = queue.document(now, adopted={"roadmap_version": checked["roadmap_version"],
                                           "steps": dict(sorted(steps.items())), "at": plans._stamp(now)},
                             order=[n for n in queue.order if n in steps])
        _store(queue, doc, writes)
        return {"result": "adopted", "version": doc["version"], "roadmap_version": checked["roadmap_version"],
                "changed": len(revision["diff"])}
    items = {i["change"]: i for g in section["groups"] for i in g["items"]}
    for name in (checked["change"], checked.get("other")):
        if name is None:
            continue
        item = items.get(name)
        if item is None or item["group"] != "eligible":
            why = item["why"]["reason"] if item and item["why"] else "it is not open"
            raise plans.PlanRefused("not_eligible", f"{name} cannot be ordered: {why}", change=name, version=queue.version)
    mine = items[checked["change"]]
    peers = [i["change"] for i in next(g for g in section["groups"] if g["group"] == "eligible")["items"]
             if i["step"] == mine["step"]]
    if checked.get("other") and items[checked["other"]]["step"] != mine["step"]:
        raise plans.PlanRefused("different_step", f"{checked['change']} is in step {mine['step']} and {checked['other']} "
                                f"in step {items[checked['other']]['step']}; change the roadmap order instead",
                                version=queue.version)
    moved = [n for n in peers if n != checked["change"]]
    at = 0 if checked["position"] == "top" else moved.index(checked["other"]) + (checked["position"] == "after")
    moved.insert(at, checked["change"])
    if moved == peers:
        raise plans.PlanRefused("unchanged", f"{checked['change']} already is there", version=queue.version)
    # The step's eligible peers lead the list in their new order; a peer that becomes eligible later
    # follows them. Only the order within one step counts: the adopted step sorts first.
    order = moved + [n for n in queue.order if n not in moved]
    doc = queue.document(now, order=order[:ORDER_MAX])
    _store(queue, doc, writes)
    return {"result": "moved", "version": doc["version"], "change": checked["change"], "step": mine["step"],
            "peers": moved}


def queue_json(doc: dict) -> str:
    """The stored form of one queue value."""
    return json.dumps(doc, separators=(",", ":"))
