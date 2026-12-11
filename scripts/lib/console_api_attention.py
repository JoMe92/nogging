"""`nogg api attention`: what waits for the Product Owner (console-observability Decision 3).

The list is derived on every read and stores nothing: an item disappears when its fact changes.
Like the other `console_api_*` modules this one imports nothing from scripts/nogg: the CLI hands in
every reader, so the data contract stays testable and nothing here can write, fetch or probe.

Every source is one section, `{"state": "ok"}` or `{"state": "unavailable", "error": "<code>"}`
(Decision 2): a failing source drops its own items and marks its own section, never the verb. The
sources are the session records (`sessions`), the human tickets (`tickets`), the blocked Beads
(`beads`), the acceptance reports (`acceptance`) and local `develop` against `origin/develop`
(`sync`, from local refs only: no fetch) and the open pull requests with failing checks (`ci`,
read from the Delivery page's cache: this verb never calls `gh`, and says `not_read` when that
cache holds nothing recent).

Privacy: an item carries no owner, author or e-mail address; every text goes through the same
cleaning as the ticket verbs. A target is a Console address or, for a failing pull request, its
link, which passed the delivery reader's link check.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

import console_api_delivery as delivery
import console_api_tickets as tk
from console_api import signal_decides

LIST_CAP = 100
RECENT = timedelta(hours=24)
SECTIONS = ("sessions", "tickets", "beads", "acceptance", "sync", "ci")
LEVELS = ("act", "watch")
KINDS = (
    ("session-needs-input", "act"),
    ("session-blocked", "act"),
    ("session-limit", "watch"),
    ("plan-awaits-release", "act"),
    ("result-awaits-review", "act"),
    ("planner-ended", "watch"),
    ("discovery-blocking", "act"),
    ("bead-blocked", "watch"),
    ("acceptance-unsigned", "watch"),
    ("develop-diverged", "watch"),
    ("ci-failing", "act"),
)
LEVEL_OF = dict(KINDS)
KIND_ORDER = {kind: index for index, (kind, _) in enumerate(KINDS)}
STAGE_KIND = {"plan-review": "plan-awaits-release", "review": "result-awaits-review",
              "planner-ended": "planner-ended"}
ACCEPTANCE_NAME = re.compile(r"^(\d{4}-\d{2}-\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$")
SESSION_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
SIGNED_OFF = re.compile(r"^Signed-off-by:[ \t]*(.*)$", re.M)


@dataclass
class AttentionSources:
    """The readers of one read. `tickets` is the Beads/session/OpenSpec set of the ticket verbs;
    the two others are this verb's own. A reader that cannot answer raises; nothing here writes."""
    tickets: tk.Sources
    acceptance: Callable[[], list]          # [{"file": "<date>-<change>.md", "text": "<report>"}]
    sync: Callable[[], dict]                # {"ahead": int, "behind": int} of local develop, local refs only
    ci: Callable[[], list] | None = None    # the open pull requests of the delivery cache, never `gh`
    now: Callable[[], datetime] = field(default_factory=lambda: (lambda: datetime.now(timezone.utc)))


def _error_code(exc: Exception) -> str:
    if isinstance(exc, tk.BeadsUnavailable):
        return "beads_unavailable"
    if isinstance(exc, delivery.NotCached):
        return delivery.NOT_READ
    if isinstance(exc, delivery.GhUnavailable):
        return delivery.GH_UNAVAILABLE
    return "source_error"


def _target(href: str) -> dict[str, str]:
    return {"kind": "console", "href": href}


def _item(kind: str, ref: str, title: str | None, since: datetime | None, href: str,
          detail: str | None = None, target: dict[str, str] | None = None) -> dict[str, Any]:
    return {"kind": kind, "level": LEVEL_OF[kind], "ref": ref, "since": tk._iso(since),
            "title": title or ref, "detail": detail, "target": target or _target(href)}


def _plural(count: int, word: str) -> str:
    return f"{count} {word}" + ("" if count == 1 else "s")


# --- sessions -----------------------------------------------------------------------------

def session_items(src: AttentionSources) -> list[dict[str, Any]]:
    """`session-needs-input`, `session-blocked` and `session-limit`, from live sessions and from
    sessions that ended within the last day (a Lead that signalled `blocked` and ended still waits)."""
    base = src.tickets
    now = src.now().astimezone(timezone.utc)
    items = []
    for rec in tk._records(base):
        live = rec.get("state") in tk.ACTIVE_STATES
        if not live:
            ended = tk._parse_time(rec.get("ended_at"))
            if ended is None or now - ended > RECENT:
                continue
        try:
            classification = base.classify(rec) or {}
        except Exception:
            classification = {"state": rec.get("state", "unknown"), "source": "record"}
        try:
            signal = base.latest_signal(rec)
        except Exception:
            signal = None
        entry = base.session_entry(rec, classification, signal, base.redact, base.scrub_secrets)
        name, status = entry.get("name"), entry.get("status")
        if not isinstance(name, str) or not SESSION_NAME.fullmatch(name):
            continue
        href = f"#/session/{name}"
        bead = entry.get("bead_id")
        suffix = f" ({bead})" if isinstance(bead, str) and bead else ""
        if (isinstance(signal, dict) and signal.get("event") == "blocked"
                and signal_decides(classification, signal)):
            excerpt = (signal.get("excerpt") or "").splitlines()
            items.append(_item("session-blocked", name, f"{name} signalled blocked{suffix}",
                               tk._parse_time(signal.get("timestamp") or signal.get("ts") or signal.get("at")),
                               href, tk.line(excerpt[0] if excerpt else None, base, 300)))
        elif live and status == "needs_input":
            items.append(_item("session-needs-input", name, f"{name} waits for input{suffix}",
                               tk._parse_time(classification.get("evidence_at")), href))
        elif live and status == "limit":
            until = entry.get("limit_reset_at")
            items.append(_item("session-limit", name, f"{name} reached a usage limit{suffix}",
                               tk._parse_time(classification.get("at")), href,
                               f"Resets at {until}" if isinstance(until, str) and until else None))
    return items


# --- tickets ------------------------------------------------------------------------------

def ticket_items(src: AttentionSources, graph: tk.Graph) -> list[dict[str, Any]]:
    """`plan-awaits-release`, `result-awaits-review` and `planner-ended` for human tickets, by the
    stage the ticket verbs derive on every read."""
    base = src.tickets
    records = tk._records(base)
    stages = tk._stages(graph, records, base)
    items = []
    for identifier in sorted(stages):
        kind = STAGE_KIND.get(stages[identifier] or "")
        if kind is None:
            continue
        bead = graph.beads[identifier]
        link = tk.link_of(bead)
        since = None
        try:
            if kind == "plan-awaits-release" and link:
                since = tk._parse_time(base.planned_at(link))
            elif kind == "result-awaits-review":
                closed = [tk._parse_time(graph.beads[i].get("closed_at")) for i in graph.by_change.get(link or "", [])]
                since = max((moment for moment in closed if moment), default=None)
            elif kind == "planner-ended":
                ended = [tk._parse_time(rec.get("ended_at")) for rec in records if tk.is_planner_of(rec, identifier)]
                since = max((moment for moment in ended if moment), default=None)
        except Exception:
            since = None
        words = {"plan-awaits-release": "plan waits for release", "result-awaits-review": "result waits for review",
                 "planner-ended": "planner ended without a plan"}[kind]
        title = tk.line(bead.get("title"), base, 200)
        items.append(_item(kind, identifier, f"{identifier}: {words}" + (f" — {title}" if title else ""),
                           since, f"#/ticket/{identifier}"))
    return items


# --- blocked Beads ------------------------------------------------------------------------

def bead_items(src: AttentionSources, graph: tk.Graph) -> list[dict[str, Any]]:
    """`discovery-blocking` (a blocked Bead with the `discovery` label) and `bead-blocked`."""
    base = src.tickets
    items = []
    for identifier in sorted(graph.beads):
        bead = graph.beads[identifier]
        if bead.get("status") != "blocked":
            continue
        kind = "discovery-blocking" if "discovery" in tk._labels(bead) else "bead-blocked"
        title = tk.line(bead.get("title"), base, 200)
        words = "blocking discovery" if kind == "discovery-blocking" else "blocked"
        items.append(_item(kind, identifier, f"{identifier}: {words}" + (f" — {title}" if title else ""),
                           tk._parse_time(bead.get("updated_at")), f"#/ticket/{identifier}"))
    return items


# --- acceptance reports -------------------------------------------------------------------

def is_unsigned(text: str) -> bool:
    """A report is unsigned when it has a `Signed-off-by:` line and every such line is empty."""
    lines = SIGNED_OFF.findall(text)
    return bool(lines) and all(not value.strip() for value in lines)


def acceptance_items(src: AttentionSources) -> list[dict[str, Any]]:
    """`acceptance-unsigned`: an unsigned report whose change is still under `openspec/changes/`."""
    base = src.tickets
    active = {item.get("name") for item in base.changes() if isinstance(item, dict)}
    items = []
    for report in src.acceptance():
        if not isinstance(report, dict) or not isinstance(report.get("file"), str):
            continue
        named = ACCEPTANCE_NAME.match(report["file"])
        if not named or named.group(2) not in active or not isinstance(report.get("text"), str):
            continue
        if not is_unsigned(report["text"]):
            continue
        date, change = named.groups()
        since = tk._parse_time(date + "T00:00:00Z")
        items.append(_item("acceptance-unsigned", report["file"], f"Acceptance report of {change} is unsigned",
                           since, "#/roadmap", f"docs/acceptance/{report['file']}"))
    return sorted(items, key=lambda item: item["ref"])


# --- develop ------------------------------------------------------------------------------

def sync_items(src: AttentionSources) -> list[dict[str, Any]]:
    """`develop-diverged`: local `develop` both ahead of and behind `origin/develop`."""
    state = src.sync()
    ahead, behind = state.get("ahead"), state.get("behind")
    for value in (ahead, behind):
        if isinstance(value, bool) or not isinstance(value, int) or value < 0:
            raise ValueError("develop's counts are not counts")
    if ahead > 0 and behind > 0:
        return [_item("develop-diverged", "develop",
                      f"Local develop is {_plural(ahead, 'commit')} ahead of and {_plural(behind, 'commit')} "
                      "behind origin/develop", None, "#/cockpit")]
    return []


# --- pull requests ------------------------------------------------------------------------

def ci_items(src: AttentionSources) -> list[dict[str, Any]]:
    """`ci-failing`: an open pull request against `develop` whose checks fail. Read from the
    delivery cache by `src.ci`, which makes no `gh` call; without a reader the section says so."""
    if src.ci is None:
        raise delivery.NotCached("no delivery reader")
    items = []
    for pull in src.ci():
        if not isinstance(pull, dict) or pull.get("ci") != "failing" or not isinstance(pull.get("number"), int):
            continue
        number, url = pull["number"], pull.get("url")
        title = pull.get("title") if isinstance(pull.get("title"), str) else ""
        target = {"kind": "pull_request", "href": url} if isinstance(url, str) and url else None
        items.append(_item("ci-failing", f"pr-{number}", f"Pull request #{number} has failing checks" + (f" — {title}" if title else ""),
                           tk._parse_time(pull.get("updated_at")), "#/cockpit/delivery", target=target))
    return sorted(items, key=lambda item: item["ref"])


# --- the verb -----------------------------------------------------------------------------

def order(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """`act` before `watch`, then oldest first (an unknown time last), then by kind and reference."""
    return sorted(items, key=lambda item: (LEVELS.index(item["level"]), item["since"] is None,
                                           item["since"] or "", KIND_ORDER[item["kind"]], item["ref"]))


def attention_data(src: AttentionSources) -> dict[str, Any]:
    """The `data` of `nogg api attention`."""
    items: list[dict[str, Any]] = []
    sections: dict[str, dict[str, str]] = {}
    beads: dict[str, Any] = {}

    def graph() -> tk.Graph:
        # Read once, and failed once: both sections that need the Beads share the answer.
        if "error" in beads:
            raise beads["error"]
        if "graph" not in beads:
            try:
                beads["graph"] = tk.build_graph(src.tickets.beads(), [])
            except Exception as exc:
                beads["error"] = exc
                raise
        return beads["graph"]

    readers = {
        "sessions": lambda: session_items(src),
        "tickets": lambda: ticket_items(src, graph()),
        "beads": lambda: bead_items(src, graph()),
        "acceptance": lambda: acceptance_items(src),
        "sync": lambda: sync_items(src),
        "ci": lambda: ci_items(src),
    }
    for name in SECTIONS:
        try:
            found = readers[name]()
        except Exception as exc:
            sections[name] = {"state": "unavailable", "error": _error_code(exc)}
            continue
        sections[name] = {"state": "ok"}
        items.extend(found)
    ordered = order(items)
    act = sum(1 for item in ordered if item["level"] == "act")
    return {"items": ordered[:LIST_CAP], "total": len(ordered), "act": act, "watch": len(ordered) - act,
            "sections": sections}
