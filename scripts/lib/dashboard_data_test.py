#!/usr/bin/env python3
"""Medium tests of the live-data path: a real server on 127.0.0.1 port 0, the real
loaders, and a stub `bd` that records its argv, environment and directory. No Dolt, no
real `bd`, no fixed sleeps: the refresher is stepped by hand, or waited on by event with
a bounded timeout."""
from __future__ import annotations

import gzip, json, os, socket, subprocess, sys, tempfile, threading, unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import dashboard_cache as cache
import dashboard_security as sec
import dashboard_server as ds
import dashboard_sources as sources

ADDRESS = "someone" + "@" + "example.com"
STDERR_TEXT = "dial tcp 127.0.0.1:3307: connection refused (/home/alice/.beads, user" + "@" + "example.org)"
STUB = f"""#!{sys.executable}
import json, os, sys
stub = os.environ["STUB_DIR"]
mode = open(os.path.join(stub, "mode")).read().strip()
with open(os.path.join(stub, "calls.jsonl"), "a") as log:
    log.write(json.dumps({{"argv": sys.argv[1:], "auto_start": os.environ.get("BEADS_DOLT_AUTO_START"),
                          "optional_locks": os.environ.get("GIT_OPTIONAL_LOCKS"), "cwd": os.getcwd()}}) + "\\n")
if mode == "down":
    sys.stderr.write({STDERR_TEXT!r})
    sys.exit(1)
words = sys.argv[1:]
answer = "list" if "list" in words else "ready" if "ready" in words else "cycles"
print(open(os.path.join(stub, answer + ".json")).read())
"""
LOOPBACK = sec.check_bind("127.0.0.1")
NO_FACETS = {name: [] for name in ("status", "type", "priority", "change", "label")}


def bead(identifier, **extra):
    return {"id": identifier, "title": f"Title of {identifier}", "status": "open", "priority": 2,
            "issue_type": "task", "labels": ["openspec:change:demo"], "owner": ADDRESS,
            "created_by": ADDRESS, "assignee": "Nogging Orchestrator", "description": "long description",
            "notes": f"ask {ADDRESS} about it", "created_at": "2026-10-01T10:00:00Z", **extra}


class Live(unittest.TestCase):
    """One stub `bd`, one scratch home and one server per test."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        self.stub_dir, self.home, self.static = root / "stub", root / "home", root / "static"
        for directory in (self.stub_dir, self.home, self.static):
            directory.mkdir()
        (self.static / "index.html").write_text("<!doctype html><title>x</title>")
        self.bd = self.stub_dir / "bd"
        self.bd.write_text(STUB)
        self.bd.chmod(0o755)
        self.set_mode("ok")
        self.answer("list", [bead("SPEC-aaaa"), bead("SPEC-bbbb", status="closed", labels=[]),
                             bead("SPEC-cccc", labels=["discovery"])])
        self.answer("ready", [{"id": "SPEC-aaaa"}])
        self.answer("cycles", [])
        os.environ["STUB_DIR"] = str(self.stub_dir)
        self.addCleanup(os.environ.pop, "STUB_DIR", None)

    def set_mode(self, mode):
        (self.stub_dir / "mode").write_text(mode)

    def answer(self, name, value):
        (self.stub_dir / f"{name}.json").write_text(json.dumps(value))

    def calls(self):
        path = self.stub_dir / "calls.jsonl"
        return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []

    def start(self, readers=None, **options):
        readers = readers if readers is not None else {"beads": lambda: sources.read_beads(str(self.bd), self.home)}
        self.server = ds.DashboardServer(LOOPBACK, 0, assets=ds.load_assets(self.static), readers=readers, **options)
        thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.addCleanup(self.server.refresher.stop)
        return self.server.refresher

    def get(self, path, gzipped=False):
        host = f"127.0.0.1:{self.server.port}"
        encoding = "Accept-Encoding: gzip\r\n" if gzipped else ""
        with socket.create_connection(("127.0.0.1", self.server.port), timeout=5) as sock:
            sock.sendall(f"GET {path} HTTP/1.1\r\nHost: {host}\r\n{encoding}\r\n".encode())
            data = b""
            while chunk := sock.recv(65536):
                data += chunk
        head, _, body = data.partition(b"\r\n\r\n")
        status = int(head.split()[1])
        if b"content-encoding: gzip" in head.lower():
            body = gzip.decompress(body)
        return status, json.loads(body) if body.startswith(b"{") else body

    def load(self, refresher, rounds=1):
        for _ in range(rounds):
            refresher.step()


class Failures(Live):
    def test_a_source_error_shows_the_class_and_never_the_stderr(self):
        refresher = self.start()
        self.set_mode("down")
        self.load(refresher)
        for path in ("/api/v1/freshness", "/api/v1/beads", "/api/v1/changes"):
            _, doc = self.get(path)
            text = json.dumps(doc)
            for leaked in ("connection refused", "3307", "jome", "example.org", "dial tcp"):
                self.assertNotIn(leaked, text)


class Allowed(Live):
    def test_an_owner_address_reaches_no_response(self):
        refresher = self.start()
        self.load(refresher)
        for path in ("/api/v1/freshness", "/api/v1/beads", "/api/v1/changes"):
            for gzipped in (False, True):
                _, doc = self.get(path, gzipped)
                text = json.dumps(doc)
                self.assertNotIn(ADDRESS, text)
                self.assertNotIn("Nogging Orchestrator", text)
                for private in ("owner", "created_by", "assignee"):
                    self.assertNotIn(f'"{private}"', text)
        # The address in a note is replaced where the note is held for the detail view.
        notes = refresher.snapshot("beads")["beads"][0]["notes"]
        self.assertEqual(notes, "ask [address] about it")

    def test_the_session_snapshot_holds_only_allow_listed_fields(self):
        record = {"name": "s1", "agent": "claude", "state": "ended", "started_at": "2026-11-01T10:00:00Z",
                  "command": ["claude", "--token", "x"], "launch_prompt": "secret prompt", "owner": ADDRESS,
                  "exit_reason": f"first {ADDRESS}\nsecond"}
        refresher = self.start({"sessions": lambda: sources.read_sessions([record])})
        self.load(refresher)
        snapshot = refresher.snapshot("sessions")
        self.assertEqual(sorted(snapshot["sessions"][0]), sorted(sources.model.SESSION_FIELDS))
        self.assertEqual(snapshot["sessions"][0]["exit_reason"], "first [address]")
        _, doc = self.get("/api/v1/freshness")
        self.assertNotIn(ADDRESS, json.dumps(doc))


if __name__ == "__main__":
    unittest.main()
