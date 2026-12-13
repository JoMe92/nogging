"""Bounded, provider-independent comparison and source review (TASK-NCW-016).

This module owns arithmetic and evidence labels only. The caller supplies the provider,
clock and persisted checkpoint so local-only runs need no provider and interrupted runs do
not replay a completed query.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable
import time


class ResearchRefused(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class Limits:
    max_calls: int
    max_elapsed_seconds: float
    max_spend_usd: float | None = None

    def validate(self) -> "Limits":
        if isinstance(self.max_calls, bool) or not isinstance(self.max_calls, int) or not 1 <= self.max_calls <= 10:
            raise ResearchRefused("bad_budget", "A comparison allows 1 to 10 public calls.")
        if isinstance(self.max_elapsed_seconds, bool) or not isinstance(self.max_elapsed_seconds, (int, float)) or not 1 <= self.max_elapsed_seconds <= 600:
            raise ResearchRefused("bad_budget", "A comparison time ceiling must be 1 to 600 seconds.")
        spend = self.max_spend_usd
        if spend is not None and (isinstance(spend, bool) or not isinstance(spend, (int, float)) or spend <= 0 or spend > 100):
            raise ResearchRefused("bad_budget", "A spend ceiling must be greater than zero and at most 100 USD.")
        return self


def _cost(value: Any) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0:
        raise ResearchRefused("metering_missing", "The provider did not report reliable spend; no cost-bounded request was sent.")
    return round(float(value), 6)


def run_comparison(queries: list[str], provider: Callable[[str], dict], limits: Limits, *,
                   checkpoint: dict | None = None, clock: Callable[[], float] = time.monotonic,
                   cancelled: Callable[[], bool] = lambda: False,
                   save: Callable[[dict], None] = lambda _state: None,
                   metered: bool = False) -> dict:
    """Run each query once, persist after every result, and return useful partial work.

    `provider` returns `{citations: [...], cost_usd: number}`. If a spend ceiling is
    requested, a missing or invalid meter is refused before the first provider call.
    Checkpoints carry completed query indexes and actual cumulative calls, time and spend.
    """
    limits.validate()
    if limits.max_spend_usd is not None and not metered:
        raise ResearchRefused("metering_missing", "The provider has no reliable spend meter; no cost-bounded request was sent.")
    if not isinstance(queries, list) or not queries or len(queries) > 10 or any(not isinstance(q, str) or not q.strip() for q in queries):
        raise ResearchRefused("bad_query", "A comparison needs 1 to 10 non-empty public queries.")
    prior = dict(checkpoint or {})
    done = prior.get("completed", {})
    if not isinstance(done, dict):
        raise ResearchRefused("bad_checkpoint", "The saved comparison cannot be resumed safely.")
    calls = prior.get("calls", 0)
    spent = prior.get("spent_usd", 0.0)
    elapsed_before = prior.get("elapsed_seconds", 0.0)
    if isinstance(calls, bool) or not isinstance(calls, int) or calls < 0 or not isinstance(spent, (int, float)) or spent < 0:
        raise ResearchRefused("bad_checkpoint", "The saved comparison has invalid budget totals.")
    if limits.max_spend_usd is not None and any(not isinstance(item, dict) or "cost_usd" not in item for item in done.values()):
        raise ResearchRefused("metering_missing", "Saved results lack provider metering; a spend ceiling cannot be enforced.")
    started = clock()
    results = list(prior.get("results", []))
    stop_reason = None

    def snapshot(status: str) -> dict:
        elapsed = round(float(elapsed_before) + max(0.0, clock() - started), 3)
        state = {"status": status, "results": results, "completed": done, "calls": calls,
                 "elapsed_seconds": elapsed, "spent_usd": round(float(spent), 6),
                 "stop_reason": stop_reason}
        save(state)
        return state

    if limits.max_spend_usd is not None and _cost(prior.get("spent_usd", 0)) > limits.max_spend_usd:
        raise ResearchRefused("bad_budget", "The saved spend already exceeds this comparison's ceiling.")
    for index, query in enumerate(queries):
        key = str(index)
        if key in done:
            continue
        if cancelled():
            stop_reason = "cancelled"
            return snapshot("partial")
        elapsed = float(elapsed_before) + max(0.0, clock() - started)
        if calls >= limits.max_calls:
            stop_reason = "call_limit"
            return snapshot("partial")
        if elapsed >= limits.max_elapsed_seconds:
            stop_reason = "time_limit"
            return snapshot("partial")
        if limits.max_spend_usd is not None and spent >= limits.max_spend_usd:
            stop_reason = "spend_limit"
            return snapshot("partial")
        try:
            # Count attempts before calling the provider, including a failed or cancelled call.
            calls += 1
            item = provider(query)
            if not isinstance(item, dict) or not isinstance(item.get("citations"), list):
                raise ResearchRefused("provider_invalid", "The provider returned no reviewable sources.")
            cost = _cost(item.get("cost_usd")) if limits.max_spend_usd is not None else 0.0
            if limits.max_spend_usd is not None and spent + cost > limits.max_spend_usd:
                results.append({"query": query, "citations": item["citations"], "cost_usd": cost})
                done[key] = {"cost_usd": cost}
                spent = round(float(spent) + cost, 6)
                stop_reason = "spend_limit"
                return snapshot("partial")
            result = {"query": query, "citations": item["citations"], "cost_usd": cost if limits.max_spend_usd is not None else None}
            results.append(result)
            done[key] = {"cost_usd": cost if limits.max_spend_usd is not None else None}
            spent = round(float(spent) + cost, 6)
            state = snapshot("running")
            elapsed_before = state["elapsed_seconds"]
            started = clock()
        except Exception as error:
            stop_reason = getattr(error, "code", "provider_failure")
            done[key] = {"error": stop_reason}
            results.append({"query": query, "error": stop_reason})
            return snapshot("partial")
    return snapshot("complete")


FINDING_TYPES = frozenset({"observed_fact", "inference", "uncertainty", "conflict"})


def review_findings(findings: Any, citations: Any) -> list[dict]:
    """Validate claim labels and evidence links, then flag opposite claims as conflicts.

    The reviewer/model proposes findings; this deterministic layer never promotes an
    unsupported claim into a fact. Source quality is a visible rubric, not a truth score.
    """
    if not isinstance(findings, list) or not isinstance(citations, list):
        raise ResearchRefused("bad_evidence", "Findings and sources must be lists.")
    by_id = {item.get("id"): item for item in citations if isinstance(item, dict) and isinstance(item.get("id"), str)}
    checked = []
    for raw in findings[:50]:
        if not isinstance(raw, dict) or raw.get("type") not in FINDING_TYPES or not isinstance(raw.get("claim"), str) or not raw["claim"].strip():
            raise ResearchRefused("bad_evidence", "Each finding needs a claim and a supported evidence type.")
        refs = raw.get("sources", [])
        if not isinstance(refs, list) or not refs or any(ref not in by_id for ref in refs):
            raise ResearchRefused("unsupported_claim", "Every finding must cite a saved source.")
        row = {"type": raw["type"], "claim": raw["claim"].strip()[:1000], "sources": refs[:8],
               "confidence": raw.get("confidence", "uncertain") if raw["type"] != "observed_fact" else "source reports this",
               "quality": [source_quality(by_id[ref]) for ref in refs[:8]],
               "topic": str(raw.get("topic", raw["claim"])).strip().casefold(),
               "position": str(raw.get("position", raw["claim"])).strip().casefold()}
        checked.append(row)
    positions: dict[str, set[str]] = {}
    for row in checked:
        positions.setdefault(row["topic"], set()).add(row["position"])
    for row in checked:
        if len(positions[row["topic"]]) > 1:
            row["type"] = "conflict"
        del row["topic"]
        del row["position"]
    return checked


def source_quality(source: dict) -> str:
    """Coarse review prompt: direct source, institutional source, or secondary/unclear."""
    kind = str(source.get("source_type", "")).casefold()
    if kind in {"primary", "official", "first_party"}:
        return "primary"
    if kind in {"institutional", "academic", "standards_body"}:
        return "institutional"
    return "secondary_or_unclear"
