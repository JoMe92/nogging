"""The `results` of `nogg api ticket` and the `nogg api evidence` verb (console-tickets Decision 9).

Read-only, like every `console_api_*` module: no import from scripts/nogg, every reader passed in.
The only file this module writes is the pull request cache in `nogg`'s own cache directory.

Untrusted input everywhere: the pull request number comes from a signal or a note anybody with
Beads access can write, so only digits are taken from it; `gh`'s answer is reduced to an allow-list
(an `https` URL, one of four states, one of five CI states); a summary is scrubbed like every
ticket text; a screenshot is served only when it is listed in the Bead's manifest and its bytes
still are the image type and size the manifest says.
"""
from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat as stat_module
import time
from typing import Any, Callable
from urllib.parse import urlsplit

import console_ticket_evidence as store
from spec_ids import COMMIT_RANGE

PR_REF = re.compile(r"\bPR #(\d{1,7})\b")
CACHE_SECONDS = 120
GH_TIMEOUT = 10
# All `gh` calls of one ticket read finish within this many seconds, run at most GH_WORKERS at a
# time; a call that would start after it is `unknown`. It stays well inside the Console client's
# 20 s timeout for `nogg api ticket`, so a slow or absent network never fails the ticket.
GH_BUDGET = 6
GH_WORKERS = 4
URL_LIMIT = 300
CI_STATES = ("passing", "failing", "pending", "none", "unknown")
PR_STATES = ("open", "merged", "closed", "draft", "unknown")
FAILING = frozenset({"FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"})
PENDING = frozenset({"PENDING", "EXPECTED", "QUEUED", "IN_PROGRESS", "WAITING", "REQUESTED"})


class UnknownEvidence(Exception):
    """A Bead id or hash that is malformed, not listed, or whose file no longer checks out."""


CRITERION_FILES = 100
CRITERION_FILE_BYTES = 256 * 1024
CRITERION_TOTAL_BYTES = 2 * 1024 * 1024
CRITERION_COUNT = 500
CRITERION_PATH = re.compile(r"^openspec/changes/[a-z0-9][a-z0-9-]{0,119}/specs/[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*/spec\.md$")


def _slug(value: str) -> str:
    value = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return value[:80].rstrip("-") or "criterion"


def criterion_snapshot(files: Any) -> list[dict[str, str]] | None:
    """Read criterion identities from bounded approved spec files. IDs are local, stable keys;
    no title matching is used to attach evidence."""
    if not isinstance(files, list) or len(files) > CRITERION_FILES:
        return None
    total, out = 0, []
    for entry in files:
        if not isinstance(entry, dict) or not isinstance(entry.get("path"), str) \
                or not CRITERION_PATH.fullmatch(entry["path"]) or ".." in entry["path"].split("/") \
                or not isinstance(entry.get("text"), str):
            return None
        path, source = entry["path"], entry["text"]
        size = len(source.encode("utf-8", "replace"))
        total += size
        if size > CRITERION_FILE_BYTES or total > CRITERION_TOTAL_BYTES:
            return None
        req, req_slug, scenarios = None, None, {}
        for raw in source.splitlines():
            head = re.match(r"^#{2,6}\s+(.+?)\s*#*\s*$", raw)
            if not head:
                continue
            title = head.group(1).strip()
            requirement = re.match(r"Requirement:\s*(.+)", title, re.I)
            scenario = re.match(r"Scenario:\s*(.+)", title, re.I)
            if requirement:
                req = requirement.group(1).strip()
                req_slug = _slug(req)
                scenarios = {}
                continue
            if scenario and req and req_slug:
                name = scenario.group(1).strip()
                slug = _slug(name)
                scenarios[slug] = scenarios.get(slug, 0) + 1
                suffix = f"-{scenarios[slug]}" if scenarios[slug] > 1 else ""
                out.append({"id": f"{path}#{req_slug}--{slug}{suffix}",
                            "requirement": req[:200], "title": name[:200]})
                if len(out) > CRITERION_COUNT:
                    return None
    return out


# --- the pull request -----------------------------------------------------------------------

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


# --- evidence on disk -----------------------------------------------------------------------

def bead_evidence(root: Path, bead: str, clean: Callable[[str], str | None]) -> dict[str, Any]:
    """The summary (scrubbed) and the screenshot list of one Bead; empty when it has none."""
    none = {"summary": None, "summary_at": None, "screenshots": [], "criteria": []}
    try:
        folder = store.open_bead(root, bead)
    except store.Refused:
        return none
    if folder is None:
        return none
    try:
        manifest = store.read_manifest(folder)
        summary, summary_at = None, None
        entry = manifest["summary"]
        if entry:
            raw = store.read_file(folder, f"{entry['sha256']}.txt", store.SUMMARY_LIMIT)
            if raw is not None and len(raw) <= store.SUMMARY_LIMIT:
                summary, summary_at = clean(raw.decode("utf-8", "replace")), entry["at"]
    finally:
        os.close(folder)
    shots = [{"sha256": s["sha256"], "type": s["type"], "size": s["size"], "at": s["at"]} for s in manifest["screenshots"]]
    criteria = manifest.get("criteria") if isinstance(manifest.get("criteria"), list) else []
    return {"summary": summary, "summary_at": summary_at, "screenshots": shots,
            "criteria": criteria[:store.CRITERION_LIMIT]}


@dataclass
class ResultSources:
    evidence_root: Path
    gh: Callable[[int, float], Any]
    clean: Callable[[str], str | None]
    cache: PrCache | None = None
    budget: float = GH_BUDGET
    workers: int = GH_WORKERS
    monotonic: Callable[[], float] = field(default=time.monotonic)
    host: str = GITHUB_HOST
    criteria: Callable[[str, str], list[dict[str, Any]]] | None = None
    now: Callable[[], datetime] = field(default=lambda: datetime.now(timezone.utc))
    # The check view of one Bead (`nogg bead checks`, agent-work-context Decision 7) from its
    # member entry and PR entry; None leaves `checks` out, a failure reads `null`.
    checks: Callable[[dict[str, Any], dict[str, Any] | None], dict[str, Any] | None] | None = None


# The local path of a checkout stays in the terminal: an answer names where, never the path.
CHECKS_DROPPED = ("checkout",)


def clean_tree(value: Any, clean: Callable[[str], str | None]) -> Any:
    """`value` with every string cleaned like ticket text and every `checkout` field dropped."""
    if isinstance(value, str):
        return clean(value)
    if isinstance(value, list):
        return [clean_tree(item, clean) for item in value]
    if isinstance(value, dict):
        return {key: clean_tree(item, clean) for key, item in value.items() if key not in CHECKS_DROPPED}
    return value


def checks_entry(src: ResultSources, item: dict[str, Any], pr: dict[str, Any] | None) -> dict[str, Any] | None:
    try:
        view = src.checks(item, pr)
    except Exception:   # one Bead's broken view never fails the ticket
        return None
    return clean_tree(view, src.clean) if isinstance(view, dict) else None


def results_data(beads: list[dict[str, Any]], src: ResultSources) -> dict[str, Any]:
    """The `results` section: per Bead of the change (`bead_id`, `notes`, `signal`, and for the
    check view `record` and `decision`), its PR with URL, state and CI state, its summary, its
    screenshots and its `checks`. Never raises for `gh` or a check view."""
    wanted = []
    for item in beads:
        bead_id = item.get("bead_id")
        if isinstance(bead_id, str) and store.BEAD_ID.fullmatch(bead_id):
            wanted.append((item, bead_id, pr_number(item.get("signal"), item.get("notes"))))
    prs = fetch_prs([n for _, _, n in wanted if n], src.gh, src.cache, budget=src.budget, workers=src.workers,
                    monotonic=src.monotonic, host=src.host)
    out = []
    change = next((item.get("change") for item in beads if isinstance(item.get("change"), str)), None)
    revision = next((item.get("approved_revision") for item in beads
                     if isinstance(item.get("approved_revision"), str)), None)
    for item, bead_id, number in wanted:
        entry = {"bead_id": bead_id, "pr": prs.get(number) if number else None}
        entry.update(bead_evidence(src.evidence_root, bead_id, src.clean))
        if src.checks is not None:
            entry["checks"] = checks_entry(src, item, entry["pr"])
        out.append(entry)
    result = {"pr_host": src.host, "beads": out}
    if change and revision and src.criteria is not None:
        try:
            criteria = src.criteria(change, revision)
        except Exception:
            criteria = None
        result["criteria"] = clean_tree(criteria_view(criteria, out, revision, src.now()), src.clean)
        result["approved_revision"] = revision
    return result


def criteria_view(criteria: Any, beads: list[dict[str, Any]], revision: str,
                  now: datetime) -> list[dict[str, Any]] | None:
    """Join explicit references to exact approved identities. A newer/older revision, PR CI,
    and an unlinked summary cannot satisfy a criterion."""
    if not isinstance(criteria, list) or not COMMIT_RANGE.fullmatch(revision):
        return None
    evidence = []
    for bead in beads:
        for item in bead.get("criteria", []):
            if not isinstance(item, dict):
                continue
            at = item.get("at")
            try:
                age = max(0, int((now - datetime.fromisoformat(at.replace("Z", "+00:00"))).total_seconds())) \
                    if isinstance(at, str) else None
            except (ValueError, TypeError):
                age = None
            evidence.append({**item, "bead_id": bead["bead_id"], "age_seconds": age})
    rows = []
    for criterion in criteria[:CRITERION_COUNT]:
        if not isinstance(criterion, dict) or not isinstance(criterion.get("id"), str):
            continue
        linked = [item for item in evidence if item.get("id") == criterion["id"]]
        current = [item for item in linked if item.get("tested_revision") == revision]
        outcomes = {item.get("result") for item in current}
        status = ("conflicting" if len(outcomes) > 1 else "failed" if "failed" in outcomes else
                  "current" if "passed" in outcomes else "superseded" if linked else "absent")
        rows.append({"id": criterion["id"], "requirement": criterion.get("requirement", ""),
                     "title": criterion.get("title", ""), "status": status,
                     "reason": {"absent": "No evidence explicitly references this criterion.",
                                "superseded": "Evidence is linked only to an earlier revision.",
                                "failed": "Current-revision evidence reports a failure.",
                                "conflicting": "Current-revision evidence reports conflicting results.",
                                "current": "Passing evidence names this approved revision."}[status],
                     "evidence": linked[:20]})
    return rows


def evidence_data(root: Path, bead: Any, sha256: Any) -> dict[str, Any]:
    """The `data` of `nogg api evidence <bead> <sha256>`: a listed screenshot's type, size and
    base64 bytes after its size, magic bytes and hash are checked again."""
    if not isinstance(bead, str) or not store.BEAD_ID.fullmatch(bead):
        raise UnknownEvidence("malformed Bead id")
    if not isinstance(sha256, str) or not store.SHA256.fullmatch(sha256):
        raise UnknownEvidence("malformed hash")
    try:
        folder = store.open_bead(root, bead)
    except store.Refused:
        raise UnknownEvidence("the evidence directory is not a plain directory") from None
    if folder is None:
        raise UnknownEvidence("no evidence")
    try:
        listed = next((s for s in store.read_manifest(folder)["screenshots"] if s["sha256"] == sha256), None)
        if listed is None:
            raise UnknownEvidence("not listed")
        data = store.read_file(folder, f"{sha256}.{store.EXTENSIONS[listed['type']]}", store.SHOT_LIMIT)
    finally:
        os.close(folder)
    if data is None or len(data) > store.SHOT_LIMIT or store.sniff(data) != listed["type"] \
            or hashlib.sha256(data).hexdigest() != sha256:
        raise UnknownEvidence("the file no longer checks out")
    return {"bead_id": bead, "sha256": sha256, "type": listed["type"], "size": len(data),
            "data": base64.b64encode(data).decode("ascii")}
