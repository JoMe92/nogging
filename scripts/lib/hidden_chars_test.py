"""Tests for the one hidden-character rule (TASK-AIN-004) and the owner-facing cleaners that use it."""
import ast
import json
import re
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import hidden_chars  # noqa: E402

# Characters the old private sets missed (design Evidence 4) and a sample of the ones they held.
NEW = "\u00ad\u180e\u2060\ufeff\ufff9\U000e0041"
OLD = "\x00\x07\x1b\x7f\x85\x9f\u061c\u200b\u200d\u202e\u2066\u2028\u2029"
HIDDEN = NEW + OLD
PLAIN = "Grüße, naïve café — 日本語 ok"
USERS = ("console_api.py", "console_chat_display.py", "console_api_detail.py", "console_api_diff.py",
         "console_api_plan.py", "console_api_usage.py", "console_chat_send.py", "console_intervention.py",
         "console_decision.py", "planner_source.py", "planner_pi.py", "session_pi_inbox.py",
         "console_api_tickets.py", "console_roadmap_plan.py", "console_ticket_evidence.py",
         "console_ticket_board.py", "console_automation.py")


FIXTURE = json.loads((LIB.parent / "fixtures/hidden-chars/cases.json").read_text())
CONSOLE = ("chat.js", "session-intervention.js", "ticket-format.js", "worker-answer.js", "new-idea.js",
           "diff-reader.js", "diff-comments.js")


def same(value):
    return value


class RuleTest(unittest.TestCase):
    def test_removes_every_cc_cf_zl_zp_character(self):
        for ch in HIDDEN:
            self.assertTrue(hidden_chars.is_hidden(ch), hex(ord(ch)))
        self.assertEqual(hidden_chars.clean(f"a{HIDDEN}\n\tb"), "ab")
        self.assertEqual(hidden_chars.clean(f"a{HIDDEN}b", replace=" "), "a" + " " * len(HIDDEN) + "b")

    def test_keeps_line_feed_and_tab_only_when_asked(self):
        text = "a\nb\tc\rd"
        self.assertEqual(hidden_chars.clean(text), "abcd")
        self.assertEqual(hidden_chars.clean(text, keep_newline=True), "a\nbcd")
        self.assertEqual(hidden_chars.clean(text, keep_tab=True), "ab\tcd")
        self.assertEqual(hidden_chars.clean(text, keep_newline=True, keep_tab=True), "a\nb\tcd")
        self.assertFalse(hidden_chars.has_hidden("a\nb\t", keep_newline=True, keep_tab=True))
        self.assertTrue(hidden_chars.has_hidden("a\nb", keep_tab=True))

    def test_ordinary_text_is_unchanged(self):
        self.assertEqual(hidden_chars.clean(PLAIN), PLAIN)
        self.assertFalse(hidden_chars.has_hidden(PLAIN))
        for ch in NEW:
            self.assertTrue(hidden_chars.has_hidden(f"x{ch}y"), hex(ord(ch)))

    def test_format_is_named_apart(self):
        self.assertTrue(hidden_chars.is_format("\ufeff"))
        self.assertFalse(hidden_chars.is_format("\x07"))


class SharedFixtureTest(unittest.TestCase):
    """The cases console/test/hidden-chars.test.js reads too."""

    def test_hidden_and_visible(self):
        for ch in FIXTURE["hidden"]:
            self.assertTrue(hidden_chars.is_hidden(ch), hex(ord(ch)))
        for ch in FIXTURE["visible"]:
            self.assertFalse(hidden_chars.is_hidden(ch), hex(ord(ch)))

    def test_cases(self):
        for case in FIXTURE["cases"]:
            self.assertEqual(hidden_chars.clean(case["input"], **case["options"]), case["output"], case)


class ModuleCleanersTest(unittest.TestCase):
    """Each listed module's cleaner drops the newly covered characters and keeps its own shape."""

    def test_api_clean_flattens_and_bounds(self):
        import console_api
        self.assertEqual(console_api.clean(f"a{NEW}\nb", same, same), "a b")
        self.assertEqual(console_api.clean("x" * 50, same, same, limit=10), "x" * 10)

    def test_chat_keeps_lines(self):
        import console_api_chat
        self.assertEqual(console_api_chat._safe_text(f"a{NEW}\nb\tc", same, same), "a\nb\tc")

    def test_chat_normalises_carriage_returns_as_before(self):
        import console_api_chat
        self.assertEqual(console_api_chat._safe_text("a\r\nb\rc\u2028d", same, same), "a\nb\ncd")

    def test_planner_shows_a_separator_as_a_space(self):
        import planner_pi
        self.assertEqual(planner_pi.sanitise_text("Hello\u2028world\u2029!\u200b"), "Hello world !")

    def test_detail_keeps_lines(self):
        import console_api_detail
        self.assertEqual(console_api_detail.plain_text(f"a{NEW}\nb"), "a\nb")

    def test_plan_keeps_lines(self):
        import console_api_plan
        src = console_api_plan.PlanSources.__new__(console_api_plan.PlanSources)
        object.__setattr__(src, "redact", same)
        object.__setattr__(src, "scrub_secrets", same)
        self.assertEqual(console_api_plan.clean_text(f"a{NEW}\nb\tc".encode(), src), "a\nb\tc")

    def test_usage_flattens(self):
        import console_api_usage
        self.assertEqual(console_api_usage._text(f"a{NEW}b"), "a b")

    def test_refusing_paths_refuse_a_format_character(self):
        import console_decision
        import console_intervention  # noqa: F401  (imports cleanly with the shared rule)
        import console_automation
        for ch in NEW:
            with self.assertRaises(console_decision.Refused):
                console_decision.clean_answer({"kind": "free", "text": f"yes{ch}"}, [])
            self.assertTrue(console_automation.has_control(f"r{ch}"))
        self.assertEqual(console_decision.clean_answer({"kind": "free", "text": "a\nb"}, []), ("free", "a\nb"))

    def test_planner_pi_keeps_lines(self):
        import planner_pi
        self.assertEqual(planner_pi.sanitise_text(f"a{NEW}\nb\tc"), "a\nb\tc")

    def test_category_modules(self):
        import console_api_tickets
        import console_roadmap_plan
        import console_ticket_evidence
        self.assertEqual(console_api_tickets._plain(f"a{NEW}\nb", True), "a\nb")
        self.assertEqual(console_api_tickets._plain(f"a{NEW}\nb", False), "ab")
        self.assertEqual(console_roadmap_plan.clean_reason(f"a{NEW}\nb"), "a b")
        self.assertEqual(console_ticket_evidence.display_name(f"/x/f{NEW}.txt"), "f.txt")


class OneDefinitionTest(unittest.TestCase):
    """No listed module defines its own character class for control or format characters."""

    MARKERS = re.compile(r"\\x00|\\x1f|\\x7f|\\x9f|\\u200b|\\u202a|\\u2066|\\ufeff|\\u00ad"
                         "|[\x00\x1f\x7f\x9f\u200b\u202a\u2066\ufeff\u00ad\u2028]")

    def test_no_private_set(self):
        for name in USERS:
            source = (LIB / name).read_text()
            tree = ast.parse(source)
            for node in ast.walk(tree):
                if isinstance(node, ast.Constant) and isinstance(node.value, str) and "[" in node.value:
                    raw = ast.get_source_segment(source, node) or ""
                    self.assertIsNone(self.MARKERS.search(raw), f"{name}:{node.lineno} {raw[:60]!r}")
                if isinstance(node, ast.Constant) and isinstance(node.value, str):
                    self.assertNotIn(node.value, ("Cc", "Cf"), f"{name}:{node.lineno} decides by category itself")
            self.assertIn("import hidden_chars", source, name)
            self.assertNotIn("unicodedata", source, name)

    def test_no_console_script_has_a_private_set(self):
        marker = re.compile(r"\\u0000|\\u001f|\\u007f|\\u009f|\\u200b|\\u202a|\\u2066|\\ufeff|\\u00ad|\\p\{C[cf]\}", re.I)
        for name in CONSOLE:
            source = (LIB.parents[1] / "console/web" / name).read_text()
            self.assertIsNone(marker.search(source), name)


if __name__ == "__main__":
    unittest.main()
