"""Small tests: the authority of a launch per runtime and role and its label
(dual-runtime-orchestrator design Decision 3), with every profile passed in."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
import orchestrator_authority as a

CLAUDE_ORCHESTRATOR = {"permissions": {}, "nogging_floor": False, "nogging_openspec_readonly": False}
CLAUDE_RESTRICTED = {"permissions": {"deny": ["Bash(gh:*)"]}}
CODEX_ORCHESTRATOR = {"sandbox": "danger-full-access", "ask_for_approval": "never",
                      "network_access": True, "nogging_host_access": True,
                      "nogging_openspec_readonly": False, "model": "gpt-6-luna",
                      "model_reasoning_effort": "medium"}
CODEX_RESTRICTED = {"sandbox": "workspace-write", "ask_for_approval": "on-request",
                    "network_access": False}
CODEX_TRUSTED = {"sandbox": "workspace-write", "ask_for_approval": "never", "network_access": True}
ORDINARY_ROLES = ("lead", "planning", "specialist:architect", "specialist:backend-engineer")


class AuthorityLabelTest(unittest.TestCase):
    def test_the_claude_orchestrator_is_floor_lifted_and_full_access(self):
        got = a.resolve("orchestrator", "claude", CLAUDE_ORCHESTRATOR)
        self.assertEqual(got, a.Authority(True, False))
        self.assertEqual(got.label, "FULL-ACCESS")

    def test_the_codex_orchestrator_is_host_access_with_the_floor_retained(self):
        got = a.resolve("orchestrator", "codex", CODEX_ORCHESTRATOR)
        self.assertEqual(got, a.Authority(False, False, host_access=True))
        self.assertFalse(got.floor_lifted)
        self.assertEqual(got.label, "HOST-ACCESS (command floor retained)")

    def test_an_orchestrator_under_an_ordinary_profile_keeps_floor_and_fence(self):
        for agent, spec in (("claude", CLAUDE_RESTRICTED), ("codex", CODEX_RESTRICTED),
                            ("codex", CODEX_TRUSTED)):
            got = a.resolve("orchestrator", agent, spec)
            self.assertEqual(got, a.Authority(False, True), agent)
            self.assertIsNone(got.label)

    def test_pi_and_antigravity_have_no_orchestrator(self):
        for agent in ("pi", "antigravity"):
            with self.assertRaises(a.Refused) as caught:
                a.resolve("orchestrator", agent, None)
            self.assertIn("claude and codex only", str(caught.exception))

    def test_a_record_label_follows_what_actually_ran(self):
        self.assertEqual(a.record_label({"agent": "claude", "floor_lifted": True}), "FULL-ACCESS")
        self.assertEqual(a.record_label({"floor_lifted": True}), "FULL-ACCESS")   # legacy record
        host = {"agent": "codex", "floor_lifted": False, "authority": {"host_access": True}}
        self.assertEqual(a.record_label(host), "HOST-ACCESS (command floor retained)")
        # A Codex record never claims FULL-ACCESS, whatever it carries.
        self.assertEqual(a.record_label(dict(host, floor_lifted=True)), "HOST-ACCESS (command floor retained)")
        self.assertIsNone(a.record_label({"agent": "codex", "floor_lifted": True}))
        self.assertIsNone(a.record_label({"agent": "claude", "authority": {"host_access": True}}))
        self.assertIsNone(a.record_label({"agent": "codex", "profile": "trusted"}))


class OrdinaryDefaultsTest(unittest.TestCase):
    """Ordinary defaults remain unchanged."""

    def test_ordinary_roles_keep_the_floor_and_the_execution_fence(self):
        for role in ORDINARY_ROLES:
            for agent, spec in (("claude", CLAUDE_RESTRICTED), ("codex", CODEX_RESTRICTED),
                                ("codex", CODEX_TRUSTED), ("pi", None), ("antigravity", None)):
                got = a.resolve(role, agent, spec)
                self.assertFalse(got.floor_lifted, (role, agent))
                self.assertFalse(got.host_access, (role, agent))
                self.assertEqual(got.openspec_readonly, role != "planning", (role, agent))
                self.assertIsNone(got.label)


class NonOrchestratorRoleTest(unittest.TestCase):
    """A non-orchestrator role cannot lift the floor via the orchestrator profile."""

    def test_claude_roles_selecting_the_orchestrator_profile_keep_their_authority(self):
        for role in ORDINARY_ROLES:
            got = a.resolve(role, "claude", CLAUDE_ORCHESTRATOR)
            self.assertFalse(got.floor_lifted, role)
            self.assertEqual(got.openspec_readonly, role != "planning", role)

    def test_codex_roles_selecting_the_orchestrator_profile_are_refused(self):
        for role in ORDINARY_ROLES:
            with self.assertRaises(a.Refused) as caught:
                a.resolve(role, "codex", CODEX_ORCHESTRATOR)
            self.assertIn("only --role orchestrator", str(caught.exception))

    def test_codex_roles_cannot_reach_host_access_through_a_supplied_profile(self):
        unmarked = {k: v for k, v in CODEX_ORCHESTRATOR.items() if not k.startswith("nogging_")}
        for role in ORDINARY_ROLES:
            with self.assertRaises(a.Refused):
                a.resolve(role, "codex", unmarked)

    def test_the_codex_orchestrator_needs_the_explicit_profile_for_host_access(self):
        unmarked = {k: v for k, v in CODEX_ORCHESTRATOR.items() if not k.startswith("nogging_")}
        with self.assertRaises(a.Refused) as caught:
            a.resolve("orchestrator", "codex", unmarked)
        self.assertIn("explicit profile", str(caught.exception))

    def test_the_codex_fence_exemption_needs_host_access(self):
        fenceless = dict(CODEX_TRUSTED, nogging_openspec_readonly=False)
        self.assertEqual(a.resolve("orchestrator", "codex", fenceless), a.Authority(False, True))
        self.assertEqual(a.resolve("lead", "codex", fenceless), a.Authority(False, True))


class CodexSpecTest(unittest.TestCase):
    def test_the_shipped_shape_is_accepted(self):
        self.assertIsNone(a.codex_spec_problem(CODEX_ORCHESTRATOR, "p"))
        self.assertIsNone(a.codex_spec_problem(CODEX_TRUSTED, "p"))

    def test_a_codex_spec_cannot_lift_the_floor(self):
        for value in (False, True):
            problem = a.codex_spec_problem(dict(CODEX_ORCHESTRATOR, nogging_floor=value), "p")
            self.assertIn("no profile lifts its command floor", problem)

    def test_nogging_keys_are_booleans(self):
        for key in a.CODEX_NOGGING_KEYS:
            self.assertIn("true or false", a.codex_spec_problem(dict(CODEX_TRUSTED, **{key: "no"}), "p"))

    def test_host_access_carries_exactly_the_verified_policy(self):
        for key, wrong in (("sandbox", "workspace-write"), ("ask_for_approval", "on-request"),
                           ("network_access", False)):
            problem = a.codex_spec_problem(dict(CODEX_ORCHESTRATOR, **{key: wrong}), "p")
            self.assertIn(f"{key} = {wrong!r}", problem)


class RuleStatusTest(unittest.TestCase):
    def test_loading_is_never_labelled_verified(self):
        got = a.rule_status([("/r/.codex/rules/nogging.rules", "ab" * 32)])
        self.assertEqual(got["state"], "present")
        self.assertEqual(got["loaded"], "unverified")
        self.assertEqual(got["files"], [{"path": "/r/.codex/rules/nogging.rules", "sha256": "ab" * 32}])

    def test_absent_and_unreadable_rules_are_reported(self):
        self.assertEqual(a.rule_status([])["state"], "absent")
        got = a.rule_status([("/r/a.rules", "cd" * 32), ("/r/b.rules", None)])
        self.assertEqual((got["state"], got["unreadable"]), ("unreadable", ["/r/b.rules"]))


if __name__ == "__main__":
    unittest.main(verbosity=0)
