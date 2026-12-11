"""Unit tests for the ceremony switch and the triage rules (TASK-CER-001).

Small and pure: the configuration and every fact are passed in. Covers the
scenarios of the switch, triage-rules and effective-lane requirements of the
change adaptive-ceremony.
"""
import unittest

from ceremony import (DEFAULTS, MODES, acceptance_criteria, acceptance_text, effective_lane,
                      escalation, fast_branch_slug, fast_kickoff, is_fast_bead, measure,
                      one_line, parse, quick_refusal, rules_lane, triage, triage_line,
                      trigger_words)


class ParseTest(unittest.TestCase):
    def test_an_unset_block_is_the_default(self):
        for cfg in ({}, {"name": "x"}, {"ceremony": {}}):
            self.assertEqual(parse(cfg), (DEFAULTS, set(), []))
        self.assertEqual(DEFAULTS["mode"], "always-full")

    def test_a_configured_block_is_read(self):
        settings, configured, problems = parse({"ceremony": {
            "mode": "adaptive", "fast_lane": {"max_lines": 120}, "lite": {"min_score": 7}}})
        self.assertEqual(settings, {"mode": "adaptive", "fast_lane.max_files": 2,
                                    "fast_lane.max_lines": 120, "lite.min_score": 7})
        self.assertEqual(configured, {"mode", "fast_lane.max_lines", "lite.min_score"})
        self.assertEqual(problems, [])
        self.assertEqual(DEFAULTS["fast_lane.max_lines"], 200, "parse must not mutate DEFAULTS")

    def test_an_unknown_mode_falls_back(self):
        for bad in ("sometimes", "", None, 3, ["adaptive"]):
            settings, configured, problems = parse({"ceremony": {"mode": bad}})
            self.assertEqual(settings["mode"], "always-full")
            self.assertNotIn("mode", configured)
            self.assertEqual(len(problems), 1)
            self.assertIn("ceremony.mode", problems[0])
            self.assertIn("always-full", problems[0])

    def test_a_non_positive_limit_falls_back(self):
        for bad in (0, -1, 1.5, "2", True, None):
            settings, configured, problems = parse({"ceremony": {
                "mode": "adaptive", "fast_lane": {"max_files": bad}}})
            self.assertEqual(settings["fast_lane.max_files"], 2)
            self.assertEqual(settings["mode"], "adaptive", "a bad limit leaves the mode alone")
            self.assertEqual(configured, {"mode"})
            self.assertEqual(len(problems), 1)
            self.assertIn("ceremony.fast_lane.max_files", problems[0])
        problems = parse({"ceremony": {"fast_lane": {"max_lines": 0}, "lite": {"min_score": 0}}})[2]
        self.assertEqual([p.split()[0] for p in problems],
                         ["ceremony.fast_lane.max_lines", "ceremony.lite.min_score"])

    def test_malformed_shapes_keep_the_defaults(self):
        for cfg, key in (({"ceremony": "adaptive"}, "ceremony "),
                         ({"ceremony": {"fast_lane": 2}}, "ceremony.fast_lane "),
                         ({"ceremony": {"bogus": 1}}, "ceremony.bogus "),
                         ({"ceremony": {"lite": {"max": 1}}}, "ceremony.lite.max ")):
            settings, configured, problems = parse(cfg)
            self.assertEqual((settings, configured), (DEFAULTS, set()))
            self.assertEqual(len(problems), 1)
            self.assertTrue(problems[0].startswith(key), problems[0])


class RulesTest(unittest.TestCase):
    def lane(self, description="Tidy the help text", **facts):
        return rules_lane(description, **facts)[0]

    def test_rule_1_full_for_each_stated_fact(self):
        small = dict(kind="bug", files=1)
        self.assertEqual(self.lane(kind="feature", files=1), "full")
        self.assertEqual(self.lane(kind="pipeline", files=1), "full")
        for flag in ("public_interface", "security", "unclear"):
            self.assertEqual(self.lane(**small, **{flag: True}), "full", flag)
        lane, reasons = rules_lane("Tidy the help text", kind="feature", files=9,
                                   security=True, unclear=True)
        self.assertEqual(lane, "full")
        self.assertEqual(len(reasons), 3, "every fired condition is named")
        self.assertTrue(all(r.startswith("rule 1 (full): ") for r in reasons))

    def test_a_security_word_forces_the_full_spec(self):
        lane, reasons = rules_lane("Rotate the API token on expiry", kind="bug", files=1)
        self.assertEqual(lane, "full")
        self.assertEqual(reasons, ["rule 1 (full): the description holds the trigger word 'token'"])

    def test_trigger_words_match_whole_words_only(self):
        self.assertEqual(trigger_words("Change the Public  API and its Permissions"),
                         ["permission", "public API"])
        self.assertEqual(trigger_words("Add a new command for schemas"), ["schema", "new command"])
        self.assertEqual(trigger_words("Tokenizer cleanup in the insecurity note"), [])
        self.assertEqual(trigger_words(""), [])

    def test_rule_2_lite_for_three_or_more_files(self):
        for kind in ("bug", None):
            lane, reasons = rules_lane("Tidy the help text", kind=kind, files=3)
            self.assertEqual(lane, "lite")
            self.assertEqual(reasons, ["rule 2 (lite): 3 files, 3 or more"])

    def test_a_small_bug_is_fast(self):
        lane, reasons = rules_lane("Off-by-one in the page counter", kind="bug", files=2)
        self.assertEqual(lane, "fast")
        self.assertEqual(reasons, ["rule 3 (fast): kind is bug, 2 files"])
        for kind in ("refactor", "test", "config"):
            self.assertEqual(self.lane(kind=kind, files=1), "fast", kind)

    def test_missing_facts_never_give_the_fast_lane(self):
        lane, reasons = rules_lane("Tidy the help text")
        self.assertEqual(lane, "lite")
        self.assertEqual(reasons, ["rule 4 (lite): no kind stated; no file estimate stated"])
        self.assertEqual(rules_lane("Tidy the help text", kind="bug"),
                         ("lite", ["rule 4 (lite): no file estimate stated"]))
        self.assertEqual(rules_lane("Tidy the help text", files=1),
                         ("lite", ["rule 4 (lite): no kind stated"]))

    def test_bad_facts_are_refused(self):
        for facts in ({"kind": "chore"}, {"files": 0}, {"files": -2}, {"files": True}):
            with self.assertRaises(ValueError):
                rules_lane("Tidy the help text", **facts)

    def test_the_same_input_gives_the_same_output(self):
        facts = dict(kind="bug", files=2, security=True)
        first = triage("adaptive", "Rotate the API token on expiry", **facts)
        for _ in range(3):
            self.assertEqual(triage("adaptive", "Rotate the API token on expiry", **facts), first)


class EffectiveLaneTest(unittest.TestCase):
    def test_the_mode_decides_the_effective_lane(self):
        for lane in ("full", "lite", "fast"):
            self.assertEqual(effective_lane("always-full", lane), "full")
            self.assertEqual(effective_lane("adaptive", lane), lane)
            self.assertEqual(effective_lane("always-fast", lane), "fast")
        self.assertEqual(MODES, ("always-full", "adaptive", "always-fast"))
        with self.assertRaises(ValueError):
            effective_lane("sometimes", "fast")

    def test_the_default_keeps_the_full_spec(self):
        result = triage(DEFAULTS["mode"], "Off-by-one in the page counter", kind="bug", files=2)
        self.assertEqual((result["rules_lane"], result["effective_lane"]), ("fast", "full"))
        self.assertEqual(result["mode"], "always-full")

    def test_the_bead_line_names_lane_mode_and_reasons(self):
        result = triage("adaptive", "Rotate the API token on expiry", kind="bug", files=1,
                        security=True)
        self.assertEqual(triage_line(result),
                         "triage: full (mode adaptive; rules: full): rule 1 (full): security is "
                         "stated; rule 1 (full): the description holds the trigger word 'token'")
        self.assertEqual(triage_line(triage("always-fast", "Tidy the help text")),
                         "triage: fast (mode always-fast; rules: lite): "
                         "rule 4 (lite): no kind stated; no file estimate stated")


class FastLaneTest(unittest.TestCase):
    """The fast lane of TASK-CER-002: the refusals of `nogg quick`, the
    acceptance field and the Lead kickoff text."""
    CRITERIA = ["The counter shows 10 on page 10", "A test reproduces the bug",
                "No other page changes"]

    def fast(self, mode="adaptive"):
        return triage(mode, "Off-by-one in the page counter", kind="bug", files=1)

    def test_no_configuration_refuses(self):
        refusal = quick_refusal(self.fast("always-full"), self.CRITERIA)
        self.assertIn("ceremony.mode is always-full", refusal)
        self.assertIn("no Bead was created", refusal)

    def test_a_fast_lane_task_with_three_to_five_criteria_passes(self):
        for count in (3, 4, 5):
            self.assertIsNone(quick_refusal(self.fast(), ["c"] * count))
        self.assertIsNone(quick_refusal(triage("always-fast", "Tidy the help text"), self.CRITERIA))

    def test_too_few_or_too_many_criteria_are_refused(self):
        for count in (0, 2, 6):
            refusal = quick_refusal(self.fast(), ["c"] * count)
            self.assertIn(f"{count} acceptance criteria given", refusal)
            self.assertIn("3 to 5", refusal)

    def test_a_lane_other_than_fast_is_refused(self):
        lite = quick_refusal(triage("adaptive", "Tidy the help text"), self.CRITERIA)
        self.assertIn("the lite lane, not the fast lane", lite)
        self.assertIn("planning session (/plan) and write a lite spec", lite)
        full = quick_refusal(triage("adaptive", "Rotate the API token", kind="bug", files=1),
                             self.CRITERIA)
        self.assertIn("the full lane, not the fast lane", full)
        self.assertIn("trigger word 'token'", full)
        self.assertIn("planning session (/plan) and write a full spec", full)

    def test_the_switch_is_checked_before_the_criteria_and_the_lane(self):
        self.assertIn("always-full", quick_refusal(triage("always-full", "Tidy the help text"), []))
        self.assertIn("0 acceptance criteria", quick_refusal(triage("adaptive", "Tidy"), []))

    def test_the_acceptance_field_round_trips(self):
        text = acceptance_text(self.CRITERIA)
        self.assertEqual(text, "- The counter shows 10 on page 10\n- A test reproduces the bug\n"
                               "- No other page changes")
        self.assertEqual(acceptance_criteria(text), self.CRITERIA)
        self.assertEqual(acceptance_criteria("1. one\n\n * two \n3) three\nfour"),
                         ["one", "two", "three", "four"])
        self.assertEqual(acceptance_criteria(None), [])
        self.assertEqual(acceptance_text(["two\nlines\there"]), "- two lines here")

    def test_one_line_drops_control_characters(self):
        self.assertEqual(one_line("  a\x1b[31m\tb\r\nc  "), "a [31m b c")
        self.assertEqual(one_line(None), "")

    def test_only_the_label_makes_a_fast_bead(self):
        self.assertTrue(is_fast_bead({"labels": ["discovery", "ceremony:fast"]}))
        for issue in ({"labels": ["ceremony:fastest"]}, {"labels": None}, {}, None,
                      {"labels": "ceremony:fast"}):
            self.assertFalse(is_fast_bead(issue))

    def test_the_branch_slug_is_kebab(self):
        self.assertEqual(fast_branch_slug("SPEC-ab12"), "fast-spec-ab12")
        self.assertEqual(fast_branch_slug("myproject-5nql.1"), "fast-myproject-5nql-1")

    def test_the_kickoff_names_the_criteria(self):
        text = fast_kickoff("SPEC-ab12", "Off-by-one in the\npage counter", self.CRITERIA, 2, 200)
        self.assertTrue(text.startswith("Claim Bead SPEC-ab12 and implement it as a fast-lane Bead"))
        self.assertIn("Title: Off-by-one in the page counter.", text)
        for number, criterion in enumerate(self.CRITERIA, 1):
            self.assertIn(f"({number}) {criterion}", text)
        self.assertIn("2 production files and 200 changed production lines", text)
        self.assertIn("a test that reproduces it and fails before you fix it", text)
        self.assertIn("needs-spec", text)
        self.assertIn("<type>/fast-spec-ab12", text)
        self.assertNotIn("\n", text)   # it is typed into a prompt as one line
        self.assertEqual(text, fast_kickoff("SPEC-ab12", "Off-by-one in the page counter",
                                            self.CRITERIA, 2, 200))

    def test_the_kickoff_names_the_configured_limits(self):
        text = fast_kickoff("SPEC-ab12", "Tidy", [], 1, 80)
        self.assertIn("within 1 production file and 80 changed production lines", text)
        self.assertIn("none recorded; read the Bead", text)


if __name__ == "__main__":
    unittest.main(verbosity=2)


class EscalationTest(unittest.TestCase):
    NOT_TEST = staticmethod(lambda path: path.startswith("tests/"))

    def numstat(self, *rows):
        return "".join(f"{a}\t{d}\t{path}\0" for a, d, path in rows)

    def test_tests_do_not_count(self):
        paths, lines = measure(self.numstat((5, 1, "a.py"), (90, 0, "tests/a_test.py"),
                                            (40, 0, "tests/b_test.py")), self.NOT_TEST)
        self.assertEqual((paths, lines), (["a.py"], 6))
        self.assertIsNone(escalation("SPEC-x", paths, lines, 2, 200))

    def test_binary_files_are_files_with_no_lines(self):
        self.assertEqual(measure("-\t-\timg.png\0", self.NOT_TEST), (["img.png"], 0))

    def test_file_limit_at_two_and_three(self):
        two = measure(self.numstat((1, 0, "a"), (1, 0, "b")), self.NOT_TEST)
        three = measure(self.numstat((1, 0, "a"), (1, 0, "b"), (1, 0, "c")), self.NOT_TEST)
        self.assertIsNone(escalation("SPEC-x", *two, 2, 200))
        text = escalation("SPEC-x", *three, 2, 200)
        self.assertIn("3 production files (a, b, c), limit 2", text)
        self.assertNotIn("changed production lines", text)

    def test_line_limit(self):
        self.assertIsNone(escalation("SPEC-x", ["a"], 200, 2, 200))
        text = escalation("SPEC-x", ["a"], 201, 2, 200)
        self.assertIn("201 changed production lines, limit 200", text)
        self.assertNotIn("production files", text)

    def test_both_limits_are_named(self):
        text = escalation("SPEC-x", ["a", "b", "c"], 500, 2, 200)
        self.assertIn("3 production files", text)
        self.assertIn("500 changed production lines", text)

    def test_the_refusal_names_the_steps(self):
        text = escalation("SPEC-x", ["a", "b", "c"], 3, 2, 200)
        for needle in ("needs-spec", "discovery", "--status blocked",
                       'session signal blocked "needs-spec"', "Stop implementing"):
            self.assertIn(needle, text)
