"""Golden output of `nogg api sessions`, `health`, `graph`, `discoveries` and `attention`
(architecture-improvements-3 Decision 3).

Each read runs on fixtures with a fixed clock through the real secret scrubber, the real text guard
and a redactor with one host secret. The text holds every secret shape the scrubber knows, a private
key block, a `name=value` secret and an address. The file is committed before the per-call work is
cut and must pass unedited after it; regenerate it only for an intended output change:
`NOGG_GOLDEN_UPDATE=1 python3 scripts/lib/console_api_shared_golden_test.py`.
"""
import json
import os
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.dont_write_bytecode = True
# Key-block markers are assembled at run time, so no literal here looks like a key.
BEGIN = "-----" + "BEGIN "
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import console_api as api  # noqa: E402
import console_api_attention as attention  # noqa: E402
import console_api_discoveries as discoveries  # noqa: E402
import console_api_graph as graph  # noqa: E402
import console_api_health as health  # noqa: E402
import console_api_tickets as tickets  # noqa: E402
import session_signals as signals  # noqa: E402

GOLDEN = LIB / "testdata" / "console_api_shared_golden.json"
NOW = datetime(2026, 12, 11, 12, tzinfo=timezone.utc)
HOST_SECRET = "host-secret-value-1234"

# Every shape session_signals.scrub_secrets knows, one per line, plus prose that must survive.
SECRETS = "\n".join([
    "plain prose about the board stays",
    "ghp_" + "A1b2C3d4E5f6G7h8I9j0", "github_pat_" + "A1b2C3d4E5f6G7h8I9j0",
    "glpat-" + "A1b2C3d4E5f6G7h8I9j0", "npm_" + "A1b2C3d4E5f6G7h8I9j0",
    "pypi-" + "A1b2C3d4E5f6G7h8I9j0", "hf_" + "A1b2C3d4E5f6G7h8I9j0",
    "sk-" + "A1b2C3d4E5f6G7h8I9j0", "sk_live_" + "A1b2C3d4E5f6G7h8I9j0", "rk_test_" + "A1b2C3d4E5f6G7h8I9j0",
    "xoxb-" + "1234567890-abcdef", "AKIA" + "ABCDEFGHIJKLMNOP", "AIza" + "A" * 32,
    "eyJ" + "hbGciOiJIUzI1NiJ9" + ".eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc",
    "Abcdefghij0123456789Abcdefghij0123", "Authorization: Bearer abc.def.ghi",
    "https://user:pa55word@example.org/repo.git",
    "api_key=letmein123 password: 'quoted secret' TOKEN=\"double quoted\" credential = bearer xyz",
    BEGIN + "RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA\n-----END RSA PRIVATE KEY-----",
    "mail someone.person@example.org about it", "the host value " + HOST_SECRET + " leaked",
])


def redact(text):
    return text.replace(HOST_SECRET, "***REDACTED***")


def ago(hours):
    return (NOW - timedelta(hours=hours)).isoformat().replace("+00:00", "Z")


def bead(identifier, status="open", labels=(), hours=5, **extra):
    item = {"id": identifier, "title": f"{identifier} {SECRETS}", "status": status, "priority": 2,
            "issue_type": "task", "owner": "owner-person@example.org", "created_by": "Some Person",
            "created_at": ago(500), "updated_at": ago(hours), "labels": list(labels),
            "description": SECRETS, "notes": SECRETS}
    item.update(extra)
    return item


BEADS = [
    bead("SPEC-d001", "blocked", ("discovery", "openspec:change:board-filters", "openspec:task:TASK-BF-001")),
    bead("SPEC-d002", "closed", ("discovery",), hours=30, closed_at=ago(30)),
    bead("SPEC-d003", "open", ("discovery", "openspec:change:board-filters", "openspec:task:TASK-BF-002"),
         dependencies=[{"issue_id": "SPEC-d003", "depends_on_id": "SPEC-d001", "type": "blocks"}]),
    bead("SPEC-t004", "open", ("ticket",)),
]
RECORDS = [
    {"name": "lead-a", "role": "lead", "bead_id": "SPEC-d001", "state": "running", "agent": "codex",
     "started_at": ago(3), "backend": "tmux", "cwd": "/tmp/work", "command": "never expose",
     "last_error": SECRETS, "title": SECRETS},
    {"name": "spec-a", "role": "specialist:backend-engineer", "bead_id": "SPEC-d001", "state": "running",
     "started_at": ago(2)},
    {"name": "plan-a", "role": "planning", "planning_id": "ticket-spec-t004", "state": "running",
     "started_at": ago(4), "agent": "claude"},
    {"name": "old", "role": "lead", "bead_id": "SPEC-d002", "state": "stopped", "ended_at": ago(20)},
]


def sessions():
    return api.sessions_data(
        RECORDS, lambda rec: {"state": "working", "source": "event"},
        lambda rec: {"signal": "blocked", "reason": SECRETS, "at": ago(1)} if rec["name"] == "lead-a" else None,
        lambda names: [], redact, signals.scrub_secrets, lambda: NOW, last_output=lambda rec: SECRETS)


def health_read():
    values = {"load": (0.5, 0.4, 0.3), "cores": 4, "memory": {"total": 8_000_000, "available": 2_000_000},
              "slots": {"count": 2, "held": [], "waiting": 0}, "nightly": None,
              "loops": [{"name": "loop-a", "state": "running", "reason": SECRETS}],
              "pause": {"paused": True, "reason": SECRETS, "at": ago(1)},
              "sessions": sessions(), "sync": {"ahead": 1, "behind": 2},
              "fetched": (NOW - timedelta(minutes=30)).timestamp()}
    readers = {name: (lambda value=value: value) for name, value in values.items()}
    return health.health_data(health.HealthSources(
        **readers, clean=lambda text, limit: api.clean(text, redact, signals.scrub_secrets, limit=limit),
        now=lambda: NOW))


def graph_read():
    return graph.graph_data(graph.GraphSources(beads=lambda: BEADS, redact=redact,
                                               scrub_secrets=signals.scrub_secrets))


def discoveries_read():
    return discoveries.discoveries_data(discoveries.DiscoverySources(
        beads=lambda: BEADS, acknowledged=lambda: {"SPEC-d002"}, redact=redact,
        scrub_secrets=signals.scrub_secrets, now=lambda: NOW))


def attention_read():
    base = tickets.Sources(
        beads=lambda: BEADS, ready=lambda: [], records=lambda: RECORDS,
        classify=lambda rec: {"state": "needs_input" if rec["name"] == "lead-a" else "working", "source": "event"},
        latest_signal=lambda rec: {"signal": "blocked", "reason": SECRETS, "at": ago(1)} if rec["name"] == "lead-a" else None,
        planning_lock=lambda: {"held": False}, console_config=lambda: {},
        changes=lambda: [{"name": "board-filters", "proposal": SECRETS, "tasks": "- [ ] TASK-BF-001 [standard] " + SECRETS}],
        planned_at=lambda name: ago(30), on_develop=lambda name: True, archived=lambda: [],
        redact=redact, scrub_secrets=signals.scrub_secrets, now=lambda: NOW)
    pulls = [{"number": 7, "title": SECRETS, "headRefName": "fix/branch-7", "baseRefName": "develop",
              "isDraft": False, "state": "OPEN", "url": "https://github.com/o/r/pull/7", "updatedAt": ago(3),
              "mergedAt": None, "statusCheckRollup": [{"status": "COMPLETED", "conclusion": "FAILURE"}]}]
    return attention.attention_data(attention.AttentionSources(
        tickets=base, acceptance=lambda: [{"name": "2026-12-12-board-filters.md", "text": "# Acceptance\n\nSigned-off-by:\n"}],
        sync=lambda: {"ahead": 0, "behind": 3}, ci=lambda: pulls, now=lambda: NOW))


def answers():
    out = {"sessions": sessions(), "health": health_read(), "graph": graph_read(),
           "discoveries": discoveries_read(), "attention": attention_read()}
    return json.dumps(out, indent=1, sort_keys=True, ensure_ascii=False, default=str) + "\n"


class GoldenTests(unittest.TestCase):
    def test_the_five_answers_match_the_golden_file(self):
        got = answers()
        if os.environ.get("NOGG_GOLDEN_UPDATE") == "1":
            GOLDEN.parent.mkdir(exist_ok=True)
            GOLDEN.write_text(got, encoding="utf-8")
        self.assertEqual(got, GOLDEN.read_text(encoding="utf-8"))

    def test_no_secret_reaches_the_golden_file(self):
        stored = GOLDEN.read_text(encoding="utf-8")
        for leak in (HOST_SECRET, "A1b2C3d4E5f6G7h8I9j0", "letmein123", "MIIEpAIBAAKCAQEA", "pa55word",
                     "someone.person@example.org", "quoted secret"):
            self.assertNotIn(leak, stored)
        self.assertIn("plain prose about the board stays", stored)


if __name__ == "__main__":
    unittest.main()
