"""The private store of answer receipts (console-product-workspace §3 and §7).

One file `<dir>/<issue>.json` per answered question, mode 0600 in a 0700 directory of this user,
replaced atomically and never read or written through a link. `hold(issue)` takes the issue's
lock, so two answers to one question are decided one after the other: the second finds the
first's receipt. A receipt holds ids, digests and transport evidence, never the answer text.
"""
from __future__ import annotations

import contextlib
import fcntl
import json
import os
import re
import stat
import time
from pathlib import Path
from typing import Any, Iterator

ISSUE = re.compile(r"^[0-9a-f]{32}\Z")
RECEIPT_BYTES = 8 * 1024
LOCK_SECONDS = 30.0


class StoreError(Exception):
    """The store cannot be used safely; nothing was written."""


def private_dir(path: Path) -> Path:
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = os.lstat(path)
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid():
        raise StoreError("the receipt directory is not a directory of this user")
    if info.st_mode & 0o077:
        os.chmod(path, 0o700)
    return path


def _file(directory: Path, issue: str, suffix: str = ".json") -> Path:
    if not ISSUE.fullmatch(issue or ""):
        raise StoreError("not an issue key")
    return directory / f"{issue}{suffix}"


def read(directory: Path, issue: str) -> dict[str, Any] | None:
    """The receipt of an issue, or None. A link, another user's file or junk reads as an error."""
    path = _file(directory, issue)
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return None
    except OSError as exc:
        raise StoreError(f"the receipt cannot be read ({exc.__class__.__name__})") from None
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise StoreError("the receipt is not a private file of this user")
        raw = stream.read(RECEIPT_BYTES + 1)
    try:
        doc = json.loads(raw) if len(raw) <= RECEIPT_BYTES else None
    except ValueError:
        doc = None
    if not isinstance(doc, dict):
        raise StoreError("the receipt is unreadable")
    return doc


def write(directory: Path, issue: str, doc: dict[str, Any]) -> None:
    """Replace the receipt atomically, 0600."""
    path = _file(directory, issue)
    data = json.dumps(doc, sort_keys=True).encode("utf-8")
    if len(data) > RECEIPT_BYTES:
        raise StoreError("the receipt is too large")
    tmp = _file(directory, issue, f".{os.getpid()}.tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(tmp, path)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        raise


def remove(directory: Path, issue: str) -> None:
    with contextlib.suppress(FileNotFoundError):
        os.unlink(_file(directory, issue))


@contextlib.contextmanager
def hold(directory: Path, issue: str, *, seconds: float = LOCK_SECONDS) -> Iterator[None]:
    """The issue's lock, bounded: a second answer to the same question waits for the first."""
    path = _file(directory, issue, ".lock")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        deadline = time.monotonic() + seconds
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise StoreError("another answer to this question is still being delivered") from None
                time.sleep(0.05)
        yield
    finally:
        os.close(fd)
