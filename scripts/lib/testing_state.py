"""The worktree state a `nogg test` run tested (agent-work-context design Decision 6).

A run record's `state` is the head commit, the SHA-256 of `git diff --binary HEAD` and the
SHA-256 of the sorted untracked paths with their content digests, plus `paths`: the digest of
every path that differs from the head (at most PATHS_KEPT of them). A file over 1 MiB is counted
by its size only. Computing it is bounded to STATE_BOUND_SECONDS; past that, or when Git cannot
answer, the state reads `unknown`, and the run keeps its result. A record without `state` (written
before this change) counts as unknown too.

`changed_paths` compares two states of one repository by content, not by commit: a run on a dirty
tree whose edit was committed unchanged afterwards still matches. A digest is the Git blob id of
the file's bytes (a symlink's target for a link), so a path's content at a commit comes from
`git ls-tree` without reading a blob.

Read-only: every Git call here reads, none writes an object, a ref or the index.
"""
from __future__ import annotations

import hashlib
import os
import re
import stat as stat_module
import subprocess
import time
from pathlib import Path

UNKNOWN = "unknown"
STATE_BOUND_SECONDS = 2.0
LARGE_FILE_BYTES = 1024 * 1024
PATHS_KEPT = 100
PATH_LIMIT = 4096
CHUNK = 1 << 16
DIFF_ARGS = ("diff", "--binary", "--no-color", "--no-ext-diff", "--no-renames", "--no-textconv", "HEAD")
HEX = re.compile(r"^(?:[0-9a-f]{40}|[0-9a-f]{64})$")
DIGEST = re.compile(r"^(?:deleted|other|size:\d{1,15}|[0-9a-f]{40}|[0-9a-f]{64})$")
DOC_PREFIX = "docs/"
DOC_SUFFIXES = (".md", ".markdown")


class Unknown(Exception):
    """The state cannot be computed: Git failed, or the bound ran out."""


def _names(output):
    return [os.fsdecode(name) for name in output.split(b"\0") if name]


def blob_id(data, algorithm):
    """The Git blob id of `data` in a repository of `algorithm` (sha1 or sha256)."""
    return hashlib.new(algorithm, b"blob %d\0" % len(data) + data).hexdigest()


def digest(path, algorithm):
    """One path's content digest: its blob id, `size:<n>` over 1 MiB, `deleted` when it is gone,
    `other` for anything that is neither a file nor a link (a submodule's directory)."""
    try:
        info = os.lstat(path)
    except FileNotFoundError:
        return "deleted"
    if stat_module.S_ISLNK(info.st_mode):
        return blob_id(os.fsencode(os.readlink(path)), algorithm)
    if not stat_module.S_ISREG(info.st_mode):
        return "other"
    if info.st_size > LARGE_FILE_BYTES:
        return f"size:{info.st_size}"
    with open(path, "rb") as handle:
        return blob_id(handle.read(LARGE_FILE_BYTES + 1), algorithm)


READ_ONLY_ENV = {"GIT_OPTIONAL_LOCKS": "0"}   # no opportunistic index refresh: a read never writes


class _Git:
    """Read-only Git calls in `root`, each limited by one shared deadline."""

    def __init__(self, root, deadline, clock):
        self.root, self.deadline, self.clock = str(root), deadline, clock
        self.env = {**os.environ, **READ_ONLY_ENV}

    def remaining(self):
        left = self.deadline - self.clock()
        if left <= 0:
            raise Unknown("the bound ran out")
        return left

    def out(self, *args):
        try:
            result = subprocess.run(["git", "-C", self.root, *args], capture_output=True, env=self.env,
                                    stdin=subprocess.DEVNULL, timeout=self.remaining())
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise Unknown(str(exc)) from exc
        if result.returncode:
            raise Unknown(f"git {args[0]} exited {result.returncode}")
        return result.stdout

    def sha256(self, *args):
        """The SHA-256 of a Git command's output, streamed so a large diff is never held whole."""
        total = hashlib.sha256()
        try:
            proc = subprocess.Popen(["git", "-C", self.root, *args], stdout=subprocess.PIPE, env=self.env,
                                    stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL)
        except OSError as exc:
            raise Unknown(str(exc)) from exc
        try:
            while True:
                self.remaining()
                chunk = proc.stdout.read(CHUNK)
                if not chunk:
                    break
                total.update(chunk)
            code = proc.wait(timeout=self.remaining())
        except (Unknown, subprocess.TimeoutExpired) as exc:
            proc.kill()
            proc.wait()
            raise Unknown("the bound ran out") from exc
        finally:
            proc.stdout.close()
        if code:
            raise Unknown(f"git {args[0]} exited {code}")
        return total.hexdigest()


def fingerprint(root, bound=STATE_BOUND_SECONDS, clock=time.monotonic):
    """The state of the checkout at `root`, or `unknown` when it cannot be had within `bound`."""
    git = _Git(root, clock() + max(0.0, bound), clock)
    try:
        head = git.out("rev-parse", "--verify", "HEAD").decode("ascii", "replace").strip()
        if not HEX.fullmatch(head):
            return UNKNOWN
        algorithm = "sha1" if len(head) == 40 else "sha256"
        diff = git.sha256(*DIFF_ARGS)
        dirty = _names(git.out("diff", "--name-only", "-z", "--no-renames", "HEAD"))
        untracked = sorted(_names(git.out("ls-files", "--others", "--exclude-standard", "-z")))
        digests = {}
        for name in sorted(set(dirty) | set(untracked)):
            git.remaining()
            digests[name] = digest(Path(root) / name, algorithm)
    except (Unknown, OSError):
        return UNKNOWN
    listed = hashlib.sha256()
    for name in untracked:
        listed.update(os.fsencode(name) + b"\0" + digests[name].encode() + b"\n")
    state = {"head": head, "diff": diff, "untracked": listed.hexdigest()}
    if len(digests) <= PATHS_KEPT:
        state["paths"] = digests
    return state


def valid_state(value):
    """A clean copy of a record's `state`: the state, or `unknown` for a missing or malformed one.
    A malformed `paths` map is dropped alone; the hashes still compare."""
    if not isinstance(value, dict):
        return UNKNOWN
    if not all(isinstance(value.get(key), str) and HEX.fullmatch(value[key]) and (key == "head" or len(value[key]) == 64)
               for key in ("head", "diff", "untracked")):
        return UNKNOWN
    state = {key: value[key] for key in ("head", "diff", "untracked")}
    paths = value.get("paths")
    if isinstance(paths, dict) and len(paths) <= PATHS_KEPT and all(
            isinstance(name, str) and 0 < len(name) <= PATH_LIMIT and "\0" not in name
            and isinstance(mark, str) and DIGEST.fullmatch(mark) for name, mark in paths.items()):
        state["paths"] = dict(paths)
    return state


def known(state):
    return isinstance(state, dict) and "head" in state


def same_state(then, now):
    return known(then) and known(now) and all(then[key] == now[key] for key in ("head", "diff", "untracked"))


def _tree(git, head):
    """{path: digest} of every file at commit `head`."""
    entries = {}
    for entry in git.out("ls-tree", "-r", "-l", "-z", "--full-tree", head).split(b"\0"):
        meta, tab, name = entry.partition(b"\t")
        fields = meta.split()
        if not tab or len(fields) != 4:
            continue
        kind, object_id, size = fields[1].decode(), fields[2].decode(), fields[3].decode()
        if kind != "blob":
            mark = "other"
        elif size.isdigit() and int(size) > LARGE_FILE_BYTES:
            mark = f"size:{size}"
        else:
            mark = object_id
        entries[os.fsdecode(name)] = mark
    return entries


def changed_paths(root, then, now, bound=5.0, clock=time.monotonic):
    """The sorted paths whose content differs between state `then` and state `now` of the
    repository at `root`, or None when that cannot be known: an unknown state, a state too dirty
    to keep its paths, a head this repository does not have, or the bound ran out."""
    if not (known(then) and known(now)):
        return None
    if same_state(then, now):
        return []
    if "paths" not in then or "paths" not in now:
        return None
    git = _Git(root, clock() + bound, clock)
    try:
        candidates = set(then["paths"]) | set(now["paths"])
        if then["head"] != now["head"]:
            candidates |= set(_names(git.out("diff", "--name-only", "-z", "--no-renames", then["head"], now["head"])))
        if not candidates:
            return []
        trees = {then["head"]: _tree(git, then["head"])}
        if now["head"] not in trees:
            trees[now["head"]] = _tree(git, now["head"])
    except Unknown:
        return None

    def content(state, name):
        return state["paths"].get(name) or trees[state["head"]].get(name, "deleted")
    return sorted(name for name in candidates if content(then, name) != content(now, name))


def doc_only(path):
    """A path whose change never makes a run stale: under `docs/`, or a Markdown file."""
    return path.startswith(DOC_PREFIX) or path.lower().endswith(DOC_SUFFIXES)
