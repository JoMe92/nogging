"""The reviewed implementation scope of a release (console-product-workspace TASK-NCW-022).

A release from the Console is consent to one exact scope: the plan commit, the tasks of the plan
the owner selected, the Lead access profile and the Lead cap. This module is pure: it builds the
versioned scope document and its digest, checks a confirmed scope against the facts read under the
release lock, and explains a mismatch as an inspectable diff. `nogg ticket release` records the
scope in the ticket's `nogg_release` metadata and starts Leads only for Beads of its tasks; the
ticket read (`nogg api ticket`) shows the same facts as a preview, with parallel groups, before the
owner decides between keeping the work in the backlog and approving a bounded release.
"""
from __future__ import annotations

import hashlib
import json
import re
from typing import Any, Iterable

SCOPE_VERSION = 1
TASK_ID = re.compile(r"^TASK-[A-Z0-9]+-\d+$")
SHA = re.compile(r"^[0-9a-f]{40,64}$")
MAX_TASKS = 200
ACCESS_VALUES = ("default", "full-access")
COST = {"status": "unavailable",
        "reason": "no reliable metering: the cost of these Leads is not known before they run"}


class ScopeError(Exception):
    """A refusal of a confirmed scope: `code` is a release refusal code, `extra` its fields."""

    def __init__(self, code: str, message: str, **extra: Any):
        super().__init__(message)
        self.code, self.message, self.extra = code, message, extra


def parse_tasks(value: Any) -> list[str]:
    """The selected task ids, sorted and unique; a malformed list raises `scope_invalid`. A list
    or a comma-separated string (the operator's `--tasks`) is accepted."""
    if isinstance(value, str):
        value = [part.strip() for part in value.split(",") if part.strip()]
    if not isinstance(value, list) or not value or len(value) > MAX_TASKS:
        raise ScopeError("scope_invalid", f"a release scope names 1 to {MAX_TASKS} tasks of the plan")
    if not all(isinstance(item, str) and TASK_ID.fullmatch(item) for item in value):
        raise ScopeError("scope_invalid", "a release scope names tasks by their TASK-<AREA>-<n> ids only")
    tasks = sorted(set(value), key=task_key)
    if len(tasks) != len(value):
        raise ScopeError("scope_invalid", "a release scope names each task once")
    return tasks


def task_key(task: str) -> tuple:
    found = re.match(r"^TASK-([A-Z0-9]+)-(\d+)$", task)
    return (found.group(1), int(found.group(2))) if found else ("~", 0)


def scope_document(change: str, plan_commit: str, tasks: Iterable[str], access: str, max_leads: int) -> dict[str, Any]:
    """The versioned scope with its digest: what the owner approved and the record stores."""
    body = {"version": SCOPE_VERSION, "change": change, "plan_commit": plan_commit,
            "tasks": sorted(set(tasks), key=task_key), "access": access, "max_leads": max_leads}
    return {**body, "digest": digest(body)}


def digest(body: dict[str, Any]) -> str:
    """SHA-256 of the canonical JSON of a scope without its digest."""
    plain = {key: value for key, value in body.items() if key != "digest"}
    text = json.dumps(plain, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(text.encode("ascii")).hexdigest()


def stored_scope(raw: Any) -> dict[str, Any] | None:
    """A recorded scope, or None when the record holds none or one this version cannot read.
    A newer or tampered scope is never trusted: its digest must match its own fields."""
    if not isinstance(raw, dict) or raw.get("version") != SCOPE_VERSION:
        return None
    try:
        tasks = parse_tasks(raw.get("tasks"))
    except ScopeError:
        return None
    if (not isinstance(raw.get("change"), str) or not isinstance(raw.get("plan_commit"), str)
            or not SHA.fullmatch(raw["plan_commit"]) or raw.get("access") not in ACCESS_VALUES
            or isinstance(raw.get("max_leads"), bool) or not isinstance(raw.get("max_leads"), int)):
        return None
    doc = scope_document(raw["change"], raw["plan_commit"], tasks, raw["access"], raw["max_leads"])
    return doc if raw.get("digest") == doc["digest"] else None


def diff(confirmed: dict[str, Any], current: dict[str, Any]) -> list[dict[str, Any]]:
    """Each field that differs between the confirmed and the current scope, for the refusal. A
    task list difference names the tasks added to and removed from the plan's selectable set."""
    changes = []
    for field in ("plan_commit", "access", "max_leads"):
        if confirmed.get(field) != current.get(field):
            changes.append({"field": field, "confirmed": confirmed.get(field), "current": current.get(field)})
    gone = sorted(set(confirmed.get("tasks") or ()) - set(current.get("tasks") or ()), key=task_key)
    if gone:
        changes.append({"field": "tasks", "removed": gone})
    return changes


NAMES = {"plan_commit": "plan commit", "access": "Lead access", "max_leads": "Lead cap"}


def describe(changes: list[dict[str, Any]]) -> str:
    """The diff in words, for a message the Console shows as text: what was confirmed, what is now."""
    parts = []
    for change in changes:
        if change["field"] == "tasks":
            parts.append(f"no longer in the plan: {', '.join(change['removed'])}")
        else:
            shown = [str(change[key])[:12] if change["field"] == "plan_commit" else str(change[key])
                     for key in ("confirmed", "current")]
            parts.append(f"{NAMES[change['field']]} confirmed {shown[0]}, now {shown[1]}")
    return "; ".join(parts)


def check_scope(confirmed: dict[str, Any], *, change: str, plan_commit: str, mapped: set[str],
                closed: set[str], edges: set[tuple[str, str]], access: str, max_leads: int) -> dict[str, Any]:
    """The scope document to record for a confirmed `{tasks, access, max_leads}`, checked against
    the facts read under the release lock. Raises ScopeError:

    - `scope_invalid`: malformed fields;
    - `scope_changed`: the access profile, the Lead cap or the plan's task set changed since the
      owner confirmed, with the `diff`; nothing is recorded or started;
    - `scope_incomplete`: a selected task needs an open task of the plan outside the scope
      (`missing` lists `[task, prerequisite]`), so the partial plan cannot run as approved.
    """
    tasks = parse_tasks(confirmed.get("tasks"))
    if confirmed.get("access") not in ACCESS_VALUES:
        raise ScopeError("scope_invalid", "a release scope names the Lead access profile it was confirmed with")
    cap = confirmed.get("max_leads")
    if isinstance(cap, str) and cap.isdigit():
        cap = int(cap)
    if isinstance(cap, bool) or not isinstance(cap, int) or not 1 <= cap <= 5:
        raise ScopeError("scope_invalid", "a release scope names the Lead cap (1 to 5) it was confirmed with")
    wanted = {"plan_commit": plan_commit, "tasks": tasks, "access": confirmed["access"], "max_leads": cap}
    current = {"plan_commit": plan_commit, "tasks": sorted(mapped, key=task_key), "access": access,
               "max_leads": max_leads}
    changes = diff(wanted, current)
    if changes:
        raise ScopeError("scope_changed", f"the release scope changed after it was confirmed ({describe(changes)}); "
                         "nothing was released or started: read the ticket again and confirm the current scope",
                         diff=changes)
    missing = missing_prerequisites(tasks, edges, closed)
    if missing:
        needs = ", ".join(f"{task} needs {need}" for task, need in missing)
        raise ScopeError("scope_incomplete", f"the selected tasks need open tasks outside the scope ({needs}); add them "
                         "to the release or keep the work in the backlog", missing=[list(pair) for pair in missing])
    return scope_document(change, plan_commit, tasks, access, max_leads)


def recheck(stored: dict[str, Any], *, plan_commit: str, mapped: set[str], closed: set[str],
            edges: set[tuple[str, str]], access: str, max_leads: int) -> dict[str, Any]:
    """A recorded scope, checked again before a later call starts Leads from it. The plan commit,
    the access profile, the cap and the plan's tasks must still be the ones approved, or the call
    raises `scope_changed` with the diff and starts nothing on the stale approval."""
    current = {"plan_commit": plan_commit, "tasks": sorted(mapped, key=task_key), "access": access,
               "max_leads": max_leads}
    changes = diff(stored, current)
    if changes:
        raise ScopeError("scope_changed", f"the plan or the Lead settings changed since this scope was approved "
                         f"({describe(changes)}); nothing was started: read the ticket again and approve the current "
                         "scope", diff=changes)
    missing = missing_prerequisites(stored["tasks"], edges, closed)
    if missing:
        raise ScopeError("scope_incomplete", "the approved tasks need open tasks outside the scope",
                         missing=[list(pair) for pair in missing])
    return stored


def missing_prerequisites(selected: Iterable[str], edges: set[tuple[str, str]], closed: set[str]) -> list[tuple[str, str]]:
    """The `(task, prerequisite)` edges of the plan whose task is selected and whose prerequisite
    is neither selected nor closed. A closed prerequisite is done; any other must be released."""
    chosen = set(selected)
    return sorted(((task, need) for task, need in edges
                   if task in chosen and need not in chosen and need not in closed),
                  key=lambda pair: (task_key(pair[0]), task_key(pair[1])))


def parallel_groups(tasks: Iterable[str], edges: set[tuple[str, str]], closed: set[str]) -> list[list[str]]:
    """The open tasks in waves that may run at the same time: a task joins the first wave after
    every open prerequisite. Closed tasks are left out. A cycle (never valid in an integrated plan)
    puts its tasks in one final wave rather than dropping them."""
    remaining = {task for task in tasks if task not in closed}
    needs = {task: {need for source, need in edges if source == task and need in remaining} for task in remaining}
    groups: list[list[str]] = []
    placed: set[str] = set()
    while remaining - placed:
        wave = sorted((task for task in remaining - placed if needs[task] <= placed), key=task_key)
        if not wave:
            groups.append(sorted(remaining - placed, key=task_key))
            break
        groups.append(wave)
        placed.update(wave)
    return groups
