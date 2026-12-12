"""Tests for the pure tier-override rules (TASK-CSP-001)."""
import copy
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import tier_overrides as ov  # noqa: E402

TIERS = ("routine", "standard", "complex")
EFFORTS = {"claude": ("low", "medium", "high", "xhigh", "max"),
           "codex": ("none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"),
           "pi": ("off", "minimal", "low", "medium", "high", "xhigh", "max")}


def errors(block):
    return ov.override_errors(block, TIERS, EFFORTS)


class ValidOverrides(unittest.TestCase):
    def test_valid_override_is_accepted(self):
        block = {"complex": {"claude": {"effort": "medium"},
                             "codex": {"model": "gpt-6-luna", "effort": "low"}},
                 "standard": {"claude": {"model": "claude-sonnet-5-5"}}}
        self.assertEqual(errors(block), [])
        self.assertEqual(ov.override_count(block), 3)

    def test_a_pi_override_takes_a_thinking_level_and_a_model(self):
        block = {"standard": {"pi": {"effort": "high"}},
                 "complex": {"pi": {"model": "glm-5.3-highspeed", "effort": "off"}}}
        self.assertEqual(errors(block), [])
        self.assertEqual(ov.override_count(block), 2)
        self.assertEqual(ov.override_for(block, "standard", "pi"), {"effort": "high"})

    def test_empty_block_means_no_overrides(self):
        self.assertEqual(errors({}), [])
        self.assertEqual(ov.override_count({}), 0)


class InvalidOverrides(unittest.TestCase):
    def refused(self, block, key):
        found = errors(block)
        self.assertTrue(any(key in line for line in found), found)

    def test_each_refusal_names_its_key(self):
        cases = (
            ({"urgent": {"claude": {"effort": "low"}}}, "unknown tier 'urgent'"),
            ({"complex": {"antigravity": {"model": "m"}}}, "tier_overrides.complex.antigravity"),
            ({"complex": {"gptsh": {"model": "m"}}}, "unknown agent 'gptsh'; choose claude, codex or pi"),
            ({"complex": {"claude": {"profile": "x"}}}, "tier_overrides.complex.claude: unknown key 'profile'"),
            ({"complex": {"claude": {}}}, "tier_overrides.complex.claude: empty entry"),
            ({"complex": {"claude": {"model": "two words"}}}, "tier_overrides.complex.claude.model"),
            ({"complex": {"claude": {"model": "-flag"}}}, "tier_overrides.complex.claude.model"),
            ({"complex": {"claude": {"model": ""}}}, "tier_overrides.complex.claude.model"),
            ({"complex": {"claude": {"model": "m" * 121}}}, "tier_overrides.complex.claude.model"),
            ({"complex": {"claude": {"model": 7}}}, "tier_overrides.complex.claude.model"),
            ({"complex": {"claude": {"model": "`x`"}}}, "tier_overrides.complex.claude.model"),
            ({"complex": {"claude": {"model": 'a"b'}}}, "tier_overrides.complex.claude.model"),
            ({"complex": {"claude": {"model": "$(x)"}}}, "tier_overrides.complex.claude.model"),
            ({"complex": {"claude": {"model": "a;b"}}}, "tier_overrides.complex.claude.model"),
            ({"complex": {"claude": {"model": "a\\b"}}}, "tier_overrides.complex.claude.model"),
            ({"complex": {"codex": {"effort": "turbo"}}}, "tier_overrides.complex.codex.effort"),
            ({"complex": {"claude": {"effort": "ultra"}}}, "tier_overrides.complex.claude.effort"),
            ({"complex": {"claude": "high"}}, "tier_overrides.complex.claude: must be an object"),
            ({"complex": []}, "tier_overrides.complex: must be an object"),
        )
        for block, key in cases:
            with self.subTest(key=key):
                self.refused(block, key)

    def test_an_invalid_pi_level_is_refused_naming_the_key_and_the_levels(self):
        found = errors({"routine": {"pi": {"effort": "ultra"}}})
        self.assertEqual(found, ["tier_overrides.routine.pi.effort: 'ultra' is not one of "
                                 "off, minimal, low, medium, high, xhigh, max"])

    def test_block_must_be_an_object(self):
        self.assertEqual(errors([]), ["tier_overrides: must be an object"])

    def test_a_model_of_exactly_120_characters_is_accepted(self):
        self.assertEqual(errors({"complex": {"claude": {"model": "m" * 120}}}), [])


class Resolution(unittest.TestCase):
    TABLE = {"model": "claude-opus-5-5", "effort": "xhigh"}

    def test_model_override_leaves_the_effort_to_the_table(self):
        got = ov.apply_override(self.TABLE, {"model": "claude-sonnet-5-5"})
        self.assertEqual((got["model"], got["model_source"], got["table_model"]),
                         ("claude-sonnet-5-5", "project", "claude-opus-5-5"))
        self.assertEqual((got["effort"], got["effort_source"]), ("xhigh", "table"))

    def test_effort_override_leaves_the_model_to_the_table(self):
        got = ov.apply_override(self.TABLE, {"effort": "medium"})
        self.assertEqual((got["model"], got["model_source"]), ("claude-opus-5-5", "table"))
        self.assertEqual((got["effort"], got["effort_source"], got["table_effort"]),
                         ("medium", "project", "xhigh"))

    def test_override_never_changes_the_table(self):
        before = copy.deepcopy(self.TABLE)
        ov.apply_override(self.TABLE, {"model": "other", "effort": "low"})
        self.assertEqual(self.TABLE, before)

    def test_override_for_reads_one_entry_and_ignores_antigravity(self):
        block = {"complex": {"codex": {"model": "m", "effort": "low"}}}
        self.assertEqual(ov.override_for(block, "complex", "codex"), {"model": "m", "effort": "low"})
        self.assertEqual(ov.override_for(block, "complex", "claude"), {})
        self.assertEqual(ov.override_for(block, "complex", "antigravity"), {})
        self.assertEqual(ov.override_for(None, "complex", "codex"), {})


if __name__ == "__main__":
    unittest.main()
