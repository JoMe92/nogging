"""Why a released plan's commit changed: an informational comparison (workspace-delivery-trust
design Decision 2).

A release records the exact plan commit the Product Owner confirmed. When a later commit touches
the change, the ticket page and the release dialog show a new plan commit, and a task tick by a
Lead is enough for that. This module says what kind of change it was, by comparing the change
directory of the recorded release commit with that of the current plan commit:

- `first_release`: nothing was released yet;
- `identical`: the two change trees hold the same content;
- `progress_only`: they differ only in the checkbox of task rows of tasks.md that parse
  unambiguously with the task parser of `nogg api` (`console_api_tickets.TASK_LINE`);
- `changed`: any other difference, such as a description, an acceptance check, an estimate,
  dependency text, the order of rows, another checklist, an added, deleted or renamed file, a
  mode or the execution notes;
- `unavailable`: the comparison could not be made, with a reason code.

The answer grants nothing. `nogg ticket release` keeps refusing a stale confirmation with
`plan_changed` and records the current exact commit, whatever this module says. The comparison
covers the plan files only: it says nothing about Beads, their dependencies, Lead access or
routing, because a release records no trusted snapshot of those.

Content is compared, not Git object names: every file is hashed with SHA-256 over canonical
sorted relative paths, modes and length-prefixed contents under a versioned prefix. Reads are
bounded in files, bytes and time; exhaustion, a symbolic link, a submodule, a missing object, a
short or malformed commit and an ambiguous tasks.md all answer `unavailable`. Results are cached
per pair of tree objects for one refresh. Nothing here writes.
"""
from __future__ import annotations

import hashlib
import os
import re
import selectors
import subprocess
import time
from dataclasses import dataclass, field
from typing import Callable

from console_api_tickets import CHANGE_NAME, TASK_LINE

VERSION = 1
DIGEST_PREFIX = b"nogg-plan-tree-v1\0"
FULL_COMMIT = re.compile(r"^(?:[0-9a-f]{40}|[0-9a-f]{64})\Z")
REGULAR_MODES = frozenset({"100644", "100755"})
TASKS_FILE = "tasks.md"
PATH_LIMIT = 20
TASK_LIST_LIMIT = 50

# Why a comparison is unavailable. Each is a stable code; the Console words it.
REASONS = (
    "release_commit_unknown",  # the release record names no full commit
    "plan_commit_unknown",     # the current plan commit is not known
    "missing_object",          # a commit or the change directory in it cannot be read
    "unsupported_entry",       # a symbolic link, a submodule or another non-file entry
    "bad_path",                # a path that is not clean UTF-8 or leaves the change directory
    "ambiguous_tasks",         # tasks.md is not UTF-8 or repeats a task id
    "limit",                   # too many files, too many bytes or too much time
    "git_failed",              # Git did not answer as expected
)


class Unavailable(Exception):
    """The comparison cannot be made; `code` is one of REASONS."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class Limits:
    files: int = 400                # entries per side
    file_bytes: int = 1024 * 1024   # one file
    total_bytes: int = 8 * 1024 * 1024  # every file of both sides
    seconds: float = 10.0           # the whole comparison


@dataclass(frozen=True)
class Entry:
    path: str   # relative to the change directory
    mode: str
    oid: str
    size: int


# --- pure comparison --------------------------------------------------------------------------

def task_marks(data: bytes) -> tuple[bytes, dict[str, str]]:
    """tasks.md with the checkbox of every task row set to a space, and each row's mark.

    Only the checkbox character of a line the exact task parser matches is touched; every other
    byte, including line endings, other checklists and the row order, stays as it is. A file that
    is not UTF-8, or that names one task id on more than one row, is ambiguous."""
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        raise Unavailable("ambiguous_tasks") from None
    marks: dict[str, str] = {}
    lines = text.split("\n")
    for index, raw in enumerate(lines):
        found = TASK_LINE.match(raw.rstrip("\r"))
        if not found:
            continue
        identifier = found.group("id")
        if identifier in marks:
            raise Unavailable("ambiguous_tasks")
        marks[identifier] = found.group("mark")
        lines[index] = raw[:3] + " " + raw[4:]
    return "\n".join(lines).encode("utf-8"), marks


def _framed(value: bytes) -> bytes:
    return len(value).to_bytes(8, "big") + value


def file_digest(path: str, mode: str, content: bytes) -> bytes:
    return hashlib.sha256(_framed(path.encode("utf-8")) + _framed(mode.encode("ascii")) + _framed(content)).digest()


def tree_digest(files: dict[str, tuple[str, bytes]]) -> str:
    """The versioned SHA-256 digest of one change tree: path -> (mode, content)."""
    digest = hashlib.sha256(DIGEST_PREFIX)
    for path in sorted(files):
        mode, content = files[path]
        digest.update(file_digest(path, mode, content))
    return "v1:" + digest.hexdigest()


def compare_files(before: dict[str, tuple[str, bytes]], after: dict[str, tuple[str, bytes]]) -> dict:
    """Classify two change trees (path -> (mode, content)) as identical, progress-only or changed."""
    if tree_digest(before) == tree_digest(after):
        return {"status": "identical", "paths": [], "ticked": [], "unticked": []}
    differing = sorted(path for path in set(before) | set(after) if before.get(path) != after.get(path))
    if differing != [TASKS_FILE] or TASKS_FILE not in before or TASKS_FILE not in after:
        return {"status": "changed", "paths": differing, "ticked": [], "unticked": []}
    old_mode, old_content = before[TASKS_FILE]
    new_mode, new_content = after[TASKS_FILE]
    old_plain, old_marks = task_marks(old_content)
    new_plain, new_marks = task_marks(new_content)
    if old_mode != new_mode or old_plain != new_plain:
        return {"status": "changed", "paths": differing, "ticked": [], "unticked": []}
    ticked = [task for task in new_marks if old_marks.get(task) == " " and new_marks[task] != " "]
    unticked = [task for task in new_marks if old_marks.get(task) != " " and new_marks[task] == " "]
    # Case alone ("x" to "X") is a checkbox change too; it ticks and unticks nothing.
    return {"status": "progress_only", "paths": differing, "ticked": ticked, "unticked": unticked}


# --- the Git reader ---------------------------------------------------------------------------

@dataclass
class GitTrees:
    """Read change trees from one repository with a bounded number of Git processes: one
    `rev-parse` for both trees, one `ls-tree` per tree and one `cat-file --batch` for every blob."""
    repository: str
    env: dict = field(default_factory=dict)
    limits: Limits = field(default_factory=Limits)
    clock: Callable[[], float] = time.monotonic
    run: Callable[..., subprocess.CompletedProcess] = subprocess.run
    popen: Callable[..., subprocess.Popen] = subprocess.Popen

    def _git(self, deadline: float, *args: str, data: bytes | None = None) -> bytes:
        left = deadline - self.clock()
        if left <= 0:
            raise Unavailable("limit")
        try:
            done = self.run(["git", "-C", self.repository, *args], env=self.env or None, input=data,
                            capture_output=True, timeout=left,
                            **({} if data is not None else {"stdin": subprocess.DEVNULL}))
        except subprocess.TimeoutExpired:
            raise Unavailable("limit") from None
        except OSError:
            raise Unavailable("git_failed") from None
        if done.returncode:
            raise Unavailable("missing_object" if args[0] in ("rev-parse", "ls-tree") else "git_failed")
        return done.stdout

    def trees(self, change: str, commits: tuple[str, str], deadline: float) -> tuple[str, str]:
        # `^{commit}` makes Git refuse an object that is not a commit, so a tree or blob id
        # recorded as a release never reads as one.
        specs = [f"{commit}^{{commit}}:openspec/changes/{change}" for commit in commits]
        lines = self._git(deadline, "rev-parse", *specs).decode("ascii", "replace").split()
        if len(lines) != 2 or not all(FULL_COMMIT.match(oid) for oid in lines):
            raise Unavailable("git_failed")
        return lines[0], lines[1]

    def entries(self, tree: str, deadline: float) -> list[Entry]:
        argv = ["git", "-C", self.repository, "ls-tree", "-r", "-l", "-z", "--full-tree", tree]
        left = deadline - self.clock()
        if left <= 0:
            raise Unavailable("limit")
        try:
            process = self.popen(argv, env=self.env or None, stdin=subprocess.DEVNULL,
                                 stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=0)
        except OSError:
            raise Unavailable("git_failed") from None

        def records():
            pending = bytearray()
            with selectors.DefaultSelector() as selector:
                selector.register(process.stdout, selectors.EVENT_READ)
                while True:
                    left = deadline - self.clock()
                    if left <= 0 or not selector.select(left):
                        raise Unavailable("limit")
                    chunk = os.read(process.stdout.fileno(), 4096)
                    if not chunk:
                        if pending:
                            yield bytes(pending)
                        return
                    pending.extend(chunk)
                    while True:
                        boundary = pending.find(b"\0")
                        if boundary < 0:
                            break
                        yield bytes(pending[:boundary])
                        del pending[:boundary + 1]

        record_stream = records()
        try:
            found = parse_entries(record_stream, self.limits.files)
            left = deadline - self.clock()
            if left <= 0:
                raise Unavailable("limit")
            if process.wait(timeout=left):
                raise Unavailable("missing_object")
            return found
        except subprocess.TimeoutExpired:
            raise Unavailable("limit") from None
        except Unavailable:
            raise
        except OSError:
            raise Unavailable("git_failed") from None
        finally:
            record_stream.close()
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=max(0.01, deadline - self.clock()))
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
            process.stdout.close()

    def blobs(self, oids: list[str], deadline: float) -> dict[str, bytes]:
        if not oids:
            return {}
        raw = self._git(deadline, "cat-file", "--batch", data="".join(f"{oid}\n" for oid in oids).encode("ascii"))
        found, at = {}, 0
        for oid in oids:
            end = raw.find(b"\n", at)
            if end < 0:
                raise Unavailable("git_failed")
            header = raw[at:end].decode("ascii", "replace").split()
            if len(header) == 2 and header[1] == "missing":
                raise Unavailable("missing_object")
            if len(header) != 3 or header[0] != oid or header[1] != "blob" or not header[2].isdigit():
                raise Unavailable("git_failed")
            size = int(header[2])
            content = raw[end + 1:end + 1 + size]
            if len(content) != size or raw[end + 1 + size:end + 2 + size] != b"\n":
                raise Unavailable("git_failed")
            found[oid] = content
            at = end + 2 + size
        return found


def parse_entries(records, file_limit: int) -> list[Entry]:
    """Parse at most the file limit plus one record from a lazy NUL-delimited listing."""
    found = []
    for record in records:
        if not record:
            continue
        head, sep, name = record.partition(b"\t")
        parts = head.split()
        if not sep or len(parts) != 4:
            raise Unavailable("git_failed")
        mode, kind, oid, size = (part.decode("ascii", "replace") for part in parts)
        if kind != "blob" or mode not in REGULAR_MODES:
            raise Unavailable("unsupported_entry")
        try:
            path = name.decode("utf-8")
        except UnicodeDecodeError:
            raise Unavailable("bad_path") from None
        if (not path or path.startswith("/") or "\\" in path or any(c < " " for c in path)
                or any(part in ("", ".", "..") for part in path.split("/"))):
            raise Unavailable("bad_path")
        if size in ("-", "BAD"):
            raise Unavailable("missing_object")
        if not FULL_COMMIT.match(oid) or not size.isdigit():
            raise Unavailable("git_failed")
        found.append(Entry(path, mode, oid, int(size)))
        if len(found) > file_limit:
            raise Unavailable("limit")
    return found


@dataclass
class Comparer:
    """One refresh's comparisons: `compare(change, released, current)` answers the API document;
    the result of each pair of tree objects is computed once."""
    trees: GitTrees
    cache: dict = field(default_factory=dict)

    def compare(self, change: str | None, released: str | None, current: str | None) -> dict:
        doc = {"version": VERSION, "status": None, "reason": None, "released_commit": None,
               "plan_commit": current if isinstance(current, str) and FULL_COMMIT.match(current) else None,
               "paths": [], "paths_truncated": False, "ticked": [], "unticked": [], "covers": "plan_files"}
        try:
            result = self._classify(change, released, current, doc)
        except Unavailable as exc:
            result = {"status": "unavailable", "reason": exc.code, "paths": [], "ticked": [], "unticked": []}
        doc.update(status=result["status"], reason=result.get("reason"),
                   paths=result["paths"][:PATH_LIMIT], paths_truncated=len(result["paths"]) > PATH_LIMIT,
                   ticked=result["ticked"][:TASK_LIST_LIMIT], unticked=result["unticked"][:TASK_LIST_LIMIT])
        return doc

    def _classify(self, change, released, current, doc) -> dict:
        if released is None:
            return {"status": "first_release", "paths": [], "ticked": [], "unticked": []}
        if not isinstance(released, str) or not FULL_COMMIT.match(released):
            raise Unavailable("release_commit_unknown")
        doc["released_commit"] = released
        if doc["plan_commit"] is None or not isinstance(change, str) or not CHANGE_NAME.fullmatch(change):
            raise Unavailable("plan_commit_unknown")
        if released == current:
            return {"status": "identical", "paths": [], "ticked": [], "unticked": []}
        limits = self.trees.limits
        deadline = self.trees.clock() + limits.seconds
        pair = self.trees.trees(change, (released, current), deadline)
        if pair in self.cache:
            cached = self.cache[pair]
            if isinstance(cached, Unavailable):
                raise cached
            return cached
        try:
            result = self._read_and_compare(pair, deadline)
        except Unavailable as exc:
            self.cache[pair] = exc
            raise
        self.cache[pair] = result
        return result

    def _read_and_compare(self, pair: tuple[str, str], deadline: float) -> dict:
        limits = self.trees.limits
        sides = [self.trees.entries(tree, deadline) for tree in pair]
        wanted: dict[str, int] = {}
        for side in sides:
            for entry in side:
                if entry.size > limits.file_bytes:
                    raise Unavailable("limit")
                wanted[entry.oid] = entry.size
        if sum(wanted.values()) > limits.total_bytes:
            raise Unavailable("limit")
        contents = self.trees.blobs(sorted(wanted), deadline)
        if self.trees.clock() > deadline:
            raise Unavailable("limit")
        files = [{entry.path: (entry.mode, contents[entry.oid]) for entry in side} for side in sides]
        return compare_files(files[0], files[1])
