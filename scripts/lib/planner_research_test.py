"""Provider-independent budgets, checkpoint resume and source review for TASK-NCW-016."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import planner_research as research  # noqa: E402


class ResearchTest(unittest.TestCase):
    def test_budget_arithmetic_covers_all_queries(self):
        calls = []
        result = research.run_comparison(["one", "two", "three"],
            lambda query: calls.append(query) or {"citations": [], "cost_usd": .2},
            research.Limits(2, 30, .5), metered=True)
        self.assertEqual(calls, ["one", "two"])
        self.assertEqual(result["status"], "partial")
        self.assertEqual(result["stop_reason"], "call_limit")
        self.assertEqual(result["calls"], 2)
        self.assertEqual(result["spent_usd"], .4)

    def test_missing_metering_refuses_before_provider_call(self):
        calls = []
        with self.assertRaisesRegex(research.ResearchRefused, "no reliable spend meter"):
            research.run_comparison(["one"], lambda query: calls.append(query),
                                    research.Limits(2, 30, 1), metered=False)
        self.assertEqual(calls, [])

    def test_cost_overrun_retains_the_result_and_stops_new_calls(self):
        calls = []
        result = research.run_comparison(["one", "two"],
            lambda query: calls.append(query) or {"citations": [{"id": "s"}], "cost_usd": .7},
            research.Limits(4, 30, .5), metered=True)
        self.assertEqual(calls, ["one"])
        self.assertEqual(result["status"], "partial")
        self.assertEqual(result["stop_reason"], "spend_limit")
        self.assertEqual(result["results"][0]["citations"], [{"id": "s"}])

    def test_cancel_persists_partial_and_restart_does_not_replay(self):
        calls = []
        first = research.run_comparison(["one", "two"],
            lambda query: calls.append(query) or {"citations": [{"id": query}]},
            research.Limits(4, 30), cancelled=lambda: len(calls) == 1)
        self.assertEqual(first["status"], "partial")
        self.assertEqual(first["stop_reason"], "cancelled")
        resumed = research.run_comparison(["one", "two"],
            lambda query: calls.append(query) or {"citations": [{"id": query}]},
            research.Limits(4, 30), checkpoint=first)
        self.assertEqual(calls, ["one", "two"])
        self.assertEqual(resumed["status"], "complete")

    def test_provider_failure_consumes_call_and_is_not_replayed(self):
        calls = []
        def provider(query):
            calls.append(query)
            if query == "one":
                raise RuntimeError("offline")
            return {"citations": [{"id": "two"}]}
        failed = research.run_comparison(["one", "two"], provider, research.Limits(4, 30))
        resumed = research.run_comparison(["one", "two"], provider, research.Limits(4, 30), checkpoint=failed)
        self.assertEqual(calls, ["one", "two"])
        self.assertEqual(resumed["calls"], 2)
        self.assertEqual(resumed["results"][0]["error"], "provider_failure")
        self.assertEqual(resumed["results"][1]["citations"], [{"id": "two"}])

    def test_time_ceiling_is_aggregate(self):
        now = [0.0]
        calls = []
        def provider(query):
            calls.append(query)
            now[0] += 2
            return {"citations": []}
        result = research.run_comparison(["one", "two", "three"], provider,
                                        research.Limits(4, 3), clock=lambda: now[0])
        self.assertEqual(calls, ["one", "two"])
        self.assertEqual(result["stop_reason"], "time_limit")

    def test_source_quality_and_conflicting_claims_remain_explicit(self):
        rows = research.review_findings([
            {"topic": "capability", "position": "yes", "type": "observed_fact", "claim": "Provider documents the capability", "sources": ["a"]},
            {"topic": "capability", "position": "no", "type": "observed_fact", "claim": "Project records no capability", "sources": ["b"]},
            {"type": "uncertainty", "claim": "Export timing is unknown", "sources": ["a"]},
        ], [{"id": "a", "source_type": "official"}, {"id": "b", "source_type": "secondary"}])
        self.assertEqual([row["type"] for row in rows], ["conflict", "conflict", "uncertainty"])
        self.assertEqual(rows[0]["quality"], ["primary"])
        self.assertEqual(rows[1]["quality"], ["secondary_or_unclear"])
        self.assertEqual(rows[2]["confidence"], "uncertain")

    def test_unsupported_claim_is_rejected(self):
        with self.assertRaisesRegex(research.ResearchRefused, "must cite a saved source"):
            research.review_findings([{"type": "observed_fact", "claim": "fact", "sources": ["missing"]}], [])

    def test_invalid_budget_values_are_rejected(self):
        for limits in (research.Limits(0, 10), research.Limits(2, 601), research.Limits(1, 10, 0)):
            with self.subTest(limits=limits), self.assertRaises(research.ResearchRefused):
                limits.validate()


if __name__ == "__main__":
    unittest.main()
