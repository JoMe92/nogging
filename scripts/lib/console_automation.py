"""Which releases are eligible for automatic work (console-product-workspace §6, TASK-NCW-027).

Pure, like `console_queue`: every fact of one read arrives as `AutomationFacts`, so nothing here reads
Beads, sessions, usage or Git, and a write gets its means as `AutomationWrites`.

Manual is the default. Releasing a ticket (`nogg ticket release`) and enrolling its exact revision for
automatic starts are distinct acts: an enrolment binds one released ticket's recorded scope digest
(TASK-NCW-022) and the plan commit it names, and a changed plan or scope makes it drift, never carries it
over. The policy constrains every automatic start by a start window in a named time zone, a daily token
budget, the harnesses it may route to, a quota ceiling and a Lead capacity, and a pause suspends future
starts only: running Leads are not touched. Nothing here starts, merges or signs anything; the bounded
admission command of TASK-NCW-028 consumes the preview, and until an approved operator setup exists the
state is `awaiting_setup`.

The state lives on the one roadmap plan record under its own metadata key `nogg_automation`:

    {"schema": 1, "version": int, "policy": {...}, "paused": {"at", "reason"} | null,
     "enrolments": [{ticket, change, plan_commit, tasks, digest, policy_version, enrolled_at,
                     revoked_at, revoked_reason}], "audit": [{at, op, via, detail}], "updated_at": iso}

No person is stored: the audit names how a write came (`operator` or `grant`), never who.

Beads metadata is writable by any process with `bd` access, so every document nogg writes carries
`signature`, an HMAC-SHA256 of its canonical JSON under a key nogg keeps outside Beads (automation_key).
A missing or wrong signature, a missing key, or a document older than the host's high-water mark reads as
`unreadable`: no start is eligible from it, and a repairing write starts from the defaults, so a forged
enrolment is never signed over. A process of the same OS user can read the key; see docs/security-model.md.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Callable
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import console_roadmap_plan as plans

AUTOMATION_KEY = "nogg_automation"
SCHEMA = 1
OPS = ("policy", "pause", "resume", "enrol", "withdraw")
DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
AGENTS = ("claude", "codex", "pi", "antigravity")
POLICY_FIELDS = ("enabled", "timezone", "window", "budget_tokens", "agents", "quota_percent", "capacity")
HHMM = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")
ZONE = re.compile(r"^(UTC|[A-Za-z]+(?:/[A-Za-z0-9_+-]+){1,2})$")
DIGEST = re.compile(r"^[0-9a-f]{64}$")
SHA = re.compile(r"^[0-9a-f]{40,64}$")
BUDGET_MAX = 10 ** 12
AUDIT_MAX = 50
ENROLMENTS_MAX = 100
REASON_MAX = 200
SIGNATURE_CONTEXT = b"nogg-automation-v1\n"
# Control and invisible format characters a pause reason never holds: every character of the Unicode
# categories Cc (C0, C1) and Cf (zero-width marks, bidi marks, embeddings, overrides and isolates, the Arabic
# letter mark, invisible operators, the BOM), the line and paragraph separators, and these ranges by code
# point too, so an older Unicode table in this Python cannot let one through.
CONTROL_CATEGORIES = frozenset(("Cc", "Cf", "Zl", "Zp"))
CONTROL = re.compile("[" + "".join(f"{chr(low)}-{chr(high)}" for low, high in (
    (0x00, 0x1F), (0x7F, 0x9F), (0x061C, 0x061C), (0x180E, 0x180E), (0x200B, 0x200F), (0x2028, 0x202E),
    (0x2060, 0x2069), (0xFEFF, 0xFEFF))) + "]")


def has_control(text: str) -> bool:
    """True when `text` holds a control, format (zero-width, bidi) or line-separator character."""
    return bool(CONTROL.search(text)) or any(unicodedata.category(char) in CONTROL_CATEGORIES for char in text)
MERGES = "Automatic work never merges a pull request or signs an acceptance report; reviews and checks stay as they are."
DEFAULT_POLICY = {"enabled": False, "timezone": None, "window": None, "budget_tokens": None, "agents": [],
                  "quota_percent": None, "capacity": None}


class Refused(plans.PlanRefused):
    """A refused automation write: the envelope's `error`."""


# --- the stored state ------------------------------------------------------------------------------

@dataclass
class Automation:
    """The state as recorded. `unreadable` names why a stored value cannot be trusted (a newer schema or
    a malformed policy); such a state fails closed: no start is ever eligible from it."""
    bead_id: str | None = None
    version: int = 0
    policy: dict[str, Any] = field(default_factory=lambda: dict(DEFAULT_POLICY))
    paused: dict[str, Any] | None = None
    enrolments: list[dict[str, Any]] = field(default_factory=list)
    audit: list[dict[str, Any]] = field(default_factory=list)
    unreadable: str | None = None
    newer: bool = False
    untrusted: bool = False   # unsigned, wrongly signed or rolled back: nothing of it is carried into a write

    def document(self, now: datetime, **changes: Any) -> dict[str, Any]:
        doc = {"schema": SCHEMA, "version": self.version + 1, "policy": self.policy, "paused": self.paused,
               "enrolments": self.enrolments, "audit": self.audit, "updated_at": plans._stamp(now)}
        doc.update(changes)
        return doc


def _whole(value: Any, low: int, high: int) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) and low <= value <= high else None


def _zone(name: Any) -> ZoneInfo | None:
    if not isinstance(name, str) or len(name) > 64 or not ZONE.fullmatch(name):
        return None
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return None


def check_policy(raw: Any) -> dict[str, Any]:
    """A policy, checked strictly; a field may be null (unset), never malformed. A rejected value is
    never echoed. Unset fields are configuration errors only once the policy is enabled."""
    if not isinstance(raw, dict) or set(raw) - set(POLICY_FIELDS):
        raise Refused("usage", f"a policy holds only {', '.join(POLICY_FIELDS)}")
    policy = dict(DEFAULT_POLICY)
    if not isinstance(raw.get("enabled", False), bool):
        raise Refused("usage", "enabled is true or false")
    policy["enabled"] = raw.get("enabled", False)
    if raw.get("timezone") is not None:
        if _zone(raw["timezone"]) is None:
            raise Refused("usage", "timezone names an IANA time zone such as Europe/Berlin")
        policy["timezone"] = raw["timezone"]
    window = raw.get("window")
    if window is not None:
        if not isinstance(window, dict) or set(window) - {"start", "end", "days"}:
            raise Refused("usage", "a window holds start, end and days")
        start, end, days = window.get("start"), window.get("end"), window.get("days", list(DAYS))
        if not (isinstance(start, str) and HHMM.fullmatch(start) and isinstance(end, str) and HHMM.fullmatch(end)) \
                or start == end:
            raise Refused("usage", "a window starts and ends at two different HH:MM times")
        if not isinstance(days, list) or not days or len(set(days)) != len(days) or not set(days) <= set(DAYS):
            raise Refused("usage", f"days names each of {', '.join(DAYS)} at most once")
        policy["window"] = {"start": start, "end": end, "days": [d for d in DAYS if d in days]}
    for key, high, words in (("budget_tokens", BUDGET_MAX, "a token count"), ("quota_percent", 100, "1 to 100"),
                             ("capacity", 5, "1 to 5 Leads")):
        if raw.get(key) is not None:
            if _whole(raw[key], 1, high) is None:
                raise Refused("usage", f"{key} is {words}")
            policy[key] = raw[key]
    agents = raw.get("agents", [])
    if not isinstance(agents, list) or len(set(agents)) != len(agents) or not set(agents) <= set(AGENTS):
        raise Refused("usage", f"agents names each of {', '.join(AGENTS)} at most once")
    policy["agents"] = [a for a in AGENTS if a in agents]
    return policy


def _stamp_or_none(value: Any) -> str | None:
    return value if isinstance(value, str) and len(value) <= 40 and plans_time(value) else None


def plans_time(value: str) -> datetime | None:
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return moment if moment.tzinfo else None


def _enrolment(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    tasks = raw.get("tasks")
    if not (isinstance(raw.get("ticket"), str) and plans.BEAD_ID.fullmatch(raw["ticket"])
            and isinstance(raw.get("change"), str) and plans.CHANGE_NAME.fullmatch(raw["change"])
            and isinstance(raw.get("plan_commit"), str) and SHA.fullmatch(raw["plan_commit"])
            and isinstance(raw.get("digest"), str) and DIGEST.fullmatch(raw["digest"])
            and isinstance(tasks, list) and all(isinstance(t, str) and plans.TASK_ID.fullmatch(t) for t in tasks)
            and _stamp_or_none(raw.get("enrolled_at"))):
        return None
    # A withdrawal is never undone by a value this reader cannot parse: a present revocation must parse,
    # or the whole enrolment is malformed (and the state unreadable).
    revoked_at, reason = raw.get("revoked_at"), raw.get("revoked_reason")
    if (revoked_at is not None or reason is not None) and not _stamp_or_none(revoked_at):
        return None
    if reason is not None and not isinstance(reason, str):
        return None
    return {"ticket": raw["ticket"], "change": raw["change"], "plan_commit": raw["plan_commit"], "tasks": tasks,
            "digest": raw["digest"], "policy_version": _whole(raw.get("policy_version"), 0, plans.VERSION_MAX) or 0,
            "enrolled_at": raw["enrolled_at"], "revoked_at": revoked_at, "revoked_reason": reason}


def canonical(doc: dict[str, Any]) -> bytes:
    """The signed bytes of a document: its canonical JSON without the signature."""
    plain = {key: value for key, value in doc.items() if key != "signature"}
    return json.dumps(plain, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("ascii")


def doc_digest(doc: dict[str, Any]) -> str:
    """SHA-256 of the signed bytes: what the high-water mark records."""
    return hashlib.sha256(canonical(doc)).hexdigest()


def signature(doc: dict[str, Any], key: bytes) -> str:
    return hmac.new(key, SIGNATURE_CONTEXT + canonical(doc), hashlib.sha256).hexdigest()


def signed(doc: dict[str, Any], key: bytes) -> dict[str, Any]:
    """The document with its signature, as a write stores it."""
    return {**{k: v for k, v in doc.items() if k != "signature"}, "signature": signature(doc, key)}


def trust_problem(meta: dict[str, Any], key: bytes | None, high_water: dict[str, Any] | None) -> str | None:
    """Why a stored document cannot be trusted, or None. The signature is compared in constant time."""
    if key is None:
        return "the automation state cannot be verified: nogg holds no signing key on this host; save the policy again"
    given = meta.get("signature")
    if not isinstance(given, str) or not hmac.compare_digest(given, signature(meta, key)):
        return "the automation state is not signed by nogg (forged or edited outside nogg); save the policy again"
    if high_water is not None:
        if high_water.get("unreadable"):
            return "the automation high-water mark cannot be read; save the policy again"
        version = _whole(meta.get("version"), 0, plans.VERSION_MAX) or 0
        if version < high_water["version"] or (version == high_water["version"] and doc_digest(meta) != high_water["digest"]):
            return "the automation state is older than the last one nogg wrote (rolled back); save the policy again"
    return None


def read_automation(beads: Any, key: bytes | None = None, high_water: dict[str, Any] | None = None) -> Automation:
    """The state on the plan record. A missing value is the disabled default; a newer schema, a missing or
    bad signature, a rollback, or a policy this reader does not accept is `unreadable` and fails closed."""
    plan = plans.read_plan(beads)
    if plan.bead_id is None:
        return Automation()
    record = next(b for b in beads if isinstance(b, dict) and b.get("id") == plan.bead_id)
    meta = plans._object(plans._object(record.get("metadata")).get(AUTOMATION_KEY))
    state = Automation(bead_id=plan.bead_id, version=_whole(meta.get("version"), 0, plans.VERSION_MAX) or 0)
    if not meta:
        return state
    if meta.get("schema") != SCHEMA:
        state.unreadable = "the automation state was written by a newer Nogging; update before enabling it"
        state.newer = True
        return state
    problem = trust_problem(meta, key, high_water)
    if problem:
        state.unreadable, state.untrusted = problem, True
        return state
    try:
        state.policy = check_policy(meta.get("policy") if meta.get("policy") is not None else {})
    except Refused:
        state.unreadable = "the stored automation policy is malformed; save the policy again"
    paused = meta.get("paused")
    if isinstance(paused, dict) and _stamp_or_none(paused.get("at")):
        reason = paused.get("reason")
        state.paused = {"at": paused["at"], "reason": reason[:REASON_MAX] if isinstance(reason, str) else None}
    elif paused is not None:
        state.paused = {"at": None, "reason": None}   # an unreadable pause still pauses
    raw = meta.get("enrolments") if isinstance(meta.get("enrolments"), list) else []
    state.enrolments = [e for e in (_enrolment(item) for item in raw[:ENROLMENTS_MAX]) if e is not None]
    if len(state.enrolments) != len(raw[:ENROLMENTS_MAX]):
        state.unreadable = state.unreadable or "an enrolment record is malformed; withdraw and enrol it again"
    state.audit = [{key: a[key][:REASON_MAX] for key in ("at", "op", "via", "detail")}
                   for a in (meta.get("audit") if isinstance(meta.get("audit"), list) else [])[-AUDIT_MAX:]
                   if isinstance(a, dict) and all(isinstance(a.get(key), str) for key in ("at", "op", "via", "detail"))]
    return state


def config_errors(policy: dict[str, Any], max_leads: int) -> list[dict[str, str]]:
    """What an enabled policy still lacks; each a field and a sentence. Automatic starts need them all."""
    if not policy.get("enabled"):
        return []
    errors = []
    for key, text in (("timezone", "name the time zone of the start window"),
                      ("window", "set a start window"),
                      ("budget_tokens", "set a daily token budget"),
                      ("quota_percent", "set the quota ceiling"),
                      ("capacity", "set how many Leads automatic starts may fill")):
        if policy.get(key) is None:
            errors.append({"field": key, "message": text})
    if not policy.get("agents"):
        errors.append({"field": "agents", "message": "allow at least one harness for automatic Leads"})
    if policy.get("capacity") is not None and policy["capacity"] > max_leads:
        errors.append({"field": "capacity", "message": f"the capacity exceeds the Lead cap of {max_leads}"})
    return errors


# --- the time window -------------------------------------------------------------------------------

def _minutes(text: str) -> int:
    hours, minutes = text.split(":")
    return int(hours) * 60 + int(minutes)


def window_state(window: dict[str, Any], zone_name: str, now: datetime) -> dict[str, Any]:
    """Whether `now` falls in the window, read on the local wall clock of the zone (so a DST change
    moves the window with the clock), and the next opening as a UTC instant. A window that ends before
    it starts runs over midnight and belongs to the day it opens. A local start that a spring-forward
    skips opens at the first instant after the gap."""
    zone = ZoneInfo(zone_name)
    local = now.astimezone(zone)
    start, end = _minutes(window["start"]), _minutes(window["end"])
    at = local.hour * 60 + local.minute
    today, yesterday = DAYS[local.weekday()], DAYS[(local.weekday() - 1) % 7]
    if start < end:
        is_open = today in window["days"] and start <= at < end
    else:
        is_open = (today in window["days"] and at >= start) or (yesterday in window["days"] and at < end)
    next_open = None
    for offset in range(0, 8):
        day = (local + timedelta(days=offset)).date()
        if DAYS[day.weekday()] not in window["days"]:
            continue
        wall = datetime(day.year, day.month, day.day, start // 60, start % 60, tzinfo=zone)
        instant = wall.astimezone(timezone.utc)
        if instant > now:
            next_open = plans._stamp(instant)
            break
    return {"open": is_open, "local_time": local.strftime("%a %H:%M %Z"), "next_open": next_open}


# --- the preview -----------------------------------------------------------------------------------

@dataclass
class AutomationFacts:
    """One read. `scopes` maps a ticket to its open release's recorded scope (TASK-NCW-022) or None,
    `queue_items` a change to its queue item (console_queue), `plan_commit(change)` the newest local
    `develop` commit of the plan, `setup` the operator setup ({ready, reason}), `tokens_today` the day's
    metered tokens (None when metering is unavailable or partial), `quota` a harness to its highest used
    percent (None when unknown or stale). The usage facts are read only for an enabled policy."""
    beads: list
    scopes: dict[str, dict[str, Any] | None]
    queue_items: dict[str, dict[str, Any]]
    plan_commit: Callable[[str], str | None]
    live_leads: int
    max_leads: int
    now: datetime
    setup: dict[str, Any] = field(default_factory=lambda: {"ready": False, "reason": "no operator setup was read"})
    tokens_today: int | None = None
    quota: dict[str, float | None] = field(default_factory=dict)
    key: bytes | None = field(default=None, repr=False)   # the signing key; never part of any answer
    high_water: dict[str, Any] | None = None


def _check(name: str, ok: bool, reason: str, action: str | None = None) -> dict[str, Any]:
    return {"check": name, "ok": ok, "reason": reason, "action": None if ok else action}


def gate_checks(state: Automation, facts: AutomationFacts) -> list[dict[str, Any]]:
    """Every policy check in order, each evaluated, so the panel states exactly what holds starts back.
    An unknown required fact is a failed check: automatic starts are denied on unknown data."""
    policy = state.policy
    checks = []
    if state.unreadable:
        return [_check("readable", False, state.unreadable, "save the policy again")]
    checks.append(_check("enabled", bool(policy["enabled"]),
                         "automatic starts are on" if policy["enabled"] else
                         "automatic starts are off; every start is manual", "enable automatic starts"))
    errors = config_errors(policy, facts.max_leads)
    checks.append(_check("configured", not errors, "the policy is complete" if not errors else
                         "; ".join(e["message"] for e in errors), "complete the policy"))
    paused = state.paused
    checks.append(_check("not_paused", paused is None, "new automatic starts are allowed" if paused is None else
                         "new automatic starts are paused" + (f" since {paused['at']}" if paused.get("at") else "")
                         + (f": {paused['reason']}" if paused.get("reason") else "") + "; running Leads continue",
                         "resume automatic starts"))
    ready = bool(facts.setup.get("ready"))
    checks.append(_check("setup", ready, "an approved operator setup runs admissions" if ready else
                         f"awaiting operator setup: {facts.setup.get('reason') or 'none is approved'}",
                         "ask the operator to approve the admission setup (docs/console.md)"))
    if policy.get("window") and policy.get("timezone"):
        window = window_state(policy["window"], policy["timezone"], facts.now)
        checks.append(_check("window", window["open"], f"inside the start window ({window['local_time']})"
                             if window["open"] else f"outside the start window ({window['local_time']})"
                             + (f"; it opens {window['next_open']}" if window["next_open"] else ""),
                             "wait for the window or change it"))
    else:
        checks.append(_check("window", False, "no start window is set", "set a start window"))
    budget = policy.get("budget_tokens")
    if budget is None:
        checks.append(_check("budget", False, "no daily token budget is set", "set a daily token budget"))
    elif facts.tokens_today is None:
        checks.append(_check("budget", False, "today's token use is unknown, so the budget cannot be checked",
                             "make token metering available (nogg token-usage)"))
    else:
        checks.append(_check("budget", facts.tokens_today < budget,
                             f"{facts.tokens_today} of {budget} tokens used today (the budget counts per UTC day, "
                             "not in the window's time zone)", "wait for 00:00 UTC"))
    agents = policy.get("agents") or []
    ceiling = policy.get("quota_percent")
    usable = [a for a in agents if ceiling is not None and facts.quota.get(a) is not None and facts.quota[a] < ceiling]
    unknown = [a for a in agents if facts.quota.get(a) is None]
    if not agents or ceiling is None:
        checks.append(_check("quota", False, "no harness or quota ceiling is set", "complete the policy"))
    elif usable:
        checks.append(_check("quota", True, f"quota below {ceiling}% for {', '.join(usable)}"))
    elif len(unknown) == len(agents):
        checks.append(_check("quota", False, f"the quota of {', '.join(agents)} is unknown or stale",
                             "sample the quota (nogg usage)"))
    else:
        checks.append(_check("quota", False, f"every allowed harness is at or above {ceiling}% of its quota"
                             + (f" or unknown ({', '.join(unknown)})" if unknown else ""), "wait for a quota reset"))
    capacity = min(policy.get("capacity") or 0, facts.max_leads)
    checks.append(_check("capacity", facts.live_leads < capacity,
                         f"{facts.live_leads} of {capacity} Lead slots in use (every live Lead counts)",
                         "wait for a running Lead to finish"))
    return checks


def enrolment_verdict(entry: dict[str, Any], facts: AutomationFacts) -> dict[str, Any] | None:
    """The first reason one active enrolment cannot start, or None: drift of the release or the plan,
    then the queue's own first failing predicate."""
    scope = facts.scopes.get(entry["ticket"])
    if scope is None:
        return {"code": "release_gone", "reason": f"{entry['ticket']} is no longer released with a reviewed scope",
                "action": "withdraw the enrolment"}
    if scope.get("digest") != entry["digest"]:
        return {"code": "enrolment_drift", "reason": "the release scope changed since it was enrolled",
                "action": "review the release and enrol it again"}
    current = facts.plan_commit(entry["change"])
    if current is None or current != entry["plan_commit"]:
        return {"code": "enrolment_drift", "reason": "the plan changed since it was enrolled" if current else
                "the plan commit cannot be read", "action": "review the plan, release and enrol it again"}
    item = facts.queue_items.get(entry["change"])
    if item is None:
        return {"code": "not_queued", "reason": f"{entry['change']} is not open work", "action": "withdraw the enrolment"}
    if item.get("group") != "eligible":
        why = item.get("why") or {}
        return {"code": why.get("code") or item.get("group"), "reason": why.get("reason") or "not eligible",
                "action": why.get("action")}
    return None


def automation_section(facts: AutomationFacts) -> dict[str, Any]:
    """The `automation` of `nogg api roadmap`: the policy and its errors, the pause, every check, the
    enrolments with their verdicts, the released tickets that can be enrolled, the dry-run choice of the
    next automatic start and the audit. It writes nothing and starts nothing."""
    state = read_automation(facts.beads, facts.key, facts.high_water)
    checks = gate_checks(state, facts)
    blocked = next((c for c in checks if not c["ok"]), None)
    order = [i["change"] for i in facts.queue_items.values() if i.get("group") == "eligible"]
    active, history = [], []
    for entry in state.enrolments:
        if entry["revoked_at"]:
            history.append(entry)
            continue
        why = enrolment_verdict(entry, facts)
        active.append({**entry, "eligible": why is None, "why": why})
    active.sort(key=lambda e: (order.index(e["change"]) if e["change"] in order else len(order), e["ticket"]))
    enrolled = {e["ticket"] for e in active}
    candidates = [{"ticket": ticket, "change": scope.get("change"), "plan_commit": scope.get("plan_commit"),
                   "tasks": scope.get("tasks"), "digest": scope.get("digest")}
                  for ticket, scope in sorted(facts.scopes.items()) if scope and ticket not in enrolled]
    head = next((e for e in active if e["eligible"]), None)
    nxt = head["ticket"] if head and blocked is None else None
    if blocked is not None:
        explanation = f"No automatic start: {blocked['reason']}."
    elif not active:
        explanation = "No release is enrolled for automatic starts; manual release works as before."
    elif nxt is None:
        first = active[0]["why"]
        explanation = f"No enrolled release can start now: {first['reason']}."
    else:
        explanation = (f"The next automatic admission would start {head['ticket']} ({head['change']}); "
                       "this preview starts nothing.")
    return {"version": state.version, "state": "unreadable" if state.unreadable else
            (blocked["check"] if blocked else "ready"), "policy": state.policy,
            "errors": config_errors(state.policy, facts.max_leads), "paused": state.paused,
            "checks": checks, "enrolments": active, "withdrawn": history[-10:], "candidates": candidates[:50],
            "next": nxt, "explanation": explanation, "merges": MERGES, "audit": list(reversed(state.audit))[:20]}


# --- writes ----------------------------------------------------------------------------------------

@dataclass
class AutomationWrites:
    """`create(doc)` makes the plan record carrying the state; `update(id, doc)` replaces its value;
    `committed(doc)` runs after the store succeeded (the wiring records the high-water mark)."""
    create: Callable[[dict], str]
    update: Callable[[str, dict], None]
    committed: Callable[[dict], None] = lambda doc: None


def check_fields(fields: Any) -> dict[str, Any]:
    """The fields of one write, checked strictly before anything is read or locked."""
    if not isinstance(fields, dict) or fields.get("op") not in OPS:
        raise Refused("usage", f"an automation write is one of {', '.join(OPS)}")
    version = fields.get("version")
    if isinstance(version, str) and version.isdigit():
        version = int(version)
    if _whole(version, 0, plans.VERSION_MAX) is None:
        raise Refused("usage", "version is a whole number")
    checked = {"op": fields["op"], "version": version}
    if fields["op"] == "policy":
        checked["policy"] = check_policy(fields.get("policy"))
    if fields["op"] == "pause":
        reason = fields.get("reason")
        if reason is not None and (not isinstance(reason, str) or len(reason) > REASON_MAX):
            raise Refused("usage", f"a pause reason is at most {REASON_MAX} characters")
        if reason is not None and has_control(reason):
            raise Refused("usage", "a pause reason holds no control, zero-width or bidi characters")
        checked["reason"] = reason
    if fields["op"] in ("enrol", "withdraw"):
        target = fields.get("target")
        if not isinstance(target, str) or not plans.BEAD_ID.fullmatch(target):
            raise Refused("usage", "target names one ticket")
        checked["target"] = target
    if fields["op"] == "enrol":
        if not isinstance(fields.get("digest"), str) or not DIGEST.fullmatch(fields["digest"]):
            raise Refused("usage", "digest is the 64-hex release scope digest the preview showed")
        checked["digest"] = fields["digest"]
    return checked


def _audit(state: Automation, now: datetime, op: str, via: str, detail: str) -> list[dict[str, Any]]:
    return (state.audit + [{"at": plans._stamp(now), "op": op, "via": via, "detail": detail[:REASON_MAX]}])[-AUDIT_MAX:]


def write_automation(facts: AutomationFacts, fields: Any, writes: AutomationWrites, via: str,
                     clean: Callable[[str], str] = lambda text: text) -> dict[str, Any]:
    """Decide one write against the facts of this moment, never the browser's view. Checks in order: the
    fields (`usage`), the version (`automation_changed`), then the op's own rule. A write changes only
    `nogg_automation`; no Bead of a change, no release and no session is touched."""
    checked = check_fields(fields)
    if facts.key is None:
        raise Refused("no_key", "nogg cannot sign the automation state: its signing key is unavailable")
    state = read_automation(facts.beads, facts.key, facts.high_water)
    now = facts.now
    if checked["version"] != state.version:
        raise Refused("automation_changed", f"the automation policy is at version {state.version}, not "
                      f"{checked['version']}; read it again", version=state.version)
    op = checked["op"]
    if state.newer:   # never overwrite what a newer reader wrote
        raise Refused("unreadable", state.unreadable, version=state.version)
    if state.unreadable and op not in ("policy", "pause"):
        raise Refused("unreadable", state.unreadable, version=state.version)
    if state.untrusted:   # a repairing write signs only what it sets, never what a forger stored
        state = Automation(bead_id=state.bead_id, version=state.version, unreadable=state.unreadable)
    changes: dict[str, Any]
    if op == "policy":
        if checked["policy"] == state.policy and not state.unreadable:
            raise Refused("unchanged", "the policy already is that", version=state.version)
        changed = [k for k in POLICY_FIELDS if checked["policy"].get(k) != state.policy.get(k)]
        changes, detail = {"policy": checked["policy"]}, "changed " + ", ".join(changed or ["the stored policy"])
    elif op == "pause":
        if state.paused is not None:
            raise Refused("unchanged", "automatic starts are already paused", version=state.version)
        reason = clean(checked["reason"] or "")[:REASON_MAX] or None
        changes = {"paused": {"at": plans._stamp(now), "reason": reason}}
        detail = "paused new automatic starts" + (f": {reason}" if reason else "")
    elif op == "resume":
        if state.paused is None:
            raise Refused("unchanged", "automatic starts are not paused", version=state.version)
        changes, detail = {"paused": None}, "resumed automatic starts"
    elif op == "enrol":
        ticket = checked["target"]
        scope = facts.scopes.get(ticket)
        if scope is None:
            raise Refused("not_released", f"{ticket} has no open release with a reviewed scope; release it first",
                          version=state.version)
        if scope.get("digest") != checked["digest"]:
            raise Refused("scope_changed", f"the release scope of {ticket} changed since the preview; read it again",
                          version=state.version)
        if facts.plan_commit(scope["change"]) != scope.get("plan_commit"):
            raise Refused("plan_changed", f"the plan of {scope['change']} changed since {ticket} was released; "
                          "release it again before enrolling", version=state.version)
        if any(e["ticket"] == ticket and not e["revoked_at"] and e["digest"] == checked["digest"]
               for e in state.enrolments):
            raise Refused("unchanged", f"{ticket} is already enrolled at that scope", version=state.version)
        kept = [dict(e, revoked_at=plans._stamp(now), revoked_reason="replaced by a new enrolment")
                if e["ticket"] == ticket and not e["revoked_at"] else e for e in state.enrolments]
        entry = {"ticket": ticket, "change": scope["change"], "plan_commit": scope["plan_commit"],
                 "tasks": list(scope.get("tasks") or []), "digest": checked["digest"],
                 "policy_version": state.version, "enrolled_at": plans._stamp(now), "revoked_at": None,
                 "revoked_reason": None}
        kept.append(entry)
        while len(kept) > ENROLMENTS_MAX:
            gone = next((e for e in kept if e["revoked_at"]), None)
            if gone is None:
                raise Refused("too_many", f"at most {ENROLMENTS_MAX} enrolments", version=state.version)
            kept.remove(gone)
        changes, detail = {"enrolments": kept}, f"enrolled {ticket} at plan {scope['plan_commit'][:12]}"
    else:
        ticket = checked["target"]
        if not any(e["ticket"] == ticket and not e["revoked_at"] for e in state.enrolments):
            raise Refused("not_enrolled", f"{ticket} is not enrolled", version=state.version)
        changes = {"enrolments": [dict(e, revoked_at=plans._stamp(now), revoked_reason="withdrawn")
                                  if e["ticket"] == ticket and not e["revoked_at"] else e for e in state.enrolments]}
        detail = f"withdrew {ticket}"
    doc = signed(state.document(now, **changes, audit=_audit(state, now, op, via, detail)), facts.key)
    if state.bead_id is None:
        writes.create(doc)
    else:
        writes.update(state.bead_id, doc)
    writes.committed(doc)
    return {"result": op, "version": doc["version"], "detail": detail}
