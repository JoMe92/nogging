"""The signing key of the automation state (console-product-workspace TASK-NCW-027, security review of #714).

The `nogg_automation` value lives in Beads metadata, which any process with `bd` access can write. nogg
signs every document it writes with HMAC-SHA256 under a key it holds outside Beads, in
`<state>/automation/signing.key` (mode 0600 in a 0700 directory, created on the first write), and keeps a
high-water mark beside it (`high-water.json`: the version and digest of the newest document this host
wrote) so an older signed document replayed into Beads reads as rolled back. A process of the same OS user
can still read the key: this protects against forged Beads metadata, not against that user.

Only nogg reads and writes these files; the key never leaves this module except as bytes for the HMAC.
"""
from __future__ import annotations

import json
import os
import re
import secrets
import stat as stat_module
from pathlib import Path
from typing import Any

KEY_FILE = "signing.key"
HIGH_WATER_FILE = "high-water.json"
KEY_HEX = re.compile(r"^[0-9a-f]{64}$")
MAX_BYTES = 4096


class KeyError_(Exception):
    """The key or its directory is not private to this user, or is not a regular file."""


def _private(path: Path, *, directory: bool, uid: int) -> None:
    info = os.lstat(path)
    kind = stat_module.S_ISDIR(info.st_mode) if directory else stat_module.S_ISREG(info.st_mode)
    if not kind:
        raise KeyError_(f"{path.name} is not a {'directory' if directory else 'regular file'}")
    if info.st_uid != uid or info.st_mode & 0o077:
        raise KeyError_(f"{path.name} is not private to this user")


def _ensure_dir(directory: Path, uid: int) -> None:
    try:
        os.mkdir(directory, 0o700)
    except FileExistsError:
        pass
    _private(directory, directory=True, uid=uid)


def _read_private(path: Path, uid: int) -> str:
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        info = os.fstat(fd)
        if not stat_module.S_ISREG(info.st_mode) or info.st_uid != uid or info.st_mode & 0o077:
            raise KeyError_(f"{path.name} is not private to this user")
        return os.read(fd, MAX_BYTES).decode("ascii", "replace")
    finally:
        os.close(fd)


def _create_key(directory: Path, path: Path) -> None:
    """Write a whole new key to a private temporary file and link it into place. A link never replaces a
    file, so the first of two creators wins, and the other (or a reader) never sees a partly written key."""
    tmp = directory / f".{KEY_FILE}.{secrets.token_hex(8)}"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        try:
            os.write(fd, (secrets.token_hex(32) + "\n").encode("ascii"))
            os.fsync(fd)
        finally:
            os.close(fd)
        try:
            os.link(tmp, path)
        except FileExistsError:
            pass
    finally:
        os.unlink(tmp)


def load_key(directory: Path, *, create: bool, uid: int | None = None) -> bytes | None:
    """The key, or None when none exists and `create` is false (a read never creates one). Raises
    KeyError_ for a key or directory that is a link, of another user or readable by others."""
    uid = os.getuid() if uid is None else uid
    path = Path(directory) / KEY_FILE
    if not create and not os.path.lexists(path):
        return None
    if create:
        _ensure_dir(Path(directory), uid)
        if not os.path.lexists(path):
            _create_key(Path(directory), path)
    else:
        _private(Path(directory), directory=True, uid=uid)
    text = _read_private(path, uid).strip()
    if not KEY_HEX.fullmatch(text):
        raise KeyError_("the signing key is malformed")
    return bytes.fromhex(text)


def read_high_water(directory: Path, uid: int | None = None) -> dict[str, Any] | None:
    """The newest `{version, digest}` this host wrote, or None when there is none or it cannot be read."""
    uid = os.getuid() if uid is None else uid
    path = Path(directory) / HIGH_WATER_FILE
    if not os.path.lexists(path):
        return None
    try:
        doc = json.loads(_read_private(path, uid))
    except (OSError, ValueError, KeyError_):
        return {"version": None, "digest": None, "unreadable": True}
    version, digest = doc.get("version"), doc.get("digest")
    if isinstance(version, bool) or not isinstance(version, int) or not isinstance(digest, str) or not KEY_HEX.fullmatch(digest):
        return {"version": None, "digest": None, "unreadable": True}
    return {"version": version, "digest": digest}


def write_high_water(directory: Path, version: int, digest: str, uid: int | None = None) -> None:
    """Record the newest document written, atomically, mode 0600."""
    uid = os.getuid() if uid is None else uid
    _ensure_dir(Path(directory), uid)
    tmp = Path(directory) / f".{HIGH_WATER_FILE}.{secrets.token_hex(8)}"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        os.write(fd, json.dumps({"version": version, "digest": digest}).encode("ascii"))
        os.fsync(fd)
    finally:
        os.close(fd)
    os.replace(tmp, Path(directory) / HIGH_WATER_FILE)
