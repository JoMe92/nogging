"""One-query consent, session binding and bounded results for Pi's host bridge."""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pi_planner_research as bridge  # noqa: E402


class BridgeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.env = {"NOGGING_ROOT": str(self.root), "NOGG_SESSION_NAME": "sf-plan-fixture",
                    "NOGG_SESSION_ROLE": "planning", "NOGG_SESSION_AUTHORITY": "trusted",
                    "NOGG_PLANNER_BRAVE_API_KEY": "provider-secret"}

    def tearDown(self):
        self.tmp.cleanup()

    def test_only_the_displayed_scrubbed_query_is_authorized(self):
        preview = bridge.handle({"action": "preview", "query": "  research password=secret123  "}, env=self.env)
        self.assertEqual(preview["query"], "research password=***REDACTED***")
        grant = bridge.handle({"action": "authorize", "query": preview["query"]}, env=self.env)["grant"]
        sent = []

        def fake_provider(query, key, *, deadline):
            sent.append((query, key))
            return [{"title": "Result", "url": "https://example.com/a", "snippet": "safe snippet"}]

        result = bridge.handle({"action": "search", "query": preview["query"], "grant": grant},
                               env=self.env, search_fn=fake_provider)
        self.assertEqual(sent, [(preview["query"], "provider-secret")])
        self.assertEqual(result["query"], preview["query"])
        self.assertNotIn("provider-secret", repr(result))

    def test_declined_or_expired_grant_makes_no_provider_request(self):
        calls = []
        with self.assertRaises(bridge.Refused):
            bridge.handle({"action": "search", "query": "q", "grant": "0" * 64}, env=self.env,
                          search_fn=lambda *a, **k: calls.append((a, k)))
        token = bridge.authorize("q", env=self.env, now=10)
        with self.assertRaisesRegex(bridge.Refused, "invalid or expired"):
            bridge.search("q", token, env=self.env, now=10 + bridge.GRANT_TTL,
                          search_fn=lambda *a, **k: calls.append((a, k)))
        self.assertEqual(calls, [])

    def test_grant_cannot_be_replayed_or_used_by_another_session(self):
        token = bridge.authorize("q", env=self.env)
        other = {**self.env, "NOGG_SESSION_NAME": "sf-plan-other"}
        with self.assertRaises(bridge.Refused):
            bridge.claim(token, "q", env=other)
        self.assertTrue((bridge.grants_dir(self.env) / f"{token}.json").exists())
        bridge.claim(token, "q", env=self.env)
        again = bridge.authorize("q", env=self.env)
        bridge.claim(again, "q", env=self.env)
        with self.assertRaises(bridge.Refused):
            bridge.claim(again, "q", env=self.env)

    def test_restricted_read_only_and_loop_sessions_cannot_use_the_bridge(self):
        for changes in ({"NOGG_SESSION_AUTHORITY": "restricted"},
                        {"NOGG_SESSION_READ_ONLY": "1"},
                        {"NOGG_SESSION_ROLE": "loop"},
                        {"NOGG_SESSION_ROLE": "lead"}):
            with self.subTest(changes=changes), self.assertRaises(bridge.Refused):
                bridge.handle({"action": "preview", "query": "q"}, env={**self.env, **changes})

    def test_missing_provider_configuration_leaves_local_planning_available(self):
        token = bridge.authorize("q", env=self.env)
        with self.assertRaisesRegex(bridge.Refused, "local planning can continue"):
            bridge.search("q", token, env={k: v for k, v in self.env.items() if k != "NOGG_PLANNER_BRAVE_API_KEY"},
                          search_fn=lambda *a, **k: self.fail("provider called"))

    def test_bounded_snippets_keep_citation_fields_and_drop_bad_urls(self):
        token = bridge.authorize("q", env=self.env)
        rows = [{"title": "T" * 500, "url": "https://example.com/a", "snippet": "S" * 5000}]
        result = bridge.search("q", token, env=self.env, search_fn=lambda *a, **k: rows)
        citation = result["citations"][0]
        self.assertEqual(set(citation), {"id", "title", "url", "accessed_at", "search_snippet"})
        self.assertEqual(len(citation["title"]), 300)
        self.assertEqual(len(citation["search_snippet"]), bridge.research.MAX_EXCERPT)
        self.assertEqual(len(result["citations"]), 1)

    def test_provider_credential_never_enters_preview_or_grant(self):
        preview = bridge.handle({"action": "preview", "query": "q"}, env=self.env)
        grant = bridge.handle({"action": "authorize", "query": "q"}, env=self.env)
        self.assertNotIn("provider-secret", repr(preview))
        self.assertNotIn("provider-secret", repr(grant))
        data = (bridge.grants_dir(self.env) / f"{grant['grant']}.json").read_text()
        self.assertNotIn("provider-secret", data)


if __name__ == "__main__":
    unittest.main()
