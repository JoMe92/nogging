"""The plan records the commit checks and `scripts/nogg` read alike: the live and archived
task map of `tasks.md`, the byte-preserving checkbox transform, a Bead's OpenSpec mapping, and
what `materialize` and `validate <change>` read from a plan: the fields of a change epic and a
task Bead and the `Depends on:` field (beads-owned-status, Decisions 6 and 7).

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
    kind: str  # mapped, epic, followup, unmapped, invalid
    change: str | None = None
    task: str | None = None
    diagnostics: tuple[MappingDiagnostic, ...] = ()


EPIC_LABEL = "openspec:epic"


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
    epics = ls.count(EPIC_LABEL)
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
    if epics and tasks:
        defect("epic-with-task", "has openspec:epic together with an OpenSpec task label")
    if epics and followups:
        defect("epic-with-followup", "has openspec:epic together with openspec:followup")
    if epics > 1:
        defect("duplicate-epic-labels", "has multiple openspec:epic labels")
    if epics and not changes:
        defect("epic-without-change", "has openspec:epic without an OpenSpec change label")
    if not followups and not epics and bool(changes) != bool(tasks):
        defect("incomplete-label-pair", "has incomplete OpenSpec labels")
    change = changes[0] if len(changes) == 1 and changes[0] else None
    task = tasks[0] if len(tasks) == 1 and tasks[0] else None
    if diagnostics:
        return BeadMapping("invalid", change, task, tuple(diagnostics))
    if epics:
        return BeadMapping("epic", change)
    if followups:
        return BeadMapping("followup", change)
    if change and task:
        return BeadMapping("mapped", change, task)
    return BeadMapping("unmapped")


def mapping(issue):
    """Compatibility tuple for callers; an invalid mapping grants no identity."""
    classified = classify_mapping(issue)
    return (None, None) if classified.kind == "invalid" else (classified.change, classified.task)


def epic_diagnostics(issues):
    """A defect for each change with more than one epic, naming the Beads in tracker order."""
    epics = {}
    for issue in issues:
        classified = classify_mapping(issue)
        if classified.kind == "epic":
            epics.setdefault(classified.change, []).append(str(issue_id(issue)))
    return [MappingDiagnostic("duplicate-change-epics", f"change {change} has more than one epic: " + ", ".join(ids),
                              tuple(ids), (change,))
            for change, ids in epics.items() if len(ids) > 1]


# --- What `materialize` and `validate <change>` read from a plan (Decisions 6 and 7) -------
_BLOCK_ROW_RE = re.compile(r"^- \[[ x]\] (TASK-[A-Z0-9-]+)(?=[ \t]|$)")
_TIER_RE = re.compile(r"\[(routine|standard|complex)\]")
_LEADING_TAGS_RE = re.compile(r"^(?:\[[^\]]*\]\s*)+")
# A field name in backticks (`Tests:`) is a mention in prose, not the field.
_FIELD_RE = re.compile(r"(?<![`\w])(Tests|Check|Depends on):")
_DEPENDS_RE = re.compile(r"(?<![`\w])Depends on:(.*)$")
_DEP_TASK_RE = re.compile(r"TASK-[A-Z0-9]+(?:-[A-Z0-9]+)*")
_DEP_BEAD_RE = re.compile(r"[A-Za-z][A-Za-z0-9]*-[A-Za-z0-9][A-Za-z0-9._-]*")
_CITED_DECISIONS_RE = re.compile(
    r"(?:`([\w.-]+)`\s+)?(?:design\s+)?Decisions?\s+(\d+(?:\s*(?:,|and|to|or|&)\s*\d+)*)")
_DECISION_HEAD_RE = re.compile(r"^### Decision (\d+)\s*:\s*(.*?)\s*$", re.M)
_CAPABILITY_RE = re.compile(r"`([\w.-]+)`")
EPIC_DESCRIPTION_LIMIT = 4000


def task_blocks(text):
    """{task: lines} of each task row of a `tasks.md` text and its indented body, which runs
    to the first blank or unindented line. The first row of a task ID wins."""
    lines, out = text.split("\n"), {}
    for at, line in enumerate(lines):
        match = _BLOCK_ROW_RE.match(line)
        if not match or match.group(1) in out:
            continue
        end = at + 1
        while end < len(lines) and lines[end].strip() and lines[end][:1].isspace():
            end += 1
        out[match.group(1)] = [row.rstrip() for row in lines[at:end]]
    return out


def depends_on(block_lines):
    """(ids, problems) of a task block's `Depends on:` field, which may wrap onto the next
    indented lines: TASK IDs and Bead IDs in the order written, and a problem text for each
    item that is neither. The row itself is never read as the field."""
    value = _fields_text(block_lines).get("Depends on")
    if value is None:
        return [], []
    value = value[:-1] if value.endswith(".") else value
    items = [item.strip().strip("`").strip() for item in re.split(r",|\s+and\s+", value)]
    ids, problems = [], []
    if not any(items):
        problems.append("names no id")
    elif not all(items):
        problems.append(f"has an empty item in {value!r}")
    for item in filter(None, items):
        if _DEP_TASK_RE.fullmatch(item) or _DEP_BEAD_RE.fullmatch(item):
            if item not in ids:
                ids.append(item)
        else:
            problems.append(f"has an unreadable id {item!r}")
    return ids, problems


def is_task_id(value):
    return bool(_DEP_TASK_RE.fullmatch(value or ""))


def dependency_findings(change, blocks, known_tasks):
    """(refusals, {task: [Bead IDs]}) for the `Depends on:` fields of one change's task
    blocks, from the files alone: an unreadable id, a TASK ID in no `tasks.md`, a task that
    names itself and a cycle among the change's own tasks. Bead IDs are returned for a
    check against Beads, which only a reachable tracker can make."""
    fails, beads, edges = [], {}, {}
    for task, lines in blocks.items():
        ids, problems = depends_on(lines)
        fails.extend(f"depends on: {change}: {task} {problem}" for problem in problems)
        for dep in ids:
            if not is_task_id(dep):
                beads.setdefault(task, []).append(dep)
            elif dep == task:
                fails.append(f"depends on: {change}: {task} names itself")
            elif dep not in known_tasks:
                fails.append(f"depends on: {change}: {task} names {dep}, which is in no tasks.md")
            elif dep in blocks:
                edges.setdefault(task, []).append(dep)
    seen_cycles, done = set(), set()
    def walk(task, path):
        for dep in edges.get(task, ()):
            if dep in path:
                cycle = path[path.index(dep):]
                key = frozenset(cycle)
                if key not in seen_cycles:
                    seen_cycles.add(key)
                    fails.append(f"depends on: {change}: a cycle " + " -> ".join(cycle + [dep]))
            elif dep not in done:
                walk(dep, path + [dep])
        done.add(task)
    for task in blocks:
        if task not in done:
            walk(task, [task])
    return fails, beads


def _fields_text(block_lines):
    """{field: text} of a block's `Tests:`, `Check:` and `Depends on:` fields, each running to
    the next field; continuation lines join with single spaces."""
    text = " ".join(line.strip() for line in block_lines[1:])
    marks = list(_FIELD_RE.finditer(text))
    out = {}
    for at, mark in enumerate(marks):
        end = marks[at + 1].start() if at + 1 < len(marks) else len(text)
        out.setdefault(mark.group(1), text[mark.end():end].strip())
    return out


def task_bead_fields(change, task, title, block_lines, read_design, capabilities):
    """The fields `materialize` gives the Bead of `task`, as plain text from the plan.

    `title` is the row's summary (`task_rows`), `block_lines` its block (`task_blocks`),
    `read_design(None)` this change's `(path, text)` of `design.md` and `read_design(<change>)`
    another live or archived change's, or None; `capabilities` the change's spec delta names."""
    head = _LEADING_TAGS_RE.match(title or "")
    tags = set(re.findall(r"\[([^\]]*)\]", head.group(0))) if head else set()
    labels = [f"openspec:change:{change}", f"openspec:task:{task}"]
    tier = next((match.group(1) for match in _TIER_RE.finditer(head.group(0) if head else "")), None)
    if tier:
        labels.append(f"tier:{tier}")
    if "security" in tags:
        labels.append("security")
    fields = _fields_text(block_lines)
    acceptance = [_LEADING_TAGS_RE.sub("", title or "").strip()]
    tests = [f"{name}: {fields[name]}" for name in ("Tests", "Check") if fields.get(name)]
    if tests:
        acceptance += ["", *tests]
    joined = " ".join(line.strip() for line in block_lines)
    design = []
    own = read_design(None)
    if own is not None:
        design.append(own[0])
    for match in _CITED_DECISIONS_RE.finditer(joined):
        other = match.group(1)
        found = read_design(other) if other else own
        headings = dict(_DECISION_HEAD_RE.findall(found[1] if found else ""))
        for number in _expand_numbers(match.group(2)):
            heading = headings.get(str(number))
            name = f"`{other}` Decision {number}" if other else f"Decision {number}"
            line = f"{name}: {heading}" if heading else name
            if other:
                line += f" ({found[0]})" if found else " (no design.md found for that change)"
            elif heading is None:
                line += " (no such heading in design.md)"
            if line not in design:
                design.append(line)
    for name in dict.fromkeys(_CAPABILITY_RE.findall(joined)):
        if name in capabilities:
            design.append(f"openspec/changes/{change}/specs/{name}/spec.md")
    return {"title": f"{task}: {title}", "labels": labels,
            "spec_id": f"openspec/changes/{change}#{task}",
            "description": "\n".join([f"openspec/changes/{change}/tasks.md", "", *block_lines]),
            "acceptance": "\n".join(acceptance), "design": "\n".join(design)}


def _expand_numbers(text):
    """`2`, `3 and 4`, `6 to 8`, `1, 2 or 5` as a list of numbers in order."""
    numbers, previous, ranged = [], None, False
    for token in re.findall(r"\d+|to", text):
        if token == "to":
            ranged = True
            continue
        number = int(token)
        if ranged and previous is not None and number > previous:
            numbers.extend(range(previous + 1, number + 1))
        else:
            numbers.append(number)
        previous, ranged = number, False
    return list(dict.fromkeys(numbers))


def epic_fields(change, proposal_text, has_design):
    """The fields of a change's epic (Decision 6): the proposal's title and its "Why" section,
    cut at EPIC_DESCRIPTION_LIMIT characters with a pointer to the file."""
    proposal = f"openspec/changes/{change}/proposal.md"
    text = proposal_text or ""
    heading = re.search(r"^# (.+?)\s*$", text, re.M)
    why = re.search(r"^## Why[ \t]*\n(.*?)(?=^## |\Z)", text, re.M | re.S)
    body = why.group(1).strip() if why else ""
    if not body:
        description = f"The proposal has no Why section; see {proposal}."
    elif len(body) > EPIC_DESCRIPTION_LIMIT:
        description = (body[:EPIC_DESCRIPTION_LIMIT] + "\n\n"
                       f"[cut at {EPIC_DESCRIPTION_LIMIT} characters; the whole section is in {proposal}]")
    else:
        description = body
    return {"title": f"{change}: {heading.group(1)}" if heading else change,
            "labels": [f"openspec:change:{change}", EPIC_LABEL],
            "spec_id": f"openspec/changes/{change}", "description": description,
            "design": f"openspec/changes/{change}/design.md" if has_design else ""}


# --- Reconciling a changed plan into open Beads (beads-owned-status, Decision 8) ----------
# (name printed by materialize, key of the plan's fields, key of `bd list --json`)
OWNED_FIELDS = (("title", "title", "title"), ("description", "description", "description"),
                ("acceptance", "acceptance", "acceptance_criteria"), ("spec id", "spec_id", "spec_id"),
                ("design", "design", "design"))


def _plan_label(label):
    return label.startswith("tier:") or label == "security"


def owned_differences(issue, fields):
    """{name: planned value} for each field the plan owns that differs on `issue`, in the
    order of OWNED_FIELDS, then `labels` as `(labels to add, labels to remove)` for the
    `tier:` and `security` labels. Empty for a closed Bead. The plan never erases: an empty
    planned value leaves the Bead's field as it is. Status, assignee, priority, notes and
    every other label are the people's and are not read."""
    if issue.get("status") == "closed":
        return {}
    diff = {}
    for name, plan_key, bead_key in OWNED_FIELDS:
        planned = (fields.get(plan_key) or "").strip()
        if planned and planned != (issue.get(bead_key) or "").strip():
            diff[name] = fields[plan_key]
    planned = [label for label in fields.get("labels", []) if _plan_label(label)]
    current = [label for label in (issue.get("labels") or []) if _plan_label(label)]
    add = [label for label in planned if label not in current]
    remove = [label for label in current if label not in planned]
    if add or remove:
        diff["labels"] = (add, remove)
    return diff


def orphan_beads(issues, change, task_ids):
    """`(Bead ID, task)` of each Bead of `change` that is not closed and maps a task
    that is not in `task_ids` (the change's live tasks): its task left the plan."""
    orphans = []
    for issue in issues:
        mapped = classify_mapping(issue)
        if (mapped.kind == "mapped" and mapped.change == change and mapped.task not in task_ids
                and issue.get("status") != "closed"):
            orphans.append((str(issue_id(issue)), mapped.task))
    return orphans
