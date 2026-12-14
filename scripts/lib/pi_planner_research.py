"""Host-side public search broker for trusted Pi planning sessions (pi-planner-research TASK-PLR-001).

The launcher starts this process beside Pi (design Decisions 1, 2 and 4). It holds the provider key,
which it reads once from a per-launch copy that it unlinks at once; it never takes the key from
argv or its environment. Pi reaches it only through a private Unix socket and sends one closed request
`{"v":1,"action":"search","query":"..."}`; nothing Pi sends can grant consent.

For each request the broker scrubs the query with the Console planner adapter's policy and asks the
authenticated Console to show it to the owner (console/server/pi-search.js), holding that connection
open. Only an `approved` decision read on that connection lets it call the provider, once, for that
exact query; a decline, expiry, cancellation, closed Console or missing key makes no provider
request. Reads stop after 5 seconds or 4 KiB, and at most two requests run at once.

The socket is not an authentication boundary: any same-UID caller can reach it, and that caller can
still only ask. The Console owner's action is the consent authority.
"""
from __future__ import annotations

import json
import os
import re
import select
import socket
import stat
import sys
import threading
import time
import unicodedata
from pathlib import Path

import planner_web_search as research
import session_signals as signals

PROTOCOL = 1
MAX_REQUEST_BYTES = 4096
READ_SECONDS = 5.0
MAX_CONCURRENT = 2
# Connections still sending their request; each is bounded by the read deadline.
MAX_READERS = 16
# The Console keeps a request for 120 s; the broker waits a little longer for its answer.
APPROVAL_SECONDS = 130.0
MAX_KEY_BYTES = 512
MAX_DECISION_BYTES = 1024
HIDDEN_CATEGORIES = frozenset({"Cc", "Cf", "Co", "Cs", "Cn", "Zl", "Zp"})
SESSION_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")
KEY_RE = re.compile(r"^[\x21-\x7e]{8,512}$")
DECISIONS = {
    "declined": "The owner declined this search in the Console; no provider request was made.",
    "expired": "The search was not approved in the Console in time; no provider request was made.",
    "unavailable": "The Console closed before approving this search; no provider request was made.",
    "refused": "The Console refused this search request; no provider request was made.",
}


class Refused(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def read_key_copy(path: str) -> tuple[str | None, str]:
    """Read the launcher's per-launch key copy once and unlink it, whatever it holds. The copy must
    be a regular file of this user with no group or other access, in a directory of this user with
    no group or other access, and never a link. Returns (key, "") or (None, reason)."""
    data = b""
    try:
        parent = os.lstat(os.path.dirname(os.path.abspath(path)))
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    except OSError:
        return None, "unsafe_key"
    try:
        info = os.fstat(fd)
        safe = (stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and not info.st_mode & 0o077
                and info.st_size <= MAX_KEY_BYTES + 2 and stat.S_ISDIR(parent.st_mode)
                and parent.st_uid == os.getuid() and not parent.st_mode & 0o077)
        if safe:
            data = os.read(fd, MAX_KEY_BYTES + 3)
    except OSError:
        safe = False
    finally:
        os.close(fd)
        try:
            os.unlink(path)
        except OSError:
            pass
    if not safe:
        return None, "unsafe_key"
    key = data.decode("ascii", "replace").strip()
    return (key, "") if KEY_RE.fullmatch(key) else (None, "unsafe_key")


def parse_request(raw: bytes) -> str:
    """The one request shape Pi may send, as its scrubbed, normalized query."""
    try:
        doc = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise Refused("bad_request", "The public search request is invalid.") from None
    if (not isinstance(doc, dict) or set(doc) != {"v", "action", "query"} or doc.get("v") != PROTOCOL
            or doc.get("action") != "search"):
        raise Refused("bad_request", "The public search request is invalid.")
    try:
        query = research.scrub_query(doc.get("query"))
    except research.Refused as refused:
        raise Refused(refused.code, refused.message) from None
    # The model writes this query; nothing in it may be invisible to the owner who approves it.
    if any(unicodedata.category(c) in HIDDEN_CATEGORIES or (c.isspace() and c != " ") for c in query):
        raise Refused("bad_query", "The query holds invisible or control characters; use plain visible text.")
    return query


def read_line(conn: socket.socket, *, limit: int = MAX_REQUEST_BYTES, seconds: float = READ_SECONDS) -> bytes:
    """One newline-terminated line within `seconds` in total and `limit` bytes, else Refused."""
    deadline = time.monotonic() + seconds
    data = b""
    while b"\n" not in data:
        left = deadline - time.monotonic()
        if left <= 0:
            raise Refused("timeout", "The public search request was not read in time.")
        conn.settimeout(left)
        try:
            chunk = conn.recv(limit + 1 - len(data))
        except (socket.timeout, TimeoutError):
            raise Refused("timeout", "The public search request was not read in time.") from None
        if not chunk:
            raise Refused("bad_request", "The public search request was incomplete.")
        data += chunk
        if len(data) > limit:
            raise Refused("too_large", "The public search request exceeded its limit.")
    line, rest = data.split(b"\n", 1)
    if rest:
        raise Refused("bad_request", "The public search request is invalid.")
    return line


def ask_console(console_socket: str, session: str, query: str, client: socket.socket | None = None,
                *, seconds: float = APPROVAL_SECONDS) -> str:
    """Show the request in the Console and wait for the owner's decision on this connection.
    If `client` (Pi's connection) closes or sends anything, the request is withdrawn."""
    console = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        console.settimeout(2)
        console.connect(console_socket)
    except OSError:
        console.close()
        raise Refused("console_unavailable", "The Console is not running, so nobody can approve this search; "
                      "no provider request was made. Local planning can continue.") from None
    with console:
        console.sendall(json.dumps({"v": 1, "session": session, "query": query},
                                   ensure_ascii=False).encode("utf-8") + b"\n")
        deadline = time.monotonic() + seconds
        data = b""
        watched = [console] + ([client] if client is not None else [])
        while b"\n" not in data:
            left = deadline - time.monotonic()
            if left <= 0:
                raise Refused("expired", DECISIONS["expired"])
            ready, _, _ = select.select(watched, [], [], left)
            if client is not None and client in ready:
                raise Refused("cancelled", "The search was cancelled; no provider request was made.")
            if console in ready:
                chunk = console.recv(MAX_DECISION_BYTES + 1 - len(data))
                if not chunk:
                    break
                data += chunk
                if len(data) > MAX_DECISION_BYTES:
                    break
    try:
        decision = json.loads(data.split(b"\n", 1)[0].decode("utf-8")).get("decision")
    except (UnicodeDecodeError, ValueError, AttributeError):
        decision = None
    if decision == "approved":
        return decision
    code = decision if decision in DECISIONS else "unavailable"
    raise Refused(code, DECISIONS[code])


def visible(text: str) -> str:
    """`text` without the characters a reader cannot see (HIDDEN_CATEGORIES): result text is
    provider-controlled and must not carry hidden instructions or a disguised boundary."""
    return "".join(c for c in text if unicodedata.category(c) not in HIDDEN_CATEGORIES)


def search(query: str, key: str, *, search_fn=None) -> dict:
    """One provider request for the approved query: bounded snippets and public URLs, no page fetch."""
    deadline = time.monotonic() + research.MAX_TOTAL_SECONDS
    request = research.brave_search if search_fn is None else search_fn
    items = request(query, key, deadline=deadline)[:research.MAX_RESULTS]
    citations = []
    for index, item in enumerate(items, 1):
        if not isinstance(item, dict):
            continue
        raw_url = str(item.get("url", ""))
        if visible(raw_url) != raw_url:
            continue  # a URL with hidden characters is dropped, never silently altered
        title = visible(signals.clean_excerpt(visible(str(item.get("title", ""))), limit=300) or "")
        snippet = visible(signals.clean_excerpt(visible(str(item.get("snippet", ""))), limit=research.MAX_EXCERPT) or "")
        url = signals.clean_excerpt(raw_url, limit=2048) or ""
        try:
            research.parse_public_url(url)
        except research.Refused:
            continue
        citations.append({"id": str(index), "title": title, "url": url,
                          "accessed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                          "search_snippet": snippet})
    return {"query": query, "provider": "brave", "citations": citations}


class Broker:
    def __init__(self, *, session: str, console_socket: str, key: str | None, key_problem: str = "",
                 search_fn=None, read_seconds: float = READ_SECONDS, approval_seconds: float = APPROVAL_SECONDS):
        self.session = session
        self.console_socket = console_socket
        self._key = key
        self.key_problem = key_problem or ("" if key else "provider_unconfigured")
        self.search_fn = search_fn
        self.read_seconds = read_seconds
        self.approval_seconds = approval_seconds
        self.slots = threading.BoundedSemaphore(MAX_CONCURRENT)
        self.readers = threading.BoundedSemaphore(MAX_READERS)

    def answer(self, conn: socket.socket, query: str) -> dict:
        if self._key is None:
            if self.key_problem == "unsafe_key":
                raise Refused("unsafe_key", "The host's search key could not be delivered safely, so public search "
                              "is unavailable; local planning can continue.")
            raise Refused("provider_unconfigured", "Public search is not configured on this host; local planning can continue.")
        ask_console(self.console_socket, self.session, query, conn, seconds=self.approval_seconds)
        return search(query, self._key, search_fn=self.search_fn)

    def handle(self, conn: socket.socket) -> None:
        with conn:
            # The request is read before a search slot is taken, so a slow sender holds only a
            # reader, bounded by the read deadline, never one of the two search slots.
            if not self.readers.acquire(blocking=False):
                reply(conn, failure("busy", "Too many connections are sending search requests; try again later."))
                return drain(conn)
            try:
                query = parse_request(read_line(conn, seconds=self.read_seconds))
            except Refused as refused:
                return reply(conn, failure(refused.code, refused.message))
            finally:
                self.readers.release()
            if not self.slots.acquire(blocking=False):
                return reply(conn, failure("busy", "Two public searches are already running; try again later."))
            try:
                response = {"ok": True, "result": self.answer(conn, query)}
            except (Refused, research.Refused) as refused:
                response = failure(refused.code, refused.message)
            except Exception:
                response = failure("provider_unavailable", "Public search could not be completed.")
            finally:
                # Free the slot before answering: a caller that has its answer may ask again at once.
                self.slots.release()
            reply(conn, response)

    def serve(self, socket_path: str) -> int:
        path = Path(socket_path)
        if path.exists() or path.is_symlink():
            raise SystemExit("public search broker socket path already exists")
        os.chmod(path.parent, 0o700)
        # Bind and listen under a temporary name, then rename: the path appears only once it
        # accepts, so a waiter never needs a probe connection that would take a slot.
        staging = path.with_name(path.name + ".staging")
        server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        old = os.umask(0o177)
        try:
            server.bind(str(staging))
        finally:
            os.umask(old)
        os.chmod(staging, 0o600)
        server.listen(8)
        os.rename(staging, path)
        try:
            while True:
                conn, _ = server.accept()
                threading.Thread(target=self.handle, args=(conn,), daemon=True).start()
        finally:
            server.close()
            path.unlink(missing_ok=True)


def failure(code: str, message: str) -> dict:
    return {"ok": False, "error": {"code": code, "message": message}}


def reply(conn: socket.socket, response: dict) -> None:
    try:
        conn.settimeout(2)
        conn.sendall(json.dumps(response, ensure_ascii=False).encode("utf-8") + b"\n")
    except OSError:
        pass


def drain(conn: socket.socket, *, limit: int = MAX_REQUEST_BYTES, seconds: float = 0.5) -> None:
    """After a refusal sent before reading: stop writing and let the caller finish its (bounded)
    request, so it reads the refusal instead of meeting a closed socket mid-write."""
    try:
        conn.shutdown(socket.SHUT_WR)
        deadline = time.monotonic() + seconds
        taken = 0
        while taken <= limit:
            left = deadline - time.monotonic()
            if left <= 0:
                return
            conn.settimeout(left)
            chunk = conn.recv(limit + 1 - taken)
            if not chunk:
                return
            taken += len(chunk)
    except OSError:
        return


def wait_for_socket(socket_path: str, seconds: float = 5) -> int:
    """Wait until the broker's socket exists; it appears only once the broker accepts."""
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            if stat.S_ISSOCK(os.lstat(socket_path).st_mode):
                return 0
        except OSError:
            pass
        time.sleep(0.025)
    print("public search broker did not start", file=sys.stderr)
    return 1


def main(argv: list[str] | None = None, *, search_fn=None) -> int:
    """`--serve SOCKET --session NAME --console-socket PATH (--key-file COPY | --no-key REASON)` or `--wait SOCKET`."""
    args = list(sys.argv[1:] if argv is None else argv)
    if len(args) == 2 and args[0] == "--wait":
        return wait_for_socket(args[1])
    if len(args) != 8 or args[0] != "--serve" or args[2] != "--session" or args[4] != "--console-socket":
        print("usage: pi_planner_research.py --serve SOCKET --session NAME --console-socket PATH "
              "(--key-file COPY | --no-key REASON)", file=sys.stderr)
        return 2
    socket_path, session, console_socket, how, value = args[1], args[3], args[5], args[6], args[7]
    if not SESSION_RE.fullmatch(session):
        print("pi_planner_research.py: invalid session name", file=sys.stderr)
        return 2
    if how == "--key-file":
        key, problem = read_key_copy(value)
    elif how == "--no-key" and value in ("provider_unconfigured", "unsafe_key"):
        key, problem = None, value
    else:
        print("pi_planner_research.py: give --key-file COPY or --no-key REASON", file=sys.stderr)
        return 2
    broker = Broker(session=session, console_socket=console_socket, key=key, key_problem=problem, search_fn=search_fn)
    return broker.serve(socket_path)


if __name__ == "__main__":
    raise SystemExit(main())
