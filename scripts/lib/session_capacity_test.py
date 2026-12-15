"""Small tests of the session ceilings: schema, role scope, counting, unknown
liveness and the reservation lifecycle of the ledger."""
import fcntl
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import session_capacity as sc  # noqa: E402


def rec(name, agent="claude", role="lead", state="running"):
    return {"name": name, "agent": agent, "role": role, "state": state}


class Schema(unittest.TestCase):
    def test_absent_block_limits_nothing(self):
        config = sc.limits_config(None)
        self.assertEqual(config, {"max_sessions": {}, "exclude_roles": ["orchestrator"]})
        self.assertIsNone(sc.ceiling(config, "claude", "lead"))
        self.assertEqual(sc.limits_config({})["max_sessions"], {})

    def test_valid_block(self):
        config = sc.limits_config({"//": "note", "max_sessions": {"claude": 3, "pi": 1},
                                   "exclude_roles": ["orchestrator", "planning"]})
        self.assertEqual(config["max_sessions"], {"claude": 3, "pi": 1})
        self.assertEqual(config["exclude_roles"], ["orchestrator", "planning"])

    def test_defects_refuse(self):
        for bad in ([], "3", {"max": {}}, {"max_sessions": []}, {"max_sessions": {"gemini": 1}},
                    {"max_sessions": {"claude": 0}}, {"max_sessions": {"claude": -1}},
                    {"max_sessions": {"claude": True}}, {"max_sessions": {"claude": 1.5}},
                    {"max_sessions": {"claude": "2"}}, {"max_sessions": {"claude": sc.MAX_CEILING + 1}},
                    {"exclude_roles": "orchestrator"}, {"exclude_roles": ["root"]}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                sc.limits_config(bad)


class RoleScope(unittest.TestCase):
    config = sc.limits_config({"max_sessions": {"claude": 2}, "exclude_roles": ["orchestrator", "planning"]})

    def test_covered_roles(self):
        for role in ("lead", "specialist:test-runner", "loop", None):
            self.assertEqual(sc.ceiling(self.config, "claude", role), 2, role)

    def test_excluded_roles_and_other_agents(self):
        self.assertIsNone(sc.ceiling(self.config, "claude", "orchestrator"))
        self.assertIsNone(sc.ceiling(self.config, "claude", "planning"))
        self.assertIsNone(sc.ceiling(self.config, "codex", "lead"))


class Counting(unittest.TestCase):
    config = sc.limits_config({"max_sessions": {"claude": 2}})

    def test_counts_live_and_unknown_once(self):
        records = [rec("a"), rec("b", state="idle"), rec("c", state="starting"), rec("d"),
                   rec("e", state="stopped"), rec("f", agent="codex"), rec("g", role="orchestrator"),
                   rec("h", role="specialist:architect")]
        live, uncertain = sc.counted_sessions(records, {"a", "b", "e", "f", "g", "h"}, {"c", "a"},
                                              "claude", self.config)
        self.assertEqual(live, {"a", "b", "h"})
        self.assertEqual(uncertain, {"c"})          # unknown liveness counts; "a" not twice

    def test_record_without_agent_is_claude(self):
        live, _ = sc.counted_sessions([{"name": "x", "state": "running", "role": "lead"}], {"x"}, set(),
                                      "claude", self.config)
        self.assertEqual(live, {"x"})

    def test_denial_names_scope_and_remedy(self):
        text = sc.describe_denial("claude", 2, 2, uncertain=1, pending=1)
        self.assertIn("2 of 2 claude session(s) in use", text)
        self.assertIn("1 with unknown liveness", text)
        self.assertIn("not an account-wide or cross-host quota", text)
        self.assertIn("session_limits.max_sessions.claude", text)


class LedgerLifecycle(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name) / "capacity"
        self.sessions = set()

    def tearDown(self):
        self.tmp.cleanup()

    def counter(self):
        return set(self.sessions), set()

    def test_reservations_fill_the_ceiling(self):
        ledger = sc.Ledger(self.root)
        first = ledger.admit("claude", "lead", 2, self.counter)
        ledger.admit("claude", "lead", 2, self.counter)
        with self.assertRaises(sc.LimitDenied) as caught:
            sc.Ledger(self.root).admit("claude", "lead", 2, self.counter)
        self.assertIn("2 starting", str(caught.exception))
        # Another agent has its own ceiling.
        sc.Ledger(self.root).admit("codex", "lead", 1, self.counter)
        ledger.release(first["reservation_id"])
        sc.Ledger(self.root).admit("claude", "lead", 2, self.counter)

    def test_bound_reservation_and_record_count_once(self):
        ledger = sc.Ledger(self.root)
        token = ledger.admit("claude", "lead", 2, self.counter)["reservation_id"]
        ledger.bind(token, "sf-a")
        self.sessions.add("sf-a")          # its record turned live before finish
        sc.Ledger(self.root).admit("claude", "lead", 2, self.counter)
        self.assertEqual(sc.Ledger(self.root).usage("claude", self.counter), (1, 0, 1))

    def test_release_removes_owner_file(self):
        ledger = sc.Ledger(self.root)
        token = ledger.admit("claude", "lead", 1, self.counter)["reservation_id"]
        ledger.release(token)
        self.assertEqual(json.loads((self.root / "ledger.json").read_text()), {})
        self.assertEqual(sorted(p.name for p in self.root.iterdir()), ["ledger.json", "ledger.lock"])

    def test_dead_launcher_is_reconciled(self):
        script = (f"import sys; sys.path.insert(0, {str(Path(__file__).resolve().parent)!r}); "
                  f"import session_capacity as sc; "
                  f"sc.Ledger({str(self.root)!r}).admit('claude', 'lead', 1, lambda: (set(), set()))")
        subprocess.run([sys.executable, "-B", "-c", script], check=True)
        # The child exited holding a reservation; its owner lock died with it.
        self.assertEqual(len(json.loads((self.root / "ledger.json").read_text())), 1)
        sc.Ledger(self.root).admit("claude", "lead", 1, self.counter)
        owners = [p for p in self.root.iterdir() if p.name.endswith(".owner")]
        self.assertEqual(len(owners), 1)

    def test_held_owner_lock_is_not_reconciled(self):
        ledger = sc.Ledger(self.root)
        ledger.admit("claude", "lead", 1, self.counter)
        with self.assertRaises(sc.LimitDenied):
            sc.Ledger(self.root).admit("claude", "lead", 1, self.counter)

    def test_unreadable_entry_is_kept_and_counted(self):
        self.root.mkdir(parents=True)
        (self.root / "ledger.json").write_text(json.dumps({"x": {"agent": "claude", "owner": "../evil"}}))
        with self.assertRaises(sc.LimitDenied):
            sc.Ledger(self.root).admit("codex", "lead", 1, self.counter)
        self.assertIn("x", json.loads((self.root / "ledger.json").read_text()))

    def test_malformed_ledger_refuses_and_is_kept(self):
        self.root.mkdir(parents=True)
        (self.root / "ledger.json").write_text("{not json")
        with self.assertRaises(RuntimeError) as caught:
            sc.Ledger(self.root).admit("claude", "lead", 3, self.counter)
        self.assertNotIsInstance(caught.exception, sc.LimitDenied)
        self.assertEqual((self.root / "ledger.json").read_text(), "{not json")

    def test_lowered_ceiling_refuses_without_touching_sessions(self):
        self.sessions.update({"a", "b", "c"})
        with self.assertRaises(sc.LimitDenied) as caught:
            sc.Ledger(self.root).admit("claude", "lead", 2, self.counter)
        self.assertIn("3 of 2", str(caught.exception))
        self.assertEqual(self.sessions, {"a", "b", "c"})

    def test_unknown_liveness_counts_toward_the_ceiling(self):
        with self.assertRaises(sc.LimitDenied):
            sc.Ledger(self.root).admit("claude", "lead", 1, lambda: (set(), {"u"}))

    def test_usage_without_ledger_reads_nothing_and_writes_nothing(self):
        self.assertEqual(sc.Ledger(self.root).usage("claude", lambda: ({"a"}, {"b"})), (1, 1, 0))
        self.assertFalse(self.root.exists())

    def test_owner_lock_is_exclusive(self):
        ledger = sc.Ledger(self.root)
        token = ledger.admit("claude", "lead", 1, self.counter)["reservation_id"]
        descriptor = os.open(self.root / f"{token}.owner", os.O_RDONLY)
        try:
            with self.assertRaises(BlockingIOError):
                fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        finally:
            os.close(descriptor)


if __name__ == "__main__":
    unittest.main(verbosity=1)
