"""Shape checks behind `nogg writer-check` (protect-consumer-workflows, design §2).

The pre-commit hook no longer trusts `NOGGING_WRITER` on its own. `nogg
writer-check` verifies the live authority behind the claim; for the sync
writer it also has to prove that the staged plan delta is only evidence sync
generates: appended `execution-log.md` text and mechanical task checkboxes.
These functions decide that shape from bytes alone, so they read no Git, no
tracker and no state file. Each returns a refusal reason or the result; they
never raise for malformed input.
"""
import re

# The only plan paths sync writes: a live change's execution log and tasks.md.
# `archive` is the archive directory, not a change, and is never a sync target.
SYNC_PATH = re.compile(r"openspec/changes/([A-Za-z0-9][A-Za-z0-9._-]*)/(execution-log|tasks)\.md")
LOG_HEADER = b"# Execution log\n"
# A task row as `tick_task_bytes` matches it, in any checkbox state.
TASK_ROW = re.compile(rb"^- \[[ xX]\] (TASK-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)(?=[ \t\r\n]|\Z)", re.M)
REGULAR_FILE = "100644"


def sync_path_kind(rel):
    """`("log" | "tasks", change)` for a path sync may write, else None."""
    match = SYNC_PATH.fullmatch(rel or "")
    if not match or match.group(1) == "archive" or ".." in match.group(1):
        return None
    return ("log" if match.group(2) == "execution-log" else "tasks"), match.group(1)


def appended_evidence(old, new):
    """None when `new` only appends to the execution log `old` (None: a new log)."""
    if not isinstance(new, bytes):
        return "the execution log is unreadable"
    if old is None:
        if not new.startswith(LOG_HEADER):
            return "a new execution log does not start with the generated header"
        return None
    if len(new) <= len(old) or not new.startswith(old):
        return "the execution log is rewritten instead of appended to"
    return None


def ticked_tasks(old, new):
    """`(tasks, None)` when `new` differs from `old` only by ticked checkboxes.

    Every changed byte must be the space of a `- [ ] TASK-…` row's box turned
    into `x`, and each such task must have exactly one row, as the tick
    transform requires. Otherwise `(None, reason)`.
    """
    if not isinstance(old, bytes) or not isinstance(new, bytes):
        return None, "tasks.md is unreadable"
    if len(old) != len(new) or old == new:
        return None, "tasks.md changed by more than checkboxes"
    rows = {}
    counts = {}
    for row in TASK_ROW.finditer(old):
        task = row.group(1).decode()
        counts[task] = counts.get(task, 0) + 1
        rows[row.start() + 3] = task
    ticked = []
    for at in (i for i in range(len(old)) if old[i] != new[i]):
        task = rows.get(at)
        if task is None or old[at:at + 1] != b" " or new[at:at + 1] != b"x":
            return None, "tasks.md changed by more than checkboxes"
        if counts[task] != 1:
            return None, f"{task} has more than one row"
        ticked.append(task)
    return ticked, None


def sync_delta_refusal(entries, proof, blob):
    """None when the staged `entries` are exactly the evidence `proof` names.

    `entries` are `(old_mode, new_mode, old_blob, new_blob, status, path)` rows
    of `git diff-index --cached --no-renames HEAD`, for every staged path;
    `proof["paths"]` maps each path sync staged to `{"mode", "blob"}`;
    `blob(sha)` returns an object's bytes. The result for a valid delta is
    `(None, {change: [task, ...]})`, the ticks the tracker still has to confirm.
    """
    recorded = proof.get("paths") if isinstance(proof, dict) else None
    if not isinstance(recorded, dict) or not recorded:
        return "the sync record names no generated evidence", None
    staged = {entry[5]: entry for entry in entries}
    if set(staged) != set(recorded):
        extra = sorted(set(staged) - set(recorded))
        missing = sorted(set(recorded) - set(staged))
        detail = []
        if extra: detail.append("staged beyond the generated evidence: " + ", ".join(extra))
        if missing: detail.append("generated but not staged: " + ", ".join(missing))
        return "; ".join(detail), None
    ticks = {}
    for path in sorted(staged):
        old_mode, new_mode, _old_blob, new_blob, status, _ = staged[path]
        want = recorded[path]
        kind = sync_path_kind(path)
        if kind is None:
            return f"{path} is not evidence sync writes", None
        if not isinstance(want, dict) or (new_mode, new_blob) != (want.get("mode"), want.get("blob")):
            return f"the staged {path} is not the evidence sync generated", None
        if new_mode != REGULAR_FILE or (status == "M" and old_mode != REGULAR_FILE):
            return f"{path} changes type or mode", None
        if kind[0] == "log":
            if status not in ("A", "M"):
                return f"{path} is {status}, not appended", None
            reason = appended_evidence(None if status == "A" else blob(_old_blob), blob(new_blob))
        else:
            if status != "M":
                return f"{path} is {status}, not ticked", None
            tasks, reason = ticked_tasks(blob(_old_blob), blob(new_blob))
            if tasks:
                ticks.setdefault(kind[1], []).extend(tasks)
        if reason:
            return f"{path}: {reason}", None
    return None, ticks
