"""Every change's newest planning commit time from one history pass (architecture-improvements-2 Decision 5).

`git log -1 --format=%cI -- openspec/changes/<name>` per change answers the Roadmap's `planned_at`, but
one process per open change made a Roadmap read slow. Here one full-history walk over
`openspec/changes`, with each merge's diff against every parent, is read once, and for each change
the walk `git log -1` makes is replayed: newest commit date first; a commit that leaves the change
as its parent had it is skipped; a merge equal to one parent for the change follows only the first
such parent. So each answer is the one the per-change command gives, merges included.

`ARGS` is the `git log` argument list; `planned_times(text)` reads its output. Pure: no process here.
"""
from __future__ import annotations

import heapq
from datetime import datetime

PREFIX = "openspec/changes/"
ARGS = ("log", "--no-renames", "--full-history", "-m", "--parents", "--name-only",
        "--pretty=fuller", "--date=iso-strict", "--", "openspec/changes")


class Commit:
    __slots__ = ("parents", "time", "stamp", "diffs")

    def __init__(self, parents: list[str]):
        self.parents = parents
        self.time: str | None = None
        self.stamp = 0.0
        self.diffs: dict[str | None, set[str]] = {}   # parent (None for a root) -> changes it differs in


def parse(text: str) -> tuple[list[str], dict[str, Commit]]:
    """The commits in output order and each one's parents, committer time and per-parent changes."""
    order: list[str] = []
    commits: dict[str, Commit] = {}
    current: Commit | None = None
    files: set[str] = set()
    for row in text.splitlines():
        if row.startswith("commit "):
            words = row[7:].split()
            source = None
            if len(words) >= 2 and words[-2] == "(from" and words[-1].endswith(")"):
                source, words = words[-1][:-1], words[:-2]
            if not words:
                current = None
                continue
            identifier = words[0]
            current = commits.get(identifier)
            if current is None:
                current = commits[identifier] = Commit(words[1:])
                order.append(identifier)
            files = current.diffs.setdefault(source if source is not None else
                                             (current.parents[0] if current.parents else None), set())
        elif current is None:
            continue
        elif row.startswith("CommitDate:"):
            current.time = row[11:].strip() or None
            try:
                current.stamp = datetime.fromisoformat(current.time).timestamp() if current.time else 0.0
            except ValueError:
                current.stamp = 0.0
        elif row.startswith(PREFIX) and row.count("/") >= 3:
            files.add(row.split("/", 3)[2])
    return order, commits


def newest(name: str, heads: list[str], commits: dict[str, Commit]) -> str | None:
    """The committer time `git log -1 -- openspec/changes/<name>` names, from the parsed walk."""
    queue: list[tuple[float, int, str]] = []
    seen: set[str] = set()
    count = 0

    def push(identifier: str) -> None:
        nonlocal count
        if identifier in commits and identifier not in seen:
            seen.add(identifier)
            count += 1
            heapq.heappush(queue, (-commits[identifier].stamp, count, identifier))

    for head in heads:
        push(head)
    while queue:
        commit = commits[heapq.heappop(queue)[2]]
        if len(commit.parents) <= 1:
            parent = commit.parents[0] if commit.parents else None
            if name in commit.diffs.get(parent, ()):
                return commit.time
            if parent is not None:
                push(parent)
            continue
        same = [parent for parent in commit.parents if name not in commit.diffs.get(parent, ())]
        if not same:
            return commit.time
        push(same[0])
    return None


def planned_times(text: str, names: list[str]) -> dict[str, str]:
    """`{name: time}` for each name with history; a name without history is left out."""
    order, commits = parse(text)
    if not order:
        return {}
    heads = [order[0]]
    found = {}
    for name in names:
        time = newest(name, heads, commits)
        if time:
            found[name] = time
    return found
