"""The launch profiles keep agents out of the Console state (TASK-TKT-003, launch-profiles spec).

Small: reads the tracked Claude profiles only. The Pi and Antigravity guards are covered by
scripts/pi-guard.test.sh and scripts/agy-guard.test.sh through their own harnesses.
"""
import fnmatch
import json
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
PROFILES = Path(__file__).resolve().parents[2] / ".nogging/launch-profiles"
CONSOLE_STATE = ".nogging/state/console"


def deny_rules(name):
    return json.loads((PROFILES / f"{name}.json").read_text())["permissions"].get("deny", [])


def covers(rule_pattern, path):
    """A gitignore-style approximation good enough for the patterns the profiles use:
    `**/` matches any leading directories, a leading `//` anchors at the filesystem root."""
    pattern = rule_pattern[1:] if rule_pattern.startswith("//") else rule_pattern
    return fnmatch.fnmatchcase(path, pattern.replace("**/", "*/").replace("/**", "/*")) \
        or fnmatch.fnmatchcase("/" + path.lstrip("/"), pattern.replace("**/", "*/").replace("/**", "/*"))


class ProfilesTest(unittest.TestCase):
    def test_claude_profiles_deny_the_console_state(self):
        paths = ("/home/someone/src/repo/.nogging/state/console/secret",
                 "/srv/other-checkout/.nogging/state/console/grants/0123.json",
                 ".nogging/state/console/login-codes/x")
        for name in ("restricted", "trusted"):
            rules = deny_rules(name)
            for tool in ("Read", "Edit", "Write"):
                patterns = [r[len(tool) + 1:-1] for r in rules if r.startswith(f"{tool}(") and r.endswith(")")]
                for path in paths:
                    self.assertTrue(any(covers(p, path) for p in patterns), f"{name}: {tool} of {path}")
                self.assertIn(f"{tool}(//**/{CONSOLE_STATE}/**)", rules, f"{name}: absolute {tool} rule")

    def test_a_console_state_deny_does_not_cover_other_paths(self):
        for name in ("restricted", "trusted"):
            patterns = [r.split("(", 1)[1][:-1] for r in deny_rules(name) if CONSOLE_STATE in r]
            for path in ("/srv/repo/.nogging/state/sessions/x.json", "/srv/repo/docs/console.md",
                         "/srv/repo/console/server/secret.js"):
                self.assertFalse(any(covers(p, path) for p in patterns), f"{name}: {path}")

    def test_the_orchestrator_profile_is_unchanged(self):
        text = (PROFILES / "orchestrator.json").read_text()
        self.assertNotIn("state/console", text)


class QuestionDialogTest(unittest.TestCase):
    """TASK-CX3-002: the Orchestrator asks in the chat, never in a terminal-only dialog."""

    def test_the_orchestrator_profile_denies_the_question_dialog(self):
        self.assertIn("AskUserQuestion", deny_rules("orchestrator"))

    def test_lead_and_planner_profiles_keep_the_question_tool(self):
        for name in ("restricted", "trusted"):
            self.assertNotIn("AskUserQuestion", deny_rules(name), name)

    def test_the_orchestrator_prompt_states_the_rule(self):
        text = (PROFILES.parent / "launch-prompts/orchestrator.md").read_text()
        self.assertIn("## Ask the Product Owner in the chat", text)
        self.assertIn("Ask every question to the Product Owner as plain chat text", text)
        self.assertIn("number them", text)
        self.assertIn("Never open a question dialog", text)


if __name__ == "__main__":
    unittest.main()
