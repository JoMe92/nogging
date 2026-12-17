"""`nogg api plan <change>`: a change's plan as plain text (console-agentic-ux Decision 6).

Like the other `console_api_*` modules this one imports nothing from scripts/nogg: the CLI hands in
the readers, so the data contract stays testable and nothing here can write or fetch. The readers
read Git objects of one commit of local `develop`, never a working tree, so a planner's unfinished
edits never show.

The answer holds `proposal.md`, `design.md`, `tasks.md` and each `specs/<capability>/spec.md` of
the change, in that order, each as plain text with its byte size and a `truncated` mark. Bounds:
a kebab-case change name only (an archived change by its archived directory name), at most
`SPEC_FILES` spec files, `DOCUMENT_BYTES` per document and `ANSWER_BYTES` for every text together;
the answer's own `truncated` says something was left out. Every text passes the redactor and the
secret scrubber and keeps only newlines and tabs among the control characters; markup stays text.
"""
from __future__ import annotations

from dataclasses import dataclass
import console_ids
import re
from typing import Any, Callable

import hidden_chars

CHANGE_NAME = console_ids.CHANGE_NAME
COMMIT = re.compile(r"^[0-9a-f]{40}(?:[0-9a-f]{24})?\Z")
CAPABILITY = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*\Z")
ACTIVE, ARCHIVE = "openspec/changes", "openspec/changes/archive"
DOCUMENTS = ("proposal", "design", "tasks")
SPEC_FILES = 50
DOCUMENT_BYTES = 256 * 1024
ANSWER_BYTES = 1024 * 1024
# How much of one file is read before cleaning; four times the bound, so a cut never splits a secret.
READ_BYTES = 4 * DOCUMENT_BYTES


def read_bounded(argv: list[str], env: dict, limit: int, timeout: float, error_limit: int | None = None):
    """Run `argv` and read its standard output through a pipe up to `limit + 1` bytes, never more
    (TASK-AIL-006). Returns `(output, cut)`: on a cut the process is ended and the output is the
    bound plus one byte. A process that exits non-zero, or outlives `timeout` seconds and is ended,
    raises RuntimeError. Standard error is discarded, so a chatty process cannot stall the pipe.
    With `error_limit` (TASK-AID-002) standard error is drained on its own thread, its first
    `error_limit` bytes kept, and the call returns `(output, cut, error)`."""
    import subprocess
    import threading
    proc = subprocess.Popen(argv, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL if error_limit is None else subprocess.PIPE)
    errors: list[bytes] = []
    def drain():
        kept = 0
        for chunk in iter(lambda: proc.stderr.read(65536), b""):
            if kept < error_limit:
                errors.append(chunk[:error_limit - kept])
                kept += len(errors[-1])
    reader = None
    if error_limit is not None:
        reader = threading.Thread(target=drain, daemon=True)
        reader.start()
    expired = threading.Event()
    def expire():
        expired.set()
        proc.kill()
    timer = threading.Timer(timeout, expire)
    timer.start()
    chunks, size = [], 0
    try:
        while size <= limit:
            chunk = proc.stdout.read(min(65536, limit + 1 - size))
            if not chunk:
                break
            chunks.append(chunk)
            size += len(chunk)
        cut = size > limit
        if cut:
            proc.kill()
        proc.stdout.close()
        code = proc.wait()
    finally:
        timer.cancel()
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        if reader is not None:
            reader.join(timeout)
            proc.stderr.close()
    if expired.is_set():
        raise RuntimeError("git did not answer in time")
    if code and not cut:
        raise RuntimeError("git could not answer")
    if reader is not None:
        return b"".join(chunks), cut, b"".join(errors)
    return b"".join(chunks), cut


class UnknownChange(Exception):
    """The name is malformed or names no change at the commit read."""


@dataclass
class PlanSources:
    """The readers of one read. `commit()` the full id of local `develop`; `names(commit, prefix)`
    every file path below `prefix/` in that commit's tree; `blob(commit, path)` that file's bytes,
    at most `limit` of them."""
    commit: Callable[[], str]
    names: Callable[[str, str], list]
    blob: Callable[[str, str, int], bytes]
    redact: Callable[[str], str]
    scrub_secrets: Callable[[str], str]


def cut_utf8(raw: bytes, limit: int) -> bytes:
    """`raw` cut to at most `limit` bytes, never inside a UTF-8 sequence."""
    if len(raw) <= limit:
        return raw
    end = limit
    while end > 0 and (raw[end] & 0xC0) == 0x80:
        end -= 1
    return raw[:end]


def clean_text(raw: bytes, src: PlanSources) -> str:
    text = raw.decode("utf-8", errors="replace").replace("\r\n", "\n")
    return hidden_chars.clean(src.scrub_secrets(src.redact(text)), keep_newline=True, keep_tab=True)


def locate(change: str, commit: str, src: PlanSources) -> tuple[str, bool, list[str]]:
    """The change's directory, whether it is archived, and its file paths at `commit`; the name
    is already checked by plan_data()."""
    for base, archived in ((ACTIVE, False), (ARCHIVE, True)):
        folder = f"{base}/{change}"
        paths = [p for p in src.names(commit, folder) if isinstance(p, str) and p.startswith(folder + "/")]
        if paths:
            return folder, archived, paths
    raise UnknownChange(change)


def plan_data(change: Any, src: PlanSources) -> dict[str, Any]:
    """The `data` of `nogg api plan <change>`; raises UnknownChange."""
    if not isinstance(change, str) or not CHANGE_NAME.fullmatch(change) or change == "archive":
        raise UnknownChange(change)
    commit = src.commit()
    if not isinstance(commit, str) or not COMMIT.fullmatch(commit):
        raise RuntimeError("local develop has no readable commit")
    folder, archived, paths = locate(change, commit, src)
    present = set(paths)
    wanted = [(kind, None, f"{folder}/{kind}.md") for kind in DOCUMENTS if f"{folder}/{kind}.md" in present]
    specs = sorted(p for p in present if re.fullmatch(re.escape(folder) + r"/specs/([^/]+)/spec\.md", p)
                   and CAPABILITY.fullmatch(p.split("/")[-2]))
    wanted += [("spec", p.split("/")[-2], p) for p in specs[:SPEC_FILES]]
    truncated = len(specs) > SPEC_FILES
    budget, documents = ANSWER_BYTES, []
    for kind, capability, path in wanted:
        # Clean first, cut after: a secret across the cut is still whole when the scrubber sees it.
        # Only text far beyond the document bound is left unread, and none of it is ever kept.
        raw = src.blob(commit, path, READ_BYTES)
        cleaned = clean_text(raw, src).encode("utf-8")
        allowed = min(DOCUMENT_BYTES, budget)
        kept = cut_utf8(cleaned, allowed)
        cut = len(kept) < len(cleaned) or len(raw) >= READ_BYTES
        text = kept.decode("utf-8", errors="ignore")
        budget -= len(kept)
        truncated = truncated or cut
        documents.append({"kind": kind, "capability": capability, "path": path[len(folder) + 1:],
                          "text": text, "truncated": cut})
    return {"change": change, "archived": archived, "commit": commit, "documents": documents,
            "spec_files": len(specs), "truncated": truncated}


def error_document(change: Any) -> dict[str, str]:
    return {"code": "unknown_change",
            "message": "no change of that kebab-case name is on local develop"}
