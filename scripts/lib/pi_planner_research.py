"""One-query, consent-grant bridge from trusted Pi planning sessions to the host search adapter."""
from __future__ import annotations

import fcntl
import hashlib
import json
import os
import re
import secrets
import shutil
import socket
import socketserver
import sys
import time
from pathlib import Path

import planner_web_search as research
import session_signals as signals

GRANT_TTL = 60
MAX_REQUEST_BYTES = 64 * 1024
SESSION_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")
GRANT_RE = re.compile(r"^[0-9a-f]{64}$")


class Refused(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def session_facts(env: dict[str, str] | None = None) -> tuple[str, str]:
    env = os.environ if env is None else env
    name = env.get("NOGG_SESSION_NAME", "")
    role = env.get("NOGG_SESSION_ROLE", "")
    if (env.get("NOGG_SESSION_AUTHORITY") != "trusted" or role != "planning"
            or env.get("NOGG_SESSION_READ_ONLY", "") not in ("", "0")
            or not SESSION_RE.fullmatch(name)):
        raise Refused("not_allowed", "Public search is available only in a trusted, writable planning session.")
    return name, role


def grants_dir(env: dict[str, str] | None = None) -> Path:
    env = os.environ if env is None else env
    name, _ = session_facts(env)
    root = Path(env.get("NOGGING_ROOT", Path.cwd())).resolve()
    directory = root / ".nogging" / "state" / "pi-research-grants" / name
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(directory.parent, 0o700)
    os.chmod(directory, 0o700)
    return directory


def authorize(query: object, *, env: dict[str, str] | None = None, now: float | None = None) -> str:
    session, _ = session_facts(env)
    safe_query = research.scrub_query(query)
    token = secrets.token_hex(32)
    doc = {"session": session, "query_sha256": hashlib.sha256(safe_query.encode("utf-8")).hexdigest(),
           "expires_at": (time.time() if now is None else now) + GRANT_TTL}
    path = grants_dir(env) / f"{token}.json"
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump(doc, handle, separators=(",", ":"))
        handle.flush()
        os.fsync(handle.fileno())
    return token


def claim(token: object, query: object, *, env: dict[str, str] | None = None,
          now: float | None = None) -> str:
    session, _ = session_facts(env)
    if not isinstance(token, str) or not GRANT_RE.fullmatch(token):
        raise Refused("bad_grant", "The public search consent grant is invalid or expired.")
    safe_query = research.scrub_query(query)
    path = grants_dir(env) / f"{token}.json"
    lock_path = path.with_suffix(".lock")
    lock_fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
    try:
        with os.fdopen(lock_fd, "r+") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                doc = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                raise Refused("bad_grant", "The public search consent grant is invalid or expired.") from None
            path.unlink(missing_ok=True)
            now_value = time.time() if now is None else now
            if (not isinstance(doc, dict) or doc.get("session") != session
                    or doc.get("query_sha256") != hashlib.sha256(safe_query.encode("utf-8")).hexdigest()
                    or not isinstance(doc.get("expires_at"), (int, float)) or now_value >= doc["expires_at"]):
                raise Refused("bad_grant", "The public search consent grant is invalid or expired.")
    finally:
        try:
            lock_path.unlink(missing_ok=True)
        except OSError:
            pass
    return safe_query


def search(query: object, token: object, *, env: dict[str, str] | None = None,
           now: float | None = None, search_fn=None) -> dict:
    safe_query = claim(token, query, env=env, now=now)
    config = os.environ if env is None else env
    key = config.get("NOGG_PLANNER_BRAVE_API_KEY")
    if not isinstance(key, str) or not key.strip():
        raise Refused("provider_unconfigured", "Public search is not configured on this host; local planning can continue.")
    deadline = time.monotonic() + research.MAX_TOTAL_SECONDS
    request = research.brave_search if search_fn is None else search_fn
    items = request(safe_query, key.strip(), deadline=deadline)[:research.MAX_RESULTS]
    citations = []
    for index, item in enumerate(items, 1):
        if time.monotonic() >= deadline:
            raise Refused("timeout", "Public search reached its time limit.")
        if not isinstance(item, dict):
            continue
        title = signals.clean_excerpt(str(item.get("title", "")), limit=300) or ""
        snippet = signals.clean_excerpt(str(item.get("snippet", "")), limit=research.MAX_EXCERPT) or ""
        url = signals.clean_excerpt(str(item.get("url", "")), limit=2048) or ""
        try:
            research.parse_public_url(url)
        except research.Refused:
            continue
        citations.append({"id": str(index), "title": title, "url": url,
                          "accessed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                          "search_snippet": snippet})
    return {"query": safe_query, "provider": "brave", "citations": citations}


def handle(payload: object, *, env: dict[str, str] | None = None,
           search_fn=None, now: float | None = None) -> dict:
    if not isinstance(payload, dict) or set(payload) - {"action", "query", "grant"}:
        raise Refused("bad_request", "The public search request is invalid.")
    action = payload.get("action")
    if action == "preview" and set(payload) == {"action", "query"}:
        session_facts(env)
        return {"query": research.scrub_query(payload.get("query"))}
    if action == "authorize" and set(payload) == {"action", "query"}:
        return {"grant": authorize(payload.get("query"), env=env, now=now)}
    if action == "search" and set(payload) == {"action", "query", "grant"}:
        return search(payload.get("query"), payload.get("grant"), env=env, now=now, search_fn=search_fn)
    raise Refused("bad_request", "The public search request is invalid.")


def main() -> int:
    if len(sys.argv) == 3 and sys.argv[1] == "--serve":
        return serve(sys.argv[2])
    if len(sys.argv) == 3 and sys.argv[1] == "--wait":
        return wait_for_socket(sys.argv[2])
    try:
        raw = sys.stdin.buffer.read(MAX_REQUEST_BYTES + 1)
        if len(raw) > MAX_REQUEST_BYTES:
            raise Refused("bad_request", "The public search request exceeded its limit.")
        try:
            payload = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise Refused("bad_request", "The public search request is invalid.") from None
        result = handle(payload)
        print(json.dumps({"ok": True, "result": result}, ensure_ascii=False))
        return 0
    except Refused as refused:
        print(json.dumps({"ok": False, "error": {"code": refused.code, "message": refused.message}}, ensure_ascii=False))
        return 1
    except Exception:
        print(json.dumps({"ok": False, "error": {"code": "provider_unavailable", "message": "Public search could not be completed."}}, ensure_ascii=False))
        return 1


def serve(socket_path: str) -> int:
    """Keep the provider credential in a host-side process, outside Pi's environment."""
    path = Path(socket_path)
    if path.exists():
        raise SystemExit("public search bridge socket path already exists")

    class Handler(socketserver.StreamRequestHandler):
        def handle(self):
            raw = self.rfile.readline(MAX_REQUEST_BYTES + 1)
            try:
                if len(raw) > MAX_REQUEST_BYTES or not raw.endswith(b"\n"):
                    raise Refused("bad_request", "The public search request exceeded its limit.")
                payload = json.loads(raw.decode("utf-8"))
                result = handle_request(payload)
                response = {"ok": True, "result": result}
            except Refused as refused:
                response = {"ok": False, "error": {"code": refused.code, "message": refused.message}}
            except (UnicodeDecodeError, ValueError):
                response = {"ok": False, "error": {"code": "bad_request", "message": "The public search request is invalid."}}
            except Exception:
                response = {"ok": False, "error": {"code": "provider_unavailable", "message": "Public search could not be completed."}}
            self.wfile.write(json.dumps(response, ensure_ascii=False).encode("utf-8") + b"\n")

    class Server(socketserver.ThreadingUnixStreamServer):
        daemon_threads = True
        allow_reuse_address = False

    server = Server(str(path), Handler)
    os.chmod(path, 0o600)
    try:
        server.serve_forever(poll_interval=0.25)
    finally:
        server.server_close()
        path.unlink(missing_ok=True)
        try:
            shutil.rmtree(grants_dir())
        except (OSError, Refused):
            pass
    return 0


def handle_request(payload: object) -> dict:
    if not isinstance(payload, dict) or set(payload) - {"action", "query", "grant"}:
        raise Refused("bad_request", "The public search request is invalid.")
    action = payload.get("action")
    if action == "preview" and set(payload) == {"action", "query"}:
        session_facts()
        return {"query": research.scrub_query(payload.get("query"))}
    if action == "authorize" and set(payload) == {"action", "query"}:
        return {"grant": authorize(payload.get("query"))}
    if action == "search" and set(payload) == {"action", "query", "grant"}:
        return search(payload.get("query"), payload.get("grant"))
    raise Refused("bad_request", "The public search request is invalid.")


def wait_for_socket(socket_path: str) -> int:
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
                conn.connect(socket_path)
            return 0
        except OSError:
            time.sleep(0.025)
    print("public search bridge did not start", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
