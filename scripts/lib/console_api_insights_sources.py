"""Bounded, private source readers for ``nogg api insights``.

The API owns the allow-listed projections. Slow git and token facts are reduced
before they are cached; cache files contain no people fields or raw usage data.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import re
import subprocess
import time
from pathlib import Path
from typing import Any, Callable

import console_api_evidence as evidence
import dashboard_cache as cache
import dashboard_model as model
import token_usage_report as report

GIT_BUDGET = 6.0
TOKEN_BUDGET = 6.0
REFS = ("for-each-ref", "--format=%(objectname) %(refname)", "refs/heads", "refs/remotes", "refs/tags")
BEAD_TOKEN = re.compile(r"\[([A-Za-z][A-Za-z0-9_-]*-[A-Za-z0-9.]+)\]")
MAX_CACHE_BYTES = 64 * 1024 * 1024


def _git(home: str | Path, run: Callable[..., Any], timeout: float, *args: str, stdin: str | None = None):
    try:
        options = {"capture_output": True, "text": True, "encoding": "utf-8", "errors": "replace",
                   "timeout": max(0.001, timeout)}
        if stdin is None:
            options["stdin"] = subprocess.DEVNULL
        else:
            options["input"] = stdin
        result = run(["git", "-C", str(home), "-c", "core.quotePath=false", *args], **options)
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    return result.stdout if result.returncode == 0 else None


def refs_hash(home: str | Path, run=subprocess.run) -> str | None:
    listing = _git(home, run, GIT_BUDGET, *REFS)
    return hashlib.sha256(listing.encode()).hexdigest() if listing is not None else None


def _private_cache(home: str | Path, cache_dir: str | Path, now):
    key = hashlib.sha256(str(Path(home).resolve()).encode()).hexdigest()[:24]
    return evidence.PrCache(Path(cache_dir) / "console-insights" / key, now)


def _commit_rows(home, run, remaining):
    listing = _git(home, run, remaining(), "log", "--branches", "--remotes", "--tags", "--no-merges",
                   "--format=%H%x1f%at%x1f%s")
    if listing is None:
        return None
    # Cherry-picked and rebased copies have a different SHA but the same source
    # timestamp and subject. Pick one stable SHA so they count once.
    unique = {}
    for line in listing.splitlines():
        parts = line.split("\x1f", 2)
        if len(parts) != 3 or not parts[1].isdigit():
            continue
        sha, stamp, subject = parts
        signature = (stamp, subject)
        if signature not in unique or sha < unique[signature][0]:
            unique[signature] = (sha, stamp, subject)
    return sorted(unique.values(), key=lambda row: (int(row[1]), row[0]))


def _numstat(home, sha, run, timeout):
    raw = _git(home, run, timeout, "show", "--format=", "--numstat", "--find-renames", sha)
    if raw is None:
        return None
    production = tests = 0
    for line in raw.splitlines():
        parts = line.split("\t", 2)
        if len(parts) != 3 or not parts[0].isdigit() or not parts[1].isdigit():
            continue
        kind = report.classify_path(report.numstat_path(parts[2]))
        lines = int(parts[0]) + int(parts[1])
        if kind == "production":
            production += lines
        elif kind == "test":
            tests += lines
    return production, tests


def read_git(home: str | Path, cache_dir: str | Path, clean: Callable[[str], str | None], *,
             run=subprocess.run, clock=time.monotonic, now=lambda: dt.datetime.now(dt.timezone.utc)) -> dict:
    """Refresh facts when refs move; count as many missing commits as six seconds allow."""
    refs = refs_hash(home, run)
    if refs is None:
        raise cache.SourceError("error")
    saved = _private_cache(home, cache_dir, now)
    loaded = saved.read_document("git.json", limit=MAX_CACHE_BYTES)
    doc = loaded[0] if loaded and set(loaded[0]) == {"refs_hash", "rows", "counted", "total", "tokenless", "at"} else None
    if doc and doc["refs_hash"] == refs and doc["counted"] >= doc["total"]:
        return {key: doc[key] for key in ("rows", "counted", "total", "tokenless")} | {"state": "fresh"}

    start = clock()
    def remaining():
        left = GIT_BUDGET - (clock() - start)
        if left <= 0:
            raise TimeoutError
        return left
    commits = _commit_rows(home, run, remaining)
    if commits is None:
        raise cache.SourceError("error")
    if not commits:
        raise cache.Absent()
    previous = {row.get("identity"): row for row in (doc or {}).get("rows", []) if isinstance(row, dict)}
    rows = []
    tokenless = 0
    counted = 0
    for sha, stamp, subject in commits:
        identity = hashlib.sha256(f"{stamp}\x1f{subject}".encode()).hexdigest()
        tokens = list(dict.fromkeys(BEAD_TOKEN.findall(subject)))
        if not tokens:
            tokenless += 1
        row = previous.get(identity)
        if row is None:
            try:
                stats = _numstat(home, sha, run, remaining())
            except TimeoutError:
                break
            if stats is None:
                break
            row = {"identity": identity, "sha": sha, "at": dt.datetime.fromtimestamp(int(stamp), dt.timezone.utc).isoformat().replace("+00:00", "Z"),
                   "subject": clean(subject) or "",
                   "beads": tokens, "production_lines": stats[0], "test_lines": stats[1]}
        rows.append(row)
        counted += 1
    partial = counted < len(commits)
    snapshot = {"state": "partial" if partial else "fresh", "rows": rows, "counted": counted,
                "total": len(commits), "tokenless": tokenless}
    saved.write_document("git.json", {"refs_hash": refs, "rows": rows, "counted": counted,
                                       "total": len(commits), "tokenless": tokenless})
    return snapshot


def _budget(rep, clock):
    until = clock() + TOKEN_BUDGET
    def left():
        value = until - clock()
        if value <= 0:
            raise rep.StoreTimeout("usage read passed its cap", TOKEN_BUDGET)
        return value
    return left


def read_tokens(collect_store, usage_report_module, cache_dir: str | Path, *,
                clock=time.monotonic, now=lambda: dt.datetime.now(dt.timezone.utc)) -> tuple[dict | None, str | None]:
    """Read reduced usage only after collector status advances; preserve cache on busy/error."""
    store = collect_store()
    path = store.root / "collector/status.json"
    try:
        status = json.loads(path.read_text())
        collected = status.get("last_success_at") if isinstance(status, dict) else None
    except (OSError, ValueError):
        collected = None
    saved = _private_cache(store.root, cache_dir, now)
    loaded = saved.read_document("tokens.json", limit=MAX_CACHE_BYTES)
    doc = loaded[0] if loaded and set(loaded[0]) == {"collected_at", "snapshot", "at"} else None
    if doc and doc["collected_at"] == collected:
        return doc["snapshot"], None
    if not collected or not (store.database / ".dolt").exists():
        return (doc["snapshot"], "stale") if doc else (None, "absent")
    rep = usage_report_module()
    try:
        with store.read_lease():
            meta, facts = rep.load_facts(store, timeout=_budget(rep, clock))
    except rep.LeaseAbsent:
        return (doc["snapshot"], "stale") if doc else (None, "absent")
    except rep.LeaseBusy:
        return (doc["snapshot"], "busy") if doc else (None, "busy")
    except Exception:
        return (doc["snapshot"], "stale") if doc else (None, "unavailable")
    if meta is None:
        return (doc["snapshot"], "stale") if doc else (None, "absent")
    start, end = rep.WHOLE_HISTORY
    view = rep.usage_views(facts, start, end)
    bead_report = rep.report(facts, meta, start, end, "bead", {}, now())
    snapshot = {"by_bead": {item["bead"]: item["work"] for item in bead_report["beads"]
                            if item.get("events") and item.get("bead") and model.BEAD_ID.fullmatch(item["bead"])},
                "by_day": view["by_day"], "by_model": {model.scrub(name): work for name, work in view["by_model"].items()}, "floors": view["floors"],
                "partial": view["partial"], "pending_batches": len(list((store.root / "collector/spool").glob("*.json")))}
    saved.write_document("tokens.json", {"collected_at": collected, "snapshot": snapshot})
    return snapshot, None
