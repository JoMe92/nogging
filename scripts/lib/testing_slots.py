"""The heavy-test slots: one host-wide `flock` set under a fixed path.

The path is fixed rather than `$TMPDIR`, because a per-session `TMPDIR` would
split the cap, and it is not under `$HOME`, which a sandboxed session cannot
write. `flock` binds to the inode, so a slot works across repositories, worktrees
and the namespaces of a fenced session; the kernel frees it when the holder dies,
however it dies, so nothing goes stale. Python descriptors are close-on-exec, so
a stray daemon started by a test cannot keep a slot.

A limit is load management, not a safety boundary: when the directory cannot be
used the caller runs without a slot and says so. Waiters queue in arrival order
(a ticket per waiter, locked the same way), so a waiting run can say where it
stands and an early waiter is not overtaken.
"""
from __future__ import annotations

import fcntl
import os
import re
import stat
import time

POLL_SECONDS = 5
STAGE_RE = re.compile(r"[a-z0-9-]{1,32}")
# A test keeps real slots out of its fixtures, and may only shorten the poll.
ROOT_OVERRIDE = "NOGG_TEST_SLOT_ROOT"
POLL_OVERRIDE = "NOGG_TEST_SLOT_POLL_SECONDS"


# Words that only wrap the command `run-quiet` runs; the one after them is the command.
WRAPPERS = {"env", "nice", "ionice", "time", "timeout", "command", "exec", "stdbuf"}
PACKAGE_MANAGERS = {"npm", "pnpm", "yarn", "bun"}
ENV_ASSIGNMENT_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*=")


class SlotsUnusable(Exception):
    """The slot directory or a slot file cannot be used."""


def slot_root(environ=None, uid=None):
    environ = os.environ if environ is None else environ
    return environ.get(ROOT_OVERRIDE) or f"/tmp/nogg-test-slots-{os.getuid() if uid is None else uid}"


def poll_seconds(environ=None):
    environ = os.environ if environ is None else environ
    try:
        override = float(environ.get(POLL_OVERRIDE, POLL_SECONDS))
    except ValueError:
        return POLL_SECONDS
    return override if 0 < override < POLL_SECONDS else POLL_SECONDS


def prepare(root):
    """Make sure `root` is a private directory of ours. `/tmp` is world-writable,
    so a name someone else created first is refused rather than trusted."""
    try:
        os.mkdir(root, 0o700)
    except FileExistsError:
        pass
    except OSError as exc:
        raise SlotsUnusable(f"cannot create {root}: {exc.strerror}") from exc
    try:
        info = os.lstat(root)
    except OSError as exc:
        raise SlotsUnusable(f"cannot read {root}: {exc.strerror}") from exc
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise SlotsUnusable(f"{root} is not a private directory of this user")


def _open_slot(root, number):
    path = f"{root}/slot.{number}"
    try:
        return os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    except OSError as exc:
        raise SlotsUnusable(f"cannot open {path}: {exc.strerror}") from exc


def try_acquire(root, count, stage):
    """The descriptor of a slot taken now, or None when every slot is held. The
    holder keeps the descriptor open for the whole run; its stage is written into
    the slot, so a run that gives up can name what it waited for."""
    for number in range(1, count + 1):
        fd = _open_slot(root, number)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            os.close(fd)
            continue
        except OSError as exc:
            os.close(fd)
            raise SlotsUnusable(f"cannot lock {root}/slot.{number}: {exc.strerror}") from exc
        try:
            os.ftruncate(fd, 0)
            os.pwrite(fd, stage.encode(), 0)
        except OSError:
            pass   # the name is a courtesy; the lock is the slot
        return fd
    return None


def held_slots(root, count):
    """The slots held right now, in slot order: `{"slot", "stage", "since"}` with
    `since` the epoch seconds the holder took it (the stage write stamps the file);
    `unknown` for a holder that wrote no valid name. Only reads."""
    held = []
    for number in range(1, count + 1):
        try:
            fd = os.open(f"{root}/slot.{number}", os.O_RDONLY | os.O_NOFOLLOW)
        except OSError:
            continue
        try:
            try:
                fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
            except BlockingIOError:
                name = os.read(fd, 64).decode("ascii", "replace")
                held.append({"slot": number, "stage": name if STAGE_RE.fullmatch(name) else "unknown",
                             "since": os.fstat(fd).st_mtime})
            except OSError:
                continue
        finally:
            os.close(fd)
    return held


def holders(root, count):
    """The stages holding slots right now, in slot order; `unknown` for a holder
    that wrote no valid name."""
    return [slot["stage"] for slot in held_slots(root, count)]


def readable(root):
    """True when `root` is the private slot directory of this user, False when it
    does not exist yet (no run has taken a slot). Only reads: unlike `prepare` it
    creates nothing, and raises SlotsUnusable for a directory it would refuse."""
    try:
        info = os.lstat(root)
    except FileNotFoundError:
        return False
    except OSError as exc:
        raise SlotsUnusable(f"cannot read {root}: {exc.strerror}") from exc
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise SlotsUnusable(f"{root} is not a private directory of this user")
    if not os.access(root, os.R_OK | os.X_OK):
        raise SlotsUnusable(f"cannot read {root}")
    return True


QUEUE = "queue"


def _queue_dir(root):
    path = f"{root}/{QUEUE}"
    try:
        os.mkdir(path, 0o700)
    except FileExistsError:
        pass
    except OSError as exc:
        raise SlotsUnusable(f"cannot create {path}: {exc.strerror}") from exc
    return path


def join_queue(root, now_ns=time.time_ns):
    """`(fd, ticket)`: a place in the wait queue, held as an exclusive `flock` on
    the ticket file until `leave_queue` or this process's exit. The file is
    locked before it is renamed into view, so a visible ticket nobody holds
    belongs to a dead waiter and any reader may remove it."""
    queue = _queue_dir(root)
    ticket = f"{now_ns():020d}.{os.getpid()}"
    hidden = f"{queue}/.{ticket}"
    try:
        fd = os.open(hidden, os.O_RDWR | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    except OSError as exc:
        raise SlotsUnusable(f"cannot queue in {queue}: {exc.strerror}") from exc
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        os.rename(hidden, f"{queue}/{ticket}")
    except OSError as exc:
        os.close(fd)
        try:
            os.unlink(hidden)
        except OSError:
            pass
        raise SlotsUnusable(f"cannot queue in {queue}: {exc.strerror}") from exc
    return fd, ticket


def leave_queue(root, fd, ticket):
    try:
        os.unlink(f"{root}/{QUEUE}/{ticket}")
    except OSError:
        pass
    os.close(fd)


def _held(path):
    """True while a waiter holds the ticket at `path`. Only reads."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    except OSError:
        return False
    try:
        fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
    except BlockingIOError:
        return True
    except OSError:
        return False
    finally:
        os.close(fd)
    return False


def _alive(path):
    """True while a waiter holds the ticket at `path`; a dead one's ticket is removed."""
    if _held(path):
        return True
    try:
        os.unlink(path)
    except OSError:
        pass
    return False


def waiting(root):
    """How many runs wait in the queue right now. Only reads: a dead waiter's
    ticket is not counted and is left for a waiting run's `position` to remove."""
    queue = f"{root}/{QUEUE}"
    try:
        names = os.listdir(queue)
    except FileNotFoundError:
        return 0
    except OSError as exc:
        raise SlotsUnusable(f"cannot read {queue}: {exc.strerror}") from exc
    return sum(1 for name in names if not name.startswith(".") and _held(f"{queue}/{name}"))


def position(root, ticket):
    """This ticket's place among the live waiters, 1 for the first in line."""
    queue = f"{root}/{QUEUE}"
    try:
        names = sorted(name for name in os.listdir(queue) if not name.startswith("."))
    except OSError:
        return 1
    ahead = sum(1 for name in names if name < ticket and _alive(f"{queue}/{name}"))
    return ahead + 1


def jobs_per_slot(cores, count):
    """The test width of one slot's run: the cores split evenly, at least one."""
    return max(1, (cores or 1) // max(1, count))


def acquire(root, count, stage, wait_seconds, on_wait=None, poll=POLL_SECONDS,
            clock=time.monotonic, sleep=time.sleep):
    """`(fd, waited_seconds)`, with fd None when the wait ran out. Waiters take
    slots in the order they came: a run tries for a slot only while its place in
    the queue is within the free slots. `on_wait(holders, position)` runs once,
    when the wait starts. Raises SlotsUnusable when the slots cannot be used."""
    prepare(root)
    start = clock()
    queue_fd, ticket = join_queue(root)
    try:
        waiting = False
        while True:
            place = position(root, ticket)
            held = holders(root, count)
            if place <= count - len(held):
                fd = try_acquire(root, count, stage)
                if fd is not None:
                    return fd, (clock() - start) if waiting else 0.0
                held = holders(root, count)
            if not waiting:
                waiting = True
                if on_wait:
                    on_wait(held, place)
            remaining = wait_seconds - (clock() - start)
            if remaining <= 0:
                return None, clock() - start
            sleep(min(poll, remaining))
    finally:
        leave_queue(root, queue_fd, ticket)


def _command_words(argv):
    """The argv after leading environment assignments and wrappers (`env`,
    `nice -n 10`, `timeout 600`, ...): the command and its arguments."""
    words = list(argv)
    while words:
        word = os.path.basename(words[0])
        if ENV_ASSIGNMENT_RE.match(words[0]) or word.startswith("-"):
            words.pop(0)
        elif word in WRAPPERS:
            words.pop(0)
            # an option value or a duration that belongs to the wrapper
            while words and (words[0].startswith("-") or ENV_ASSIGNMENT_RE.match(words[0])
                             or re.fullmatch(r"[0-9.]+[smhd]?", words[0])):
                words.pop(0)
        else:
            break
    return words


def suite_command(argv):
    """True when `argv` runs a test suite or a build that `run-quiet` should run
    under a slot: `scripts/test` or `scripts/test-changed`, a `*.test.sh` or
    `*_test.py`, `pytest`, `make test|check|build`, `node --test`, a package
    manager's `test` or `build`, `cargo`/`go` `test|build`. A `nogg test` call is
    no suite here: it takes its own slot."""
    words = _command_words(argv)
    if not words:
        return False
    head, rest = os.path.basename(words[0]), words[1:]
    if head in ("bash", "sh") or re.fullmatch(r"python[0-9.]*", head):
        if rest[:2] == ["-m", "pytest"]:
            return True
        while rest and rest[0].startswith("-"):
            rest = rest[1:]
        return bool(rest) and suite_command(rest)
    if head in ("test", "test-changed") and os.path.basename(os.path.dirname(words[0])) == "scripts":
        return True
    if head.endswith(".test.sh") or head.endswith("_test.py") or head == "pytest":
        return True
    if head == "make":
        return any(word in ("test", "check", "build") for word in rest)
    if head == "node":
        return "--test" in rest
    if head in PACKAGE_MANAGERS:
        words = rest[1:] if rest[:1] == ["run"] else rest
        return bool(words) and words[0] in ("test", "build")
    if head in ("cargo", "go"):
        return bool(rest) and rest[0] in ("test", "build")
    return False
