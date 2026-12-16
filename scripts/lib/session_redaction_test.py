"""The one secret-redaction rule gives the same output through scripts/nogg's names,
the loop configuration and its own module (architecture-improvements-15 Decision 2)."""
import os
import sys
import unittest
from importlib.machinery import SourceFileLoader
from pathlib import Path
from unittest import mock

LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))
sys.dont_write_bytecode = True
import loop_config  # noqa: E402
import session_redaction  # noqa: E402

NOGG = SourceFileLoader("nogg_redaction_parity", str(LIB.parent / "nogg")).load_module()
R = session_redaction.MARKER
CASES = (
    "codex -c 'model_providers.x.auth_token=\"sk-DO-NOT-LEAK-abc\"' --cd .",
    "codex -c sandbox_workspace_write.network_access=false",
    "pass=hunter2 DB_PWD=hunter2 my.passphrase=hunter2",
    "bypass=1 compass=2 pass_file=3 passport=4",
    "a=--token=zz",
    "NOGG_SESSION_AUTHORITY=restricted",
    "codex -c 'x.auth_token=\"sk-abc\"' --cd . DB_PWD=a pass = b bypass=1 API_KEY='q r' "
    "ok=fine --password=zz tokenpass=1 PASSPHRASE=x GIT_AUTHOR_NAME=n",
    "token" * 300 + "=hunter2 tail",
    "TOKEN=abc the parity-secret-value here",
)


class ParityTests(unittest.TestCase):
    def test_one_definition_bound_everywhere(self):
        for name in ("SECRET_NAME_RE", "NON_SECRET_NAMES", "non_secret_name", "secret_assign_name",
                     "redact_assignments", "secret_values", "redact"):
            self.assertIs(getattr(NOGG, name), getattr(session_redaction, name), name)
        for name in ("SECRET_NAME_RE", "NON_SECRET_NAMES", "non_secret_name", "secret_assign_name",
                     "redact_assignments", "secret_values"):
            self.assertIs(getattr(loop_config, name), getattr(session_redaction, name), name)

    def test_every_entry_point_gives_the_same_output(self):
        with mock.patch.dict(os.environ, {"NOGG_PARITY_TOKEN": "parity-secret-value"}):
            for text in CASES:
                want = session_redaction.redact(text)
                self.assertEqual(NOGG.redact(text), want, text)
                self.assertNotIn("parity-secret-value", want)
                self.assertEqual(loop_config.redact_assignments(text, R),
                                 session_redaction.redact_assignments(text, R), text)
                self.assertEqual(NOGG.redact_assignments(text, R),
                                 session_redaction.redact_assignments(text, R), text)
            self.assertIn("parity-secret-value", loop_config.secret_values())
        self.assertTrue(loop_config.secret_assignment("DB_PWD=a"))
        self.assertFalse(loop_config.secret_assignment("bypass=1"))


if __name__ == "__main__":
    unittest.main()
