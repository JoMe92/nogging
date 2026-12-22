"""The plan records the commit checks and `scripts/nogg` read alike: the live and archived
task map of `tasks.md`, the byte-preserving checkbox transform and a Bead's OpenSpec mapping.

`task-tick-check` and `fast-lane-check` run from small modules without compiling
`scripts/nogg` (architecture-improvements-8 Decision 2); `scripts/nogg` imports these names
back, so the tick writer, `sync` and the checks share one definition. Standard library only,
no path read at import time: a function that needs the repository root takes it.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

TASK_RE = re.compile(r"^- \[[ x]\] (TASK-[A-Z0-9-]+)\s+(.+)$", re.M)
_FIELD_START_RE = re.compile(r"(Tests|Check):")


def task_rows(text):
    """`(task, title)` for every task row of a `tasks.md` text.

    A summary that wraps continues on the indented lines after the task line; they join
    with single spaces until the sentence ends (`.`, `!` or `?` at a line end), a blank
    line, a `Tests:` or `Check:` field or the next task. A one-line summary is unchanged,
    and the text itself is only read.
    """
    lines = text.split("\n")
    rows = []
    for at, line in enumerate(lines):
        match = TASK_RE.match(line)
        if not match: continue
        task, title = match.group(1), match.group(2).rstrip()
        parts = [title]
        for nxt in lines[at + 1:]:
            if parts[-1].endswith((".", "!", "?")): break
            if not nxt.strip() or not nxt[0].isspace() or _FIELD_START_RE.match(nxt.lstrip()): break
            parts.append(nxt.strip())
        rows.append((task, " ".join(parts)))
    return rows


# `openspec archive <name>` moves a completed change to
# `openspec/changes/archive/YYYY-MM-DD-<name>/`. This strips that date prefix
# back to the original change name so an archived task still matches the
# `openspec:change:` label on its (closed) Beads.
ARCHIVE_DATE_PREFIX_RE = re.compile(r"^\d{4}-\d{2}-\d{2}-")


def changes(root):
    base = Path(root) / "openspec/changes"
    return [p for p in base.iterdir() if p.is_dir() and p.name != "archive"] if base.exists() else []


def task_map(root, include_archived=False):
    found, duplicates = {}, []
    for change in changes(root):
        file = change / "tasks.md"
        if not file.exists(): continue
        for task, title in task_rows(file.read_text()):
            if task in found: duplicates.append(task)
            found[task] = {"change": change.name, "file": file, "title": title}
    if include_archived:
        archive_base = Path(root) / "openspec/changes/archive"
        if archive_base.is_dir():
            for change in sorted(p for p in archive_base.iterdir() if p.is_dir()):
                file = change / "tasks.md"
                if not file.exists(): continue
                name = ARCHIVE_DATE_PREFIX_RE.sub("", change.name)
                for task, title in task_rows(file.read_text()):
                    # A live task with the same ID always wins; an archived
                    # same-ID pair is normal after archiving and is not a
                    # duplicate, so it never touches `duplicates`.
                    if task in found: continue
                    found[task] = {"change": name, "file": file, "title": title, "archived": True}
    return found, duplicates


TASK_ROW_MARK = rb"[ xX]"
def tick_task_bytes(data, task):
    """The one byte-preserving checkbox transform, shared by generation and validation.

    Finds the rows `- [ ] <task>` / `- [x] <task>` whose ID is exactly `task` (a
    longer ID such as `<task>-B` is another task) and returns `(state, result)`:
    `("unticked", <data with that one space turned into x>)`, `("ticked", data)`,
    `("missing", None)` or `("duplicate", None)` for more than one row. Line
    endings and every other byte are left as they are.
    """
    pattern = re.compile(rb"^- \[(" + TASK_ROW_MARK + rb")\] " + re.escape(task.encode()) + rb"(?=[ \t\r\n]|\Z)", re.M)
    rows = list(pattern.finditer(data))
    if not rows: return "missing", None
    if len(rows) > 1: return "duplicate", None
    if rows[0].group(1) != b" ": return "ticked", data
    at = rows[0].start(1)
    return "unticked", data[:at] + b"x" + data[at + 1:]


@dataclass(frozen=True)
class MappingDiagnostic:
    """A mapping defect with explicit Bead and identifiable change scope."""
    code: str
    message: str
    bead_ids: tuple[str, ...] = ()
    changes: tuple[str, ...] = ()
    task_ids: tuple[str, ...] = ()
    repository_wide: bool = False


@dataclass(frozen=True)
class BeadMapping:
    kind: str  # mapped, followup, unmapped, invalid
    change: str | None = None
    task: str | None = None
    diagnostics: tuple[MappingDiagnostic, ...] = ()


def issue_id(issue): return issue.get("id") or issue.get("identifier") or issue.get("issue_id")


def classify_mapping(issue):
    """Never select the first of conflicting labels or silently repair them."""
    bid = str(issue_id(issue) or "<missing Bead ID>")
    ls = issue.get("labels")
    if ls is None:
        ls = []
    if not isinstance(ls, list) or any(not isinstance(label, str) for label in ls):
        diagnostic = MappingDiagnostic("invalid-labels", f"{bid} has unreadable OpenSpec labels",
                                       (bid,), repository_wide=True)
        return BeadMapping("invalid", diagnostics=(diagnostic,))
    changes = [label[len("openspec:change:"):] for label in ls if label.startswith("openspec:change:")]
    tasks = [label[len("openspec:task:"):] for label in ls if label.startswith("openspec:task:")]
    followups = ls.count("openspec:followup")
    scope = tuple(sorted({change for change in changes if change}))
    task_scope = tuple(sorted({task for task in tasks if task}))
    diagnostics = []
    def defect(code, detail):
        diagnostics.append(MappingDiagnostic(code, f"{bid} {detail}", (bid,), scope,
                                             task_scope, not bool(scope)))
    if len(changes) > 1:
        defect("duplicate-change-labels", "has multiple OpenSpec change labels: " + ", ".join(changes))
    if len(tasks) > 1:
        defect("duplicate-task-labels", "has multiple OpenSpec task labels: " + ", ".join(tasks))
    if any(not value for value in changes + tasks):
        defect("empty-mapping-label", "has an empty OpenSpec mapping label")
    if followups and tasks:
        defect("followup-with-task", "has openspec:followup together with an OpenSpec task label")
    if followups > 1:
        defect("duplicate-followup-labels", "has multiple openspec:followup labels")
    if followups and not changes:
        defect("followup-without-change", "has openspec:followup without an OpenSpec change label")
    if not followups and bool(changes) != bool(tasks):
        defect("incomplete-label-pair", "has incomplete OpenSpec labels")
    change = changes[0] if len(changes) == 1 and changes[0] else None
    task = tasks[0] if len(tasks) == 1 and tasks[0] else None
    if diagnostics:
        return BeadMapping("invalid", change, task, tuple(diagnostics))
    if followups:
        return BeadMapping("followup", change)
    if change and task:
        return BeadMapping("mapped", change, task)
    return BeadMapping("unmapped")


def mapping(issue):
    """Compatibility tuple for callers; an invalid mapping grants no identity."""
    classified = classify_mapping(issue)
    return (None, None) if classified.kind == "invalid" else (classified.change, classified.task)
