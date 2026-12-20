"""Small tests: the orchestrator's selection, its versioned state and the trust decision
(dual-runtime-orchestrator design Decision 2), with every fact passed in."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
import orchestrator_selection as o

REPO = "/srv/work/repo"
CLAUDE, CODEX_NATIVE, CODEX_HAPPIER = (o.Selection("claude", "native"), o.Selection("codex", "native"),
                                       o.Selection("codex", "happier"))


class ResolveTest(unittest.TestCase):
    def test_no_state_and_no_arguments_is_claude_native(self):
        self.assertEqual(o.resolve(), CLAUDE)

    def test_codex_without_a_control_defaults_to_happier(self):
        self.assertEqual(o.resolve("codex"), CODEX_HAPPIER)
        self.assertEqual(o.resolve("codex", saved=CLAUDE), CODEX_HAPPIER)

    def test_a_prior_codex_selection_keeps_its_control(self):
        self.assertEqual(o.resolve("codex", saved=CODEX_NATIVE), CODEX_NATIVE)
        self.assertEqual(o.resolve(saved=CODEX_NATIVE), CODEX_NATIVE)

    def test_a_changed_agent_resolves_its_own_control(self):
        self.assertEqual(o.resolve("claude", saved=CODEX_HAPPIER), CLAUDE)

    def test_an_explicit_control_overrides_the_saved_one(self):
        self.assertEqual(o.resolve(control="native", saved=CODEX_HAPPIER), CODEX_NATIVE)
        self.assertEqual(o.resolve("codex", "native"), CODEX_NATIVE)

    def test_claude_happier_is_refused(self):
        for args in (("claude", "happier"), (None, "happier")):
            with self.assertRaises(o.Refused) as caught:
                o.resolve(*args)
            self.assertIn("claude/happier is not a supported", str(caught.exception))
            self.assertIn("Nothing was changed", str(caught.exception))

    def test_unknown_values_are_refused(self):
        for args in (("pi", None), (None, "remote")):
            with self.assertRaises(o.Refused):
                o.resolve(*args)

    def test_both_native_selections_are_launchable_in_this_version(self):
        self.assertIsNone(o.launch_refusal(CLAUDE))
        self.assertIsNone(o.launch_refusal(CODEX_NATIVE))
        self.assertIsNone(o.launch_refusal(CODEX_HAPPIER))


class StateTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = Path(self.dir.name) / "state" / "orchestrator.json"

    def tearDown(self):
        self.dir.cleanup()

    def test_missing_state_is_no_state_not_a_problem(self):
        self.assertEqual(o.read_state(self.path), (None, None))

    def test_a_written_selection_reads_back_with_one_slot_per_selection(self):
        state = o.with_selection(None, CODEX_HAPPIER, "2026-12-12T00:00:00Z", "operator")
        o.write_state(self.path, state)
        read, problem = o.read_state(self.path)
        self.assertIsNone(problem)
        self.assertEqual(o.saved_selection(read), CODEX_HAPPIER)
        self.assertEqual(read["version"], o.STATE_VERSION)
        self.assertEqual(sorted(read["checkpoints"]), ["claude/native", "codex/happier", "codex/native"])
        self.assertEqual([p.name for p in self.path.parent.iterdir()], ["orchestrator.json"])

    def test_a_new_selection_keeps_every_checkpoint(self):
        state = o.with_selection(None, CLAUDE, "t0", "operator")
        state["checkpoints"]["claude/native"] = {"conversation_id": "c-1"}
        state["checkpoints"]["codex/native"] = {"conversation_id": "x-1"}
        switched = o.with_selection(state, CODEX_HAPPIER, "t1", "operator")
        self.assertEqual(switched["checkpoints"]["claude/native"], {"conversation_id": "c-1"})
        self.assertEqual(switched["checkpoints"]["codex/native"], {"conversation_id": "x-1"})
        self.assertEqual(state["selection"]["agent"], "claude", "the input state is not modified")

    def test_corrupt_and_unknown_states_are_problems(self):
        cases = {
            "{not json": "is not valid JSON",
            "[]": "is not a JSON object",
            json.dumps({"selection": None, "checkpoints": {}}): "has no integer version",
            json.dumps({"version": 2, "selection": None, "checkpoints": {}}): "unknown version 2",
            json.dumps({"version": 1, "selection": {"agent": "claude", "control": "happier"},
                        "checkpoints": {}}): "invalid selection",
            json.dumps({"version": 1, "selection": None, "checkpoints": []}): "no checkpoints",
            json.dumps({"version": 1, "selection": None,
                        "checkpoints": {"pi/native": None}}): "unknown selection",
        }
        self.path.parent.mkdir(parents=True)
        for text, expected in cases.items():
            self.path.write_text(text)
            state, problem = o.read_state(self.path)
            self.assertIsNone(state, text)
            self.assertIn(expected, problem, text)

    def test_the_refusal_names_the_file_and_leaves_it(self):
        refusal = o.state_refusal(self.path, "is not valid JSON")
        self.assertIn(str(self.path), refusal)
        self.assertIn("left untouched", refusal)
        self.assertIn("move it aside", refusal)
        self.assertIn("another Nogging version", o.state_refusal(self.path, "has unknown version 9 (x)"))

    def test_an_invalid_state_is_never_written(self):
        with self.assertRaises(ValueError):
            o.write_state(self.path, {"version": 7})
        self.assertFalse(self.path.exists())


def codex_config(projects=(), hooks=()):
    lines = []
    for path, level in projects:
        lines += [f'[projects."{path}"]', f'trust_level = "{level}"', ""]
    for key in hooks:
        lines += [f'[hooks.state."{key}"]', 'trusted_hash = "sha256:00"', ""]
    return "\n".join(lines)


HOOKS = json.dumps({"hooks": {"SessionStart": [{"hooks": [{"type": "command", "command": "a"},
                                                           {"type": "command", "command": "b"}]}],
                              "PreCompact": [{"hooks": [{"type": "command", "command": "c"}]}]}})
HOOKS_PATH = f"{REPO}/.codex/hooks.json"
ALL_HOOKS = [f"{HOOKS_PATH}:session_start:0:0", f"{HOOKS_PATH}:session_start:0:1",
             f"{HOOKS_PATH}:pre_compact:0:0"]


class TrustTest(unittest.TestCase):
    def test_hook_keys_follow_codex_naming(self):
        self.assertEqual(o.hook_keys(HOOKS_PATH, HOOKS), ALL_HOOKS)

    def test_codex_exact_trust_with_every_hook_is_trusted(self):
        trust = o.codex_trust(codex_config([(REPO, "trusted")], ALL_HOOKS), REPO, [(HOOKS_PATH, HOOKS)])
        self.assertTrue(trust.ok, trust)

    def test_codex_untrusted_entry(self):
        trust = o.codex_trust(codex_config([(REPO, "untrusted")]), REPO)
        self.assertEqual(trust.status, "untrusted")

    def test_codex_ancestor_only_is_not_trust(self):
        trust = o.codex_trust(codex_config([("/srv/work", "trusted")]), REPO)
        self.assertEqual(trust.status, "ancestor-only")
        self.assertIn("/srv/work", trust.detail)
        # A sibling sharing the prefix is not an ancestor.
        self.assertEqual(o.codex_trust(codex_config([("/srv/work/re", "trusted")]), REPO).status, "missing")

    def test_unreadable_toml_on_old_python_names_the_python_remedy(self):
        trust = o.Trust("unknown", "cannot be read", "run scripts/nogg with Python 3.11 or newer")
        facts = o.Facts(REPO, {"codex": True}, trust, codex_auth=True)
        problem = o.prerequisite_problems(CODEX_NATIVE, facts)[0]
        self.assertIn("Python 3.11", problem)
        self.assertNotIn("run `codex`", problem)

    def test_codex_missing_or_unreadable_configuration_is_not_trust(self):
        self.assertEqual(o.codex_trust(None, REPO).status, "missing")
        self.assertEqual(o.codex_trust("[projects\nbroken", REPO).status, "unknown")
        self.assertEqual(o.codex_trust(codex_config([("/elsewhere", "trusted")]), REPO).status, "missing")

    def test_codex_needs_every_hook_handler_trusted(self):
        config = codex_config([(REPO, "trusted")], ALL_HOOKS[:2])
        trust = o.codex_trust(config, REPO, [(HOOKS_PATH, HOOKS)])
        self.assertEqual(trust.status, "missing")
        self.assertIn("pre_compact:0:0", trust.detail)
        other = "/srv/other/.codex/hooks.json:pre_compact:0:0"
        self.assertEqual(o.codex_trust(codex_config([(REPO, "trusted")], ALL_HOOKS[:2] + [other]), REPO,
                                       [(HOOKS_PATH, HOOKS)]).status, "missing",
                         "another repository's trusted hook does not count")

    def test_a_disabled_hook_trust_is_not_trust(self):
        config = codex_config([(REPO, "trusted")], ALL_HOOKS).replace(
            'trusted_hash = "sha256:00"', 'trusted_hash = "sha256:00"\nenabled = false', 1)
        self.assertFalse(o.codex_trust(config, REPO, [(HOOKS_PATH, HOOKS)]).ok)

    def test_an_unreadable_hook_file_is_unknown_and_a_missing_one_is_ignored(self):
        config = codex_config([(REPO, "trusted")])
        self.assertEqual(o.codex_trust(config, REPO, [(HOOKS_PATH, "{broken")]).status, "unknown")
        self.assertTrue(o.codex_trust(config, REPO, [(HOOKS_PATH, None)]).ok)

    def test_claude_trust(self):
        accepted = json.dumps({"projects": {REPO: {"hasTrustDialogAccepted": True}}})
        declined = json.dumps({"projects": {REPO: {"hasTrustDialogAccepted": False}}})
        parent = json.dumps({"projects": {"/srv": {"hasTrustDialogAccepted": True}}})
        self.assertEqual(o.claude_trust(accepted, REPO).status, "trusted")
        self.assertEqual(o.claude_trust(declined, REPO).status, "untrusted")
        self.assertEqual(o.claude_trust(parent, REPO).status, "ancestor-only")
        self.assertEqual(o.claude_trust(None, REPO).status, "missing")
        self.assertEqual(o.claude_trust("{", REPO).status, "unknown")

    def test_codex_refuses_anything_but_trust_claude_only_an_untrusted_entry(self):
        for status in ("untrusted", "ancestor-only", "missing", "unknown"):
            self.assertTrue(o.trust_blocks(CODEX_HAPPIER, o.Trust(status, "")), status)
            self.assertTrue(o.trust_blocks(CODEX_NATIVE, o.Trust(status, "")), status)
            self.assertEqual(o.trust_blocks(CLAUDE, o.Trust(status, "")), status == "untrusted", status)
        self.assertFalse(o.trust_blocks(CODEX_HAPPIER, o.Trust("trusted", "")))


class PrerequisiteTest(unittest.TestCase):
    TRUSTED = o.Trust("trusted", "")

    def test_a_prepared_codex_happier_has_no_problem(self):
        facts = o.Facts(REPO, {"codex": True, "happier": True}, self.TRUSTED, codex_auth=True, happier_auth=True)
        self.assertEqual(o.prerequisite_problems(CODEX_HAPPIER, facts), [])

    def test_each_missing_prerequisite_is_named_with_its_remedy(self):
        facts = o.Facts(REPO, {"codex": True}, o.Trust("missing", "no entry"))
        problems = "\n".join(o.prerequisite_problems(CODEX_HAPPIER, facts))
        for text in ("codex login", "`happier` CLI is not on PATH", "Codex trust for /srv/work/repo is missing",
                     "never trusts a folder"):
            self.assertIn(text, problems)

    def test_happier_signed_out_is_named(self):
        facts = o.Facts(REPO, {"codex": True, "happier": True}, self.TRUSTED, codex_auth=True)
        self.assertIn("happier auth login", o.prerequisite_problems(CODEX_HAPPIER, facts)[0])

    def test_native_codex_does_not_need_happier(self):
        facts = o.Facts(REPO, {"codex": True}, self.TRUSTED, codex_auth=True)
        self.assertEqual(o.prerequisite_problems(CODEX_NATIVE, facts), [])

    def test_claude_keeps_its_legacy_trust_rule(self):
        facts = o.Facts(REPO, {"claude": True}, o.Trust("missing", "no entry"))
        self.assertEqual(o.prerequisite_problems(CLAUDE, facts), [])
        facts = o.Facts(REPO, {"claude": True}, o.Trust("untrusted", "declined"))
        self.assertIn("not a trusted Claude workspace", o.prerequisite_problems(CLAUDE, facts)[0])


class StartDecisionTest(unittest.TestCase):
    QUIET = o.Liveness("inactive", "free", False, None)

    def decide(self, requested, current, live):
        return o.start_decision(requested, current, live, "nogg-orchestrator-x.service", "nogg-orchestrator-x")

    def test_nothing_live_starts(self):
        self.assertEqual(self.decide(CODEX_HAPPIER, CLAUDE, self.QUIET), "start")
        self.assertEqual(self.decide(CLAUDE, CLAUDE, o.Liveness("failed", "dead", True, None)), "start")

    def test_the_same_healthy_selection_is_idempotent(self):
        live = o.Liveness("active", "held_verified", False, "claude")
        self.assertEqual(self.decide(CLAUDE, CLAUDE, live), "already")

    def test_a_live_claude_cannot_be_replaced_implicitly(self):
        for live in (o.Liveness("active", "held_verified", False, "claude"),
                     o.Liveness("inactive", "held_unverifiable", False, None),
                     o.Liveness("unknown", "free", False, None),
                     o.Liveness("inactive", "free", False, "unknown"),
                     o.Liveness("inactive", "free", False, "unobservable")):
            with self.assertRaises(o.Refused) as caught:
                self.decide(CODEX_HAPPIER, CLAUDE, live)
            text = str(caught.exception)
            self.assertIn("orchestrator stop", text)
            self.assertIn("saved selection claude/native is unchanged", text)

    def test_the_same_selection_outside_the_service_is_refused(self):
        with self.assertRaises(o.Refused):
            self.decide(CLAUDE, CLAUDE, o.Liveness("inactive", "held_verified", False, "claude"))
        with self.assertRaises(o.Refused):
            self.decide(CLAUDE, CLAUDE, o.Liveness("active", "held_verified", False, "unknown"))
        with self.assertRaises(o.Refused):
            self.decide(CLAUDE, CLAUDE, o.Liveness("active", "held_verified", False, "unobservable"))


class ModelChoiceTest(unittest.TestCase):
    """console-chat-images-and-model-switch design Decision 2 (TASK-CIM-004)."""
    ROWS = {
        "routine": {"model": "claude-sonnet", "effort": "medium", "model_source": "table", "effort_source": "table"},
        "standard": {"model": "claude-sonnet", "effort": "medium", "model_source": "table", "effort_source": "table"},
        "complex": {"model": "claude-opus", "effort": "high", "model_source": "table", "effort_source": "project"},
    }

    def test_choices_are_default_plus_the_resolved_rows_with_duplicates_once(self):
        choices = o.model_choices(self.ROWS)
        self.assertEqual([c["choice"] for c in choices], ["default", "standard", "complex"])
        self.assertEqual(choices[0]["model"], None)
        # a project tier_overrides effort is reflected with its source
        self.assertEqual((choices[2]["model"], choices[2]["effort"], choices[2]["effort_source"]),
                         ("claude-opus", "high", "project"))

    def test_a_tier_without_a_row_is_not_offered(self):
        choices = o.model_choices({"routine": None, "standard": {"model": "m", "effort": None}})
        self.assertEqual([c["choice"] for c in choices], ["default", "standard"])

    def test_an_unknown_tier_or_a_model_name_is_refused(self):
        choices = o.model_choices(self.ROWS)
        for bad in ("routine", "claude-opus", "", None, "COMPLEX"):
            with self.assertRaises(o.Refused):
                o.check_choice(bad, choices)
        self.assertEqual(o.check_choice("complex", choices), "complex")

    def test_the_same_choice_is_already(self):
        live = o.SwitchFacts(live=True, turn_active=True, control="happier")
        self.assertEqual(o.switch_decision(None, "default", live), "already")
        self.assertEqual(o.switch_decision("complex", "complex", live), "already")

    def test_not_live_records_only(self):
        self.assertEqual(o.switch_decision(None, "complex", o.SwitchFacts(live=False)), "record")

    def test_live_and_idle_applies(self):
        self.assertEqual(o.switch_decision("complex", "default", o.SwitchFacts(live=True)), "apply")

    def test_live_refusals(self):
        for facts, word in ((o.SwitchFacts(live=True, control="happier"), "Happier"),
                            (o.SwitchFacts(live=True, exact_resume=False), "exact resume"),
                            (o.SwitchFacts(live=True, unreconciled_stop="x"), "unreconciled"),
                            (o.SwitchFacts(live=True, turn_active=True), "turn")):
            with self.assertRaises(o.Refused) as caught:
                o.switch_decision(None, "complex", facts)
            self.assertIn(word, str(caught.exception))

    def test_with_tier_records_changed_at_and_via_and_keeps_checkpoints(self):
        state = o.with_selection(None, CODEX_NATIVE, "t0", "operator")
        state["checkpoints"]["codex/native"] = {"conversation_id": "c"}
        new = o.with_tier(state, "complex", "t1", "console")
        self.assertIsNone(o.validate_state(new))
        self.assertEqual(o.saved_tier(new), "complex")
        self.assertEqual((new["selection"]["changed_at"], new["selection"]["via"]), ("t1", "console"))
        self.assertEqual(new["checkpoints"]["codex/native"], {"conversation_id": "c"})
        self.assertIsNone(o.saved_tier(state))
        self.assertIsNone(o.saved_tier(o.with_tier(new, None, "t2", "operator")))
        self.assertEqual(o.saved_selection(o.with_tier(None, "routine", "t", "operator")), CLAUDE)

    def test_an_invalid_tier_in_the_state_is_refused(self):
        state = o.with_selection(None, CLAUDE, "t", "operator")
        state["selection"]["tier"] = "claude-opus"
        self.assertIn("tier", o.validate_state(state))

    def test_a_new_start_keeps_the_tier_only_for_the_same_agent(self):
        state = o.with_tier(o.with_selection(None, CLAUDE, "t", "operator"), "complex", "t", "operator")
        self.assertEqual(o.saved_tier(o.with_selection(state, CLAUDE, "t2", "operator")), "complex")
        self.assertIsNone(o.saved_tier(o.with_selection(state, CODEX_NATIVE, "t2", "operator")))


if __name__ == "__main__":
    unittest.main(verbosity=1)
