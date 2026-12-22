"""Read-only evidence that a planned task is present in the base a worker will use.

The planning worktree can contain a valid plan before `origin/develop` does. A commit on local
`develop` is therefore not sufficient evidence for releasing Leads, whose implementation
worktrees are allocated from `origin/develop`. Keep these checks small and fail closed: malformed
task labels, unavailable Git facts and mismatched mappings never count as integration.
"""
from __future__ import annotations

import re
import subprocess
from pathlib import Path
from typing import Any

from spec_ids import COMMIT_FULL as SHA, KEBAB_NAME as CHANGE, TASK_ID as TASK
from task_mapping import (  # noqa: F401 - moved there (t3-remove-console Decision 1), read here as before
    CHANGE_LABEL, TASK_LABEL, TaskMappingRefused, archived_change, labels_of, require_task_mapping_at_ref,
    show_tasks, task_file, task_ids, verify_task_mapping)


def dependency_edges(text: str, task_ids_at_plan: set[str]) -> list[list[str]] | None:
    """Read approved dependency edges, or return None when the design/table is unavailable."""
    if not isinstance(text, str):
        return None
    section = re.search(r"(?ms)^##\s+Implementation dependencies\s*\n(.*?)(?=^##\s|\Z)", text)
    if not section:
        return None
    lines = section.group(1).splitlines()
    header = next((index for index, line in enumerate(lines)
                   if re.fullmatch(r"\s*\|\s*Task\s*\|\s*(?:Depends on|Requires)\s*\|\s*", line, re.I)), None)
    if header is None or header + 1 >= len(lines) or not re.fullmatch(
            r"\s*\|\s*:?-{3,}:?\s*\|\s*:?-{3,}:?\s*\|\s*", lines[header + 1]):
        return None
    edges = set()
    for line in lines[header + 2:]:
        if not line.strip():
            continue
        row = re.fullmatch(r"\s*\|\s*(TASK-[A-Z0-9]+-\d+)\s*\|\s*([^|]*)\|\s*", line)
        if row is None:
            if line.lstrip().startswith("|"):
                return None
            continue
        task, raw = row.groups()
        prereqs = raw.strip()
        if prereqs.lower() != "none" and any(not TASK.fullmatch(item) for item in re.findall(r"TASK-[A-Z0-9]+-\d+", prereqs)):
            return None
        if prereqs.lower() != "none" and not re.fullmatch(r"(?:TASK-[A-Z0-9]+-\d+)(?:\s*,\s*TASK-[A-Z0-9]+-\d+)*", prereqs):
            return None
        if task not in task_ids_at_plan:
            continue
        for prerequisite in re.findall(r"TASK-[A-Z0-9]+-\d+", prereqs):
            edges.add((task, prerequisite))
    return [list(edge) for edge in sorted(edges)]


def is_ancestor(repo: str | Path, commit: str, base: str) -> tuple[bool | None, str | None]:
    """Whether `commit` is in `base`'s history. `None` means Git could not prove either answer."""
    if not SHA.fullmatch(commit or "") or not SHA.fullmatch(base or ""):
        return None, "invalid_commit"
    try:
        result = subprocess.run(["git", "-C", str(repo), "merge-base", "--is-ancestor", commit, base],
                                capture_output=True, text=True, timeout=30, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        return None, "git_unavailable"
    if result.returncode == 0:
        return True, None
    if result.returncode == 1:
        return False, None
    return None, "git_unavailable"


def release_evidence(repo: str | Path, change: str, plan_commit: str | None, base_ref: str = "origin/develop") -> dict[str, Any]:
    """Project concise, safe integration evidence for a plan and its worker base."""
    if not CHANGE.fullmatch(change or ""):
        return {"status": "unavailable", "reason": "invalid_change", "base_ref": base_ref}
    try:
        base_result = subprocess.run(["git", "-C", str(repo), "rev-parse", "--verify", f"{base_ref}^{{commit}}"],
                                     capture_output=True, text=True, timeout=30, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        base_result = None
    base = base_result.stdout.strip() if base_result and base_result.returncode == 0 else None
    if not base or not SHA.fullmatch(base):
        return {"status": "unavailable", "reason": "base_unavailable", "base_ref": base_ref}
    if not isinstance(plan_commit, str) or not SHA.fullmatch(plan_commit):
        return {"status": "planning", "reason": "plan_commit_unavailable", "base_ref": base_ref,
                "base_commit": base, "plan_commit": None, "included": None}
    included, error = is_ancestor(repo, plan_commit, base)
    mapped, map_error = show_tasks(repo, base, change)
    # Keep the approved-side evidence coherent: its task IDs and design both come from
    # plan_commit. `mapped` is read separately from the worker base for the inclusion check.
    approved_tasks, plan_error = show_tasks(repo, plan_commit, change)
    if error:
        return {"status": "unavailable", "reason": error, "base_ref": base_ref,
                "base_commit": base, "plan_commit": plan_commit, "included": None}
    if included is False:
        base_in_plan, ancestry_error = is_ancestor(repo, base, plan_commit)
        if ancestry_error:
            return {"status": "unavailable", "reason": ancestry_error, "base_ref": base_ref,
                    "base_commit": base, "plan_commit": plan_commit, "included": False}
        if base_in_plan is False:
            return {"status": "diverged", "reason": "develop_diverged", "base_ref": base_ref,
                    "base_commit": base, "plan_commit": plan_commit, "included": False,
                    "task_ids": sorted(mapped or []) if mapped is not None else [],
                    "plan_task_ids": sorted(approved_tasks or []) if approved_tasks is not None else []}
        return {"status": "missing_base", "reason": "plan_commit_not_in_base", "base_ref": base_ref,
                "base_commit": base, "plan_commit": plan_commit, "included": False,
                "task_ids": sorted(mapped or []) if mapped is not None else [],
                "plan_task_ids": sorted(approved_tasks or []) if approved_tasks is not None else []}
    if map_error or plan_error:
        return {"status": "unavailable", "reason": map_error or plan_error, "base_ref": base_ref,
                "base_commit": base, "plan_commit": plan_commit, "included": included}
    if mapped != approved_tasks:
        return {"status": "mapping_mismatch", "reason": "task_mapping_mismatch", "base_ref": base_ref,
                "base_commit": base, "plan_commit": plan_commit, "included": True,
                "task_ids": sorted(mapped or []), "plan_task_ids": sorted(approved_tasks or [])}
    try:
        design_result = subprocess.run(["git", "-C", str(repo), "show",
                                        f"{plan_commit}:openspec/changes/{change}/design.md"],
                                       capture_output=True, text=True, timeout=30, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        design_result = None
    if design_result is None:
        return {"status": "unavailable", "reason": "git_unavailable", "base_ref": base_ref,
                "base_commit": base, "plan_commit": plan_commit, "included": True}
    if design_result.returncode:
        return {"status": "unavailable", "reason": "design_file_missing", "base_ref": base_ref,
                "base_commit": base, "plan_commit": plan_commit, "included": True}
    dependencies = dependency_edges(design_result.stdout, approved_tasks or set())
    if dependencies is None:
        return {"status": "unavailable", "reason": "dependency_table_invalid", "base_ref": base_ref,
                "base_commit": base, "plan_commit": plan_commit, "included": True}
    return {"status": "integrated", "reason": None, "base_ref": base_ref, "base_commit": base,
            "plan_commit": plan_commit, "included": True, "task_ids": sorted(mapped or []),
            "plan_task_ids": sorted(approved_tasks or []), "dependencies": dependencies}


__all__ = ["dependency_edges", "is_ancestor", "labels_of", "release_evidence", "show_tasks", "task_file", "task_ids",
           "verify_task_mapping"]
