"""`nogg evidence add`: a ticket Lead's summary and screenshots (console-tickets Decision 9).

Pure decisions plus one store, with every fact passed in: the caller class and the caller's
proven session record (from the same computation as `nogg api caller`), the evidence root, the
file reader and the clock. The module has no dependency on scripts/nogg; `scripts/nogg` holds only
the wiring.

Everything here treats its input as hostile: a screenshot is judged by its magic bytes, never by
its file name; a file that is not a regular file is not read; nothing is read past its limit; the
store writes content-addressed names it builds itself, so no caller-supplied text ever becomes a
path; directories are 0700, files 0600, every write is atomic, and a call with any refused item
writes nothing at all.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import errno
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat as stat_module
import unicodedata
from typing import Any, Callable

BEAD_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")
SHA256 = re.compile(r"^[0-9a-f]{64}$")
SUMMARY_LIMIT = 16 * 1024
SHOT_LIMIT = 5 * 1024 * 1024
SHOT_COUNT = 10
NAME_LIMIT = 120
MANIFEST = "manifest.json"
MANIFEST_LIMIT = 64 * 1024
# The only types a screenshot can have, and the extension the store gives each.
EXTENSIONS = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}
SUMMARY_TYPE = "text/plain"


class Refused(Exception):
    """A refusal with an error code, its message and the refused items."""

    def __init__(self, code: str, message: str, items: list[dict[str, str]] | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.items = items or []

    def document(self) -> dict[str, Any]:
        doc: dict[str, Any] = {"code": self.code, "message": self.message}
        if self.items:
            doc["refused"] = self.items
        return doc


def sniff(data: bytes) -> str | None:
    """The image type of `data` by its magic bytes: PNG, JPEG or WebP, else None. SVG, GIF,
    HTML or text are never an image here, whatever the file is called."""
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def check_caller(caller_class: str, record: dict[str, Any] | None, bead: str) -> str:
    """Who may add evidence to `bead`: the operator, or the supervised Lead whose own proven
    record holds that Bead. Returns `operator` or `lead`; raises Refused for everyone else."""
    if not isinstance(bead, str) or not BEAD_ID.fullmatch(bead):
        raise Refused("usage", "that is not a Bead id")
    if caller_class == "operator":
        return "operator"
    if caller_class == "session" and isinstance(record, dict) and record.get("role") == "lead" \
            and record.get("bead_id") == bead:
        return "lead"
    shown = caller_class if caller_class in ("operator", "unknown", "session", "orchestrator") else "unrecognised"
    raise Refused("not_allowed", f"nogg evidence add for {bead} is only for its Lead or the operator "
                                 f"(caller class {shown})")


def display_name(path: str) -> str:
    """The base name of a source file, one plain line: what the manifest keeps of the path."""
    base = os.path.basename(str(path).replace("\\", "/")) or "file"
    plain = "".join(ch for ch in base if unicodedata.category(ch) not in ("Cc", "Cf", "Zl", "Zp"))
    return (" ".join(plain.split()) or "file")[:NAME_LIMIT]


def read_limited(path: str, limit: int) -> bytes:
    """At most `limit + 1` bytes of a regular file, opened without following a final link;
    a FIFO, a device or a directory is refused before a byte is read."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_CLOEXEC", 0))
    except OSError as exc:
        reason = "it is a symbolic link" if exc.errno == errno.ELOOP else "it cannot be opened"
        raise Refused("bad_evidence", f"{display_name(path)}: {reason}") from None
    try:
        if not stat_module.S_ISREG(os.fstat(fd).st_mode):
            raise Refused("bad_evidence", f"{display_name(path)}: not a regular file")
        chunks, left = [], limit + 1
        while left > 0:
            chunk = os.read(fd, min(left, 1 << 20))
            if not chunk:
                break
            chunks.append(chunk)
            left -= len(chunk)
        return b"".join(chunks)
    finally:
        os.close(fd)


@dataclass
class Item:
    kind: str           # "summary" or "screenshot"
    name: str           # display name of the source file
    data: bytes
    type: str
    sha256: str

    @property
    def filename(self) -> str:
        return f"{self.sha256}.{'txt' if self.kind == 'summary' else EXTENSIONS[self.type]}"


def check_summary(name: str, data: bytes) -> Item:
    if len(data) > SUMMARY_LIMIT:
        raise Refused("bad_evidence", f"{name}: a summary is at most {SUMMARY_LIMIT} bytes")
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        raise Refused("bad_evidence", f"{name}: a summary is UTF-8 text") from None
    if not data.strip():
        raise Refused("bad_evidence", f"{name}: the summary is empty")
    return Item("summary", name, data, SUMMARY_TYPE, hashlib.sha256(data).hexdigest())


def check_screenshot(name: str, data: bytes) -> Item:
    if len(data) > SHOT_LIMIT:
        raise Refused("bad_evidence", f"{name}: a screenshot is at most {SHOT_LIMIT} bytes")
    kind = sniff(data)
    if kind is None:
        raise Refused("bad_evidence", f"{name}: not a PNG, JPEG or WebP image by its content")
    return Item("screenshot", name, data, kind, hashlib.sha256(data).hexdigest())


def collect(summary: str | None, screenshots: list[str], read: Callable[[str, int], bytes]) -> list[Item]:
    """Read and judge every item first. Any refusal refuses the whole call, naming each refused
    item, so nothing is written for it (and nothing else is written either)."""
    items, refused = [], []
    sources = ([("summary", summary)] if summary is not None else []) + [("screenshot", s) for s in screenshots]
    if not sources:
        raise Refused("usage", "give --summary-file, --screenshot or both")
    for kind, path in sources:
        name = display_name(path)
        try:
            data = read(path, SUMMARY_LIMIT if kind == "summary" else SHOT_LIMIT)
            items.append(check_summary(name, data) if kind == "summary" else check_screenshot(name, data))
        except Refused as exc:
            refused.append({"kind": kind, "name": name, "reason": exc.message})
    if refused:
        raise Refused("bad_evidence", "nothing was stored: " + "; ".join(r["reason"] for r in refused), refused)
    return items


# --- the store ----------------------------------------------------------------------------

def _private_dir(path: Path, uid: int) -> None:
    """Create `path` 0700 if missing; refuse a link, a non-directory or a foreign or open one."""
    try:
        os.mkdir(path, 0o700)
    except FileExistsError:
        pass
    info = os.lstat(path)
    if not stat_module.S_ISDIR(info.st_mode):
        raise Refused("store_error", "the evidence directory is not a directory")
    if info.st_uid != uid:
        raise Refused("store_error", "the evidence directory belongs to another user")
    if info.st_mode & 0o077:
        os.chmod(path, 0o700)


def bead_dir(root: Path, bead: str) -> Path:
    """`<root>/<bead>`; the id is checked first, so the path never leaves the root."""
    if not isinstance(bead, str) or not BEAD_ID.fullmatch(bead):
        raise Refused("usage", "that is not a Bead id")
    return Path(root) / bead


def _write_atomic(folder: Path, name: str, data: bytes) -> None:
    tmp = folder / f".tmp-{secrets.token_hex(8)}"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        view = memoryview(data)
        while view:
            view = view[os.write(fd, view):]
        os.fsync(fd)
    except BaseException:
        os.close(fd)
        _unlink(tmp)
        raise
    os.close(fd)
    os.replace(tmp, folder / name)


def _unlink(path: Path) -> None:
    try:
        os.unlink(path)
    except OSError:
        pass


def empty_manifest() -> dict[str, Any]:
    return {"version": 1, "summary": None, "screenshots": []}


def _entry_ok(entry: Any, kind: str) -> bool:
    if not isinstance(entry, dict) or not isinstance(entry.get("sha256"), str) or not SHA256.fullmatch(entry["sha256"]):
        return False
    if not isinstance(entry.get("size"), int) or isinstance(entry.get("size"), bool) or entry["size"] < 0:
        return False
    return entry.get("type") == SUMMARY_TYPE if kind == "summary" else entry.get("type") in EXTENSIONS


def read_manifest(folder: Path) -> dict[str, Any]:
    """The Bead's manifest, keeping only well-formed entries; an absent or broken manifest is
    empty. Opened without following a link, and read only up to its limit."""
    try:
        fd = os.open(folder / MANIFEST, os.O_RDONLY | os.O_NOFOLLOW | getattr(os, "O_NONBLOCK", 0))
    except OSError:
        return empty_manifest()
    try:
        if not stat_module.S_ISREG(os.fstat(fd).st_mode):
            return empty_manifest()
        raw = os.read(fd, MANIFEST_LIMIT + 1)
    finally:
        os.close(fd)
    try:
        doc = json.loads(raw.decode("utf-8")) if len(raw) <= MANIFEST_LIMIT else None
    except (UnicodeDecodeError, ValueError):
        doc = None
    if not isinstance(doc, dict):
        return empty_manifest()
    summary = doc.get("summary") if _entry_ok(doc.get("summary"), "summary") else None
    shots = doc.get("screenshots") if isinstance(doc.get("screenshots"), list) else []
    return {"version": 1, "summary": summary,
            "screenshots": [s for s in shots if _entry_ok(s, "screenshot")][:SHOT_COUNT]}


def store(root: Path, bead: str, items: list[Item], now: datetime, uid: int | None = None) -> dict[str, Any]:
    """Store judged items for `bead` and return what changed. Under an exclusive lock on the
    Bead's directory: the count limit is judged against the manifest as it is now (a screenshot
    already stored is not counted twice), the files are written, then the manifest, then a
    replaced summary is removed. A refusal here, too, writes nothing."""
    uid = os.getuid() if uid is None else uid
    root = Path(root)
    os.makedirs(root.parent, mode=0o700, exist_ok=True)
    _private_dir(root, uid)
    folder = bead_dir(root, bead)
    _private_dir(folder, uid)
    lock_fd = os.open(folder / ".lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(lock_fd, fcntl.LOCK_EX)
        manifest = read_manifest(folder)
        known = {s["sha256"] for s in manifest["screenshots"]}
        fresh = []
        for item in items:
            if item.kind == "screenshot" and item.sha256 not in known and item.sha256 not in {f.sha256 for f in fresh}:
                fresh.append(item)
        if len(known) + len(fresh) > SHOT_COUNT:
            raise Refused("bad_evidence", f"nothing was stored: a Bead keeps at most {SHOT_COUNT} screenshots "
                                          f"({len(known)} stored, {len(fresh)} new)")
        when = now.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
        summary = next((item for item in items if item.kind == "summary"), None)
        for item in ([summary] if summary else []) + fresh:
            _write_atomic(folder, item.filename, item.data)
        old_summary = manifest["summary"]
        if summary:
            manifest["summary"] = {"sha256": summary.sha256, "size": len(summary.data), "type": SUMMARY_TYPE,
                                   "at": when, "name": summary.name}
        for item in fresh:
            manifest["screenshots"].append({"sha256": item.sha256, "size": len(item.data), "type": item.type,
                                            "at": when, "name": item.name})
        _write_atomic(folder, MANIFEST, json.dumps(manifest, indent=2).encode("utf-8"))
        if summary and old_summary and old_summary["sha256"] != summary.sha256:
            _unlink(folder / f"{old_summary['sha256']}.txt")
    finally:
        os.close(lock_fd)
    return {"bead_id": bead, "summary": bool(summary),
            "screenshots_added": [item.sha256 for item in fresh],
            "screenshots_total": len(manifest["screenshots"])}


def note_text(result: dict[str, Any], via: str, now: datetime) -> str:
    """The one Bead note line per call; it names the role, never a person."""
    parts = []
    if result["summary"]:
        parts.append("summary")
    added = len(result["screenshots_added"])
    if added:
        parts.append(f"{added} screenshot{'s' if added != 1 else ''}")
    what = " and ".join(parts) or "nothing new (every screenshot was already stored)"
    when = now.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    return f"evidence: {what} added by the {'operator' if via == 'operator' else 'Lead'} at {when} " \
           f"({result['screenshots_total']} screenshot(s) stored)"


def add_evidence(*, caller_class: str, record: dict[str, Any] | None, bead: str, summary: str | None,
                 screenshots: list[str], root: Path, now: Callable[[], datetime],
                 note: Callable[[str], None], read: Callable[[str, int], bytes] = read_limited) -> dict[str, Any]:
    """The whole verb: gate, judge, store, note. The gate runs before any file is read."""
    via = check_caller(caller_class, record, bead)
    items = collect(summary, list(screenshots or []), read)
    moment = now()
    result = store(root, bead, items, moment)
    try:
        note(note_text(result, via, moment))
        noted = "written"
    except Exception:
        # The evidence is stored; a Beads outage must not lose it or hide that it was stored.
        noted = "failed"
    return {**result, "via": via, "note": noted}
