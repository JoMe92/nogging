import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import console_intervention as ci  # noqa: E402


def record(**changes):
    value = {"name": "sf-lead-test", "role": "lead", "agent": "codex", "control": "queue",
             "bead_id": "SPEC-abc", "labels": ["openspec:task:TASK-NCW-025"],
             "started_at": "2026-12-13T10:00:00Z", "session_pid_start": "42", "owner": "known"}
    value.update(changes)
    return value


def fields(**changes):
    value = {"session": "sf-lead-test", "instance": ci.instance_of(record()), "bead": "SPEC-abc",
             "task": "TASK-NCW-025", "confirmed": True}
    value.update(changes)
    return value


class PreviewTests(unittest.TestCase):
    def test_only_a_live_owned_lead_with_one_task_and_known_tree_is_eligible(self):
        tree = {"known": True, "paths": ["src/worker.js"], "fingerprint": "a" * 64}
        view = ci.preview(record(), live=True, owner_known=True, dirty=tree)
        self.assertTrue(view["active"])
        self.assertEqual(view["task"], "TASK-NCW-025")
        self.assertEqual(view["worktree"], {"state": "dirty", "paths": ["src/worker.js"], "fingerprint": "a" * 64})

    def test_unknown_owner_role_task_transport_or_tree_refuses(self):
        cases = [
            (record(), False, True, {"known": True, "paths": [], "fingerprint": "a" * 64}, "ended"),
            (record(role="planner"), True, True, {"known": True, "paths": [], "fingerprint": "a" * 64}, "not_lead"),
            (record(labels=[]), True, True, {"known": True, "paths": [], "fingerprint": "a" * 64}, "unknown_task"),
            (record(), True, False, {"known": True, "paths": [], "fingerprint": "a" * 64}, "unknown_ownership"),
            (record(agent="antigravity"), True, True, {"known": True, "paths": [], "fingerprint": "a" * 64}, "unsupported_transport"),
            (record(), True, True, None, "worktree_unknown"),
        ]
        for rec, live, owned, tree, reason in cases:
            with self.subTest(reason=reason):
                self.assertEqual(ci.preview(rec, live=live, owner_known=owned, dirty=tree)["reason"], reason)

    def test_owner_present_but_not_the_console_operator_is_not_eligible(self):
        tree = {"known": True, "paths": [], "fingerprint": "a" * 64}
        self.assertTrue(ci.owner_matches("operator", "operator"))
        self.assertFalse(ci.owner_matches("another-operator", "operator"))
        view = ci.preview(record(owner="another-operator"), live=True,
                          owner_known=ci.owner_matches("another-operator", "operator"), dirty=tree)
        self.assertFalse(view["active"])
        self.assertEqual(view["reason"], "unknown_ownership")

    def test_dirty_preview_never_includes_absolute_paths_or_unbounded_names(self):
        view = ci.preview(record(), live=True, owner_known=True,
                          dirty={"known": True, "paths": ["/home/user/private", "src/" + "x" * 500],
                                 "fingerprint": "b" * 64})
        self.assertEqual(view["worktree"]["paths"], ["src/" + "x" * (ci.PATH_CHARS - 4)])


class ConfirmationTests(unittest.TestCase):
    def test_steering_is_bounded_and_requires_confirmation(self):
        canonical, message = ci.check_fields(fields(text="  finish the current test  "), action="steer")
        self.assertEqual(message, "finish the current test")
        self.assertEqual(canonical["text"], message)
        for bad in (fields(text="  "), fields(text="x" * (ci.TEXT_BYTES + 1)),
                    fields(text="ok\nthen do something else"), fields(text="ok\u200b"),
                    fields(text="ok", confirmed=False)):
            with self.subTest(text=repr(bad.get("text"))):
                with self.assertRaises(ci.Refused):
                    ci.check_fields(bad, action="steer")

    def test_stop_requires_exact_confirmed_worktree_fingerprint(self):
        target = fields(worktree="c" * 64)
        canonical, text = ci.check_fields(target, action="stop")
        self.assertEqual(canonical["worktree"], "c" * 64)
        self.assertIsNone(text)
        with self.assertRaisesRegex(ci.Refused, "confirm"):
            ci.check_fields({**target, "confirmed": False}, action="stop")
        with self.assertRaises(ci.Refused):
            ci.check_fields({**target, "worktree": "unknown"}, action="stop")

    def test_confirmed_action_still_refuses_stale_launch_task_or_worktree(self):
        view = ci.preview(record(), live=True, owner_known=True,
                          dirty={"known": True, "paths": [], "fingerprint": "d" * 64})
        target = fields(action="stop", worktree="d" * 64)
        ci.check_target(view, target, action="stop", current_fingerprint="d" * 64)
        for changed in ({**target, "session": "sf-lead-other"}, {**target, "task": "TASK-NCW-024"},
                        {**target, "instance": "0" * 16}):
            with self.subTest(changed=changed):
                with self.assertRaises(ci.Refused):
                    ci.check_target(view, changed, action="stop", current_fingerprint="d" * 64)
        with self.assertRaisesRegex(ci.Refused, "worktree changed"):
            ci.check_target(view, target, action="stop", current_fingerprint="e" * 64)
        new_launch = ci.preview(record(started_at="2026-12-13T10:01:00Z"), live=True, owner_known=True,
                                dirty={"known": True, "paths": [], "fingerprint": "d" * 64})
        with self.assertRaisesRegex(ci.Refused, "worker or task changed"):
            ci.check_target(new_launch, target, action="stop", current_fingerprint="d" * 64)

    def test_receipt_key_is_bound_to_launch_action_and_content(self):
        first = ci.receipt_key("sf-lead-test", "a" * 16, "steer", ci.digest("steer", {"text": "one"}))
        self.assertEqual(len(first), 32)
        self.assertNotEqual(first, ci.receipt_key("sf-lead-test", "b" * 16, "steer", ci.digest("steer", {"text": "one"})))
        self.assertNotEqual(first, ci.receipt_key("sf-lead-test", "a" * 16, "steer", ci.digest("steer", {"text": "two"})))

    def test_interrupted_response_is_unknown_and_never_eligible_for_replay(self):
        value = ci.digest("steer", {"text": "finish the current test"})
        self.assertEqual(ci.prior_decision(None, "steer", value), "send")
        self.assertEqual(ci.prior_decision({"action": "steer", "digest": value, "state": "pending"}, "steer", value), "unknown")
        self.assertEqual(ci.prior_decision({"action": "steer", "digest": value, "state": "started"}, "steer", value), "started")
        with self.assertRaisesRegex(ci.Refused, "conflicting receipt"):
            ci.prior_decision({"action": "steer", "digest": "0" * 64, "state": "pending"}, "steer", value)

    def test_pre_effect_stop_refusal_drops_receipt_but_ambiguous_stop_stays_unknown(self):
        self.assertIsNone(ci.stop_failure_receipt(refused_before_effect=True))
        self.assertEqual(ci.stop_failure_receipt(refused_before_effect=False), "unknown")


if __name__ == "__main__":
    unittest.main()
