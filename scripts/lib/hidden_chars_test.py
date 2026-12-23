"""Tests for the one hidden-character rule (TASK-AIN-004) and the modules that use it."""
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
USERS = ("session_pi_inbox.py", "bead_context.py")


FIXTURE = json.loads((LIB.parent / "fixtures/hidden-chars/cases.json").read_text())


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
    """The shared hidden-character cases."""

    def test_hidden_and_visible(self):
        for ch in FIXTURE["hidden"]:
            self.assertTrue(hidden_chars.is_hidden(ch), hex(ord(ch)))
        for ch in FIXTURE["visible"]:
            self.assertFalse(hidden_chars.is_hidden(ch), hex(ord(ch)))

    def test_cases(self):
        for case in FIXTURE["cases"]:
            self.assertEqual(hidden_chars.clean(case["input"], **case["options"]), case["output"], case)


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


if __name__ == "__main__":
    unittest.main()
