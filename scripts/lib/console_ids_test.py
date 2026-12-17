"""Tests for console_ids: one shared set of identifiers for every Console API module."""
import importlib
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import console_ids as ids  # noqa: E402

# module -> the names it must bind to the shared object
SHARED = {
    "console_api_delivery": ["BEAD_ID"],
    "console_api_diff": ["BEAD_ID"],
    "console_api_tickets": ["BEAD_ID", "CHANGE_NAME", "EMAIL", "CHANGE_PREFIX", "TASK_PREFIX", "_labels"],
    "console_api_work_record": ["BEAD_ID", "EMAIL"],
    "console_decision": ["BEAD_ID", "SESSION_NAME"],
    "console_roadmap_plan": ["BEAD_ID", "CHANGE_NAME", "EMAIL", "CHANGE_PREFIX", "TASK_PREFIX", "_labels"],
    "console_ticket_evidence": ["BEAD_ID"],
    "console_ticket_grants": ["BEAD_ID"],
    "console_api_plan": ["CHANGE_NAME"],
    "console_api_release": ["CHANGE_NAME"],
    "console_api_attention": ["SESSION_NAME"],
    "console_chat_send": ["SESSION_NAME"],
}


def _ok(pattern, value):
    return pattern.match(value) is not None


class SharedObjects(unittest.TestCase):
    def test_every_module_binds_the_shared_object(self):
        for module, names in SHARED.items():
            mod = importlib.import_module(module)
            for name in names:
                shared = ids.labels if name == "_labels" else getattr(ids, name)
                with self.subTest(module=module, name=name):
                    self.assertIs(getattr(mod, name), shared)


class Patterns(unittest.TestCase):
    def test_bead_id(self):
        for value, want in [("SPEC-0q88k", True), ("", False), (".a", False), ("-a", False),
                            ("a" * 64, True), ("a" * 65, False), ("SPEC-1\n", False), ("SPEC-1 ", False), ("SPEC-1\t", False), ("SPEC-1\r", False),
                            ("a b", False), ("a/b", False)]:
            with self.subTest(value=value):
                self.assertEqual(_ok(ids.BEAD_ID, value), want)

    def test_change_name(self):
        for value, want in [("console-web-architecture", True), ("", False), ("-a", False),
                            (".a", False), ("Console", False), ("a--b", False), ("a-", False),
                            ("a\n", False), ("a ", False), ("a\t", False), ("a\r", False)]:
            with self.subTest(value=value):
                self.assertEqual(_ok(ids.CHANGE_NAME, value), want)

    def test_session_name(self):
        for value, want in [("sf-lead-x.1_y", True), ("", False), (".a", False), ("-a", False),
                            ("a" * 128, True), ("a" * 129, False), ("a:b", False), ("a\n", False), ("a ", False), ("a\t", False), ("a\r", False)]:
            with self.subTest(value=value):
                self.assertEqual(_ok(ids.SESSION_NAME, value), want)

    def test_email_redaction(self):
        self.assertEqual(ids.EMAIL.sub("<x>", "mail a.b+c@ex-1.org now"), "mail <x> now")
        self.assertIsNone(ids.EMAIL.search("no address @ here"))

    def test_prefixes(self):
        self.assertEqual(ids.CHANGE_PREFIX, "openspec:change:")
        self.assertEqual(ids.TASK_PREFIX, "openspec:task:")


class Labels(unittest.TestCase):
    def test_reader(self):
        self.assertEqual(ids.labels({"labels": ["a", 1, None, "b"]}), ["a", "b"])
        self.assertEqual(ids.labels({"labels": "a"}), [])
        self.assertEqual(ids.labels({}), [])


class SharedCopies(unittest.TestCase):
    """Modules that once kept their own copy now bind the shared pattern object."""

    def test_copies_are_the_shared_objects(self):
        import console_api_chat, console_api_detail, console_intervention
        self.assertIs(console_intervention.SESSION, ids.SESSION_NAME)
        self.assertIs(console_intervention.BEAD, ids.BEAD_ID)
        self.assertIs(console_api_detail.NAME_PATTERN, ids.SESSION_NAME)
        self.assertIs(console_api_chat.PI_SESSION_ID, ids.SESSION_NAME)

    def test_crlf_and_trailing_whitespace_are_refused(self):
        for pattern, good in ((ids.BEAD_ID, "SPEC-1"), (ids.CHANGE_NAME, "a-b"), (ids.SESSION_NAME, "sf-x")):
            self.assertTrue(pattern.match(good))
            for tail in ("\n", "\r\n", " "):
                self.assertIsNone(pattern.match(good + tail), (pattern.pattern, tail))


class ConsoleValidators(unittest.TestCase):
    """Every Console identifier validator refuses a trailing newline, CRLF or space."""

    def test_validators_need_the_whole_input(self):
        import importlib
        sha = "a" * 40
        table = [("console_api_delivery", "BRANCH", "feat/x"), ("console_api_delivery", "SHA", "abc1234"),
                 ("console_api_diff", "COMMIT", sha), ("console_api_diff", "BRANCH", "feat/x"),
                 ("console_api_plan", "COMMIT", sha), ("console_api_plan", "CAPABILITY", "a-b"),
                 ("console_api_health", "HEAD", "abc1234"), ("console_roadmap_plan", "TASK_ID", "TASK-A-1"),
                 ("console_ticket_evidence", "SHA256", "a" * 64), ("console_ticket_evidence", "CRITERION_ID", "c:1"),
                 ("console_ticket_evidence", "REVISION", sha), ("console_chat_send", "CONVERSATION", "c:1"),
                 ("console_decision", "OBSERVATION", "a" * 24), ("console_decision", "INSTANCE", "a" * 16),
                 ("console_receipts", "ISSUE", "a" * 32),
                 ("console_api_attention", "ACCEPTANCE_NAME", "2026-12-17-some-change.md"),
                 ("console_ticket", "TASK_NUMBER", "TASK-AB-12"), ("console_api_tickets", "TASK_ID", "TASK-AB-1"),
                 ("console_api_tickets", "ARCHIVE_NAME", "2026-12-17-some-change")]
        for module, name, good in table:
            pattern = getattr(importlib.import_module(module), name)
            with self.subTest(pattern=f"{module}.{name}"):
                self.assertTrue(pattern.match(good))
                for tail in ("\n", "\r\n", " "):
                    self.assertIsNone(pattern.match(good + tail), tail)


if __name__ == "__main__":
    unittest.main()
