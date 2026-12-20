"""A Planner's or Lead's private copy of a Console image (console-chat-images-for-agents Decision 1,
TASK-CAI-001).

`nogg ticket chat-send` resolves each image id in the Console's private store (console_chat_send
`resolve_images`). For a Planner or Lead target this module then copies each checked image into
`<working_dir>/.nogging/chat-images/<id>.<ext>`, the one path every runtime reads without a new
permission. The working directory must be a worktree of this repository and no link; each step below
it is opened without following links, created 0700 when missing, and must belong to this user. The
directory holds a `.gitignore` of exactly `*`, so neither the copies nor that file are ever staged.
Each copy is 0600 and exclusively created; a same-bytes copy of that name is reused, any other file
of that name refuses. Before copying, the directory is pruned: stored-image names older than 14 days
go, then the oldest until at most 50 remain. Any failure refuses the whole message.
"""
from __future__ import annotations

import os
import re
import stat as stat_module
from typing import Any, Callable, Iterable

DIR_PARTS = (".nogging", "chat-images")
IGNORE_NAME = ".gitignore"
IGNORE_BODY = b"*\n"
COPY_NAME = re.compile(r"^[0-9a-f]{32}\.(jpg|png)\Z")
MAX_AGE_SECONDS = 14 * 24 * 3600
MAX_FILES = 50
READ_CHUNK = 1 << 16
NOFOLLOW = getattr(os, "O_NOFOLLOW", 0)
DIRECTORY = getattr(os, "O_DIRECTORY", 0)
CLOEXEC = getattr(os, "O_CLOEXEC", 0)


class CopyRefused(Exception):
    """Nothing is delivered: a refusal code of the Console's table and a message without a path."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _bad(message: str) -> CopyRefused:
    return CopyRefused("bad_image", f"{message}; nothing was sent")


def check_worktree(working_dir: Any, worktrees: Iterable[str]) -> str:
    """The target's working directory as an absolute path, when it is one of this repository's
    worktrees and holds no link (its real path is itself); else `images_not_allowed`."""
    if not isinstance(working_dir, str) or not working_dir or not os.path.isabs(working_dir):
        raise CopyRefused("images_not_allowed", "this session has no worktree to take images; nothing was sent")
    path = os.path.normpath(working_dir)
    known = {os.path.normpath(item) for item in worktrees if isinstance(item, str) and item}
    if path not in known or os.path.realpath(path) != path:
        raise CopyRefused("images_not_allowed", "this session's directory is not a worktree of this repository; "
                                                "nothing was sent")
    return path


def worktree_paths(porcelain: str) -> list[str]:
    """The `worktree <path>` entries of `git worktree list --porcelain`, without a bare entry."""
    paths = []
    for block in porcelain.split("\n\n"):
        lines = block.splitlines()
        if not lines or not lines[0].startswith("worktree ") or "bare" in lines[1:]:
            continue
        paths.append(lines[0][len("worktree "):])
    return paths


def _open_dir(name: str, parent: int | None, *, create: bool) -> int:
    flags = os.O_RDONLY | DIRECTORY | NOFOLLOW | CLOEXEC
    try:
        if parent is None:
            fd = os.open(name, flags)
        else:
            try:
                fd = os.open(name, flags, dir_fd=parent)
            except FileNotFoundError:
                if not create:
                    raise
                try:
                    os.mkdir(name, 0o700, dir_fd=parent)
                except FileExistsError:
                    pass
                fd = os.open(name, flags, dir_fd=parent)
    except OSError:
        raise _bad("the image folder of this worktree is a link or not a directory") from None
    info = os.fstat(fd)
    if not stat_module.S_ISDIR(info.st_mode) or info.st_uid != os.getuid():
        os.close(fd)
        raise _bad("the image folder of this worktree is not this user's directory")
    return fd


def open_image_dir(worktree: str) -> int:
    """A descriptor of `<worktree>/.nogging/chat-images`, reached without following a link."""
    fd = _open_dir(worktree, None, create=False)
    try:
        for part in DIR_PARTS:
            child = _open_dir(part, fd, create=True)
            os.close(fd)
            fd = child
        if stat_module.S_IMODE(os.fstat(fd).st_mode) != 0o700:
            os.fchmod(fd, 0o700)
        return fd
    except BaseException:
        os.close(fd)
        raise


def _read_all(fd: int) -> bytes:
    chunks = []
    while True:
        chunk = os.read(fd, READ_CHUNK)
        if not chunk:
            return b"".join(chunks)
        chunks.append(chunk)


def _read_regular(name: str, dir_fd: int) -> bytes | None:
    """The bytes of a regular non-link 0600 file of this user with one link, None when absent; a
    refusal otherwise (a hard link could tie the copy to a file outside the folder)."""
    try:
        fd = os.open(name, os.O_RDONLY | NOFOLLOW | CLOEXEC, dir_fd=dir_fd)
    except FileNotFoundError:
        return None
    except OSError:
        raise _bad("an image copy of this worktree is a link or cannot be read") from None
    try:
        info = os.fstat(fd)
        if not stat_module.S_ISREG(info.st_mode) or info.st_uid != os.getuid() \
                or stat_module.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1:
            raise _bad("an image copy of this worktree is not a private regular file")
        return _read_all(fd)
    finally:
        os.close(fd)


def _write_new(name: str, dir_fd: int, data: bytes) -> bool:
    """Create `name` 0600, exclusively and never through a link. False when it already exists."""
    try:
        fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | NOFOLLOW | CLOEXEC, 0o600, dir_fd=dir_fd)
    except FileExistsError:
        return False
    except OSError:
        raise _bad("an image copy cannot be written into this worktree") from None
    try:
        os.fchmod(fd, 0o600)
        view = memoryview(data)
        while view:
            view = view[os.write(fd, view):]
        os.fsync(fd)
    except OSError:
        # A half-written file would block this name until it is pruned: it goes again.
        os.close(fd)
        try:
            os.unlink(name, dir_fd=dir_fd)
        except OSError:
            pass
        raise _bad("an image copy cannot be written into this worktree") from None
    os.close(fd)
    return True


def _exists(name: str, dir_fd: int) -> bool:
    try:
        os.stat(name, dir_fd=dir_fd, follow_symlinks=False)
        return True
    except FileNotFoundError:
        return False


def ensure_ignore(dir_fd: int) -> None:
    """`.gitignore` of exactly `*`: written when missing, refused when it holds anything else."""
    if _write_new(IGNORE_NAME, dir_fd, IGNORE_BODY):
        return
    if _read_regular(IGNORE_NAME, dir_fd) != IGNORE_BODY:
        raise _bad("the image folder of this worktree has a foreign ignore file")


def prune(dir_fd: int, now: float, room: int = 0) -> list[str]:
    """Remove stored-image copies older than 14 days, then the oldest until at most 50 remain, less
    `room` for the copies about to be added. Nothing else is touched. Returns the names removed."""
    entries = []
    for name in os.listdir(dir_fd):
        if not COPY_NAME.fullmatch(name):
            continue
        try:
            info = os.stat(name, dir_fd=dir_fd, follow_symlinks=False)
        except OSError:
            continue
        if stat_module.S_ISREG(info.st_mode):
            entries.append((info.st_mtime, name))
    entries.sort()
    keep = [item for item in entries if now - item[0] <= MAX_AGE_SECONDS]
    drop = [item for item in entries if now - item[0] > MAX_AGE_SECONDS]
    limit = max(MAX_FILES - room, 0)
    if len(keep) > limit:
        drop += keep[:len(keep) - limit]
    removed = []
    for _, name in drop:
        try:
            os.unlink(name, dir_fd=dir_fd)
            removed.append(name)
        except OSError:
            continue
    return removed


def copy_images(worktree: str, images: list[tuple[str, int]], *, now: Callable[[], float]) -> list[tuple[str, int]]:
    """Copy each checked `(store path, bytes)` into the worktree's image folder, in order, and return
    `(copy path, bytes)` per image. The store file is read again without following a link and must
    still hold the size checked."""
    if not images:
        return []
    try:
        return _copy_images(worktree, images, now)
    except OSError:
        # Any other OS failure (a full disk, a vanished folder) refuses too, never with a path.
        raise _bad("an image copy cannot be written into this worktree") from None


def _copy_images(worktree: str, images: list[tuple[str, int]], now: Callable[[], float]) -> list[tuple[str, int]]:
    dir_fd = open_image_dir(worktree)
    try:
        ensure_ignore(dir_fd)
        names = {os.path.basename(source) for source, _ in images}
        prune(dir_fd, now(), room=sum(1 for name in names if not _exists(name, dir_fd)))
        base = os.path.join(worktree, *DIR_PARTS)
        copies = []
        for source, size in images:
            name = os.path.basename(source)
            if not COPY_NAME.fullmatch(name):
                raise _bad("an image of this message has no stored name")
            try:
                fd = os.open(source, os.O_RDONLY | NOFOLLOW | CLOEXEC | getattr(os, "O_NONBLOCK", 0))
            except OSError:
                raise CopyRefused("missing_image", "an image of this message is gone; nothing was sent") from None
            try:
                info = os.fstat(fd)
                if not stat_module.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_size != size:
                    raise _bad("an image of this message changed")
                data = _read_all(fd)
            finally:
                os.close(fd)
            if len(data) != size:
                raise _bad("an image of this message changed")
            if not _write_new(name, dir_fd, data) and _read_regular(name, dir_fd) != data:
                raise _bad("another file already has this image's name in the worktree")
            copies.append((os.path.join(base, name), size))
        return copies
    finally:
        os.close(dir_fd)


def clear_copies(working_dir: Any, worktrees: Iterable[str]) -> int:
    """`nogg session stop` (console-chat-hub-followups Decision 5, TASK-CHF-005): remove the regular
    files named like a stored image directly in the stopped session's `<worktree>/.nogging/chat-images`,
    only when the worktree is one of this repository's, never through a link and never creating
    anything. The folder and its ignore file stay. Never raises; returns how many copies went."""
    try:
        worktree = check_worktree(working_dir, worktrees)
        fd = _open_dir(worktree, None, create=False)
    except (CopyRefused, OSError):
        return 0
    removed = 0
    try:
        for part in DIR_PARTS:
            child = _open_dir(part, fd, create=False)
            os.close(fd)
            fd = child
        for name in os.listdir(fd):
            if not COPY_NAME.fullmatch(name):
                continue
            try:
                if stat_module.S_ISREG(os.stat(name, dir_fd=fd, follow_symlinks=False).st_mode):
                    os.unlink(name, dir_fd=fd)
                    removed += 1
            except OSError:
                continue
    except (CopyRefused, OSError):
        pass
    finally:
        os.close(fd)
    return removed
