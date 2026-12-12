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


# The shipped complex entry of agents.pi (Decision 19): the zai default row and two further rows.
PI_COMPLEX = {"provider": "zai", "model": "glm-5.3", "effort": "high",
              "providers": {"anthropic": {"model": "claude-opus-5-5", "effort": "xhigh"},
                            "openai-codex": {"model": "gpt-6.1-sol", "effort": "low"}}}


def readiness(states, asked=None):
    """An injected `pi auth check`: the state per provider, recording each provider asked."""
    def check(provider):
        if asked is not None:
            asked.append(provider)
        return states.get(provider, "not_ready")
    return check


class PiProviderShape(unittest.TestCase):
    def test_an_order_and_rows_are_accepted(self):
        block = {"complex": {"pi": {"providers": ["anthropic", "zai"],
                                    "rows": {"anthropic": {"model": "claude-opus-5-5", "effort": "high"}}}},
                 "standard": {"pi": {"providers": ["openai-codex", "zai"]}}}
        self.assertEqual(errors(block), [])

    def test_malformed_order_and_rows_are_refused_naming_the_key(self):
        cases = (
            ({"pi": {"providers": []}}, "tier_overrides.complex.pi.providers: must be a non-empty list"),
            ({"pi": {"providers": "zai"}}, "tier_overrides.complex.pi.providers: must be a non-empty list"),
            ({"pi": {"providers": ["Z.ai"]}}, "tier_overrides.complex.pi.providers[0]: must be a Pi provider ID"),
            ({"pi": {"providers": ["zai", "zai"]}}, "tier_overrides.complex.pi.providers[1]: 'zai' is listed twice"),
            ({"pi": {"rows": {}}}, "tier_overrides.complex.pi.rows: must be an object"),
            ({"pi": {"rows": {"openai": {"model": "gpt-6"}}}}, "tier_overrides.complex.pi.rows.openai: missing key 'effort'"),
            ({"pi": {"rows": {"openai": {"model": "gpt-6", "effort": "ultra"}}}},
             "tier_overrides.complex.pi.rows.openai.effort: 'ultra' is not one of off"),
            ({"pi": {"rows": {"openai": {"model": "a b", "effort": "low"}}}}, "tier_overrides.complex.pi.rows.openai.model"),
            ({"pi": {"rows": {"openai": {"model": "m", "effort": "low", "api_key": "x"}}}},
             "tier_overrides.complex.pi.rows.openai: unknown key 'api_key'"),
            ({"pi": {"rows": {"Open AI": {"model": "m", "effort": "low"}}}}, "tier_overrides.complex.pi.rows: key 'Open AI'"),
            ({"codex": {"providers": ["openai"]}}, "tier_overrides.complex.codex: unknown key 'providers'"),
        )
        for agents, key in cases:
            with self.subTest(key=key):
                found = errors({"complex": agents})
                self.assertTrue(any(key in line for line in found), found)


class PiProviderOrder(unittest.TestCase):
    def test_a_listed_provider_without_a_row_is_refused(self):
        block = {"standard": {"pi": {"providers": ["openrouter", "zai"]}}}
        self.assertEqual(ov.pi_order_errors(block, {"standard": PI_COMPLEX}), [
            "tier_overrides.standard.pi.providers: 'openrouter' has no row; add "
            "tier_overrides.standard.pi.rows.openrouter with its model and effort, or remove it from the order"])

    def test_a_plain_model_with_two_providers_is_refused(self):
        block = {"complex": {"pi": {"providers": ["anthropic", "zai"], "model": "glm-5.3"}}}
        found = ov.pi_order_errors(block, {"complex": PI_COMPLEX})
        self.assertEqual(len(found), 1)
        self.assertIn("tier_overrides.complex.pi.model: a plain model is refused beside two or more "
                      "providers (anthropic, zai)", found[0])

    def test_a_plain_model_with_one_provider_replaces_its_model(self):
        override = {"providers": ["anthropic"], "model": "claude-sonnet-5-5"}
        self.assertEqual(ov.pi_order_errors({"complex": {"pi": override}}, {"complex": PI_COMPLEX}), [])
        got = ov.pi_selection(PI_COMPLEX, override, readiness({}))
        self.assertEqual((got["provider"], got["model"], got["model_source"], got["checked"]),
                         ("anthropic", "claude-sonnet-5-5", "project", False))

    def test_shipped_rows_and_project_rows_serve_an_order(self):
        block = {"complex": {"pi": {"providers": ["openai", "anthropic", "zai"],
                                    "rows": {"openai": {"model": "gpt-6", "effort": "low"}}}}}
        self.assertEqual(ov.pi_order_errors(block, {"complex": PI_COMPLEX}), [])


class PiProviderWalk(unittest.TestCase):
    def test_a_ready_provider_is_taken_in_order(self):
        asked = []
        got = ov.pi_selection(PI_COMPLEX, {"providers": ["anthropic", "zai"]},
                              readiness({"anthropic": "ready", "zai": "ready"}, asked))
        self.assertEqual(asked, ["anthropic"])
        self.assertEqual((got["provider"], got["provider_source"], got["model"], got["effort"], got["skipped"]),
                         ("anthropic", "project", "claude-opus-5-5", "xhigh", []))

    def test_without_credentials_glm_stays_the_default(self):
        override = {"providers": ["anthropic", "zai"],
                    "rows": {"anthropic": {"model": "claude-opus-5-5", "effort": "high"}}}
        got = ov.pi_selection(PI_COMPLEX, override, readiness({"anthropic": "not_ready", "zai": "ready"}))
        self.assertEqual((got["provider"], got["provider_source"], got["model"], got["model_source"],
                          got["effort"], got["effort_source"]),
                         ("zai", "project", "glm-5.3", "table", "high", "table"))
        self.assertEqual(got["skipped"], [{"provider": "anthropic", "state": "not_ready"}])
        self.assertTrue(got["checked"])

    def test_a_registered_provider_takes_over_by_itself(self):
        override = {"providers": ["anthropic", "zai"],
                    "rows": {"anthropic": {"model": "claude-opus-5-5", "effort": "high"}}}
        got = ov.pi_selection(PI_COMPLEX, override, readiness({"anthropic": "ready"}))
        self.assertEqual((got["provider"], got["model"], got["model_source"], got["effort"], got["effort_source"],
                          got["table_effort"]), ("anthropic", "claude-opus-5-5", "project", "high", "project", "xhigh"))

    def test_one_provider_is_not_checked(self):
        asked = []
        got = ov.pi_selection(PI_COMPLEX, {}, readiness({}, asked))
        self.assertEqual(asked, [])
        self.assertEqual((got["provider"], got["provider_source"], got["model"], got["effort"], got["checked"]),
                         ("zai", "table", "glm-5.3", "high", False))
        listed = ov.pi_selection(PI_COMPLEX, {"providers": ["anthropic"]}, readiness({}, asked))
        self.assertEqual(asked, [])
        self.assertEqual((listed["provider"], listed["provider_source"]), ("anthropic", "project"))

    def test_no_ready_provider_refuses_naming_every_state(self):
        override = {"providers": ["anthropic", "openai-codex", "zai"]}
        with self.assertRaises(ov.NoReadyProvider) as caught:
            ov.pi_selection(PI_COMPLEX, override,
                            readiness({"anthropic": "not_ready", "openai-codex": "invalid", "zai": "unknown"}))
        self.assertEqual(caught.exception.states,
                         [("anthropic", "not_ready"), ("openai-codex", "invalid"), ("zai", "unknown")])

    def test_invalid_and_a_timeout_are_skipped(self):
        got = ov.pi_selection(PI_COMPLEX, {"providers": ["anthropic", "openai-codex", "zai"]},
                              readiness({"anthropic": "invalid", "openai-codex": "unknown", "zai": "ready"}))
        self.assertEqual(got["provider"], "zai")
        self.assertEqual(got["skipped"], [{"provider": "anthropic", "state": "invalid"},
                                          {"provider": "openai-codex", "state": "unknown"}])

    def test_an_unrecognised_answer_counts_as_unknown(self):
        got = ov.pi_selection(PI_COMPLEX, {"providers": ["anthropic", "zai"]},
                              readiness({"anthropic": "maybe", "zai": "ready"}))
        self.assertEqual(got["skipped"], [{"provider": "anthropic", "state": "unknown"}])

    def test_any_provider_can_be_added_by_a_row(self):
        override = {"providers": ["openai", "zai"], "rows": {"openai": {"model": "gpt-6", "effort": "medium"}}}
        got = ov.pi_selection(PI_COMPLEX, override, readiness({"openai": "ready"}))
        self.assertEqual((got["provider"], got["model"], got["effort"], got["model_source"], got["table_model"]),
                         ("openai", "gpt-6", "medium", "project", None))

    def test_a_project_effort_applies_to_the_chosen_row(self):
        got = ov.pi_selection(PI_COMPLEX, {"providers": ["anthropic", "zai"], "effort": "low"},
                              readiness({"anthropic": "not_ready", "zai": "ready"}))
        self.assertEqual((got["provider"], got["effort"], got["effort_source"], got["table_effort"]),
                         ("zai", "low", "project", "high"))

    def test_an_explicit_provider_skips_the_check(self):
        asked = []
        got = ov.pi_selection(PI_COMPLEX, {"providers": ["anthropic", "zai"]}, readiness({}, asked),
                              fixed=("launch", "openai-codex"))
        self.assertEqual(asked, [])
        self.assertEqual((got["provider"], got["provider_source"], got["effort"], got["checked"]),
                         ("openai-codex", "launch", "low", False))

    def test_a_model_from_outside_the_rows_keeps_no_tier_provider(self):
        got = ov.pi_selection(PI_COMPLEX, {"providers": ["anthropic", "zai"]}, readiness({}),
                              fixed=("profile", None))
        self.assertEqual((got["provider"], got["effort"], got["checked"]), (None, "xhigh", False))

    def test_the_table_entry_is_never_changed(self):
        before = copy.deepcopy(PI_COMPLEX)
        ov.pi_selection(PI_COMPLEX, {"providers": ["openai", "zai"], "effort": "low",
                                     "rows": {"openai": {"model": "gpt-6", "effort": "medium"}}},
                        readiness({"openai": "ready"}))
        self.assertEqual(PI_COMPLEX, before)


if __name__ == "__main__":
    unittest.main()
