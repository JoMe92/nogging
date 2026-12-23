"""A pull request as Nogging reads it: the `PR #<n>` reference grammar, the allow-listed entry from
one `gh pr view`, and a private 120 s cache in `nogg`'s own cache directory.

Kept code (`nogg bead checks`, the session signals) and, until they are deleted, the Console readers
use it. Untrusted input everywhere: the number comes from a signal or a note anybody with Beads
access can write, so only digits are taken from it; `gh`'s answer is reduced to an allow-list (an
`https` URL pinned to its host and number, one of five states, one of five CI states).
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import stat as stat_module
import subprocess
import time
from typing import Any, Callable
from urllib.parse import urlsplit

PR_REF = re.compile(r"\bPR #(\d{1,7})\b")
CACHE_SECONDS = 120
GH_TIMEOUT = 10
# All `gh` calls of one read finish within this many seconds, run at most GH_WORKERS at a
# time; a call that would start after it is `unknown`, so a slow or absent network never fails a read.
GH_BUDGET = 6
GH_WORKERS = 4
URL_LIMIT = 300
CI_STATES = ("passing", "failing", "pending", "none", "unknown")
PR_STATES = ("open", "merged", "closed", "draft", "unknown")
FAILING = frozenset({"FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"})
PENDING = frozenset({"PENDING", "EXPECTED", "QUEUED", "IN_PROGRESS", "WAITING", "REQUESTED"})


def pr_number(signal: Any, notes: Any) -> int | None:
    """The PR number from the Lead's latest `done` signal (`PR #<n>`), else the last `PR #<n>`
    in the Bead's notes; None when neither names one."""
    if isinstance(signal, dict) and signal.get("event") == "done" and isinstance(signal.get("excerpt"), str):
        found = PR_REF.search(signal["excerpt"])
        if found:
            return int(found.group(1))
    if isinstance(notes, str):
        found = PR_REF.findall(notes[-256 * 1024:])
        if found:
            return int(found[-1])
    return None


GITHUB_HOST = "github.com"
HOST = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$")


def pr_host(configured: Any) -> str:
    """The host a PR link may point at: `gh`'s own enterprise host setting (`GH_HOST`) when it is
    a plain host name, else github.com."""
    value = configured.strip().lower() if isinstance(configured, str) else ""
    return value if HOST.fullmatch(value) else GITHUB_HOST


def safe_url(value: Any, number: int | None = None, host: str = GITHUB_HOST) -> str | None:
    """`value` when it is a plain `https://` link to pull request `number` on `host` (path
    `/<owner>/<repo>/pull/<number>`), else None."""
    if not isinstance(value, str) or len(value) > URL_LIMIT or not value.startswith("https://"):
        return None
    if any(ch.isspace() or ord(ch) < 0x20 or ord(ch) == 0x7f or ch in "\"'<>\\`" for ch in value):
        return None
    try:
        parts = urlsplit(value)
        port = parts.port
    except ValueError:
        return None
    if parts.scheme != "https" or parts.hostname != host or port is not None or parts.username or parts.password \
            or parts.query or parts.fragment:
        return None
    found = re.fullmatch(r"/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/pull/(\d{1,7})", parts.path)
    if not found or (number is not None and int(found.group(1)) != number):
        return None
    return value


def ci_state(rollup: Any) -> str:
    """`passing`, `failing`, `pending` or `none` from `gh`'s `statusCheckRollup`."""
    if not isinstance(rollup, list):
        return "unknown"
    checks = [c for c in rollup if isinstance(c, dict)]
    if not checks:
        return "none"
    pending = False
    for check in checks:
        conclusion = str(check.get("conclusion") or "").upper()
        state = str(check.get("state") or "").upper()
        status = str(check.get("status") or "").upper()
        if conclusion in FAILING or state in FAILING:
            return "failing"
        if state in PENDING or status in PENDING or (status and status != "COMPLETED") \
                or (not conclusion and not state):
            pending = True
    return "pending" if pending else "passing"


def pr_state(doc: dict[str, Any]) -> str:
    state = str(doc.get("state") or "").upper()
    if state == "OPEN":
        return "draft" if doc.get("isDraft") is True else "open"
    return {"MERGED": "merged", "CLOSED": "closed"}.get(state, "unknown")


def pr_entry(number: int, doc: Any, host: str = GITHUB_HOST) -> dict[str, Any]:
    """The allow-listed PR entry; a missing or odd `gh` answer gives `unknown` and no URL."""
    if not isinstance(doc, dict):
        return {"number": number, "url": None, "state": "unknown", "ci": "unknown"}
    return {"number": number, "url": safe_url(doc.get("url"), number, host), "state": pr_state(doc),
            "ci": ci_state(doc.get("statusCheckRollup"))}


@dataclass
class PrCache:
    """One JSON file per PR number under `nogg`'s own cache directory, 120 s fresh. The cache
    is used only while its directories are this user's own plain directories, mode 0700 (made
    so when they are created); a link, another user's directory or one that cannot be made
    private means no cache, never an unsafe one. A file that is not a private regular file, or
    does not parse, is a miss."""
    folder: Path
    now: Callable[[], datetime]
    seconds: int = CACHE_SECONDS
    host: str = GITHUB_HOST
    _ready: bool | None = field(default=None, init=False, repr=False)

    def _private(self) -> bool:
        if self._ready is None:
            self._ready = self._make_private()
        return self._ready

    def _make_private(self) -> bool:
        folder = Path(self.folder)
        uid = os.getuid()
        try:
            folder.parent.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            for path in (folder.parent, folder):
                try:
                    os.mkdir(path, 0o700)
                except FileExistsError:
                    pass
                info = os.lstat(path)
                if not stat_module.S_ISDIR(info.st_mode) or info.st_uid != uid:
                    return False
                if info.st_mode & 0o077:
                    os.chmod(path, 0o700)
            self._sweep()
            return True
        except OSError:
            return False

    def _sweep(self) -> None:
        """Remove temporary files a crashed writer left behind (older than a minute)."""
        try:
            names = os.listdir(self.folder)
        except OSError:
            return
        for name in names:
            if name.startswith(".tmp-"):
                try:
                    if time.time() - os.lstat(Path(self.folder) / name).st_mtime > 60:
                        os.unlink(Path(self.folder) / name)
                except OSError:
                    pass

    def _path(self, number: int) -> Path:
        return Path(self.folder) / f"pr-{int(number)}.json"

    def get(self, number: int) -> dict[str, Any] | None:
        if not self._private():
            return None
        try:
            fd = os.open(self._path(number), os.O_RDONLY | os.O_NOFOLLOW | getattr(os, "O_NONBLOCK", 0))
        except OSError:
            return None
        try:
            info = os.fstat(fd)
            if not stat_module.S_ISREG(info.st_mode) or info.st_uid != os.getuid():
                return None
            doc = json.loads(os.read(fd, 8192).decode("utf-8"))
            at = datetime.fromisoformat(str(doc["at"]).replace("Z", "+00:00"))
            age = (self.now() - at).total_seconds()
            entry = doc["entry"]
        except (OSError, ValueError, KeyError, TypeError, UnicodeDecodeError):
            return None
        finally:
            os.close(fd)
        if not 0 <= age < self.seconds or not isinstance(entry, dict) \
                or entry.get("state") not in PR_STATES or entry.get("ci") not in CI_STATES:
            return None
        return {"number": number, "url": safe_url(entry.get("url"), number, self.host),
                "state": entry["state"], "ci": entry["ci"]}

    def read_document(self, name: str, *, limit: int = 262144) -> tuple[dict[str, Any], float] | None:
        """A JSON document stored by `write_document` as `(document, age in seconds)`, or None for
        a miss: the same private-folder and private-file rules as the entries above. The caller
        decides how old is too old. Never raises."""
        if not self._private():
            return None
        try:
            fd = os.open(Path(self.folder) / name, os.O_RDONLY | os.O_NOFOLLOW | getattr(os, "O_NONBLOCK", 0))
        except OSError:
            return None
        try:
            info = os.fstat(fd)
            if not stat_module.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_size > limit:
                return None
            doc = json.loads(os.read(fd, limit).decode("utf-8"))
            at = datetime.fromisoformat(str(doc["at"]).replace("Z", "+00:00"))
            age = (self.now() - at).total_seconds()
        except (OSError, ValueError, KeyError, TypeError, UnicodeDecodeError):
            return None
        finally:
            os.close(fd)
        return (doc, age) if isinstance(doc, dict) and age >= 0 else None

    def write_document(self, name: str, doc: dict[str, Any]) -> None:
        """Store `doc` (with the time) as one private file; a cache that cannot be written only
        costs another call."""
        if not self._private():
            return
        tmp = Path(self.folder) / f".tmp-{secrets.token_hex(8)}"
        try:
            fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump({**doc, "at": self.now().astimezone(timezone.utc).isoformat()}, handle)
            os.replace(tmp, Path(self.folder) / name)
        except OSError:
            try:
                os.unlink(tmp)
            except OSError:
                pass

    def put(self, number: int, entry: dict[str, Any]) -> None:
        if not self._private():
            return
        tmp = Path(self.folder) / f".tmp-{secrets.token_hex(8)}"
        try:
            fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump({"at": self.now().astimezone(timezone.utc).isoformat(), "entry": entry}, handle)
            os.replace(tmp, self._path(number))
        except OSError:
            try:
                os.unlink(tmp)
            except OSError:
                pass   # a cache that cannot be written only costs another `gh` call


def fetch_pr(number: int, gh: Callable[[int, float], Any], cache: PrCache | None, timeout: float,
             host: str = GITHUB_HOST) -> dict[str, Any]:
    """One PR entry: from the cache, else one `gh` call with `timeout`. `gh(number, timeout)`
    returns `gh pr view --json`'s document and raises on any failure; a failure is `unknown`,
    cached like an answer so a missing `gh` costs one call per 120 s. With no time left nothing
    is called and nothing is cached."""
    cached = cache.get(number) if cache else None
    if cached is not None:
        return cached
    if timeout <= 0:
        return pr_entry(number, None)
    try:
        entry = pr_entry(number, gh(number, min(GH_TIMEOUT, timeout)), host)
    except Exception:
        entry = pr_entry(number, None)
    if cache:
        cache.put(number, entry)
    return entry


def fetch_prs(numbers: list[int], gh: Callable[[int, float], Any], cache: PrCache | None, *,
              budget: float = GH_BUDGET, workers: int = GH_WORKERS,
              monotonic: Callable[[], float] = time.monotonic, host: str = GITHUB_HOST) -> dict[int, dict[str, Any]]:
    """The entries of several PRs, each asked once, at most `workers` at a time, every call
    bounded by the time left of one shared deadline."""
    unique = sorted(set(numbers))
    if not unique:
        return {}
    deadline = monotonic() + budget
    def one(number: int) -> dict[str, Any]:
        return fetch_pr(number, gh, cache, deadline - monotonic(), host)
    if workers <= 1 or len(unique) == 1:
        return {number: one(number) for number in unique}
    with ThreadPoolExecutor(max_workers=min(workers, len(unique))) as pool:
        return dict(zip(unique, pool.map(one, unique)))


# --- the cache folder and the `gh` call of `nogg` --------------------------------------------

def cache_for(home: str | Path, now: Callable[[], datetime], host: str = GITHUB_HOST, *,
              name: str = "console-pr") -> PrCache:
    """The private pull request cache of the canonical checkout `home`, keyed by its real path so two
    checkouts never share answers. `name` keeps the folder earlier releases used."""
    base = os.environ.get("XDG_CACHE_HOME") or str(Path.home() / ".cache")
    key = hashlib.sha256(os.path.realpath(home).encode("utf-8", "surrogateescape")).hexdigest()[:24]
    return PrCache(Path(base) / "nogging" / name / key, now=now, host=host)


def gh_pr_view(home: str | Path, number: int, timeout: float,
               on_path: Callable[[str], bool] = lambda name: shutil.which(name) is not None) -> Any:
    """`gh pr view <n> --json url,state,isDraft,statusCheckRollup`'s document, run in `home`; raises
    on any failure, `gh` missing included."""
    if not on_path("gh"):
        raise RuntimeError("gh is not installed")
    done = subprocess.run(["gh", "pr", "view", str(int(number)), "--json", "url,state,isDraft,statusCheckRollup"],
                          cwd=home, capture_output=True, encoding="utf-8", errors="replace",
                          timeout=timeout, stdin=subprocess.DEVNULL,
                          env={**os.environ, "GH_PROMPT_DISABLED": "1", "GH_NO_UPDATE_NOTIFIER": "1"})
    if done.returncode:
        raise RuntimeError("gh pr view failed")
    return json.loads(done.stdout[:1 << 20] or "null")
