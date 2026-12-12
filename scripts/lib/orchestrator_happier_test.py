"""Small tests: the Happier adapter of the Codex orchestrator (dual-runtime-orchestrator
design Decision 5): the allowlisted child environment from a contaminated parent, the
launch's own first input, the verified authority mapping, Happier's answers, attribution
of the owned remote session, readiness and the stop verdict, every fact passed in."""
import hashlib
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
import orchestrator_happier as h

REPO = "/srv/work/repo"
HOST = "deliveryhost"
THREAD = "01a15ff9-2255-72a3-a667-8221ec23f05f"
OTHER_THREAD = "01a15ff7-1068-7302-ac69-be2937725c00"

CONTAMINATED = {
    "PATH": "/usr/bin", "HOME": "/home/op", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8", "TERM": "tmux-256color",
    "CODEX_HOME": "/home/op/.codex", "HAPPIER_HOME_DIR": "/home/op/.happier",
    "HAPPIER_SERVER_URL": "https://happier.example", "HAPPIER_ACTIVE_SERVER_ID": "local",
    "NOGG_SESSION_NAME": "nogg-orchestrator-repo", "NOGG_SESSION_ROLE": "orchestrator",
    # the parent's own context, none of which may reach the orchestrator
    "HAPPIER_DAEMON_PENDING_FIRST_INPUT": json.dumps({"text": "PARENT INSTRUCTIONS", "localId": "x"}),
    "HAPPIER_SESSION_ATTACH_FILE": "/tmp/attach.json", "HAPPIER_DAEMON_LIFECYCLE_SCOPE_ID": "scope",
    "HAPPIER_DAEMON_STARTUP_SOURCE": "service", "HAPPIER_SESSION_PROFILE_ID": "p1",
    "HAPPIER_SOMETHING_NEW": "1", "CODEX_THREAD_ID": OTHER_THREAD, "CLAUDECODE": "1",
    "CLAUDE_CODE_SESSION_ID": "c1", "INVOCATION_ID": "abc", "JOURNAL_STREAM": "8:1",
    "NOTIFY_SOCKET": "/run/n", "TMUX": "/tmp/tmux-1/default,1,0", "OPENAI_API_KEY": "secret-value",
    "NOGG_PID_RECEIPT": "/tmp/receipt",
}


class EnvironmentTest(unittest.TestCase):
    def test_a_contaminated_parent_keeps_only_the_allowlist(self):
        own = h.pending_first_input("persona text", "nonce-1")
        env, removed = h.child_environment(CONTAMINATED, own)
        self.assertEqual(env[h.PENDING_FIRST_INPUT], own)
        self.assertNotIn("PARENT INSTRUCTIONS", json.dumps(env))
        for kept in ("PATH", "HOME", "LANG", "LC_ALL", "TERM", "CODEX_HOME", "HAPPIER_HOME_DIR",
                     "HAPPIER_SERVER_URL", "HAPPIER_ACTIVE_SERVER_ID", "NOGG_SESSION_NAME"):
            self.assertEqual(env[kept], CONTAMINATED[kept], kept)
        self.assertEqual(env["HAPPIER_CODEX_BACKEND_MODE"], "appServer")
        for dropped in ("HAPPIER_SESSION_ATTACH_FILE", "HAPPIER_DAEMON_LIFECYCLE_SCOPE_ID",
                        "HAPPIER_SOMETHING_NEW", "CODEX_THREAD_ID", "CLAUDECODE", "INVOCATION_ID",
                        "TMUX", "OPENAI_API_KEY", "NOGG_PID_RECEIPT", "HAPPIER_SESSION_PROFILE_ID"):
            self.assertNotIn(dropped, env, dropped)
        self.assertEqual(removed["HAPPIER_DAEMON_PENDING_FIRST_INPUT"], "pending first input")
        self.assertEqual(removed["INVOCATION_ID"], "lifecycle or service context")
        self.assertEqual(removed["HAPPIER_DAEMON_STARTUP_SOURCE"], "lifecycle or service context")
        self.assertEqual(removed["CODEX_THREAD_ID"], "parent session or thread identifier")
        self.assertEqual(removed["CLAUDE_CODE_SESSION_ID"], "parent session or thread identifier")
        self.assertEqual(removed["HAPPIER_SESSION_ATTACH_FILE"], "parent session or thread identifier")
        self.assertEqual(removed["HAPPIER_SOMETHING_NEW"], "unknown Happier variable")
        self.assertNotIn("secret-value", json.dumps(removed))

    def test_without_an_own_input_no_first_input_is_passed(self):
        env, removed = h.child_environment(CONTAMINATED)
        self.assertNotIn(h.PENDING_FIRST_INPUT, env)
        self.assertIn(h.PENDING_FIRST_INPUT, removed)

    def test_the_first_input_carries_happiers_local_id(self):
        doc = json.loads(h.pending_first_input("hello", "n"))
        digest = hashlib.sha256(b"happier:pending-first-input:v1\0n").hexdigest()
        self.assertEqual(doc, {"text": "hello", "localId": f"spawn-first:{digest}"})
        with self.assertRaises(ValueError):
            h.pending_first_input("  ", "n")


class AuthorityTest(unittest.TestCase):
    def test_only_host_access_has_a_verified_mapping(self):
        argv = h.happier_argv(REPO, "danger-full-access", "never", "on", "gpt-6-luna", "medium")
        self.assertEqual(argv, ["happier", "codex", "--cd", REPO, "--happy-starting-mode", "remote",
                                "--permission-mode", "yolo", "--model", "gpt-6-luna",
                                "-c", 'model_reasoning_effort="medium"'])
        self.assertFalse({"--resume", "--existing-session", "--ignore-rules"} & set(argv))
        for authority in (("workspace-write", "on-request", "on"), ("danger-full-access", "never", "off"),
                          ("read-only", "never", "on")):
            with self.assertRaises(ValueError):
                h.permission_mode(*authority)


class AnswerTest(unittest.TestCase):
    def test_envelopes(self):
        ok = h.read_answer('{"v":1,"ok":true,"kind":"session_stop","data":{"stopped":true}}', "session_stop")
        self.assertTrue(ok.ok)
        self.assertEqual(ok.data, {"stopped": True})
        auth = h.read_answer('{"v":1,"ok":false,"kind":"session_list","error":{"code":"not_authenticated"}}',
                             "session_list")
        self.assertEqual(h.failure_class(auth), "auth")
        self.assertIn("happier auth login", h.failure_text(auth, "the session list"))
        self.assertIn("never", h.failure_text(auth, "x"))
        self.assertEqual(h.failure_class(h.read_answer(None, "session_list", timed_out=True)), "transport")
        self.assertEqual(h.failure_class(h.read_answer("garbage", "session_list")), "transport")
        wrong = h.read_answer('{"v":1,"ok":true,"kind":"session_send","data":{}}', "session_stop")
        self.assertFalse(wrong.ok)

    def test_the_verified_version_range(self):
        self.assertIsNone(h.version_problem("0.2.16"))
        self.assertIsNone(h.version_problem("happier 0.2.20"))
        self.assertIn("outside", h.version_problem("0.2.15"))
        self.assertIn("outside", h.version_problem("0.3.0"))
        self.assertIn("cannot be read", h.version_problem(""))


def remote(sid, pid, path=REPO, thread=THREAD, started="terminal", active=True, **extra):
    return h.remote_of({"id": sid, "active": active, "metadata": {
        "hostPid": pid, "path": path, "host": HOST, "codexSessionId": thread, "startedBy": started,
        "startedFromDaemon": started == "daemon"}, **extra})


class AttributionTest(unittest.TestCase):
    def test_the_owned_session_is_found_by_its_host_process_not_by_recency(self):
        operator = remote("operator-session", 999, thread=OTHER_THREAD)
        mine = remote("owned-session", 4242)
        found = h.attribute([operator, mine, remote("elsewhere", 4242, path="/other")], {4200, 4242}, REPO, HOST)
        self.assertEqual(found.status, "owned")
        self.assertEqual((found.remote.id, found.remote.thread), ("owned-session", THREAD))
        self.assertEqual([r.id for r in found.others], ["operator-session"])

    def test_nothing_registered_yet_is_pending(self):
        found = h.attribute([remote("operator-session", 999)], {4242}, REPO, HOST)
        self.assertEqual(found.status, "pending")
        self.assertIsNone(found.remote)

    def test_two_claimants_are_ambiguous(self):
        found = h.attribute([remote("a", 4242), remote("b", 4242)], {4242}, REPO, HOST)
        self.assertEqual(found.status, "ambiguous")

    def test_a_daemon_started_session_is_never_owned(self):
        found = h.attribute([remote("d", 4242, started="daemon")], {4242}, REPO, HOST)
        self.assertEqual(found.status, "pending")

    def test_a_daemon_started_runtime_of_the_recorded_conversation_is_unknown(self):
        daemon = remote("owned-session", 7777, started="daemon")
        operator = remote("operator-session", 999, thread=OTHER_THREAD)
        stopped = remote("old", 8888, active=False)
        found = h.unowned_runtimes([daemon, operator, stopped], set(), REPO, "owned-session", THREAD)
        self.assertEqual([r.id for r in found], ["owned-session"])
        self.assertIn("unknown ownership", h.unowned_refusal(found))
        self.assertEqual(h.unowned_runtimes([remote("owned-session", 4242)], {4242}, REPO,
                                            "owned-session", THREAD), [])

    def test_a_link_only_when_the_integration_supplies_one(self):
        self.assertIsNone(remote("a", 1).link)
        self.assertEqual(remote("a", 1, url="https://app.example/s/a").link, "https://app.example/s/a")

    def test_a_link_never_carries_a_query_fragment_or_user_info(self):
        self.assertEqual(remote("a", 1, url="https://op:pw@app.example:8443/s/a?attach=SECRET#key=SECRET").link,
                         "https://app.example:8443/s/a")
        for bad in ("http://app.example/s/a", "javascript:alert(1)", "https:///nohost", 7):
            self.assertIsNone(h.safe_link(bad), bad)

    def test_a_process_the_previous_launch_captured_is_unknown_ownership(self):
        lost = remote("lost-session", 5151, thread=None)
        operator = remote("operator-session", 999, thread=OTHER_THREAD)
        found = h.unowned_runtimes([lost, operator], set(), REPO, None, None, previous_pids={5151})
        self.assertEqual([r.id for r in found], ["lost-session"])
        self.assertEqual(h.unowned_runtimes([lost], set(), REPO, None, None), [])
        self.assertEqual(h.unowned_runtimes([lost], {5151}, REPO, None, None, previous_pids={5151}), [])


class SendArgvTest(unittest.TestCase):
    def test_options_come_before_the_terminator(self):
        argv = h.send_argv("owned-session", "  -x a leading dash  ", "nogg-1")
        self.assertEqual(argv, ["session", "send", "--json", "--local-id", "nogg-1", "--",
                                "owned-session", "-x a leading dash"])

    def test_a_message_that_is_a_happier_flag_is_refused(self):
        for message in ("--wait", " --json ", "--model", "--", ""):
            with self.assertRaises(ValueError):
                h.send_argv("owned-session", message, "nogg-1")
        with self.assertRaises(ValueError):
            h.send_argv("-owned", "hello", "nogg-1")


class ReadinessTest(unittest.TestCase):
    def test_the_three_facts_are_reported_apart(self):
        self.assertTrue(h.readiness("alive", "ready", "reachable")["ready"])
        unknown = h.readiness("alive", "ready", "unknown")
        self.assertFalse(unknown["ready"])
        self.assertEqual(unknown["process"], "alive")

    def test_remote_state_from_status(self):
        def status(active):
            return h.read_answer(json.dumps({"v": 1, "ok": True, "kind": "session_status",
                                             "data": {"session": {"id": "s", "active": active}}}),
                                 "session_status")
        self.assertEqual(h.remote_state(status(True)), "reachable")
        self.assertEqual(h.remote_state(status(False)), "inactive")
        self.assertEqual(h.remote_state(h.read_answer(None, "session_status", timed_out=True)), "unknown")


class StopVerdictTest(unittest.TestCase):
    GONE = [(4200, "100", None), (4242, "101", None)]

    def test_both_agree(self):
        self.assertTrue(h.stop_verdict(self.GONE, "stopped", "inactive").complete)

    def test_a_launch_that_never_registered_needs_only_the_processes(self):
        self.assertTrue(h.stop_verdict(self.GONE, "not-registered", "not-registered").complete)

    def test_an_unanswered_lookup_is_not_never_registered(self):
        verdict = h.stop_verdict(self.GONE, "lookup-failed", "lookup-failed")
        self.assertEqual(verdict.outcome, "unknown")
        self.assertIn("could not be asked", " ".join(verdict.reasons))
        alive = [(4200, "100", None), (4242, "101", "101")]
        self.assertEqual(h.stop_verdict(alive, "lookup-failed", "lookup-failed").outcome, "partial")

    def test_a_stale_active_flag_is_not_a_survivor(self):
        verdict = h.stop_verdict(self.GONE, "stopped", "reachable")
        self.assertEqual(verdict.outcome, "unknown")
        self.assertIn("stale flag, not a surviving agent", " ".join(verdict.reasons))

    def test_only_a_closed_pane_proves_nothing(self):
        verdict = h.stop_verdict([], "stopped", "inactive")
        self.assertEqual(verdict.outcome, "unknown")
        self.assertIn("closed pane proves nothing", " ".join(verdict.reasons))

    def test_a_timeout_is_unknown(self):
        verdict = h.stop_verdict(self.GONE, "timeout", "unknown")
        self.assertEqual(verdict.outcome, "unknown")

    def test_a_detached_surviving_process_is_partial(self):
        verdict = h.stop_verdict([(4200, "100", None), (4242, "101", "101")], "stopped", "reachable")
        self.assertEqual(verdict.outcome, "partial")
        self.assertIn("4242", " ".join(verdict.reasons))

    def test_a_reused_pid_is_gone(self):
        self.assertTrue(h.stop_verdict([(4242, "101", "999")], "stopped", "inactive").complete)

    def test_an_identity_without_start_time_is_unverified(self):
        self.assertEqual(h.stop_verdict([(4242, None, None)], "stopped", "inactive").outcome, "unknown")


if __name__ == "__main__":
    unittest.main(verbosity=1)
