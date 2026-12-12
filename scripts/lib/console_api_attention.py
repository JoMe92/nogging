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

Each item also carries what the Inbox needs to triage it (console-product-workspace TASK-NCW-023),
all derived from the item's own kind on every read: its `group` (owner decision, review, operational
problem or watch), its `source` section, a `risk`, the `impact`, an `explanation`, a `recommendation`,
the `affected` work and one safe `resolution` path (a Console page, or an instruction for the
operator: a credential problem is never fixed through the Console). `instance` and `observation`
identify which worker and which piece of evidence the report is about, so a later observation of the
same object is a new report and never the old one answered.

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
GROUPS = ("decision", "review", "problem", "watch")
RISKS = ("high", "medium", "low")
BEAD_TOKEN = re.compile(r"\[([A-Za-z0-9][A-Za-z0-9_.-]{0,63})\]")
ACCESS = re.compile(r"credential|token|password|secret|permission denied|authenticat|unauthori[sz]ed|forbidden|"
                    r"\blogin\b|\b(?:401|403)\b", re.I)
# kind -> (group, source, risk, impact, explanation, recommendation, resolution label, resolution href or None
# for an instruction only, instruction or None)
META = {
    "session-needs-input": ("decision", "sessions", "high",
                            "The worker is stopped until someone answers, so its Bead does not advance.",
                            "The session's last output asks for input that only a person can give.",
                            "Open the session, read the question and answer it there.",
                            "Open the session", "@target", None),
    "session-blocked": ("decision", "sessions", "high",
                        "The Lead ended its run blocked, so its Bead and the work behind it wait.",
                        "The Lead signalled blocked; the reason shown is its own words.",
                        "Read the reason, then decide: answer it, change the plan or release the work again.",
                        "Open the session", "@target", None),
    "session-limit": ("problem", "sessions", "medium",
                      "The session pauses until its quota window resets; other work on that runtime may stop too.",
                      "A usage window of the agent runtime is used up.",
                      "Wait for the reset, or route new work to another runtime. Nothing needs answering.",
                      "Open usage", "#/cockpit/usage", None),
    "plan-awaits-release": ("decision", "tickets", "medium",
                            "Planned work does not start until a person releases it.",
                            "The planner finished a plan and nothing is released yet.",
                            "Review the plan, then release it or ask the planner to change it.",
                            "Open the ticket", "@target", None),
    "result-awaits-review": ("review", "tickets", "medium",
                             "Finished work is not accepted, so its feature is not done.",
                             "Every task of the ticket is closed and acceptance is yours.",
                             "Compare the result with the acceptance criteria; accept it or send it back with a reason.",
                             "Open the ticket", "@target", None),
    "planner-ended": ("watch", "tickets", "low",
                      "The ticket has no plan, so no work can be released for it.",
                      "The planning session ended without handing a plan over.",
                      "Open the ticket and ask for a new planner if the idea is still wanted.",
                      "Open the ticket", "@target", None),
    "discovery-blocking": ("decision", "beads", "high",
                           "A task cannot finish as specified; the plan needs a change before it continues.",
                           "A worker recorded a discovery that blocks its Bead.",
                           "Read the discovery, then replan, accept it or drop the task.",
                           "Open discoveries", "#/cockpit/discoveries", None),
    "bead-blocked": ("watch", "beads", "low",
                     "The task waits, and so does any task that depends on it.",
                     "The Bead is marked blocked.",
                     "Open the ticket to see what blocks it; nothing is needed from you unless it names a decision.",
                     "Open the ticket", "@target", None),
    "acceptance-unsigned": ("review", "acceptance", "low",
                            "The change is not accepted as done.",
                            "The acceptance report has an empty Signed-off-by line.",
                            "Review the report's evidence. Only the Product Owner signs it, on the host.",
                            "Open the roadmap", "@target", None),
    "develop-diverged": ("problem", "sync", "medium",
                         "New work starts from a base that differs from origin/develop, and a push may need a force.",
                         "Local develop has commits that origin lacks and lacks commits that origin has.",
                         "On the host run ./scripts/nogg doctor and follow it. Do not reset develop by hand.",
                         "Operator instruction", None, "./scripts/nogg doctor"),
    "ci-failing": ("problem", "ci", "high",
                   "The pull request cannot merge while its checks fail.",
                   "A check of the pull request failed.",
                   "Read the failing check, then have the Lead repair it in its own worktree.",
                   "Open delivery", "#/cockpit/delivery", None),
}
ACCESS_META = ("problem", "sessions", "high",
               "The worker cannot reach something it needs, so it cannot continue.",
               "The reason names an access problem such as a credential, token or login.",
               "Fix the access on the host. Never type a credential into the Console, a chat or a ticket.",
               "Operator instruction", None, "./scripts/nogg doctor")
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


def _affected(kind: str, ref: str, title: str | None, bead: str | None) -> list[dict[str, str]]:
    """The work the report is about, as Console links: a ticket of its own, the Bead of a session or the
    Bead a pull request names in its title."""
    if bead is None and kind in ("plan-awaits-release", "result-awaits-review", "planner-ended",
                                 "discovery-blocking", "bead-blocked"):
        bead = ref
    if bead is None and kind == "ci-failing":
        named = BEAD_TOKEN.search(title or "")
        bead = named.group(1) if named else None
    if not bead or not tk.BEAD_ID.fullmatch(bead):
        return []
    return [{"label": bead, "href": f"#/ticket/{bead}"}]


def _item(kind: str, ref: str, title: str | None, since: datetime | None, href: str,
          detail: str | None = None, target: dict[str, str] | None = None, *, instance: str | None = None,
          observation: str | None = None, bead: str | None = None) -> dict[str, Any]:
    chosen = target or _target(href)
    access = kind == "session-blocked" and bool(detail) and ACCESS.search(detail) is not None
    group, source, risk, impact, explanation, recommendation, label, page, instruction = ACCESS_META if access else META[kind]
    resolution_target = chosen if page == "@target" else (_target(page) if page else None)
    return {"kind": kind, "level": LEVEL_OF[kind], "ref": ref, "since": tk._iso(since),
            "title": title or ref, "detail": detail, "target": chosen,
            "group": group, "source": source, "risk": risk, "instance": instance,
            "observation": observation if observation is not None else (tk._iso(since) or ""),
            "impact": impact, "explanation": explanation, "recommendation": recommendation,
            "affected": _affected(kind, ref, title, bead),
            "resolution": {"label": label, "target": resolution_target, "instruction": instruction}}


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
        live = tk.record_open(rec)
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
        bead = bead if isinstance(bead, str) and tk.BEAD_ID.fullmatch(bead) else None
        started = rec.get("started_at")
        instance = started if isinstance(started, str) and started else None
        suffix = f" ({bead})" if isinstance(bead, str) and bead else ""
        if (isinstance(signal, dict) and signal.get("event") == "blocked"
                and signal_decides(classification, signal)):
            excerpt = (signal.get("excerpt") or "").splitlines()
            items.append(_item("session-blocked", name, f"{name} signalled blocked{suffix}",
                               tk._parse_time(signal.get("timestamp") or signal.get("ts") or signal.get("at")),
                               href, tk.line(excerpt[0] if excerpt else None, base, 300), instance=instance, bead=bead))
        elif live and status == "needs_input":
            items.append(_item("session-needs-input", name, f"{name} waits for input{suffix}",
                               tk._parse_time(classification.get("evidence_at")), href, instance=instance, bead=bead))
        elif live and status == "limit":
            until = entry.get("limit_reset_at")
            items.append(_item("session-limit", name, f"{name} reached a usage limit{suffix}",
                               tk._parse_time(classification.get("at")), href,
                               f"Resets at {until}" if isinstance(until, str) and until else None,
                               instance=instance, bead=bead))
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
                      "behind origin/develop", None, "#/cockpit", observation=f"{ahead}/{behind}")]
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


def dedupe(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """One report per originating object, instance and observation (design 7): a fact two readers
    both found is shown once, and a new observation of the same object stays a report of its own."""
    seen: set[tuple] = set()
    kept = []
    for item in items:
        key = (item["kind"], item["ref"], item["instance"], item["observation"])
        if key not in seen:
            seen.add(key)
            kept.append(item)
    return kept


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
    ordered = order(dedupe(items))
    act = sum(1 for item in ordered if item["level"] == "act")
    return {"items": ordered[:LIST_CAP], "total": len(ordered), "act": act, "watch": len(ordered) - act,
            "sections": sections}
