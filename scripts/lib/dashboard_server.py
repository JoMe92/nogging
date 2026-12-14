"""The HTTP server of `nogg dashboard`: routes, static map, limits and lifecycle.

GET and HEAD only, on HTTP/1.0 with no keep-alive. Assets load into a fixed map at
start, so no request can name a path, and nothing here logs a request: the only
output is the address and, on a terminal, the link. Every decision about what is
allowed lives in `dashboard_security`.
"""
from __future__ import annotations

import errno, gzip, json, os, re, shutil, signal, socket, socketserver, subprocess, sys, threading, time
from dataclasses import dataclass
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from pathlib import Path

import dashboard_cache as cache
import dashboard_graph as graph
import dashboard_metrics as metrics
import dashboard_model as model
import dashboard_security as sec

DEFAULT_PORT = 8742
MAX_THREADS = 16
MAX_REQUEST_LINE = 8 * 1024
MAX_HEADERS = 16 * 1024
SOCKET_TIMEOUT = 5.0
READ_DEADLINE = 10.0
DRAIN_SECONDS = 1.0
DRAIN_BYTES = 256 * 1024
STOP_POLL = 0.25           # how often the main thread looks at the stop flag (see `serve`)
STOP_GRACE = 1.0           # seconds a source's child gets after SIGTERM before SIGKILL
STOP_JOIN = 3.0            # seconds the refresher thread gets to end after its children are gone
_HEAD_END = re.compile(rb"\n\r?\n")

CONTENT_TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
                 ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
                 ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2",
                 ".txt": "text/plain; charset=utf-8"}
COMPRESSIBLE = {".html", ".js", ".css", ".svg", ".txt"}
REASONS = {400: "bad_request", 401: "unauthorized", 403: "forbidden", 404: "not_found",
           405: "method_not_allowed", 414: "uri_too_long", 421: "misdirected_request",
           429: "too_many_requests", 431: "headers_too_large", 500: "internal_error",
           501: "not_built", 503: "busy",
           # The two fixed refusals of a pairing code that is no guess (design Decision 7).
           "pairing_used": "pairing_used", "pairing_expired": "pairing_expired"}


def iso(timestamp):
    moment = datetime.fromtimestamp(timestamp, timezone.utc)
    return moment.isoformat(timespec="seconds").replace("+00:00", "Z")


@dataclass(frozen=True)
class Response:
    status: int
    body: bytes
    content_type: str = "application/json"
    gzipped: bytes | None = None
    api: bool = True
    headers: tuple = ()


@dataclass(frozen=True)
class Request:
    path: str
    query: str
    match: re.Match | None
    authorization: str | None
    cookie: str | None
    method: str | None = None            # None fails closed: only a GET redeems a pairing code
    peer: str | None = None


def load_assets(directory):
    """The fixed map of URL path to Response. It is built once at start, and a request
    only ever looks a key up. A symbolic link or an unknown file type is left out."""
    directory, assets = Path(directory), {}
    for path in sorted(directory.rglob("*")):
        if path.is_symlink() or not path.is_file() or path.suffix not in CONTENT_TYPES:
            continue
        relative = path.relative_to(directory).as_posix()
        body = path.read_bytes()
        packed = gzip.compress(body, mtime=0) if path.suffix in COMPRESSIBLE else None
        assets["/" if relative == "index.html" else f"/assets/{relative}"] = Response(
            200, body, CONTENT_TYPES[path.suffix], packed, api=False)
    if "/" not in assets:
        raise RuntimeError(f"dashboard shell is missing: {directory / 'index.html'}")
    return assets


# --- routes -----------------------------------------------------------------------

def api_response(server, name, data, sources=None, headers=()):
    """The envelope every API response uses."""
    doc = {"schema": f"nogg.dashboard.{name}/v1", "as_of": iso(server.wall_clock()),
           "sources": sources or {}, "data": data}
    return Response(200, json.dumps(doc, sort_keys=True).encode(), headers=tuple(headers))


def api_error(server, status, headers=(), reason=None, **flags):
    """A refusal: the envelope with a fixed reason, and nothing from the request. `reason`
    names another entry of REASONS; `flags` are booleans only."""
    assert all(type(value) is bool for value in flags.values())
    doc = {"schema": "nogg.dashboard.error/v1", "as_of": iso(server.wall_clock()),
           "sources": {}, "data": {"error": REASONS[reason or status], **flags}}
    return Response(status, json.dumps(doc, sort_keys=True).encode(), headers=tuple(headers))


def too_many(server):
    return api_error(server, 429, [("Retry-After", str(server.failures.retry_after()))])


def refuse_attempt(server):
    """A failed authentication: 401, then 429 once the limit is reached. The limit only
    ever applies after a mismatch, so no flood can refuse a correct token or session."""
    if server.failures.blocked():
        return too_many(server)
    server.failures.record()
    return api_error(server, 401)


def check_session(server, request):
    """None when the request may go on, otherwise the refusal. A request with no cookie
    or a genuine expired one is not an attempt at guessing, so it is a plain 401."""
    if not server.token_required:
        return None
    cookie = sec.cookie_from_header(request.cookie, sec.cookie_name(server.port))
    if cookie is None:
        return api_error(server, 401)
    state = sec.cookie_state(server.secret.current(), cookie, server.wall_clock())
    if state == "valid":
        return None
    return api_error(server, 401) if state == "expired" else refuse_attempt(server)


def record(server, event, **fields):
    """An audit event while a request is served. One that cannot be written does not fail
    the request: the service's writer has already sent the line to stdout, the journal."""
    if server.audit is None:
        return
    try:
        server.audit(event, **fields)
    except OSError:
        pass


def route_pairing(server, request, code):
    """Redeem a one-time pairing code (design Decision 7). The secret is read once and the
    same value checks the code and signs the cookie, so a rotation in between cannot turn
    an old link into a new cookie. Only an unknown code counts as a failed attempt."""
    if request.method != "GET":                 # a HEAD or a prefetch never burns a code
        return api_error(server, 401)
    if server.pairing is None:                   # a terminal run: a code is a wrong credential
        return refuse_attempt(server)
    secret = server.secret.current()
    if not sec.secret_acceptable(secret):
        return api_error(server, 401)
    now = server.wall_clock()
    presented = sec.cookie_from_header(request.cookie, sec.cookie_name(server.port))
    if presented is not None and sec.cookie_state(secret, presented, now) != "valid":
        presented = None
    issue = sec.new_cookie(secret, now)
    found = server.pairing.redeem(code, secret, issue=issue, presented=presented, peer=request.peer)
    if found.outcome == "unknown":
        return refuse_attempt(server)
    if found.outcome == "expired":
        return api_error(server, 401, reason="pairing_expired")
    if found.outcome == "redeemed":
        record(server, "link_redeemed", id=found.id, peer=request.peer)
        return api_response(server, "auth", {}, headers=[("Set-Cookie", sec.cookie_header(server.port, issue))])
    if found.outcome == "again":
        return api_response(server, "auth", {})
    if found.first_replay:
        record(server, "link_replayed", id=found.id, peer=request.peer, same_peer=found.same_peer)
    if found.outcome == "used_elsewhere":
        return api_response(server, "auth", {"pairing": "used_elsewhere", "same_peer": found.same_peer})
    return api_error(server, 401, reason="pairing_used", same_peer=found.same_peer)


def route_auth(server, request):
    """Trade the token or a pairing code for a cookie, or report whether the session is
    still good."""
    if not server.token_required:
        return api_response(server, "auth", {})
    code = sec.pairing_code(request.authorization)
    if code is not None:
        return route_pairing(server, request, code)
    token = sec.bearer_token(request.authorization)
    if token is None:
        return check_session(server, request) or api_response(server, "auth", {})
    secret = server.secret.current()
    if not sec.token_matches(secret, token):
        return refuse_attempt(server)
    cookie = sec.set_cookie_value(server.port, secret, server.wall_clock())
    return api_response(server, "auth", {}, headers=[("Set-Cookie", cookie)])


def render_api(server, name, sources, build, memo=None, expect=()):
    """A cached API response built from the named sources. It is built and compressed
    once per change of those sources, so a request only looks it up. `memo` tells apart
    the responses of a route that takes parameters. `expect` names sources the response is
    about even when this process reads none of them: they are reported `absent`. Every API
    request is demand: it keeps the refresher awake."""
    server.refresher.touch()

    def make(snapshots, statuses):
        statuses = {**{name: {"state": "absent", "as_of": None, "generation": 0}
                       for name in expect if name not in statuses}, **statuses}
        as_of = max((item["as_of"] for item in statuses.values() if item["as_of"]), default=None)
        data = build(snapshots, statuses)
        if data is None:                          # a builder's "no such thing": a plain 404
            return api_error(server, 404)
        doc = {"schema": f"nogg.dashboard.{name}/v1", "as_of": as_of or iso(server.wall_clock()),
               "sources": statuses, "data": data}
        body = json.dumps(doc, sort_keys=True).encode()
        return Response(200, body, gzipped=gzip.compress(body, mtime=0))
    return server.refresher.render(memo or name, sources, make)


def route_freshness(server, request):
    return render_api(server, "freshness", list(server.refresher.cells), lambda snapshots, statuses: statuses)


def route_beads(server, request):
    return render_api(server, "beads", ["beads"],
                      lambda snapshots, statuses: model.bead_list(snapshots.get("beads") or {}))


def route_changes(server, request):
    return render_api(server, "changes", ["beads"],
                      lambda snapshots, statuses: model.change_list(snapshots.get("beads") or {}))


def route_bead_detail(server, request):
    """One Bead with its evidence, built from the snapshots. An unknown ID is a 404 once the
    Bead list is loaded; the response is memoised per Bead and per change of the sources."""
    identifier = request.match.group("id")
    names = model.DETAIL_SOURCES
    return render_api(server, "bead", [name for name in names if name in server.refresher.cells],
                      lambda snapshots, statuses: model.bead_detail(snapshots, identifier, statuses),
                      memo=f"bead/{identifier}", expect=names)


def route_summary(server, request):
    """Panels 1 to 6 of the start page for the range in the query (`range=7d|30d|90d|all`,
    default 30d). Every source is named in the envelope; one this process does not read is
    `absent`, and its blocks say so and show no zero."""
    try:
        range_name = metrics.parse_range(request.query)
    except ValueError:
        return api_error(server, 400)
    names = ("beads", "sessions", "tests", "git", "tokens")
    now = datetime.fromtimestamp(server.wall_clock(), timezone.utc)
    # The UTC day is part of the memo key, so the window and the age move on at midnight
    # even when no source changed.
    return render_api(server, "summary", [name for name in names if name in server.refresher.cells],
                      lambda snapshots, statuses: metrics.summary_view(snapshots, now, range_name),
                      memo=f"summary?{range_name}&{now.date().isoformat()}", expect=names)


def route_graph(server, request):
    """One change, the neighbourhood of one Bead or the ready frontier as a flow. A reload
    that changes nothing rebuilds the envelope, and the layout comes from the graph cache."""
    try:
        scope, closed, depth = graph.parse_request(request.query)
    except ValueError:
        return api_error(server, 400)

    def build(snapshots, statuses):
        generation = statuses.get("beads", {}).get("generation")
        return server.graph_cache.view(generation, (scope, closed, depth),
                                       lambda: graph.graph_view(snapshots.get("beads") or {}, scope, closed, depth))
    return render_api(server, "graph", ["beads"], build, memo=f"graph?{scope}&{closed}&{depth}")


ROUTES = ((re.compile(r"/api/v1/auth"), route_auth),
          (re.compile(r"/api/v1/freshness"), route_freshness),
          (re.compile(r"/api/v1/beads"), route_beads),
          (re.compile(r"/api/v1/changes"), route_changes),
          (re.compile(r"/api/v1/beads/(?P<id>[^/]+)"), route_bead_detail),
          (re.compile(r"/api/v1/summary"), route_summary),
          (re.compile(r"/api/v1/graph"), route_graph))


def find_route(path):
    """(route, match), or (None, None). A Bead ID that fails the strict form is no route."""
    for pattern, route in ROUTES:
        match = pattern.fullmatch(path)
        if match is None:
            continue
        if "id" in pattern.groupindex and not sec.BEAD_ID.fullmatch(match.group("id")):
            return None, None
        return route, match
    return None, None
