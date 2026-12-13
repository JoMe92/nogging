"""The host-side public research adapter used only by `nogg planner web-search`.

Outbound requests are pinned to verified public IPv4 addresses. Redirects are manual and each
target is resolved and checked again. The provider key comes from the host environment and is
never returned or logged.
"""
from __future__ import annotations

import html
import http.client
import ipaddress
import json
import os
import re
import socket
import ssl
import time
from html.parser import HTMLParser
from urllib.parse import urlencode, urljoin, urlsplit
import session_signals as signals

QUERY_BYTES = 500
MAX_RESULTS = 5
# Content-Encoding is rejected, so this cap is both the wire and decoded size.
MAX_BYTES = 256 * 1024
MAX_EXCERPT = 4000
MAX_REDIRECTS = 3
TIMEOUT = 8
MAX_FETCH_SECONDS = 12
MAX_TOTAL_SECONDS = 40


class Refused(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def query_text(value: object) -> str:
    if not isinstance(value, str):
        raise Refused("bad_query", "Enter a public search query first.")
    value = " ".join(value.split())
    if not value or len(value.encode("utf-8")) > QUERY_BYTES or any(ord(c) < 32 or ord(c) == 127 for c in value):
        raise Refused("bad_query", f"A query must be plain text of at most {QUERY_BYTES} bytes.")
    return value


def scrub_query(value: object) -> str:
    """Normalize and scrub secrets with the shared Nogging scrubber before consent or egress."""
    return query_text(signals.scrub_secrets(query_text(value)))


def public_ip(value: str) -> bool:
    try:
        address = ipaddress.ip_address(value)
    except ValueError:
        return False
    # Fail closed on IPv6 until dual-stack address pinning is supported by this adapter.
    return address.version == 4 and address.is_global


def resolve_public(host: str) -> list[str]:
    try:
        answers = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except OSError:
        raise Refused("unsafe_url", "This result host could not be verified as public.") from None
    addresses = list(dict.fromkeys(row[4][0] for row in answers))
    if not addresses or any(not public_ip(address) for address in addresses):
        raise Refused("unsafe_url", "This result points to a non-public host.")
    return addresses


def parse_public_url(value: str):
    try:
        parsed = urlsplit(value)
        port = parsed.port
    except (ValueError, AttributeError):
        raise Refused("unsafe_url", "This result is not a valid public web address.") from None
    if (parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password
            or port not in (None, 443) or parsed.hostname.endswith(".local")):
        raise Refused("unsafe_url", "Only public HTTPS pages can be retrieved.")
    return parsed


def request_pinned(value: str, headers: dict[str, str] | None = None, *, deadline: float | None = None):
    parsed = parse_public_url(value)
    addresses = resolve_public(parsed.hostname)
    path = parsed.path or "/"
    if parsed.query:
        path += "?" + parsed.query
    error = None

    def timeout_left() -> float:
        if deadline is None:
            return TIMEOUT
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise Refused("timeout", "Public research reached its time limit.")
        return min(TIMEOUT, remaining)

    for address in addresses:
        raw = None
        conn = None
        try:
            timeout = timeout_left()
            raw = socket.create_connection((address, 443), timeout=timeout)
            tls = ssl.create_default_context().wrap_socket(raw, server_hostname=parsed.hostname)
            conn = http.client.HTTPSConnection(parsed.hostname, timeout=timeout, context=ssl.create_default_context())
            conn.sock = tls
            conn.sock.settimeout(timeout_left())
            conn.request("GET", path, headers={"Accept": "text/html, text/plain;q=0.9", "User-Agent": "Nogging-Planner/1", **(headers or {})})
            conn.sock.settimeout(timeout_left())
            response = conn.getresponse()
            response_headers = {key.lower(): value for key, value in response.getheaders()}
            if "content-encoding" in response_headers:
                raise Refused("unsupported_encoding", "Encoded public responses are not accepted.")
            body = bytearray()
            while True:
                conn.sock.settimeout(timeout_left())
                chunk = response.read(min(16 * 1024, MAX_BYTES + 1 - len(body)))
                timeout_left()
                if not chunk:
                    break
                body.extend(chunk)
                if len(body) > MAX_BYTES:
                    raise Refused("response_too_large", "The public response exceeded the size limit.")
            return response.status, response_headers, bytes(body)
        except Refused:
            raise
        except (OSError, ssl.SSLError, http.client.HTTPException) as exc:
            error = exc
        finally:
            if conn:
                try:
                    conn.close()
                except OSError:
                    pass
            if raw:
                try:
                    raw.close()
                except OSError:
                    pass
    if isinstance(error, TimeoutError):
        raise Refused("timeout", "The public page took too long to answer.") from None
    raise Refused("page_unavailable", "The public page could not be retrieved.") from None


def strip_html(value: bytes) -> str:
    class Text(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.parts = []
            self.hidden = 0

        def handle_starttag(self, tag, attrs):
            if tag.lower() in ("script", "style", "noscript"):
                self.hidden += 1

        def handle_endtag(self, tag):
            if tag.lower() in ("script", "style", "noscript") and self.hidden:
                self.hidden -= 1

        def handle_data(self, data):
            if not self.hidden:
                self.parts.append(data)

    parser = Text()
    parser.feed(value.decode("utf-8", "replace"))
    return " ".join(" ".join(parser.parts).split())[:MAX_EXCERPT]


def fetch_page(value: str, *, deadline: float | None = None) -> tuple[str, str, str]:
    current = value
    fetch_deadline = time.monotonic() + MAX_FETCH_SECONDS
    if deadline is not None:
        fetch_deadline = min(fetch_deadline, deadline)
    for hop in range(MAX_REDIRECTS + 1):
        if time.monotonic() >= fetch_deadline:
            raise Refused("timeout", "Public page retrieval reached its time limit.")
        status, headers, body = request_pinned(current, deadline=fetch_deadline)
        if status in (301, 302, 303, 307, 308):
            location = headers.get("location")
            if not location or hop == MAX_REDIRECTS:
                raise Refused("redirect_limit", "This page redirected too many times.")
            current = urljoin(current, location)
            # Validate before the next request, including relative and protocol-relative redirects.
            parse_public_url(current)
            continue
        media = headers.get("content-type", "").split(";", 1)[0].strip().lower()
        if status < 200 or status >= 300:
            raise Refused("page_unavailable", "The public page could not be retrieved.")
        if media not in ("text/html", "text/plain", "application/xhtml+xml"):
            raise Refused("unsupported_page", "Only public text and HTML pages can be retrieved.")
        text = body.decode("utf-8", "replace") if media == "text/plain" else strip_html(body)
        return current, media, " ".join(text.split())[:MAX_EXCERPT]
    raise Refused("redirect_limit", "This page redirected too many times.")


def brave_search(query: str, key: str, *, deadline: float | None = None) -> list[dict]:
    url = "https://api.search.brave.com/res/v1/web/search?" + urlencode({"q": query, "count": MAX_RESULTS})
    status, headers, body = request_pinned(url, {"Accept": "application/json", "X-Subscription-Token": key}, deadline=deadline)
    if status < 200 or status >= 300:
        raise Refused("provider_unavailable", "The configured public search provider refused the request.")
    if headers.get("content-type", "").split(";", 1)[0].strip().lower() != "application/json":
        raise Refused("provider_unavailable", "The configured public search provider returned an unsupported response.")
    try:
        doc = json.loads(body)
    except (ValueError, UnicodeDecodeError):
        raise Refused("provider_unavailable", "The configured public search provider returned an invalid response.") from None
    return [{"title": item.get("title", ""), "url": item.get("url", ""), "snippet": item.get("description", "")}
            for item in (doc.get("web", {}).get("results", [])[:MAX_RESULTS]) if isinstance(item, dict)]


def run(query: object, key: str | None = None, *, search_fn=brave_search, fetch_fn=fetch_page) -> dict:
    query = scrub_query(query)
    key = key if key is not None else os.environ.get("NOGG_PLANNER_BRAVE_API_KEY")
    if not isinstance(key, str) or not key.strip():
        raise Refused("provider_unconfigured", "Public search is not configured on this host; local planning can continue.")
    deadline = time.monotonic() + MAX_TOTAL_SECONDS
    citations = []
    results = search_fn(query, key.strip(), deadline=deadline)[:MAX_RESULTS]
    for index, result in enumerate(results, 1):
        if time.monotonic() >= deadline:
            raise Refused("timeout", "Public research reached its total time limit.")
        page_url, media, excerpt = fetch_fn(result.get("url", ""), deadline=deadline)
        citations.append({"id": str(index), "title": str(result.get("title", ""))[:300], "url": page_url,
                          "accessed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                          "search_snippet": str(result.get("snippet", ""))[:MAX_EXCERPT],
                          "retrieved_text": excerpt, "media_type": media})
    return {"query": query, "provider": "brave", "citations": citations}
