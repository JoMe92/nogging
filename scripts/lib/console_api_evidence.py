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
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import os
from pathlib import Path
import re
import time
from typing import Any, Callable

import console_ticket_evidence as store
from spec_ids import COMMIT_RANGE

from pull_request import (  # noqa: F401 - moved there (t3-remove-console Decision 1), read here as before
    PR_REF, CACHE_SECONDS, GH_TIMEOUT, GH_BUDGET, GH_WORKERS, URL_LIMIT, CI_STATES, PR_STATES, FAILING, PENDING,
    pr_number, GITHUB_HOST, HOST, pr_host, safe_url, ci_state, pr_state, pr_entry, PrCache, fetch_pr, fetch_prs)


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
