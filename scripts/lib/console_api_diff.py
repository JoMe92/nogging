"""`nogg api diff <bead>`: the changed files of one Bead's work (console-agentic-ux Decision 7).

Like the other `console_api_*` modules this one imports nothing from scripts/nogg: the CLI hands in
a read-only Git runner and the branch the Bead's worktree record names, so the data contract stays
testable and nothing here can write or fetch. No path or revision comes from the request: the Bead
id is checked and only selects the worktree record and the commit-subject token.

The source is the Bead's branch head against its merge base with local `develop` (as the ticket's
checks read a Bead's work), or, when that branch is gone or adds nothing, the commits on `develop`
whose subject carries `[<bead>]`. The answer names the source and its head commit.

Bounds: `MAX_FILES` files, `ANSWER_BYTES` of diff text, `FILE_LINES` lines per file, each cut
marked. A binary file is listed without content; a sensitive path (`.env*`, `*.pem`, `*.key`,
`id_*`, under `.nogging/state/` or `.beads/`) is listed with its counts and its content hidden,
and its diff is never read; on a branch, every name a file had in the branch's commits counts, and a
file whose history could not be read is hidden too. Every text passes the redactor and the secret scrubber and keeps only
newlines and tabs among the control characters; markup stays text.
"""
from __future__ import annotations

from dataclasses import dataclass
import fnmatch
import re
import time
from typing import Any, Callable

import hidden_chars

BEAD_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")
COMMIT = re.compile(r"^[0-9a-f]{40}(?:[0-9a-f]{24})?$")
# A branch name a worktree record may carry: no option, no range, no revision syntax.
BRANCH = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$")
MAX_FILES = 300
ANSWER_BYTES = 512 * 1024
FILE_LINES = 4000
# Bytes of one file's patch read before cleaning; a cut never splits what the scrubber must see.
READ_BYTES = 4 * ANSWER_BYTES
TOKEN_COMMITS = 200
# Seconds for every per-file read together; the files left then are listed with their diff cut.
READ_SECONDS = 12.0
EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"
SENSITIVE_NAMES = (".env*", "*.pem", "*.key", "id_*", "credentials.json", ".npmrc", ".netrc", ".pypirc", "*.p12", "*.pfx")
SENSITIVE_DIRS = (".nogging/state/", ".beads/")
STATUS = {"A": "added", "C": "added", "D": "deleted", "M": "modified", "T": "modified", "R": "renamed"}
# Options every diff call carries: no colour, no external diff or textconv driver, renames found.
# Renames and copies (also from unchanged files) are found down to 10% similarity, so a file built
# from a sensitive one keeps that name; a pair Git still misses is caught by the per-commit join.
# `-l` bounds that search (never `-l0`, which is unbounded); past it Git skips the search, says so
# only on stderr and the runner raises RenameLimit, so every file of that read is hidden.
DIFF = ("diff", "--no-color", "--no-ext-diff", "--no-textconv", "-M10%", "-C10%", "--find-copies-harder",
        "-l1000")
# What Git prints on stderr when it skipped inexact rename or copy detection.
LIMIT_WARNING = re.compile(rb"rename detection was skipped|renameLimit", re.I)
STATUS_CODE = re.compile(r"^[ACDMRTUXB][0-9]{0,3}$")


class InvalidBead(Exception):
    """The id is not a Bead id."""


class RenameLimit(RuntimeError):
    """Git answered but warned it skipped rename or copy detection; `stdout` is what it printed."""

    def __init__(self, stdout: bytes = b""):
        super().__init__("rename detection skipped")
        self.stdout = stdout


class NoWork(Exception):
    """Neither a branch nor a token commit holds the Bead's work."""


@dataclass
class DiffSources:
    """`git(args, limit)` stdout bytes of one read-only Git call in the canonical checkout (at
    most `limit` of them), raising RuntimeError when Git fails and RenameLimit (with the stdout)
    when its stderr matches LIMIT_WARNING; `branch(bead)` the branch the
    Bead's worktree record names, or None."""
    git: Callable[[list, int], bytes]
    branch: Callable[[str], Any]
    redact: Callable[[str], str]
    scrub_secrets: Callable[[str], str]
    clock: Callable[[], float] = time.monotonic


def sensitive(path: str) -> bool:
    path = path.lower()
    if any(path.startswith(d) or f"/{d}" in f"/{path}" for d in SENSITIVE_DIRS):
        return True
    name = path.rsplit("/", 1)[-1]
    return any(fnmatch.fnmatchcase(name, pattern) for pattern in SENSITIVE_NAMES)


def _oid(src: DiffSources, ref: str) -> str | None:
    try:
        out = src.git(["rev-parse", "--verify", "--quiet", "--end-of-options", f"{ref}^{{commit}}"], 4096)
    except RuntimeError:
        return None
    oid = out.decode("ascii", errors="replace").strip()
    return oid if COMMIT.fullmatch(oid) else None


def parse_changes(name_status: bytes, numstat: bytes) -> list[dict[str, Any]]:
    """The files of `git diff --name-status -z` joined with the counts of `--numstat -z`."""
    items = name_status.decode("utf-8", errors="replace").split("\0")
    files, i = [], 0
    while i < len(items) and items[i]:
        code = items[i][:1]
        if code in ("R", "C"):
            old, path = items[i + 1], items[i + 2]
            i += 3
        else:
            old, path = None, items[i + 1]
            i += 2
        files.append({"path": path, "old_path": old if code == "R" else None, "source": old,
                      "status": STATUS.get(code, "modified"), "added": None, "removed": None, "binary": False})
    counts, parts, j = {}, numstat.decode("utf-8", errors="replace").split("\0"), 0
    while j < len(parts) and parts[j]:
        added, removed, path = parts[j].split("\t", 2)
        if path == "":  # a rename: the old and new paths follow as their own fields
            path = parts[j + 2]
            j += 3
        else:
            j += 1
        counts[path] = (added, removed)
    for item in files:
        added, removed = counts.get(item["path"], ("0", "0"))
        if added == "-" or removed == "-":
            item["binary"] = True
        else:
            item["added"], item["removed"] = int(added), int(removed)
    return files


def _join(groups: dict[str, set[str]], names: set[str]) -> None:
    group = set(names)
    for name in names:
        group |= groups.get(name, set())
    for name in group:
        groups[name] = group


def branch_names(src: DiffSources, base: str, head: str) -> dict[str, set[str]] | None:
    """Every name a file had in the branch's commits, keyed by each name, or None when that history
    could not be read whole: the read failed, filled its byte limit, held a record it could not
    parse or reached `TOKEN_COMMITS` commits. A rename or copy joins its two names; the
    branch's deleted sensitive files and its added files (in any commit) are joined too, so a rename Git did not pair still
    links. Merge commits are read against each parent (`-m`)."""
    limit = 4 << 20
    try:
        out = src.git(["log", *DIFF[1:], "-m", "--name-status", "-z", "--format=%H",
                       f"-n{TOKEN_COMMITS}", "--end-of-options", f"{base}..{head}"], limit)
    except RuntimeError:  # RenameLimit included: the history is not whole
        return None
    if len(out) >= limit:
        return None
    groups: dict[str, set[str]] = {}
    gone: set[str] = set()   # the sensitive names any commit of the branch deletes
    added: set[str] = set()  # and the names any commit adds
    commits, items, i = 0, out.decode("utf-8", errors="replace").split("\0"), 0
    while i < len(items):
        item = items[i].lstrip("\n")
        i += 1
        if not item:
            continue
        if COMMIT.fullmatch(item):
            commits += 1
            continue
        if not STATUS_CODE.fullmatch(item):
            return None
        width = 2 if item[:1] in ("R", "C") else 1
        names = items[i:i + width]
        i += width
        if len(names) < width or not all(names):
            return None
        _join(groups, set(names))
        if item[:1] == "A":
            added.add(names[0])
        elif item[:1] == "D" and sensitive(names[0]):
            gone.add(names[0])
    if gone:
        _join(groups, gone | added)
    return None if commits >= TOKEN_COMMITS else groups


def _pairs(src: DiffSources, bead: str) -> tuple[dict[str, Any], list[tuple[str, str]]]:
    """The source and the (old, new) commit pairs whose diffs make the Bead's work."""
    develop = _oid(src, "refs/heads/develop")
    if develop is None:
        raise RuntimeError("local develop has no readable commit")
    branch = src.branch(bead)
    if isinstance(branch, str) and BRANCH.fullmatch(branch) and ".." not in branch and "@{" not in branch:
        head = _oid(src, f"refs/heads/{branch}")
        if head:
            base = src.git(["merge-base", "--end-of-options", develop, head], 4096).decode("ascii", "replace").strip()
            if COMMIT.fullmatch(base) and base != head:
                return {"kind": "branch", "branch": branch, "base": base, "head": head, "commits": []}, [(base, head)]
    token = f"[{bead}]"
    out = src.git(["log", "--no-merges", "--no-color", "-z", "--format=%H %P%x1f%s", f"-n{TOKEN_COMMITS}",
                   "--fixed-strings", f"--grep={token}", "--end-of-options", develop], 1 << 20)
    pairs, commits = [], []
    for entry in out.decode("utf-8", errors="replace").split("\0"):
        ids, _, subject = entry.strip("\n").partition("\x1f")
        shas = ids.split()
        if not shas or not COMMIT.fullmatch(shas[0]) or token not in subject:
            continue
        commits.append(shas[0])
        pairs.append((shas[1] if len(shas) > 1 and COMMIT.fullmatch(shas[1]) else EMPTY_TREE, shas[0]))
    if not pairs:
        raise NoWork(bead)
    pairs.reverse()  # oldest first, so a file's diffs read in the order they were made
    commits.reverse()
    return {"kind": "commits", "branch": None, "base": None, "head": commits[-1], "commits": commits}, pairs


def clean_text(raw: bytes, src: DiffSources) -> str:
    text = raw.decode("utf-8", errors="replace").replace("\r\n", "\n")
    return hidden_chars.clean(src.scrub_secrets(src.redact(text)), keep_newline=True, keep_tab=True)


# A file name is one line: a tab or line break in it becomes "?", so it can never start a new line.
LINE_BREAK = re.compile(r"[\t\n\r\v\f\x85\u2028\u2029]")


def _label(value: Any, src: DiffSources) -> str:
    return hidden_chars.clean(LINE_BREAK.sub("?", src.scrub_secrets(src.redact(str(value)))))[:1024]


def diff_data(bead: Any, src: DiffSources) -> dict[str, Any]:
    """The `data` of `nogg api diff <bead>`; raises InvalidBead, NoWork or RuntimeError."""
    if not isinstance(bead, str) or not BEAD_ID.fullmatch(bead):
        raise InvalidBead(bead)
    source, pairs = _pairs(src, bead)
    merged: dict[str, dict[str, Any]] = {}
    blind = lost = False  # Git skipped rename detection; a sensitive file was deleted
    for old, new in pairs:
        listing = [*DIFF, "-z", "--end-of-options", old, new]
        reads = []
        for kind in ("--name-status", "--numstat"):
            try:
                reads.append(src.git([*listing[:-3], kind, *listing[-3:]], 4 << 20))
            except RenameLimit as warned:
                reads.append(warned.stdout)
                blind = True
        changes = parse_changes(*reads)
        lost = lost or any(c["status"] == "deleted" and sensitive(c["path"]) for c in changes)
        for item in changes:
            item["pairs"] = [(old, new, item.pop("source"))]
            seen = merged.get(item["path"])
            if seen is None:
                merged[item["path"]] = item
                continue
            # Every pair keeps its own old path, so a later rename from a sensitive file still hides.
            seen["pairs"].extend(item["pairs"])
            seen["old_path"] = seen["old_path"] or item["old_path"]
            seen["binary"] = seen["binary"] or item["binary"]
            if not (seen["status"] == "added" and item["status"] != "deleted"):
                seen["status"] = item["status"]
            if not seen["binary"]:
                seen["added"] += item["added"]
                seen["removed"] += item["removed"]
            else:
                seen["added"] = seen["removed"] = None
    ordered = sorted(merged.values(), key=lambda item: item["path"])
    history: dict[str, set[str]] | None = {}
    if source["kind"] == "branch":
        history = branch_names(src, source["base"], source["head"])
    budget, files, truncated = ANSWER_BYTES, [], len(ordered) > MAX_FILES
    deadline = src.clock() + READ_SECONDS
    for item in ordered[:MAX_FILES]:
        # A sensitive file deleted anywhere in the work may be an unpaired rename: every add hides.
        hidden = (history is None or blind or (lost and item["status"] == "added") or sensitive(item["path"])
                  or any(prior and sensitive(prior) for _o, _n, prior in item["pairs"])
                  or any(sensitive(name) for name in history.get(item["path"], ())))
        text, cut, lines = "", False, 0
        if not hidden and not item["binary"] and src.clock() >= deadline:
            cut = truncated = True
        elif not hidden and not item["binary"]:
            chunks = []
            for old, new, prior in item["pairs"]:
                spec = [item["path"]] + ([prior] if prior else [])
                try:
                    raw = src.git([*DIFF, "--end-of-options", old, new, "--", *spec], READ_BYTES)
                except RenameLimit:
                    hidden, chunks = True, []
                    break
                if len(raw) >= READ_BYTES:
                    # Cut at the last whole line before cleaning, so the scrubber sees no half secret.
                    raw, cut = raw[:raw.rfind(b"\n") + 1], True
                chunks.append(clean_text(raw, src))
            all_lines = "".join(chunks).splitlines(keepends=True)
            lines = len(all_lines)
            if lines > FILE_LINES:
                all_lines, cut = all_lines[:FILE_LINES], True
            kept, size = [], 0
            for line in all_lines:
                need = len(line.encode("utf-8"))
                if size + need > budget:
                    cut = truncated = True
                    break
                kept.append(line)
                size += need
            text, budget = "".join(kept), budget - size
            truncated = truncated or cut
        files.append({"path": _label(item["path"], src),
                      "old_path": _label(item["old_path"], src) if item["old_path"] else None,
                      "status": item["status"], "added": item["added"], "removed": item["removed"],
                      "binary": item["binary"], "hidden": hidden, "lines": lines, "text": text, "truncated": cut})
    return {"bead": bead, "source": source, "files": files, "file_count": len(ordered),
            "text_bytes": ANSWER_BYTES - budget, "truncated": truncated}


def error_document(error: Exception) -> dict[str, str]:
    if isinstance(error, InvalidBead):
        return {"code": "invalid_bead", "message": "that is not a Bead id"}
    if isinstance(error, NoWork):
        return {"code": "no_work", "message": "no branch and no commit on local develop carries this Bead's work"}
    return {"code": "source_error", "message": "local Git could not be read"}
