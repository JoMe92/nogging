"""The order of work of the Roadmap: the plan record, the dependencies between changes and the conflicts.

Design Decisions 3 and 5 of `console-flow-and-graph`. Pure: every fact (the Beads of one read, the
open changes, the caller class, the writers) is passed in, so nothing here reads Beads or writes
without being handed the means. Like the other `console_api_*` modules it imports nothing from
scripts/nogg and nothing from `console_api_tickets` (which imports this one).

The plan lives in ONE Beads record: label `nogging:roadmap-plan`, type `chore`, metadata
`nogg_roadmap` = {version, steps, conflicts, updated_at}. No person is stored there. The Board, the
ticket lists and every roadmap count leave the record out by its label (`is_plan_record`).
"""
from __future__ import annotations

import json
import re
import unicodedata
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable

PLAN_LABEL = "nogging:roadmap-plan"
PLAN_KEY = "nogg_roadmap"
PLAN_TITLE = "Roadmap plan: the order of work and recorded conflicts"
REASON_LIMIT = 200
CHANGE_NAME = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
EMAIL = re.compile(r"(?<![\w.%+\-])[\w.%+\-]+@[\w\-]+(?:\.[\w\-]+)+")
CHANGE_PREFIX = "openspec:change:"
TASK_PREFIX = "openspec:task:"
BEAD_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")
TASK_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$")
STEP_MAX = 10_000
CONFLICT_MAX = 500


class PlanRefused(Exception):
    """A refusal with an error code and a fixed message; `document()` is the envelope's `error`."""

    def __init__(self, code: str, message: str, **extra: Any):
        super().__init__(message)
        self.code, self.message, self.extra = code, message, extra

    def document(self) -> dict[str, Any]:
        return {"code": self.code, "message": self.message, **self.extra}


# --- the record ---------------------------------------------------------------------------

def _labels(bead: dict) -> list[str]:
    raw = bead.get("labels")
    return [item for item in raw if isinstance(item, str)] if isinstance(raw, list) else []


def is_plan_record(bead: Any) -> bool:
    """The plan record, by its label: it is no ticket, no change Bead and no graph node."""
    return isinstance(bead, dict) and PLAN_LABEL in _labels(bead)


def _object(value: Any) -> dict:
    """An object, or the object a JSON string holds (`bd` prints metadata either way)."""
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return {}
    return value if isinstance(value, dict) else {}


@dataclass
class Plan:
    """The plan as recorded. `bead_id` is None while no record exists (version 0, nothing recorded)."""
    bead_id: str | None = None
    version: int = 0
    steps: dict[str, int] = field(default_factory=dict)
    conflicts: list[dict[str, str]] = field(default_factory=list)   # {"a", "b", "reason"}, a < b
    updated_at: str | None = None

    def document(self, now: datetime | None = None, *, steps: dict | None = None,
                 conflicts: list | None = None, bump: bool = True) -> dict[str, Any]:
        """The `nogg_roadmap` value to store: one version up (a write always changes the plan)."""
        return {"version": self.version + (1 if bump else 0),
                "steps": dict(self.steps if steps is None else steps),
                "conflicts": [dict(item) for item in (self.conflicts if conflicts is None else conflicts)],
                "updated_at": _stamp(now) if now is not None else self.updated_at}


def _stamp(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _pair(a: str, b: str) -> tuple[str, str]:
    return (a, b) if a <= b else (b, a)


def read_plan(beads: Any) -> Plan:
    """The plan record among `beads`: the oldest one if a race made two, tolerant of a malformed
    value (anything it cannot read is left out, never invented)."""
    found = sorted((b for b in beads if is_plan_record(b) and isinstance(b.get("id"), str)),
                   key=lambda b: (str(b.get("created_at") or ""), b["id"])) if isinstance(beads, list) else []
    if not found:
        return Plan()
    bead = found[0]
    meta = _object(_object(bead.get("metadata")).get(PLAN_KEY))
    version = meta.get("version")
    plan = Plan(bead_id=bead["id"], version=version if isinstance(version, int) and not isinstance(version, bool) and version >= 0 else 0,
                updated_at=meta.get("updated_at") if isinstance(meta.get("updated_at"), str) else None)
    steps = meta.get("steps")
    for name, step in (steps.items() if isinstance(steps, dict) else ()):
        if isinstance(name, str) and CHANGE_NAME.fullmatch(name) and isinstance(step, int) \
                and not isinstance(step, bool) and 1 <= step <= STEP_MAX:
            plan.steps[name] = step
    seen: set[tuple[str, str]] = set()
    for item in (meta.get("conflicts") if isinstance(meta.get("conflicts"), list) else ())[:CONFLICT_MAX]:
        if not isinstance(item, dict) or not isinstance(item.get("a"), str) or not isinstance(item.get("b"), str):
            continue
        a, b = _pair(item["a"], item["b"])
        if a == b or not CHANGE_NAME.fullmatch(a) or not CHANGE_NAME.fullmatch(b) or (a, b) in seen:
            continue
        seen.add((a, b))
        plan.conflicts.append({"a": a, "b": b, "reason": item["reason"] if isinstance(item.get("reason"), str) else ""})
    plan.conflicts.sort(key=lambda c: (c["a"], c["b"]))
    return plan


# --- dependencies between changes ---------------------------------------------------------

def _is_open(bead: dict | None) -> bool:
    return bool(bead) and bead.get("status") not in (None, "closed")


def _change_of(bead: dict) -> str | None:
    for label in _labels(bead):
        if label.startswith(CHANGE_PREFIX):
            name = label[len(CHANGE_PREFIX):]
            return name if CHANGE_NAME.fullmatch(name) else None
    return None


def _task_of(bead: dict) -> str | None:
    for label in _labels(bead):
        if label.startswith(TASK_PREFIX):
            name = label[len(TASK_PREFIX):]
            return name if TASK_ID.fullmatch(name) else None
    return None


def derive_dependencies(beads: list[dict], open_changes: list[str] | set[str]) -> dict[tuple[str, str], dict[str, Any]]:
    """`(X, Y)` -> evidence, for every pair of open changes where an open Bead of X waits, by
    `blocks` edges, directly or through other open Beads, on an open Bead of Y (design Decision 3).
    Closed Beads do not count. The evidence is the shortest such chain (a direct edge first), with
    the Bead ids and task ids: `bead` waits on `waits_on`, through the Beads in `via`."""
    wanted = set(open_changes)
    index = {b["id"]: b for b in beads if isinstance(b, dict) and isinstance(b.get("id"), str)
             and BEAD_ID.fullmatch(b["id"]) and not is_plan_record(b)}
    blockers: dict[str, list[str]] = {}
    for identifier, bead in index.items():
        for dep in bead.get("dependencies") or ():
            if isinstance(dep, dict) and dep.get("type", "blocks") == "blocks":
                target = dep.get("depends_on_id")
                if isinstance(target, str) and target in index:
                    blockers.setdefault(identifier, []).append(target)
    found: dict[tuple[str, str], tuple[tuple, dict[str, Any]]] = {}
    for start_id in sorted(index):
        start = index[start_id]
        mine = _change_of(start)
        if mine not in wanted or not _is_open(start):
            continue
        parent: dict[str, str | None] = {start_id: None}
        queue = deque([start_id])
        while queue:
            current = queue.popleft()
            for target in sorted(set(blockers.get(current, ()))):
                if target in parent or not _is_open(index[target]):
                    continue
                parent[target] = current
                queue.append(target)
                other = _change_of(index[target])
                if other and other != mine and other in wanted:
                    chain, node = [], parent[target]
                    while node is not None and node != start_id:
                        chain.append(node)
                        node = parent[node]
                    via = list(reversed(chain))
                    key = (len(via), start_id, target)
                    if (mine, other) not in found or key < found[(mine, other)][0]:
                        found[(mine, other)] = (key, {"bead": start_id, "task": _task_of(start),
                                                      "waits_on": target, "waits_on_task": _task_of(index[target]),
                                                      "via": via})
    return {pair: value[1] for pair, value in sorted(found.items())}


# --- the displayed steps ------------------------------------------------------------------

def displayed_steps(open_changes: list[str], deps: dict[tuple[str, str], Any], plan: Plan) -> dict[str, tuple[int, str]]:
    """change -> (displayed step, `recorded` or `suggested`), numbered from 1 with no gaps.

    A recorded step stays as recorded. A change without one is suggested one step after the
    latest of the changes it depends on (step 1 when it depends on nothing); a dependency cycle is
    broken at the edge that closes it, so a cycle never hides a change."""
    names = sorted(set(open_changes))
    waits: dict[str, list[str]] = {name: sorted(y for (x, y) in deps if x == name) for name in names}
    raw: dict[str, int] = {}
    visiting: set[str] = set()

    def place(name: str) -> int:
        if name in raw:
            return raw[name]
        if name in plan.steps:
            raw[name] = plan.steps[name]
            return raw[name]
        visiting.add(name)
        latest = 0
        for other in waits[name]:
            if other not in visiting:
                latest = max(latest, place(other))
        visiting.discard(name)
        raw[name] = latest + 1
        return raw[name]

    for name in names:
        place(name)
    ranks = {value: index + 1 for index, value in enumerate(sorted(set(raw.values())))}
    return {name: (ranks[raw[name]], "recorded" if name in plan.steps else "suggested") for name in names}


def order_section(beads: list[dict], open_changes: list[str], clean: Callable[[str], str] = lambda text: text) -> dict[str, Any]:
    """The `order` of `nogg api roadmap` (design Decision 3): the plan version, the steps, the
    dependencies between open changes with evidence, the recorded conflicts and the warnings."""
    names = sorted(set(open_changes))
    plan = read_plan(beads)
    deps = derive_dependencies(beads, names)
    placed = displayed_steps(names, deps, plan)
    steps: dict[int, list[dict[str, str]]] = {}
    for name, (number, how) in placed.items():
        steps.setdefault(number, []).append({"name": name, "placement": how})
    warnings = []
    for (waiting, ahead), evidence in sorted(deps.items()):
        if placed[waiting][1] == "recorded" and placed[ahead][0] >= placed[waiting][0]:
            warnings.append({"change": waiting, "waits_on": ahead, "step": placed[waiting][0],
                             "waits_on_step": placed[ahead][0],
                             "message": f"now waits on {ahead}; move it", "evidence": evidence})
    return {
        "version": plan.version,
        "steps": [{"step": number, "changes": members} for number, members in sorted(steps.items())],
        "dependencies": [{"change": x, "depends_on": y, "evidence": evidence} for (x, y), evidence in deps.items()],
        "conflicts": [{"changes": [c["a"], c["b"]], "reason": clean(c["reason"])[:REASON_LIMIT]}
                      for c in plan.conflicts if c["a"] in placed and c["b"] in placed],
        "warnings": warnings,
    }


# --- conflicts: who may write, and the writes ---------------------------------------------

def check_conflict_writer(caller_class: str, record: dict | None) -> str:
    """`add` and `remove` are for the operator and a planning session (design Decision 5); a Lead,
    a specialist, the Orchestration Agent and the Console are `not_allowed`. Returns the actor class."""
    if caller_class == "operator":
        return "operator"
    if caller_class == "session" and isinstance(record, dict) and record.get("role") == "planning":
        return "planner"
    shown = caller_class if caller_class in ("unknown", "session", "orchestrator") else "unrecognised"
    if shown == "session" and isinstance(record, dict) and isinstance(record.get("role"), str):
        shown = f"session ({re.sub(r'[^a-z0-9_-]', '', record['role'].lower())[:30] or 'unknown role'})"
    raise PlanRefused("not_allowed", f"nogg roadmap conflict add and remove are for the operator and planning sessions, not the caller class {shown}",
                      **{"class": caller_class if caller_class in ("unknown", "session", "orchestrator") else "unrecognised"})


def clean_reason(text: Any, clean: Callable[[str], str] = lambda value: value) -> str:
    """A reason as stored: text only, control characters gone, addresses replaced, one line, at
    most 200 characters. An empty reason is refused."""
    if not isinstance(text, str):
        raise PlanRefused("usage", "a conflict needs a --reason")
    flat = "".join(ch for ch in text.replace("\n", " ").replace("\t", " ")
                   if unicodedata.category(ch) not in ("Cc", "Cf", "Zl", "Zp"))
    flat = " ".join(clean(EMAIL.sub("<address>", flat)).split())[:REASON_LIMIT].rstrip()
    if not flat:
        raise PlanRefused("usage", "a conflict needs a --reason")
    return flat


def _names(a: Any, b: Any) -> tuple[str, str]:
    if not isinstance(a, str) or not isinstance(b, str) or not CHANGE_NAME.fullmatch(a) or not CHANGE_NAME.fullmatch(b):
        raise PlanRefused("usage", "a conflict names two changes in kebab case")
    if a == b:
        raise PlanRefused("usage", "a conflict needs two different changes")
    return _pair(a, b)


@dataclass
class PlanWrites:
    """What a write may do to Beads: `create(doc)` makes the plan record carrying `doc` and returns
    its id; `update(id, doc)` replaces the stored `nogg_roadmap` of the record."""
    create: Callable[[dict], str]
    update: Callable[[str, dict], None]


def _store(plan: Plan, doc: dict, writes: PlanWrites) -> str:
    if plan.bead_id is None:
        return writes.create(doc)
    writes.update(plan.bead_id, doc)
    return plan.bead_id


def add_conflict(beads: list[dict], a: Any, b: Any, reason: Any, writes: PlanWrites, now: datetime,
                 clean: Callable[[str], str] = lambda value: value) -> dict[str, Any]:
    """Record that two changes must not run in parallel. The plan record is created on the first
    write; the same pair again changes nothing (`unchanged`, the first reason kept)."""
    first, second = _names(a, b)
    text = clean_reason(reason, clean)
    plan = read_plan(beads)
    existing = next((c for c in plan.conflicts if (c["a"], c["b"]) == (first, second)), None)
    if existing is not None:
        return {"result": "unchanged", "version": plan.version, "conflict": {"changes": [first, second], "reason": existing["reason"]}}
    if len(plan.conflicts) >= CONFLICT_MAX:
        raise PlanRefused("too_many", f"the plan holds {CONFLICT_MAX} conflicts already; remove one first")
    doc = plan.document(now, conflicts=[*plan.conflicts, {"a": first, "b": second, "reason": text}])
    _store(plan, doc, writes)
    return {"result": "added", "version": doc["version"], "conflict": {"changes": [first, second], "reason": text}}


def remove_conflict(beads: list[dict], a: Any, b: Any, writes: PlanWrites, now: datetime) -> dict[str, Any]:
    """Remove a recorded conflict; a pair that is not recorded changes nothing."""
    first, second = _names(a, b)
    plan = read_plan(beads)
    if plan.bead_id is None or not any((c["a"], c["b"]) == (first, second) for c in plan.conflicts):
        return {"result": "unchanged", "version": plan.version, "conflict": {"changes": [first, second], "reason": None}}
    doc = plan.document(now, conflicts=[c for c in plan.conflicts if (c["a"], c["b"]) != (first, second)])
    _store(plan, doc, writes)
    return {"result": "removed", "version": doc["version"], "conflict": {"changes": [first, second], "reason": None}}


def list_conflicts(beads: list[dict], clean: Callable[[str], str] = lambda value: value) -> dict[str, Any]:
    """The recorded conflicts, read only (allowed for every caller)."""
    plan = read_plan(beads)
    return {"version": plan.version,
            "conflicts": [{"changes": [c["a"], c["b"]], "reason": clean(c["reason"])[:REASON_LIMIT]} for c in plan.conflicts]}


# --- moving a change: the decision of `nogg ticket roadmap` (design Decision 4) --------------

PLACEMENTS = ("join", "before", "after")
CHANGE_MAX = 120
VERSION_MAX = 2**31 - 1
_DIGITS = re.compile(r"^[0-9]{1,10}$")


@dataclass(frozen=True)
class Move:
    """One move as the verb takes it: the change, `join`, `before` or `after`, the displayed step
    it names, and the plan version the mover saw."""
    change: str
    placement: str
    step: int
    version: int


def _whole(value: Any, low: int, high: int) -> int | None:
    """A whole number within bounds: a JSON integer (never a boolean) or a string of digits."""
    if isinstance(value, bool):
        return None
    if isinstance(value, str) and _DIGITS.fullmatch(value):
        value = int(value)
    return value if isinstance(value, int) and low <= value <= high else None


def check_move(fields: Any) -> Move:
    """The four fields of a move, checked strictly. A rejected value is never echoed: the message
    names the field and its rule only."""
    if not isinstance(fields, dict):
        raise PlanRefused("usage", "a move names a change, a placement, a step and the plan version")
    change = fields.get("change")
    if not isinstance(change, str) or len(change) > CHANGE_MAX or not CHANGE_NAME.fullmatch(change):
        raise PlanRefused("usage", f"a move names one change in kebab case, at most {CHANGE_MAX} characters")
    placement = fields.get("placement")
    if placement not in PLACEMENTS:
        raise PlanRefused("usage", "a move joins a step, or makes a new step before or after one")
    step = _whole(fields.get("step"), 1, STEP_MAX)
    if step is None:
        raise PlanRefused("usage", f"a step is a whole number from 1 to {STEP_MAX}")
    version = _whole(fields.get("version"), 0, VERSION_MAX)
    if version is None:
        raise PlanRefused("usage", "a move names the plan version it was made on, a whole number")
    return Move(change=change, placement=placement, step=step, version=version)


def proposed_steps(shown: dict[str, int], change: str, placement: str, step: int) -> dict[str, int]:
    """The displayed order after one move, numbered from 1 with no gaps. Every other change keeps
    its place relative to the rest; a step the move empties disappears."""
    doubled = {name: 2 * number for name, number in shown.items() if name != change}
    doubled[change] = {"join": 2 * step, "before": 2 * step - 1, "after": 2 * step + 1}[placement]
    ranks = {value: index + 1 for index, value in enumerate(sorted(set(doubled.values())))}
    return {name: ranks[value] for name, value in sorted(doubled.items())}


def evidence_text(evidence: Any) -> str:
    """One dependency chain as a sentence: "SPEC-c1 (TASK-C-001) waits on SPEC-a1 (TASK-A-001)"."""
    if not isinstance(evidence, dict):
        return ""
    def bead(identifier: Any, task: Any) -> str:
        return f"{identifier} ({task})" if task else str(identifier)
    via = [str(item) for item in evidence.get("via") or ()]
    return (f"{bead(evidence.get('bead'), evidence.get('task'))} waits on "
            f"{bead(evidence.get('waits_on'), evidence.get('waits_on_task'))}"
            + (f" through {', '.join(via)}" if via else ""))


def move_refusal(change: str, steps: dict[str, int], deps: dict[tuple[str, str], dict[str, Any]],
                 conflicts: list[dict[str, str]], clean: Callable[[str], str] = lambda text: text) -> PlanRefused | None:
    """Why the order `steps` must not hold `change` where it is, or None. Only the pairs with the
    moved change are judged: a move never makes another pair's order worse. Each refusal names both
    changes and the evidence (the Bead and task ids of a dependency, or a conflict's reason)."""
    mine = steps[change]
    for other in sorted(steps):
        if other == change or steps[other] != mine:
            continue
        for waiting, ahead in ((change, other), (other, change)):
            if (waiting, ahead) in deps:
                evidence = deps[(waiting, ahead)]
                return PlanRefused("must_not_run_in_parallel",
                                   f"{change} must not run in parallel with {other}: {waiting} depends on {ahead} "
                                   f"({evidence_text(evidence)})",
                                   changes=[change, other], evidence=evidence)
        pair = _pair(change, other)
        conflict = next((c for c in conflicts if (c["a"], c["b"]) == pair), None)
        if conflict is not None:
            reason = clean(conflict["reason"])[:REASON_LIMIT]
            return PlanRefused("must_not_run_in_parallel",
                               f"{change} must not run in parallel with {other}: {reason or 'a recorded conflict'}",
                               changes=[change, other], reason=reason)
    for (waiting, ahead), evidence in sorted(deps.items()):
        if waiting == change and ahead in steps and mine < steps[ahead]:
            return PlanRefused("would_run_before_prerequisite",
                               f"{change} would run before {ahead}, which it depends on ({evidence_text(evidence)})",
                               changes=[change, ahead], evidence=evidence)
        if ahead == change and waiting in steps and mine > steps[waiting]:
            return PlanRefused("would_run_before_prerequisite",
                               f"{change} would run after {waiting}, which depends on it ({evidence_text(evidence)})",
                               changes=[change, waiting], evidence=evidence)
    return None


def move_change(beads: list[dict], open_changes: list[str] | set[str], fields: Any, writes: PlanWrites,
                now: datetime, clean: Callable[[str], str] = lambda text: text) -> dict[str, Any]:
    """Decide one move against the Beads and the plan read at this moment, never the browser's view,
    and record an allowed one. The checks, in order: the fields (`usage`), the version the mover saw
    (`plan_changed`), the change (`unknown_change`), the step it names (`plan_changed` when the
    order no longer has it), a move that changes nothing (`unchanged`), then the rules
    (`must_not_run_in_parallel`, `would_run_before_prerequisite`). An allowed move writes the order
    as shown with the move applied, every open change at its step, and the next version, to the one
    plan record in one update (the record is created first when it is missing). No Bead of a change
    is written and no person is stored."""
    move = check_move(fields)
    plan = read_plan(beads)
    if move.version != plan.version:
        raise PlanRefused("plan_changed", f"the plan is at version {plan.version}, not {move.version}; "
                          "read the order again", version=plan.version)
    names = sorted({name for name in open_changes if isinstance(name, str) and CHANGE_NAME.fullmatch(name)})
    if move.change not in names:
        raise PlanRefused("unknown_change", f"{move.change} is not open on the Roadmap", change=move.change)
    deps = derive_dependencies(beads, names)
    shown = {name: number for name, (number, _how) in displayed_steps(names, deps, plan).items()}
    last = max(shown.values())
    if move.step > last:
        raise PlanRefused("plan_changed", f"the order has {last} step{'s' if last != 1 else ''}, so there is "
                          f"no step {move.step}; read the order again", version=plan.version)
    steps = proposed_steps(shown, move.change, move.placement, move.step)
    if steps == shown:
        raise PlanRefused("unchanged", f"{move.change} already is there; nothing was written", version=plan.version)
    refusal = move_refusal(move.change, steps, deps, plan.conflicts, clean)
    if refusal is not None:
        raise refusal
    doc = plan.document(now, steps=steps)
    _store(plan, doc, writes)
    return {"result": "moved", "change": move.change, "placement": move.placement, "step": steps[move.change],
            "from_step": shown[move.change], "version": doc["version"],
            "steps": [{"step": number, "changes": sorted(name for name, at in steps.items() if at == number)}
                      for number in sorted(set(steps.values()))]}
