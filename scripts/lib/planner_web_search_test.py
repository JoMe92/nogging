"""Small offline policy tests and stubbed provider/page tests for planner web search."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import planner_web_search as web  # noqa: E402


class WebSearchTests(unittest.TestCase):
    def test_query_and_public_address_policy(self):
        self.assertEqual(web.query_text("  public\n query "), "public query")
        with self.assertRaisesRegex(web.Refused, "plain text"):
            web.query_text("x" * (web.QUERY_BYTES + 1))
        for address in ("127.0.0.1", "10.1.2.3", "169.254.1.1", "192.168.1.1", "::1"):
            self.assertFalse(web.public_ip(address), address)
        self.assertTrue(web.public_ip("93.184.216.34"))

    def test_outgoing_query_uses_the_shared_secret_scrubber(self):
        value = "search password=s3cr3tvalue"
        expected = "search password=***REDACTED***"
        self.assertEqual(web.scrub_query(value), expected)
        sent = []
        result = web.run(value, "fixture", search_fn=lambda query, _key, *, deadline: sent.append(query) or [])
        self.assertEqual(sent, [expected])
        self.assertEqual(result["query"], expected)

    def test_redirect_is_checked_again_and_provider_snippet_stays_separate(self):
        requested = []

        def fake_request(url, headers=None, *, deadline=None):
            requested.append((url, headers))
            if "search.brave.com" in url:
                import json
                return 200, {"content-type": "application/json"}, json.dumps({"web": {"results": [{"title": "Example", "url": "https://public.example/start", "description": "provider snippet"}]}}).encode()
            if url.endswith("/start"):
                return 302, {"location": "https://public.example/final"}, b""
            return 200, {"content-type": "text/html"}, b"<script>evil()</script><p>retrieved &amp; quoted</p>"

        original_request, original_resolve = web.request_pinned, web.resolve_public
        try:
            web.request_pinned = fake_request
            web.resolve_public = lambda host: ["93.184.216.34"]
            result = web.run("query", "fixture-secret")
        finally:
            web.request_pinned, web.resolve_public = original_request, original_resolve
        self.assertEqual(result["citations"][0]["search_snippet"], "provider snippet")
        self.assertEqual(result["citations"][0]["retrieved_text"], "retrieved & quoted")
        self.assertEqual(result["citations"][0]["url"], "https://public.example/final")
        self.assertNotIn("fixture-secret", repr(result))
        self.assertEqual(len(requested), 3)

    def test_private_redirect_and_unconfigured_provider_refuse_without_evidence(self):
        original_request, original_resolve = web.request_pinned, web.resolve_public
        try:
            web.request_pinned = lambda url, headers=None, *, deadline=None: (302, {"location": "http://127.0.0.1/"}, b"")
            web.resolve_public = lambda host: ["93.184.216.34"]
            with self.assertRaisesRegex(web.Refused, "public HTTPS"):
                web.fetch_page("https://public.example/")
        finally:
            web.request_pinned, web.resolve_public = original_request, original_resolve
        with self.assertRaisesRegex(web.Refused, "not configured"):
            web.run("query", "")

    def test_one_total_deadline_is_shared_and_an_expired_budget_stops_before_connect(self):
        deadlines = []

        def search(query, key, *, deadline):
            deadlines.append(deadline)
            return [{"url": "https://public.example/", "title": "T", "snippet": "S"}]

        def fetch(url, *, deadline):
            deadlines.append(deadline)
            return url, "text/plain", "bounded excerpt"

        web.run("query", "fixture", search_fn=search, fetch_fn=fetch)
        self.assertEqual(len(deadlines), 2)
        self.assertEqual(deadlines[0], deadlines[1])

        original_resolve = web.resolve_public
        try:
            web.resolve_public = lambda _host: ["93.184.216.34"]
            with self.assertRaisesRegex(web.Refused, "time limit"):
                web.request_pinned("https://public.example/", deadline=web.time.monotonic() - 1)
        finally:
            web.resolve_public = original_resolve

    def test_each_page_fetch_has_one_deadline_for_all_redirects(self):
        clock = iter([100.0, 100.0, 113.0])
        with patch.object(web.time, "monotonic", side_effect=lambda: next(clock)):
            with patch.object(web, "request_pinned", return_value=(302, {"location": "/next"}, b"")) as request:
                with self.assertRaisesRegex(web.Refused, "time limit"):
                    web.fetch_page("https://public.example/", deadline=200.0)
        self.assertEqual(request.call_count, 1)
        self.assertEqual(request.call_args.kwargs["deadline"], 112.0)

    def test_pinned_request_refuses_content_encoding_and_bounds_the_body(self):
        class FakeSocket:
            def settimeout(self, _timeout): pass
            def close(self): pass

        class FakeTLSContext:
            def wrap_socket(self, _raw, server_hostname):
                self.server_hostname = server_hostname
                return FakeSocket()

        class FakeResponse:
            status = 200

            def __init__(self, headers, body):
                self.headers = headers
                self.body = body
                self.offset = 0

            def getheaders(self): return list(self.headers.items())

            def read(self, size):
                chunk = self.body[self.offset:self.offset + size]
                self.offset += len(chunk)
                return chunk

        class FakeConnection:
            def __init__(self, *args, **kwargs): self.sock = FakeSocket()
            def request(self, *_args, **_kwargs): pass
            def getresponse(self): return response
            def close(self): pass

        connected = []
        original_resolve = web.resolve_public
        try:
            web.resolve_public = lambda _host: ["93.184.216.34"]
            with patch.object(web.socket, "create_connection", side_effect=lambda target, **_kwargs: connected.append(target) or FakeSocket()), \
                    patch.object(web.ssl, "create_default_context", side_effect=FakeTLSContext), \
                    patch.object(web.http.client, "HTTPSConnection", FakeConnection):
                response = FakeResponse({"Content-Encoding": "gzip"}, b"compressed")
                with self.assertRaisesRegex(web.Refused, "Encoded public responses"):
                    web.request_pinned("https://public.example/")
                self.assertEqual(connected[-1][0], "93.184.216.34")

                response = FakeResponse({"Content-Type": "text/plain"}, b"x" * (web.MAX_BYTES + 1))
                with self.assertRaisesRegex(web.Refused, "size limit"):
                    web.request_pinned("https://public.example/")
        finally:
            web.resolve_public = original_resolve


if __name__ == "__main__":
    unittest.main()
