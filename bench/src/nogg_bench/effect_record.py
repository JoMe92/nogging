"""Finding and reading an effect change record, and the git facts about it (Decisions 1 and 6).

``plan`` uses these now; ``run`` and ``report`` reuse them, so the questions "is this record
committed", "which blob hash does it have" and "what do its refs resolve to" have one answer.
"""

from __future__ import annotations

import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from nogg_bench.effect_schema import check_effect_task, check_record, with_defaults
from nogg_bench.effect_text import show
from nogg_bench.records import RecordError, load_yaml
from nogg_bench.schema import Problem

CHANGES_DIR = "effect/changes"
TASKS_DIR = "effect/tasks"


class RefusedError(Exception):
    """A record cannot be used; the message says why, in words for the maintainer."""


@dataclass(frozen=True)
class RecordFiles:
    name: str
    directory: Path
    path: Path


def locate(bench: Path, change: str) -> RecordFiles:
    """``change`` is a record name, or the path of a record directory or its ``record.yaml``."""
    candidates = [bench / CHANGES_DIR / change / "record.yaml", Path(change) / "record.yaml", Path(change)]
    for candidate in candidates:
        if candidate.name == "record.yaml" and candidate.is_file():
            resolved = candidate.resolve()
            return RecordFiles(resolved.parent.name, resolved.parent, resolved)
    raise RefusedError(f"no record {change!r}: expected {bench / CHANGES_DIR / change / 'record.yaml'}")


def load_record(files: RecordFiles, bench: Path) -> dict:
    """The parsed, checked record with defaults filled in; raises :class:`RefusedError` on any problem."""
    try:
        data = load_yaml(files.path)
    except RecordError as exc:
        raise RefusedError(str(exc.problem)) from exc
    problems = [p.at(str(files.path)) for p in check_record(data)]
    if not problems and isinstance(data, dict):
        problems = reference_problems(files.path, data, bench)
    if problems:
        raise RefusedError("\n".join(show(str(p)) for p in problems))
    return with_defaults(data)


def reference_problems(record_path: Path, data: dict, bench: Path) -> list[Problem]:
    """What a checked record points at that must exist: its prompt, its patches and its tasks."""
    name = str(record_path)
    out: list[Problem] = []
    directory = record_path.parent
    prompt = data.get("prompt")
    if isinstance(prompt, str) and not (directory / prompt).is_file():
        out.append(Problem(name, "prompt", f"file {prompt} does not exist next to the record"))
    for side in ("before", "after"):
        block = data.get(side)
        patch = block.get("patch") if isinstance(block, dict) else None
        if isinstance(patch, str) and not (directory / patch).is_file():
            out.append(Problem(name, f"{side}.patch", f"file {patch} does not exist next to the record"))
    tasks = data.get("tasks")
    if isinstance(tasks, dict):
        for group in ("primary", "overhead"):
            for i, task_id in enumerate(tasks.get(group) or []):
                if isinstance(task_id, str) and not (bench / TASKS_DIR / task_id / "task.yaml").is_file():
                    out.append(Problem(name, f"tasks.{group}[{i}]", f"no task {task_id} under {TASKS_DIR}/"))
    return out


def record_files_to_commit(files: RecordFiles, record: dict) -> list[Path]:
    """The files that make up a record: ``record.yaml``, its prompt and the patches it names."""
    names = [record["prompt"], *(record[side].get("patch") for side in ("before", "after"))]
    return [files.path, *(files.directory / n for n in names if n)]


def load_tasks(bench: Path, ids: list[str]) -> dict[str, dict]:
    """The checked tasks ``ids``; raises :class:`RefusedError` naming a missing or invalid one."""
    tasks: dict[str, dict] = {}
    for task_id in ids:
        path = bench / TASKS_DIR / task_id / "task.yaml"
        if not path.is_file():
            raise RefusedError(f"no task {show(task_id)} under {TASKS_DIR}/ ({path})")
        try:
            data = load_yaml(path)
        except RecordError as exc:
            raise RefusedError(str(exc.problem)) from exc
        problems = check_effect_task(data, dir_name=task_id)
        if problems:
            raise RefusedError("\n".join(show(str(p.at(str(path)))) for p in problems))
        tasks[task_id] = data
    return tasks


# ----------------------------------------------------------------------------- git


def _git(root: Path, *args: str) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, check=False)
    except OSError as exc:
        raise RefusedError(f"git cannot run: {exc.strerror}") from exc


def repo_root(bench: Path) -> Path:
    done = _git(bench, "rev-parse", "--show-toplevel")
    if done.returncode != 0:
        raise RefusedError(f"{bench} is not inside a git repository: a record is evidence only when git holds it")
    return Path(done.stdout.strip()).resolve()


def _relative(root: Path, path: Path) -> str:
    return path.resolve().relative_to(root).as_posix()


def uncommitted_problems(root: Path, files: list[Path]) -> list[str]:
    """One sentence per file that git does not hold exactly as it is on disk."""
    out: list[str] = []
    for path in files:
        rel = _relative(root, path)
        if _git(root, "ls-files", "--error-unmatch", "--", rel).returncode != 0:
            out.append(f"{rel} is not committed")
        elif _git(root, "status", "--porcelain", "--untracked-files=all", "--", rel).stdout.strip():
            out.append(f"{rel} has uncommitted changes")
    return out


def blob_hash(root: Path, path: Path) -> str:
    """The git blob hash of the committed ``path`` (what every result line records)."""
    done = _git(root, "rev-parse", f"HEAD:{_relative(root, path)}")
    if done.returncode != 0:
        raise RefusedError(f"{_relative(root, path)} is not committed")
    return done.stdout.strip()


def resolve_ref(root: Path, ref: str) -> str | None:
    """The commit a ref resolves to now, or None when it does not resolve."""
    done = _git(root, "rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}")
    return done.stdout.strip() if done.returncode == 0 and done.stdout.strip() else None


def is_commit(root: Path, sha: str) -> bool:
    return _git(root, "cat-file", "-e", f"{sha}^{{commit}}").returncode == 0


def check_commits(root: Path, record: dict, *, committed: bool) -> list[str]:
    """Check both arms' recorded commits against their refs; return notes for the maintainer.

    A recorded commit must exist. When the record is still a draft, the ref must resolve to it
    (the commit is what the maintainer sees now). Once the record is committed the commit alone
    counts: a moved ref is only a note, and never changes the comparison (Decision 6).
    """
    notes: list[str] = []
    for side in ("before", "after"):
        block: dict[str, Any] = record[side]
        commit, ref = block["commit"], block["ref"]
        if not is_commit(root, commit):
            raise RefusedError(f"{side}.commit {show(commit)} is not a commit of this repository")
        now = resolve_ref(root, ref)
        if now == commit:
            continue
        if not committed:
            seen = f"resolves to {now}" if now else "does not resolve"
            raise RefusedError(f"{side}.commit {show(commit)} does not match {side}.ref {show(ref)}, which {seen}")
        notes.append(f"{side}.ref {ref} has moved since the record was made; the recorded commit {commit} is used"
                     if now else f"{side}.ref {ref} no longer resolves; the recorded commit {commit} is used")
    return notes
