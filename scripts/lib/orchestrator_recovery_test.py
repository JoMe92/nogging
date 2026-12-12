"""Small tests: how the orchestrator supervisor recovers (dual-runtime-orchestrator design
Decision 4): the resume decision, adoption matching and the legacy reading, every fact
passed in as fixture checkpoints and records."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
import orchestrator_recovery as r
import orchestrator_selection as s

REPO = "/srv/work/repo"
NAME = "nogg-orchestrator-repo"
STATE = f"{REPO}/.nogging/state/orchestrator.json"
CLAUDE, CODEX_NATIVE, CODEX_HAPPIER = (s.Selection("claude", "native"), s.Selection("codex", "native"),
                                       s.Selection("codex", "happier"))
ID_A = "00000000-0000-4000-8000-00000000000a"
ID_B = "00000000-0000-4000-8000-00000000000b"
AT = "2026-12-12T12:00:00Z"


def checkpoint(selection, conversation=ID_A, established=True, **extra):
    cp = r.make_checkpoint(selection, conversation, established, NAME, REPO, AT)
    cp.update(extra)
    return cp


def present(_id):
    return r.Conversation("present")


class ResumeDecisionTest(unittest.TestCase):
    def decide(self, selection, cp, verify=present):
        calls = []
        def recorded(conversation):
            calls.append(conversation)
            return verify(conversation)
        return r.resume_decision(selection, cp, recorded, STATE), calls

    def test_no_checkpoint_is_a_first_cold_start(self):
        for selection in (CLAUDE, CODEX_NATIVE, CODEX_HAPPIER):
            decision, calls = self.decide(selection, None)
            self.assertEqual(decision.action, "cold")
            self.assertEqual(calls, [])

    def test_an_established_native_conversation_resumes_by_its_recorded_id(self):
        for selection in (CLAUDE, CODEX_NATIVE):
            decision, calls = self.decide(selection, checkpoint(selection))
            self.assertEqual((decision.action, decision.conversation_id), ("resume", ID_A))
            self.assertEqual(calls, [ID_A])

    def test_a_launch_that_never_established_a_conversation_retries_its_cold_start(self):
        for selection in (CLAUDE, CODEX_NATIVE, CODEX_HAPPIER):
            for conversation in (ID_A, None):
                decision, calls = self.decide(selection, checkpoint(selection, conversation, False))
                self.assertEqual(decision.action, "cold", (selection, conversation))
                self.assertIn("never established", decision.reason)
                self.assertEqual(calls, [])

    def test_a_missing_or_foreign_conversation_refuses_and_keeps_the_checkpoint(self):
        for status in ("missing", "foreign", "corrupt"):
            decision, _ = self.decide(CLAUDE, checkpoint(CLAUDE),
                                      lambda _id, status=status: r.Conversation(status, "evidence"))
            self.assertEqual(decision.action, "refuse")
            self.assertIn(f"{ID_A} is {status} (evidence)", decision.reason)
            self.assertIn("checkpoint is kept", decision.reason)
            self.assertIn("never resumes the newest conversation", decision.reason)
            self.assertIn('checkpoints."claude/native"', decision.reason)

    def test_a_corrupt_checkpoint_refuses(self):
        for cp in ("text", {"agent": "claude", "control": "native"},
                   checkpoint(CLAUDE, conversation="latest"),
                   dict(checkpoint(CLAUDE), conversation_id=None)):
            decision, calls = self.decide(CLAUDE, cp)
            self.assertEqual(decision.action, "refuse", cp)
            self.assertIn("is corrupt", decision.reason)
            self.assertEqual(calls, [])

    def test_a_foreign_checkpoint_refuses_and_never_lends_another_providers_id(self):
        decision, calls = self.decide(CLAUDE, checkpoint(CODEX_NATIVE))
        self.assertEqual(decision.action, "refuse")
        self.assertIn("is foreign: it names codex/native", decision.reason)
        self.assertEqual(calls, [])

    def test_a_selection_without_verified_exact_resume_refuses_an_established_conversation(self):
        decision, calls = self.decide(CODEX_HAPPIER, checkpoint(CODEX_HAPPIER))
        self.assertEqual(decision.action, "refuse")
        self.assertIn("exact resume is not verified for codex/happier", decision.reason)
        self.assertIn("checkpoint is kept and nothing was started", decision.reason)
        self.assertEqual(calls, [], "an unverified resume is refused before the conversation is read")
        self.assertFalse(r.exact_resume_verified(CODEX_HAPPIER))
        self.assertTrue(r.exact_resume_verified(CLAUDE) and r.exact_resume_verified(CODEX_NATIVE))


class CheckpointTest(unittest.TestCase):
    def test_with_checkpoint_keeps_the_selection_and_the_other_checkpoints(self):
        state = s.with_selection(None, CLAUDE, AT, "operator")
        state = r.with_checkpoint(state, CODEX_NATIVE, checkpoint(CODEX_NATIVE, ID_B))
        state = r.with_checkpoint(state, CLAUDE, checkpoint(CLAUDE))
        self.assertIsNone(s.validate_state(state))
        self.assertEqual(s.saved_selection(state), CLAUDE)
        self.assertEqual(r.checkpoint_of(state, CODEX_NATIVE)["conversation_id"], ID_B)
        self.assertEqual(r.checkpoint_of(state, CLAUDE)["conversation_id"], ID_A)
        self.assertIsNone(r.checkpoint_of(state, CODEX_HAPPIER))

    def test_a_checkpoint_without_state_leaves_no_selection(self):
        state = r.with_checkpoint(None, CLAUDE, checkpoint(CLAUDE))
        self.assertIsNone(s.validate_state(state))
        self.assertIsNone(s.saved_selection(state))

    def test_established_at_survives_an_update_of_the_same_conversation(self):
        first = r.make_checkpoint(CLAUDE, ID_A, True, NAME, REPO, AT)
        later = r.make_checkpoint(CLAUDE, ID_A, True, NAME, REPO, "2026-12-13T00:00:00Z", first)
        self.assertEqual(later["established_at"], AT)
        other = r.make_checkpoint(CLAUDE, ID_B, False, NAME, REPO, "2026-12-13T00:00:00Z", first)
        self.assertIsNone(other["established_at"])
        self.assertFalse(r.make_checkpoint(CODEX_NATIVE, None, True, NAME, REPO, AT)["established"])


def record(**extra):
    base = {"name": NAME, "role": "orchestrator", "working_dir": REPO, "agent": "claude",
            "control": "native", "claude_session_id": ID_A, "session_pid": 4242,
            "session_pid_start": "1234"}
    base.update(extra)
    return {k: v for k, v in base.items() if v is not None}


OBSERVED = r.Observed(NAME, REPO, "1234")


class AdoptionTest(unittest.TestCase):
    def adopt(self, rec, selection=CLAUDE, cp=None, observed=OBSERVED, claude_verified=False):
        return r.adoption(rec, selection, cp if cp is not None else checkpoint(selection), observed,
                          claude_verified)

    def test_a_matching_record_is_adopted(self):
        self.assertTrue(self.adopt(record()).ok)
        codex = record(agent="codex", claude_session_id=None, codex_thread_id=ID_A)
        self.assertTrue(self.adopt(codex, CODEX_NATIVE).ok)

    def test_no_record_or_another_role_is_unknown_ownership(self):
        for rec in (None, record(role="lead")):
            verdict = self.adopt(rec)
            self.assertFalse(verdict.ok)
            self.assertTrue(verdict.unknown)
            self.assertIn("unknown ownership", r.adoption_refusal(NAME, verdict))
            self.assertIn("neither adopted nor terminated", r.adoption_refusal(NAME, verdict))

    def test_each_mismatch_refuses(self):
        cases = {
            "another main checkout": (record(working_dir="/srv/other"), CLAUDE, None, OBSERVED),
            "another name": (record(name="nogg-orchestrator-other"), CLAUDE, None, OBSERVED),
            "another agent": (record(), CODEX_NATIVE, None, OBSERVED),
            "another control": (record(agent="codex", control="happier", claude_session_id=None),
                                CODEX_NATIVE, None, OBSERVED),
            "another conversation ID": (record(claude_session_id=ID_B), CLAUDE, None, OBSERVED),
            "another remote ID": (record(agent="codex", control="happier", claude_session_id=None,
                                         happier_session_id="remote-b"), CODEX_HAPPIER,
                                  checkpoint(CODEX_HAPPIER, remote_session_id="remote-a"), OBSERVED),
            "a reused process ID": (record(), CLAUDE, None, r.Observed(NAME, REPO, "9999")),
            "a gone process": (record(), CLAUDE, None, r.Observed(NAME, REPO, None)),
            "no Claude session ID": (record(claude_session_id=None), CLAUDE, None, OBSERVED),
        }
        for label, (rec, selection, cp, observed) in cases.items():
            verdict = self.adopt(rec, selection, cp, observed)
            self.assertFalse(verdict.ok, label)
            self.assertTrue(verdict.reasons, label)

    def test_a_record_without_process_identity_matches_on_the_rest(self):
        self.assertTrue(self.adopt(record(session_pid=None, session_pid_start=None)).ok)

    def test_a_checkpoint_without_a_conversation_does_not_block_adoption(self):
        self.assertTrue(self.adopt(record(), cp=checkpoint(CLAUDE, None, False)).ok)


class LegacyTest(unittest.TestCase):
    def test_a_legacy_record_is_claude_native_only_on_verified_claude_identity(self):
        legacy = record(agent=None, control=None)
        self.assertNotIn("agent", legacy)
        self.assertIsNone(r.record_selection(legacy, False))
        self.assertEqual(r.record_selection(legacy, True), CLAUDE)
        verdict = r.adoption(legacy, CLAUDE, None, OBSERVED, False)
        self.assertFalse(verdict.ok)
        self.assertTrue(verdict.unknown)
        self.assertTrue(r.adoption(legacy, CLAUDE, None, OBSERVED, True).ok)

    def test_claude_identity_is_verified_by_transcript_or_its_own_launch_argv(self):
        legacy = record(agent=None, control=None)
        self.assertTrue(r.claude_identity_verified(legacy, True))
        self.assertFalse(r.claude_identity_verified(legacy, False))
        self.assertTrue(r.claude_identity_verified(
            dict(legacy, command=["session-launch", "--session-id", ID_A]), False))
        self.assertFalse(r.claude_identity_verified(
            dict(legacy, command=["session-launch", "--session-id", ID_B]), False))
        self.assertFalse(r.claude_identity_verified(dict(legacy, claude_session_id="latest"), True))

    def test_a_record_without_control_is_native(self):
        self.assertEqual(r.record_selection(record(agent="codex", control=None), False), CODEX_NATIVE)
        self.assertIsNone(r.record_selection(record(agent="claude", control="happier"), True))


if __name__ == "__main__":
    unittest.main(verbosity=1)
