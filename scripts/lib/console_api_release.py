"""`nogg api release`: the release checklist's facts (console-observability Decision 10).

Like the other `console_api_*` modules this one imports nothing from scripts/nogg: the CLI hands in
every reader, so the data contract stays testable and nothing here can write, fetch or probe. The
verb reports facts, never a verdict: it says nothing about whether a release is ready, and the page
derives each check's level from these sections. The only file it can write is the delivery document
in `nogg`'s own cache directory, through the delivery module it shares `develop_ci` and `sync` with
(one cache fill serves the Delivery page, "Needs you" and this page).

Sections, each `{"state": "ok", ...}` or `{"state": "unavailable", "error": "<code>"}`; a failing
source makes only its own section unavailable:

- `tag`: the latest version tag reachable from `develop`, its date, and the commits on `develop`
  since it (merge commits left out) counted as `feat`, `fix` and `other` by their Conventional
  Commit type;
- `changelog`: the entries under `## [Unreleased]` in `CHANGELOG.md`, at most 200, as text;
- `archive`: the changes whose mapped Beads are all closed (the rule of `nogg doctor`);
- `acceptance`: per active change the state of its newest acceptance report, `none`, `unsigned`
  or `signed`;
- `develop_ci` and `sync`: as in the delivery verb.

Privacy: a changelog line is cleaned like every ticket text and an e-mail address in it is
replaced; no commit subject, author or owner is returned, only counts.
"""
from __future__ import annotations

from dataclasses import dataclass
import console_ids
import re
from typing import Any, Callable

import console_api_attention as attention
import console_api_delivery as delivery
import console_api_tickets as tk

SECTIONS = ("tag", "changelog", "archive", "acceptance", "develop_ci", "sync")
CHANGELOG_LINES = 200
LINE_LIMIT = 400
LIST_CAP = 100
TAG = re.compile(r"^v\d+\.\d+\.\d+[A-Za-z0-9.+-]{0,40}$")
COMMIT_TYPE = re.compile(r"^([A-Za-z]+)(?:\([^)]*\))?!?:")
CHANGE_NAME = console_ids.CHANGE_NAME
UNRELEASED = re.compile(r"^##\s*\[Unreleased\]", re.I)
EMAIL = re.compile(r"[^\s<>()\[\]\"',;]+@[^\s<>()\[\]\"',;]+\.[A-Za-z]{2,}")
ACCEPTANCE_STATES = ("none", "unsigned", "signed")


@dataclass
class ReleaseSources:
    """The readers of one read. `tag()` is `{"tag": "<name>" | None, "date": "<iso>" | None,
    "subjects": [one commit subject per non-merge commit since the tag]}`; `changelog()` the text
    of `CHANGELOG.md`; `archive()` the names of changes ready to archive; `changes()` the names
    of the active changes; `acceptance()` `[{"file", "text"}]` of `docs/acceptance/*.md`."""
    delivery: delivery.DeliverySources
    tag: Callable[[], dict]
    changelog: Callable[[], str]
    archive: Callable[[], list]
    changes: Callable[[], list]
    acceptance: Callable[[], list]
    clean: Callable[[str], str | None]


def _unavailable(error: str) -> dict[str, str]:
    return {"state": "unavailable", "error": error}


# --- the tag --------------------------------------------------------------------------------

def commit_type(subject: str) -> str:
    """`feat`, `fix` or `other`: the Conventional Commit type of one subject."""
    found = COMMIT_TYPE.match(subject.strip()) if isinstance(subject, str) else None
    kind = found.group(1).lower() if found else ""
    return kind if kind in ("feat", "fix") else "other"


def tag_section(src: ReleaseSources) -> dict[str, Any]:
    found = src.tag()
    name = found.get("tag")
    if name is None:
        return {"state": "ok", "tag": None, "date": None, "commits": 0, "feat": 0, "fix": 0, "other": 0}
    if not isinstance(name, str) or not TAG.fullmatch(name):
        raise ValueError("the latest tag is not a version tag")
    counts = {"feat": 0, "fix": 0, "other": 0}
    subjects = [s for s in found.get("subjects", []) if isinstance(s, str)]
    for subject in subjects:
        counts[commit_type(subject)] += 1
    date = found.get("date")
    return {"state": "ok", "tag": name, "date": tk._iso(tk._parse_time(date)) if isinstance(date, str) and tk._parse_time(date) else None,
            "commits": len(subjects), **counts}


# --- the changelog --------------------------------------------------------------------------

def unreleased_lines(text: str) -> list[tuple[str, str]]:
    """The logical lines under `## [Unreleased]`: `("heading", "### Added")` and `("entry",
    "<bullet text>")`, a wrapped bullet joined into one entry. Nothing before the section or from
    the next `## ` heading on is read."""
    inside, items = False, []
    for raw in text.splitlines():
        if UNRELEASED.match(raw):
            inside = True
            continue
        if not inside:
            continue
        if raw.startswith("## "):
            break
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#"):
            items.append(("heading", line))
        elif raw.startswith(("- ", "* ")):
            items.append(("entry", line[2:].strip()))
        elif items and items[-1][0] == "entry":
            items[-1] = ("entry", f"{items[-1][1]} {line}")
        else:
            items.append(("entry", line))
    return items


def changelog_section(src: ReleaseSources) -> dict[str, Any]:
    items = []
    for kind, text in unreleased_lines(src.changelog()):
        cleaned = src.clean(EMAIL.sub("[address]", text[:LINE_LIMIT * 4]))
        if cleaned:
            items.append({"kind": kind, "text": cleaned[:LINE_LIMIT]})
    entries = sum(1 for item in items if item["kind"] == "entry")
    return {"state": "ok", "entries": entries, "lines": items[:CHANGELOG_LINES],
            "truncated": len(items) > CHANGELOG_LINES}


# --- archive and acceptance -----------------------------------------------------------------

def _names(values: list) -> list[str]:
    return sorted({value for value in values if isinstance(value, str) and CHANGE_NAME.fullmatch(value)})


def archive_section(src: ReleaseSources) -> dict[str, Any]:
    ready = _names(src.archive())
    return {"state": "ok", "ready": ready[:LIST_CAP], "total": len(ready)}


def report_state(text: str) -> str:
    """`signed` when a `Signed-off-by:` line has a value, else `unsigned`."""
    return "signed" if any(value.strip() for value in attention.SIGNED_OFF.findall(text)) else "unsigned"


def acceptance_section(src: ReleaseSources) -> dict[str, Any]:
    """Per active change its newest report (by the date in the file name): `none`, `unsigned` or `signed`."""
    newest: dict[str, tuple[str, dict]] = {}
    for report in src.acceptance():
        if not isinstance(report, dict) or not isinstance(report.get("file"), str) or not isinstance(report.get("text"), str):
            continue
        named = attention.ACCEPTANCE_NAME.match(report["file"])
        if named and (named.group(2) not in newest or named.group(1) > newest[named.group(2)][0]):
            newest[named.group(2)] = (named.group(1), report)
    items = []
    for change in _names(src.changes()):
        if change in newest:
            report = newest[change][1]
            items.append({"change": change, "state": report_state(report["text"]), "report": report["file"]})
        else:
            items.append({"change": change, "state": "none", "report": None})
    counts = {state: sum(1 for item in items if item["state"] == state) for state in ACCEPTANCE_STATES}
    return {"state": "ok", "total": len(items), **counts, "items": items[:LIST_CAP]}


# --- the verb -------------------------------------------------------------------------------

def release_data(src: ReleaseSources) -> dict[str, Any]:
    """The `data` of `nogg api release`."""
    sections: dict[str, Any] = {}
    read_at = None
    try:
        gh_sections, read_at = delivery.read_github(src.delivery)
        sections["develop_ci"] = gh_sections["develop_ci"]
    except Exception:
        sections["develop_ci"] = _unavailable("source_error")
    readers = {
        "tag": lambda: tag_section(src),
        "changelog": lambda: changelog_section(src),
        "archive": lambda: archive_section(src),
        "acceptance": lambda: acceptance_section(src),
        "sync": lambda: delivery.sync_section(src.delivery),
    }
    for name, reader in readers.items():
        try:
            sections[name] = reader()
        except Exception:
            sections[name] = _unavailable("source_error")
    return {"pr_host": src.delivery.host, "github_read_at": tk._iso(read_at) if read_at else None,
            "sections": {name: sections[name] for name in SECTIONS}}
