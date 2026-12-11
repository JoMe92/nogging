"""`nogg api usage`: quota windows and tokens, never a probe (console-observability Decision 5).

Like the other `console_api_*` modules this one imports nothing from scripts/nogg: the CLI hands
in two readers, so the data contract stays testable and nothing here can write, fetch or probe.

`quota` has one entry per harness (Claude, Codex, Pi, Antigravity), read through the same
normalized observation as `nogg usage --agent <a> --json` but only from local files: Pi and
Antigravity are never probed and no agent is spawned (`observe_local`). A window is `known` (its
used share, reset time and the observation's age), `stale` (an observation exists but is too old
to state a share; its age is said) or `unknown` (with the reason). Unknown and stale never carry a
share, so they cannot be read as zero. A harness that has no observation at all and would need a
probe (Pi, Antigravity) is `not_sampled`, with the terminal command that samples it.

`tokens` reads the report of `nogg token-usage report --json` grouped by Bead for the current UTC
day and the last 7 UTC days, and sums it per runtime and model, plus the 10 Beads with the most
tokens in the 7 days. Tokens only: no price and no currency anywhere (Decision 6).

Every source is one section (`quota` is one entry per harness, `tokens` one section): a failing
source is `{"state": "unavailable", "error": "<code>"}` and never fails the verb (Decision 2).
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

HARNESSES = (("claude", "Claude"), ("codex", "Codex"), ("pi", "Pi"), ("antigravity", "Antigravity"))
NEEDS_SAMPLING = ("pi", "antigravity")
WINDOW_LABELS = {"short": "5-hour", "weekly": "Weekly"}
SAMPLE_COMMANDS = {"claude": "nogg usage install-statusline", "pi": "nogg usage --agent pi",
                   "antigravity": "nogg usage --agent antigravity"}
TOP_BEADS = 10
WEEK_DAYS = 7
CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f  ]")
STALE_REASONS = ("stale observation", "reset elapsed")


@dataclass
class UsageSources:
    """The readers of one read. A reader that cannot answer raises; nothing here writes."""
    observe: Callable[[str], dict]                     # harness -> the normalized observation, local only
    token_report: Callable[[datetime, datetime], dict]  # [from, to) -> a `token-usage report --group-by bead` document
    now: Callable[[], datetime] = field(default_factory=lambda: (lambda: datetime.now(timezone.utc)))


def observe_local(usage: Any, harness: str, stale_after: int, *, provider: str | None = None, **hooks: Any) -> dict:
    """The observation of `nogg usage --agent <harness> --json`, from local files only.

    `usage` is the loaded `nogg_usage` module. Pi and Antigravity are asked with `probe=False`, so
    neither the Z.ai request nor `agy` is ever started; Claude and Codex read their local cache and
    rollout logs. `provider` and `hooks` (a `source`, the `run` / `opener` / `which` seams) are for tests."""
    if harness == "antigravity":
        return usage.antigravity_usage(None, stale_after=stale_after, probe=False, **hooks)
    if harness == "pi":
        return usage.pi_usage(None, provider, stale_after=stale_after, probe=False, **hooks)
    if harness in ("claude", "codex"):
        return usage.inspect_usage(harness, stale_after=stale_after, **hooks)
    raise ValueError("unsupported usage harness")


def _text(value: Any, limit: int = 300) -> str | None:
    if not isinstance(value, str):
        return None
    return " ".join(CONTROL.sub(" ", value[:limit * 4]).split())[:limit] or None


def _parse(value: Any) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return stamp.astimezone(timezone.utc) if stamp.tzinfo else None


def _iso(value: datetime | None) -> str | None:
    return None if value is None else value.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _share(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value != value or not 0 <= value <= 100:
        return None
    return round(float(value), 2)


def _window(raw: Any, now: datetime) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    bucket = _text(raw.get("bucket"), 64) or "unknown"
    observed = _parse(raw.get("observed_at"))
    age = None if observed is None else max(0, int((now - observed).total_seconds()))
    reason = _text(raw.get("reason"))
    share = _share(raw.get("used_percent"))
    reset = _parse(raw.get("resets_at"))
    if raw.get("status") == "known" and share is not None and reset is not None:
        state, reason = "known", None
    elif observed is not None and reason and reason.startswith(STALE_REASONS):
        state, share, reset = "stale", None, None
    else:
        state, share, reset = "unknown", None, None
    return {"bucket": bucket, "label": WINDOW_LABELS.get(bucket) or bucket.replace("_", " "),
            "state": state, "used_percent": share, "resets_at": _iso(reset), "observed_at": _iso(observed),
            "age_seconds": age, "stale": bool(raw.get("stale")) if state == "known" else False,
            "reason": reason, "hint": _text(raw.get("hint"))}


def _harness(key: str, label: str, source: UsageSources, now: datetime) -> dict:
    base = {"harness": key, "label": label}
    try:
        report = source.observe(key)
        windows = [_window(item, now) for item in report.get("windows") or [] if isinstance(item, dict)]
        group = _text(report.get("model_group"), 64)
    except Exception:
        return {**base, "state": "unavailable", "error": "source_error", "model_group": None, "windows": [],
                "age_seconds": None, "command": None}
    ages = [w["age_seconds"] for w in windows if w["age_seconds"] is not None]
    if any(w["state"] == "known" for w in windows):
        state = "ok"
    elif not ages and key in NEEDS_SAMPLING:
        state = "not_sampled"
    elif any(w["state"] == "stale" for w in windows):
        state = "stale"
    else:
        state = "unknown"
    command = SAMPLE_COMMANDS.get(key) if state in ("not_sampled", "stale", "unknown") else None
    return {**base, "state": state, "model_group": group, "windows": windows,
            "age_seconds": min(ages) if ages else None, "command": command}


def quota_section(source: UsageSources, now: datetime) -> dict:
    return {"state": "ok", "harnesses": [_harness(key, label, source, now) for key, label in HARNESSES]}


# --- tokens -----------------------------------------------------------------------------------

def _tokens(metrics: Any) -> tuple[dict, bool]:
    """The counters of one report group, and whether any input or output count was unknown (the
    sum is then a floor, said as `partial`)."""
    counts = metrics.get("tokens") if isinstance(metrics, dict) and isinstance(metrics.get("tokens"), dict) else {}
    unknown = metrics.get("unknown_counters") if isinstance(metrics, dict) and isinstance(metrics.get("unknown_counters"), dict) else {}

    def number(key: str) -> int:
        value = counts.get(key)
        return value if type(value) is int and value >= 0 else 0
    out = {"input_tokens": number("input_tokens"), "output_tokens": number("output_tokens"),
           "cache_read_tokens": number("cache_read_tokens")}
    out["total_tokens"] = out["input_tokens"] + out["output_tokens"]
    return out, bool(unknown.get("input_tokens") or unknown.get("output_tokens"))


def _add(into: dict, more: dict) -> None:
    for key, value in more.items():
        into[key] += value


def _empty() -> dict:
    return {"input_tokens": 0, "output_tokens": 0, "cache_read_tokens": 0, "total_tokens": 0}


def window_totals(doc: dict) -> dict:
    """Per runtime and model, from a report grouped by Bead: the rows are per Bead and runtime and
    each carries its models. Rows with no Bead count here too (they are real consumption)."""
    total, total_partial = _empty(), False
    runtimes: dict[str, dict] = {}
    for row in doc.get("rows") or []:
        if not isinstance(row, dict):
            continue
        name = _text(row.get("runtime"), 64) or "unknown"
        entry = runtimes.setdefault(name, {"runtime": name, **_empty(), "partial": False, "models": {}})
        by_model = row.get("by_model") if isinstance(row.get("by_model"), dict) else {}
        for model, metrics in by_model.items():
            counts, partial = _tokens(metrics)
            label = _text(model, 128) or "unknown"
            slot = entry["models"].setdefault(label, {"model": label, **_empty(), "partial": False})
            _add(slot, counts)
            slot["partial"] = slot["partial"] or partial
            _add(entry, counts)
            _add(total, counts)
            entry["partial"] = entry["partial"] or partial
            total_partial = total_partial or partial
    ordered = []
    for entry in sorted(runtimes.values(), key=lambda item: (-item["total_tokens"], item["runtime"])):
        models = sorted(entry["models"].values(), key=lambda item: (-item["total_tokens"], item["model"]))
        ordered.append({**entry, "models": models})
    return {"from": doc.get("window", {}).get("from"), "to": doc.get("window", {}).get("to"),
            "total": {**total, "partial": total_partial}, "runtimes": ordered}


def top_beads(doc: dict, limit: int = TOP_BEADS) -> list[dict]:
    """The Beads with the most tokens in the window, all runtimes together; no-Bead rows are left out."""
    beads: dict[str, dict] = {}
    for row in doc.get("rows") or []:
        bead = _text(row.get("bead"), 64) if isinstance(row, dict) else None
        if not bead:
            continue
        work = row.get("work") if isinstance(row.get("work"), dict) else {}
        counts = work.get("tokens") if isinstance(work.get("tokens"), dict) else {}
        unknown = work.get("unknown_counters") if isinstance(work.get("unknown_counters"), dict) else {}
        total = counts.get("total_tokens")
        slot = beads.setdefault(bead, {"bead": bead, "total_tokens": 0, "runtimes": [], "partial": False})
        slot["total_tokens"] += total if type(total) is int and total >= 0 else 0
        slot["partial"] = slot["partial"] or bool(unknown.get("total_tokens"))
        runtime = _text(row.get("runtime"), 64)
        if runtime and runtime not in slot["runtimes"]:
            slot["runtimes"].append(runtime)
    ranked = sorted(beads.values(), key=lambda item: (-item["total_tokens"], item["bead"]))
    return [{**item, "runtimes": sorted(item["runtimes"])} for item in ranked[:limit]]


def windows(now: datetime) -> tuple[tuple[datetime, datetime], tuple[datetime, datetime]]:
    """The current UTC day and the last 7 UTC days ending with it, both half-open."""
    start = datetime.combine(now.astimezone(timezone.utc).date(), datetime.min.time(), timezone.utc)
    end = start + timedelta(days=1)
    return (start, end), (end - timedelta(days=WEEK_DAYS), end)


def tokens_section(source: UsageSources, now: datetime) -> dict:
    day, week = windows(now)
    try:
        today_doc = source.token_report(*day)
        week_doc = source.token_report(*week)
        if today_doc.get("store") == "absent" or week_doc.get("store") == "absent":
            return {"state": "unavailable", "error": "store_absent"}
        return {"state": "ok", "today": window_totals(today_doc), "week": window_totals(week_doc),
                "top_beads": top_beads(week_doc)}
    except Exception:
        return {"state": "unavailable", "error": "source_error"}


def usage_data(source: UsageSources) -> dict:
    now = source.now().astimezone(timezone.utc)
    return {"quota": quota_section(source, now), "tokens": tokens_section(source, now)}
