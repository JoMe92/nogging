"""`nogg api delivery`: pull requests, CI and tests (console-observability Decision 7).

Like the other `console_api_*` modules this one imports nothing from scripts/nogg: the CLI hands in
every reader, so the data contract stays testable and nothing here can write, fetch or probe. The
only file it writes is the delivery document in `nogg`'s own cache directory (the pull request
cache's folder and file rules, `PrCache.read_document`).

One cache fill is the whole network cost of the page: one `gh pr list` call for the open and the
recently merged pull requests against `develop` and one `gh run list` call for the latest run on
`develop`, both bounded by one deadline and kept together for 60 seconds. Many browsers, or the
"Needs you" list, read the same document. The "Needs you" reader (`cached_open_pulls`) never fills
it: it reads what the page's last fill left and says `not_read` when there is nothing recent.

Every section is `{"state": "ok", ...}` or `{"state": "unavailable", "error": "<code>"}`. A missing
or unauthenticated `gh` makes `pulls`, `merged` and `develop_ci` unavailable with `gh_unavailable`;
`tests` and `sync` still answer.

Privacy: everything from a pull request is reduced to an allow-list. A title is cleaned like every
ticket text, a link must be an `https://` pull request link on the one configured host, and no
author, owner or e-mail address is ever asked for or kept.
"""
from __future__ import annotations

from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
import re
from typing import Any, Callable

import console_api_evidence as evidence
import console_api_tickets as tk

DOCUMENT = "delivery.json"
CACHE_SECONDS = 60          # one fill serves every reader for this long
CI_READ_SECONDS = 600       # "Needs you" reads a fill of this age or younger, and never makes one
BUDGET = 7.0                # both `gh` calls finish within this, inside the verb's 8 seconds
OPEN_CAP = 50
MERGED_LISTED = 10
TREND_DAYS = 7
TITLE_LIMIT = 200
GH_UNAVAILABLE = "gh_unavailable"
NOT_READ = "not_read"
SECTIONS = ("pulls", "merged", "develop_ci", "tests", "sync")
STAGE_ORDER = ("changed", "commit", "bead", "full")
TOKEN = re.compile(r"\[([A-Za-z][A-Za-z0-9]*-[A-Za-z0-9.]{1,40})\]")
BEAD_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")
BRANCH = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$")
SHA = re.compile(r"^[0-9a-f]{7,64}$")


class NotCached(Exception):
    """The delivery document is absent or too old for a reader that never calls `gh`."""


class GhUnavailable(Exception):
    """`gh` is missing, unauthenticated or failed: the pull request sections cannot be read."""


@dataclass
class DeliverySources:
    """The readers of one read. A reader that cannot answer raises; nothing here writes except the
    cache. `gh_pulls(timeout)` is `gh pr list --json`'s rows, `gh_runs(timeout)` is `gh run list
    --json`'s rows of `develop`; `tests()` the test run records of the window (`stage`, `status`,
    `at`, `wait_seconds`); `sync()` is `{"ahead": n, "behind": n}` of local refs only."""
    gh_pulls: Callable[[float], Any]
    gh_runs: Callable[[float], Any]
    tests: Callable[[], list]
    sync: Callable[[], dict]
    clean: Callable[[str], str | None]
    cache: evidence.PrCache | None = None
    host: str = evidence.GITHUB_HOST
    now: Callable[[], datetime] = field(default_factory=lambda: (lambda: datetime.now(timezone.utc)))


def _unavailable(error: str) -> dict[str, str]:
    return {"state": "unavailable", "error": error}


def _time(value: Any) -> str | None:
    return tk._iso(tk._parse_time(value)) if isinstance(value, str) else None


def _count(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


# --- the pull requests ----------------------------------------------------------------------

def infer_prefix(titles: list[str]) -> str | None:
    """The Bead prefix of this repository: the one most pull request titles carry in `[...]`."""
    counts = Counter(match.group(1).split("-", 1)[0].upper() for title in titles for match in TOKEN.finditer(title))
    return counts.most_common(1)[0][0] if counts else None


def bead_token(title: str, branch: str | None, prefix: str | None) -> str | None:
    """The Bead a pull request is for: the `[<id>]` token of its title, else `<prefix>-<id>` in its
    branch name. Only a well-formed id is returned, so it is safe in a Console address."""
    found = TOKEN.search(title)
    if found and BEAD_ID.fullmatch(found.group(1)):
        return found.group(1)
    if prefix and branch:
        named = re.search(rf"(?<![A-Za-z0-9]){re.escape(prefix)}-([A-Za-z0-9]{{2,12}})(?![A-Za-z0-9])", branch, re.I)
        if named:
            return f"{prefix}-{named.group(1).lower()}"
    return None


def _entry(row: dict[str, Any], number: int, src: DeliverySources, prefix: str | None) -> dict[str, Any]:
    raw_title = row.get("title") if isinstance(row.get("title"), str) else ""
    branch = row.get("headRefName")
    branch = branch if isinstance(branch, str) and BRANCH.fullmatch(branch) else None
    return {"number": number, "title": src.clean(raw_title) or f"Pull request #{number}", "branch": branch,
            "bead": bead_token(raw_title, branch, prefix),
            "url": evidence.safe_url(row.get("url"), number, src.host)}


def reduce_pulls(rows: Any, src: DeliverySources) -> tuple[dict[str, Any], dict[str, Any]]:
    """The `pulls` and `merged` sections from `gh pr list --state all --base develop --json`'s rows."""
    if not isinstance(rows, list):
        raise GhUnavailable("gh pr list printed no list")
    rows = [row for row in rows if isinstance(row, dict) and _count(row.get("number")) is not None]
    prefix = infer_prefix([row["title"] for row in rows if isinstance(row.get("title"), str)])
    opened, merged = [], []
    for row in rows:
        state = str(row.get("state") or "").upper()
        if row.get("baseRefName") not in (None, "develop") or state not in ("OPEN", "MERGED"):
            continue
        entry = _entry(row, row["number"], src, prefix)
        if state == "OPEN":
            opened.append({**entry, "draft": row.get("isDraft") is True,
                           "ci": evidence.ci_state(row.get("statusCheckRollup")),
                           "updated_at": _time(row.get("updatedAt"))})
        else:
            merged.append({**entry, "merged_at": _time(row.get("mergedAt"))})
    opened.sort(key=lambda e: (e["updated_at"] is None, e["updated_at"] or "", e["number"]), reverse=True)
    merged.sort(key=lambda e: (e["merged_at"] is None, e["merged_at"] or "", e["number"]), reverse=True)
    return ({"state": "ok", "total": len(opened), "items": opened[:OPEN_CAP]},
            {"state": "ok", "items": merged[:MERGED_LISTED]})


def reduce_run(rows: Any) -> dict[str, Any]:
    """The `develop_ci` section from `gh run list --branch develop --json`'s rows: the check state
    of every workflow run of the newest commit that has one."""
    if not isinstance(rows, list):
        raise GhUnavailable("gh run list printed no list")
    runs = [r for r in rows if isinstance(r, dict) and isinstance(r.get("headSha"), str) and SHA.fullmatch(r["headSha"])]
    stamped = [(tk._parse_time(r.get("createdAt")), r) for r in runs]
    stamped = [(at, r) for at, r in stamped if at is not None]
    if not stamped:
        return {"state": "ok", "ci": "none", "at": None, "commit": None, "runs": 0}
    newest = max(stamped, key=lambda pair: pair[0])[1]["headSha"]
    mine = [(at, r) for at, r in stamped if r["headSha"] == newest]
    rollup = [{"status": r.get("status"), "conclusion": r.get("conclusion")} for _, r in mine]
    return {"state": "ok", "ci": evidence.ci_state(rollup), "at": tk._iso(max(at for at, _ in mine)),
            "commit": newest[:7], "runs": len(mine)}


def fetch(src: DeliverySources) -> dict[str, Any]:
    """One fill: the two `gh` calls, in parallel, each with the time left of one deadline. A call
    that fails makes only its own sections unavailable."""
    timeout = min(float(evidence.GH_TIMEOUT), BUDGET)

    def pulls():
        return reduce_pulls(src.gh_pulls(timeout), src)

    def run():
        return reduce_run(src.gh_runs(timeout))

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = (pool.submit(pulls), pool.submit(run))
    doc: dict[str, Any] = {}
    try:
        doc["pulls"], doc["merged"] = futures[0].result()
    except Exception:
        doc["pulls"] = doc["merged"] = _unavailable(GH_UNAVAILABLE)
    try:
        doc["develop_ci"] = futures[1].result()
    except Exception:
        doc["develop_ci"] = _unavailable(GH_UNAVAILABLE)
    return doc


# --- the cache ------------------------------------------------------------------------------

def _sane_entry(value: Any, kind: str, host: str) -> dict[str, Any] | None:
    """One cached entry again through the allow-list, or None: a cache file is not trusted."""
    if not isinstance(value, dict):
        return None
    number, title = _count(value.get("number")), value.get("title")
    if number is None or not isinstance(title, str) or len(title) > 1024:
        return None
    branch, bead = value.get("branch"), value.get("bead")
    entry = {"number": number, "title": title[:TITLE_LIMIT],
             "branch": branch if isinstance(branch, str) and BRANCH.fullmatch(branch) else None,
             "bead": bead if isinstance(bead, str) and BEAD_ID.fullmatch(bead) else None,
             "url": evidence.safe_url(value.get("url"), number, host)}
    if kind == "open":
        if value.get("ci") not in evidence.CI_STATES or not isinstance(value.get("draft"), bool):
            return None
        return {**entry, "draft": value["draft"], "ci": value["ci"], "updated_at": _time(value.get("updated_at"))}
    return {**entry, "merged_at": _time(value.get("merged_at"))}


def _sane_section(name: str, value: Any, host: str) -> dict[str, Any] | None:
    if not isinstance(value, dict):
        return None
    if value.get("state") == "unavailable":
        return _unavailable(GH_UNAVAILABLE)
    if value.get("state") != "ok":
        return None
    if name == "develop_ci":
        commit, ci = value.get("commit"), value.get("ci")
        runs = _count(value.get("runs"))
        if ci not in evidence.CI_STATES or runs is None or not (commit is None or (isinstance(commit, str) and SHA.fullmatch(commit))):
            return None
        return {"state": "ok", "ci": ci, "at": _time(value.get("at")), "commit": commit, "runs": runs}
    items = value.get("items")
    if not isinstance(items, list):
        return None
    kind = "open" if name == "pulls" else "merged"
    clean_items = [_sane_entry(item, kind, host) for item in items[:OPEN_CAP]]
    if any(item is None for item in clean_items):
        return None
    if name == "pulls":
        total = _count(value.get("total"))
        return {"state": "ok", "total": total if total is not None else len(clean_items), "items": clean_items}
    return {"state": "ok", "items": clean_items[:MERGED_LISTED]}


def _read_cached(src: DeliverySources, max_age: float) -> tuple[dict[str, Any], datetime] | None:
    """The cached document when it is no older than `max_age` and every part of it checks out."""
    if src.cache is None:
        return None
    stored = src.cache.read_document(DOCUMENT)
    if stored is None:
        return None
    doc, age = stored
    if age >= max_age:
        return None
    sections = {name: _sane_section(name, doc.get(name), src.host) for name in ("pulls", "merged", "develop_ci")}
    if any(section is None for section in sections.values()):
        return None
    return sections, src.now() - timedelta(seconds=age)


def _document(src: DeliverySources) -> tuple[dict[str, Any], datetime]:
    """The delivery document: from the cache while it is fresh, else one fill, kept for the next
    reader. Returns the three `gh` sections and when they were read."""
    cached = _read_cached(src, CACHE_SECONDS)
    if cached is not None:
        return cached
    doc = fetch(src)
    if src.cache is not None:
        src.cache.write_document(DOCUMENT, doc)
    return doc, src.now()


def read_github(src: DeliverySources) -> tuple[dict[str, Any], datetime]:
    """The three `gh` sections and when they were read, through the shared cache: for the other
    verbs that show a section of the same document (`nogg api release`)."""
    return _document(src)


def cached_open_pulls(cache: evidence.PrCache | None, now: Callable[[], datetime],
                      host: str = evidence.GITHUB_HOST) -> list[dict[str, Any]]:
    """The open pull requests of the latest fill, for the "Needs you" list: no `gh` call, ever.
    Raises `NotCached` when nothing recent was read and `GhUnavailable` when the fill could not."""
    probe = DeliverySources(gh_pulls=lambda _t: [], gh_runs=lambda _t: [], tests=list, sync=dict,
                            clean=lambda text: text, cache=cache, host=host, now=now)
    found = _read_cached(probe, CI_READ_SECONDS)
    if found is None:
        raise NotCached("no recent delivery read")
    pulls = found[0]["pulls"]
    if pulls["state"] != "ok":
        raise GhUnavailable("gh could not list the pull requests")
    return pulls["items"]


# --- tests and sync -------------------------------------------------------------------------

def tests_section(records: list, now: datetime, days: int = TREND_DAYS) -> dict[str, Any]:
    """The test-run trend of the last `days` days: runs and failures per day and per stage, and the
    time the runs waited for a slot (`wait_seconds`)."""
    start = now - timedelta(days=days)
    stages: dict[str, dict[str, Any]] = {}
    daily: dict[str, dict[str, int]] = {}
    for record in records:
        if not isinstance(record, dict) or record.get("status") not in ("passed", "failed"):
            continue
        at = tk._parse_time(record.get("at"))
        stage = record.get("stage")
        if at is None or not isinstance(stage, str) or not (start <= at <= now + timedelta(seconds=1)):
            continue
        wait = record.get("wait_seconds")
        wait = float(wait) if isinstance(wait, (int, float)) and not isinstance(wait, bool) and wait >= 0 else 0.0
        failed = record["status"] == "failed"
        row = stages.setdefault(stage[:20], {"stage": stage[:20], "runs": 0, "failures": 0, "waited_runs": 0,
                                             "wait_seconds_total": 0.0, "wait_seconds_max": 0.0})
        row["runs"] += 1
        row["failures"] += failed
        row["waited_runs"] += wait >= 1
        row["wait_seconds_total"] = round(row["wait_seconds_total"] + wait, 1)
        row["wait_seconds_max"] = round(max(row["wait_seconds_max"], wait), 1)
        day = daily.setdefault(at.astimezone(timezone.utc).date().isoformat(), {"runs": 0, "failures": 0})
        day["runs"] += 1
        day["failures"] += failed
    order = {name: index for index, name in enumerate(STAGE_ORDER)}
    rows = sorted(stages.values(), key=lambda row: (order.get(row["stage"], len(order)), row["stage"]))
    return {"state": "ok", "days": days, "runs": sum(r["runs"] for r in rows),
            "failures": sum(r["failures"] for r in rows), "stages": rows,
            "daily": [{"day": day, **counts} for day, counts in sorted(daily.items())]}


def sync_section(src: DeliverySources) -> dict[str, Any]:
    state = src.sync()
    ahead, behind = _count(state.get("ahead")), _count(state.get("behind"))
    if ahead is None or behind is None:
        raise ValueError("develop's counts are not counts")
    return {"state": "ok", "ahead": ahead, "behind": behind}


# --- the verb -------------------------------------------------------------------------------

def delivery_data(src: DeliverySources) -> dict[str, Any]:
    """The `data` of `nogg api delivery`."""
    sections: dict[str, Any] = {}
    read_at: datetime | None = None
    try:
        gh_sections, read_at = _document(src)
        sections.update(gh_sections)
    except Exception:
        for name in ("pulls", "merged", "develop_ci"):
            sections[name] = _unavailable("source_error")
    for name, reader in (("tests", lambda: tests_section(src.tests(), src.now().astimezone(timezone.utc))),
                         ("sync", lambda: sync_section(src))):
        try:
            sections[name] = reader()
        except Exception:
            sections[name] = _unavailable("source_error")
    return {"pr_host": src.host, "github_read_at": tk._iso(read_at) if read_at else None,
            "sections": {name: sections[name] for name in SECTIONS}}
