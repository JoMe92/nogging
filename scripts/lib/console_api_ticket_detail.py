"""`nogg api ticket <id>`: the detail of one ticket (architecture-improvements-2 Decision 5).

The review rounds, the plan and progress, the release scope preview, the plan and brief
comparisons and the ticket assembly. Its one consumer is `nogg api ticket`; it reads only through
the shared read model of console_api_tickets (the graph, the stages, `change_entry`, the live entry
and `UnknownTicket`), which does not re-export anything from here. Like the read model it imports
nothing from scripts/nogg and writes nothing.
"""
from __future__ import annotations

import re
from typing import Any

import release_scope as scopes
from spec_ids import COMMIT_ABBREV
from console_api_tickets import (BEAD_ID, STATUSES, TASK_ID, Graph, Sources, UnknownTicket, _entry, _records,
                                 _stages, build_graph, change_entry, head_text, is_planner_of, latest_review,
                                 line, link_of, live_entry, metadata_of, raw_reviews, release_record, tail_text,
                                 task_id_of)

REVIEW_BY = ("console", "operator")
REVIEW_ROUNDS_MAX = 100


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
            "plan_commit": commit if isinstance(commit, str) and COMMIT_ABBREV.fullmatch(commit) else None,
            "return_path": raw.get("return_path") if raw.get("return_path") in ("later", "planner", "leads") else None,
            "reason": reason,
            "rework": [item for item in rework if isinstance(item, str) and BEAD_ID.fullmatch(item)][:20]
            if isinstance(rework, list) else [],
        })
    return rounds


def _related(identifiers: list[str], graph: Graph, src: Sources) -> list[dict[str, Any]]:
    return [{"id": i, "title": line(graph.beads[i].get("title"), src, 300),
             "status": graph.status(i) if graph.status(i) in STATUSES else "open"}
            for i in sorted(set(identifiers)) if i in graph.beads]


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
    commit = commit if isinstance(commit, str) and COMMIT_ABBREV.fullmatch(commit) else None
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
            "planners": [live_entry(rec, src) for rec in planners], "release": release,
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
                         "sessions": [live_entry(rec, src) for rec in leads],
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
