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
        host = {"agent": "codex", "floor_lifted": False,
                "authority": {"host_access": True, "rules": {"loaded": "verified"}}}
        self.assertEqual(a.record_label(host), "HOST-ACCESS (command floor retained)")
        # A Codex record never claims FULL-ACCESS, whatever it carries.
        self.assertEqual(a.record_label(dict(host, floor_lifted=True)), "HOST-ACCESS (command floor retained)")
        # Host access whose rules were not verified never claims the floor retained.
        for rules in ({"loaded": "unverified"}, None, "verified"):
            odd = dict(host, authority={"host_access": True, "rules": rules})
            self.assertEqual(a.record_label(odd), "HOST-ACCESS (command floor unverified)")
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


FILES = [("/r/.codex/rules/nogging.rules", "ab" * 32), ("/h/.codex/rules/user.rules", "cd" * 32)]
PROBES = a.floor_probes(("rm -rf", "sudo", "mkfs.*"), ":(){ :|:& };:")


def checked(observed=None):
    observed = observed or {}
    return [(tokens, expected, observed.get(tokens[0], expected)) for tokens, expected in PROBES]


class RuleStatusTest(unittest.TestCase):
    def test_the_probes_cover_every_floor_spelling_and_one_allowed_command(self):
        self.assertEqual(PROBES, [
            (["rm", "-rf", a.PROBE_TARGET], "forbidden"), (["sudo", a.PROBE_TARGET], "forbidden"),
            (["mkfs.ext4", a.PROBE_TARGET], "forbidden"), ([":(){", ":|:&", "};:"], "forbidden"),
            (["git", "status"], "allowed")])

    def test_trusted_present_and_checked_rules_are_verified(self):
        got = a.rule_status(FILES, "trusted", checked(), "codex execpolicy check")
        self.assertEqual((got["state"], got["loaded"]), ("present", "verified"))
        self.assertEqual(got["verification"], {"method": "codex execpolicy check", "project_trust": "trusted",
                                               "checked": 5, "problems": []})
        self.assertEqual([f["path"] for f in got["files"]], [path for path, _ in FILES])

    def test_a_missing_fact_leaves_the_rules_unverified_with_its_reason(self):
        cases = (
            (a.rule_status(FILES, "untrusted", checked()), "project trust is untrusted"),
            (a.rule_status(FILES, None, checked()), "project trust is unknown"),
            (a.rule_status(FILES, "trusted", None), "not checked with Codex's matcher"),
            (a.rule_status([], "trusted", checked()), "no rule file is present"),
            (a.rule_status(FILES + [("/r/b.rules", None)], "trusted", checked()), "/r/b.rules is unreadable"),
            (a.rule_status(FILES, "trusted", checked({"sudo": "allowed"})),
             "'sudo nogg-floor-probe' is allowed, expected forbidden"),
            (a.rule_status(FILES, "trusted", checked({"git": "forbidden"})),
             "'git status' is forbidden, expected allowed"),
            (a.rule_status(FILES, "trusted", [(PROBES[0][0], "forbidden", None)]),
             "is unchecked, expected forbidden"),
        )
        for got, reason in cases:
            self.assertEqual(got["loaded"], "unverified", reason)
            self.assertTrue(any(reason in problem for problem in got["verification"]["problems"]),
                            (reason, got["verification"]["problems"]))

    def test_absent_and_unreadable_rules_are_reported(self):
        self.assertEqual(a.rule_status([])["state"], "absent")
        got = a.rule_status([("/r/a.rules", "cd" * 32), ("/r/b.rules", None)])
        self.assertEqual((got["state"], got["unreadable"]), ("unreadable", ["/r/b.rules"]))


if __name__ == "__main__":
    unittest.main(verbosity=0)
