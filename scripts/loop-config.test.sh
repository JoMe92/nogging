#!/usr/bin/env bash
# Loop prompts never carry a secret or an address (TASK-SCL-002, feature frozen).
# Drives scripts/lib/loop_config.py offline: no network, no systemd, no bd.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NOGG_BIN="$ROOT/scripts/nogg" PYTHONPATH="$ROOT/scripts/lib${PYTHONPATH:+:$PYTHONPATH}" python3 - <<'PY'
import os
import tempfile
import unittest
from pathlib import Path

from loop_config import check_prompt, prompt_path, validate_hosts

class PromptTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        (self.tmp / "loops").mkdir()
        self.defs = self.tmp / "loops.json"
        self.defs.write_text("{}", encoding="utf-8")

    def prompt(self, text, name="night"):
        path = prompt_path(self.defs, name)
        path.write_text(text, encoding="utf-8")
        return path

    def test_email_is_rejected_with_file_and_line(self):
        with self.assertRaisesRegex(ValueError, "night.md.*line 3.*email"):
            check_prompt(self.prompt("one\ntwo\nreach me at ops@example.com\n"))

    def test_set_secret_value_is_rejected_without_echoing_it(self):
        secret = "sup3rs3cretvalue"
        os.environ["NOGG_TEST_LOOP_SECRET"] = secret
        try:
            with self.assertRaises(ValueError) as caught:
                check_prompt(self.prompt(f"use {secret} today"))
            self.assertNotIn(secret, str(caught.exception))
            self.assertIn("secret", str(caught.exception))
        finally:
            del os.environ["NOGG_TEST_LOOP_SECRET"]

    def test_secret_assignment_is_rejected_without_echoing_it(self):
        value = "hunter2-password"
        with self.assertRaises(ValueError) as caught:
            check_prompt(self.prompt(f'run with -c api_key="{value}"'))
        self.assertNotIn(value, str(caught.exception))
        self.assertIn("line 1", str(caught.exception))

    def test_session_authority_word_is_no_secret(self):
        # Regression (SPEC-klaz): inside a Pi session NOGG_SESSION_AUTHORITY is
        # `restricted`; a prompt that says the word, or names the variable, is fine.
        os.environ["NOGG_SESSION_AUTHORITY"] = "restricted"
        os.environ["NOGG_TEST_LOOP_AUTH_TOKEN"] = "zzz-loop-auth-value"
        try:
            check_prompt(self.prompt("stay a restricted session\n"
                                     "NOGG_SESSION_AUTHORITY=restricted is set\n"))
            with self.assertRaisesRegex(ValueError, "line 1.*environment variable"):
                check_prompt(self.prompt("use zzz-loop-auth-value"))
            with self.assertRaisesRegex(ValueError, "line 1.*secret assignment"):
                check_prompt(self.prompt("NOGG_SESSION_AUTHORITY=restricted auth_token=hunter2"))
        finally:
            del os.environ["NOGG_SESSION_AUTHORITY"]
            del os.environ["NOGG_TEST_LOOP_AUTH_TOKEN"]

    def test_exemptions_match_the_session_redactor(self):
        # The module ships standalone, so it mirrors scripts/nogg's list.
        from importlib.machinery import SourceFileLoader
        import loop_config
        nogg = SourceFileLoader("nogg_under_test", os.environ["NOGG_BIN"]).load_module()
        self.assertEqual(loop_config.NON_SECRET_NAMES, nogg.NON_SECRET_NAMES)

    def test_token_shapes_are_rejected_without_echoing_them(self):
        tokens = [
            "ghp_" + "A" * 36,
            "github_pat_" + "b" * 30,
            "sk-ant-api03-" + "c" * 30,
            "sk-" + "d" * 25,
            "AKIA" + "E" * 16,
            "xoxb-" + "f" * 20,
        ]
        for token in tokens:
            with self.assertRaises(ValueError) as caught:
                check_prompt(self.prompt(f"token {token}"))
            message = str(caught.exception)
            self.assertNotIn(token, message)
            self.assertRegex(message.lower(), r"token|key")
        with self.assertRaisesRegex(ValueError, "private.key"):
            check_prompt(self.prompt("-----BEGIN " + "RSA PRIVATE" + " KEY-----"))

class HostCandidateTests(unittest.TestCase):
    def test_a_candidate_is_checked_without_a_file_and_names_the_loop(self):
        candidate = {"loops": {"a": {"host": "alpha"}, "b": {}, "c": {"enabled": False}}}
        validate_hosts(candidate, False)
        with self.assertRaisesRegex(ValueError, "b.*host"):
            validate_hosts(candidate, True)
        del candidate["loops"]["b"]
        validate_hosts(candidate, True)

if __name__ == "__main__":
    unittest.main()
PY
