"""Small contract tests for the isolated Codex planning client (TASK-NCW-013)."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import planner_codex as pc
import planner_pi as pp


CHAT = "a" * 32
THREAD = "01234567-89ab-cdef-0123-456789abcdef"
REQUEST = pp.TurnRequest(CHAT, "req-00000001", "hello", "openai", "gpt-6-luna", "high")


def host(**overrides):
    fields = dict(enabled=True, codex="/bin/codex", version=(0, 177, 0),
                  rows=[{"provider": "openai", "model": "gpt-6-luna", "effort": "high"}],
                  auth=lambda: {"logged_in": True, "account": "chatgpt"}, auth_file="/tmp/auth.json",
                  caller_class="unknown", claim=lambda _: {}, root="/repo", state_dir="/state/planner-codex",
                  work_base="/cache/planner-codex", env={"PATH": "/bin", "OPENAI_API_KEY": "must-not-pass"},
                  spawn=lambda *_: None, ensure_private_dir=lambda _: None)
    fields.update(overrides)
    return pc.Host(**fields)


def invoke_turn(host_value, grant_doc, payload):
    """Run the grant boundary with one JSON input line and return the final event."""
    read_fd, write_fd = os.pipe()
    os.write(write_fd, (json.dumps(payload) + "\n").encode())
    os.close(write_fd)
    events = []
    try:
        result = pc.turn(host_value(claim=lambda _: grant_doc), "grant", read_fd, events.append)
    finally:
        os.close(read_fd)
    return result, events[-1]


def grant_doc(**overrides):
    params = {"chat": CHAT, "request": "req-00000001", "provider": "openai", "model": "gpt-6-luna",
              "thinking": "high", "message_sha256": pp.message_digest("hello"), "runtime": "codex"}
    params.update(overrides)
    return {"params": params}


class CodexPlanningTests(unittest.TestCase):
    def test_capabilities_require_enabled_chatgpt_account_and_supported_cli(self):
        caps = pc.capabilities(host())
        self.assertTrue(caps["available"])
        self.assertEqual(caps["tools"], [])
        self.assertFalse(next(mode for mode in caps["modes"] if mode["mode"] == "files_shell_web")["available"])
        self.assertIn("signed in", pc.unavailable_reason(host(auth=lambda: {"logged_in": False})) or "")
        self.assertIn("ChatGPT account", pc.unavailable_reason(host(auth=lambda: {"logged_in": True, "account": "api_key"})) or "")
        self.assertIn("too old", pc.unavailable_reason(host(version=(0, 1, 0))) or "")
        self.assertIn("cannot be isolated", pc.unavailable_reason(host(auth_file=None)) or "")

    def test_bad_grant_is_rejected_before_codex_availability_is_checked(self):
        unavailable = lambda **changes: host(codex=None, version=None, auth_file=None,
                                              auth=lambda: {"logged_in": False}, **changes)
        result, event = invoke_turn(unavailable, grant_doc(message_sha256="0" * 64), {"message": "hello"})
        self.assertEqual(result["code"], "bad_grant")
        self.assertEqual(event["code"], "bad_grant")
        self.assertNotIn("Codex CLI is not installed", event["message"])

    def test_valid_grant_still_reports_codex_unavailable_without_starting_a_child(self):
        started = []
        no_codex = lambda **changes: host(codex=None, version=None, auth_file=None,
                                           auth=lambda: {"logged_in": False}, spawn=lambda *args: started.append(args), **changes)
        result, event = invoke_turn(no_codex, grant_doc(), {"message": "hello"})
        self.assertEqual(result["code"], "unavailable")
        self.assertEqual(event["code"], "unavailable")
        self.assertIn("Codex CLI is not installed", event["message"])
        self.assertEqual(started, [])

    def test_valid_grant_still_reports_disabled_chat_after_input_validation(self):
        disabled = lambda **changes: host(enabled=False, **changes)
        result, event = invoke_turn(disabled, grant_doc(), {"message": "hello"})
        self.assertEqual(result["code"], "unavailable")
        self.assertEqual(event["code"], "unavailable")
        self.assertIn("planning chat is off", event["message"])

    def test_malformed_turn_input_is_rejected_before_codex_availability(self):
        unavailable = lambda **changes: host(codex=None, version=None, auth_file=None,
                                              auth=lambda: {"logged_in": False}, **changes)
        cases = [
            ({}, "bad_request"),
            ({"message": None}, "bad_request"),
            ({"message": "hello", "extra": True}, "bad_request"),
        ]
        for payload, expected in cases:
            with self.subTest(payload=payload):
                result, event = invoke_turn(unavailable, grant_doc(), payload)
                self.assertEqual(result["code"], expected)
                self.assertEqual(event["code"], expected)
                self.assertNotIn("Codex CLI is not installed", event["message"])

    def test_invalid_grant_shape_is_rejected_before_codex_availability(self):
        unavailable = lambda **changes: host(codex=None, version=None, auth_file=None,
                                              auth=lambda: {"logged_in": False}, **changes)
        cases = [
            ({"runtime": "claude"}, "bad_grant"),
            ({"chat": "not-a-chat-id"}, "bad_request"),
            ({"request": "!"}, "bad_request"),
            ({"thinking": "extreme"}, "bad_request"),
            ({"provider": "anthropic", "model": "claude-opus-5-5"}, "model_unavailable"),
        ]
        for changes, expected in cases:
            with self.subTest(changes=changes):
                result, event = invoke_turn(unavailable, grant_doc(**changes), {"message": "hello"})
                self.assertEqual(result["code"], expected)
                self.assertEqual(event["code"], expected)
                self.assertNotIn("Codex CLI is not installed", event["message"])

    def test_non_console_caller_is_rejected_without_reading_codex_availability(self):
        lookups = []
        denied = lambda **changes: host(caller_class="agent", codex=None, version=None,
                                        auth=lambda: lookups.append(True) or {"logged_in": False}, **changes)
        result, event = invoke_turn(denied, grant_doc(), {"message": "hello"})
        self.assertEqual(result["code"], "not_allowed")
        self.assertEqual(event["code"], "not_allowed")
        self.assertEqual(lookups, [])

    def test_argv_pins_model_is_read_only_disables_tools_and_never_contains_prompt(self):
        argv = pc.codex_argv("/bin/codex", REQUEST, cwd="/private/chat", resume=THREAD)
        self.assertEqual(argv[:4], ["/bin/codex", "--ask-for-approval", "never", "exec"])
        self.assertIn("read-only", argv)
        self.assertIn("--ignore-user-config", argv)
        self.assertIn("--ignore-rules", argv)
        self.assertIn("--json", argv)
        self.assertIn('model_provider="openai"', argv)
        self.assertIn('approval_policy="never"', argv)
        self.assertIn('sandbox_mode="read-only"', argv)
        self.assertIn("mcp_servers={}", argv)
        self.assertIn("gpt-6-luna", argv)
        self.assertIn(THREAD, argv)
        self.assertIn("/private/chat", argv)
        for feature in pc.DISABLED_FEATURES:
            self.assertIn(feature, argv)
        self.assertNotIn("hello", argv)
        self.assertNotIn("--last", argv)

    def test_child_environment_contains_no_provider_key_and_uses_chat_home(self):
        env = pc.codex_env({"PATH": "/bin", "HOME": "/home/owner", "OPENAI_API_KEY": "secret", "CODEX_HOME": "/home/owner/.codex"}, "/private/chat/home")
        self.assertEqual(env["CODEX_HOME"], "/private/chat/home")
        self.assertEqual(env["HOME"], "/private/chat/home")
        self.assertNotIn("OPENAI_API_KEY", env)

    def test_thread_started_must_match_record_and_tools_are_refused(self):
        translator = pc.Translator(REQUEST, session=THREAD)
        self.assertEqual(translator.handle({"type": "thread.started", "thread_id": THREAD})[0]["event"], "started")
        self.assertEqual(translator.handle({"type": "item.completed", "item": {"type": "agent_message", "phase": "analysis", "text": "private reasoning"}}), [])
        self.assertEqual(translator.handle({"type": "item.completed", "item": {"type": "reasoning", "text": "private reasoning"}}), [])
        with self.assertRaisesRegex(pp.Refused, "another conversation"):
            pc.Translator(REQUEST, session=THREAD).handle({"type": "thread.started", "thread_id": "11111111-1111-1111-1111-111111111111"})
        with self.assertRaisesRegex(pp.Refused, "tool"):
            translator.handle({"type": "item.started", "item": {"type": "command_execution"}})

    def test_missing_resume_never_turns_into_a_fresh_thread(self):
        translator = pc.Translator(REQUEST, resume=True, session=THREAD)
        with self.assertRaises(pp.Refused) as refused:
            translator.handle({"type": "turn.failed", "message": "thread not found"})
        self.assertEqual(refused.exception.code, "session_missing")
        argv = pc.codex_argv("codex", REQUEST, cwd="/private/chat", resume=THREAD)
        self.assertEqual(argv.count("resume"), 1)
        self.assertNotIn("--last", argv)

    def test_only_a_private_chatgpt_auth_file_is_copied(self):
        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp, "auth.json")
            target = Path(temp, "chat", "auth.json")
            target.parent.mkdir(mode=0o700)
            source.write_text(json.dumps({"auth_mode": "chatgpt", "tokens": {"secret": "credential"}}))
            source.chmod(0o600)
            pc._copy_auth(str(source), str(target))
            self.assertEqual(target.read_text(), source.read_text())
            self.assertEqual(target.stat().st_mode & 0o777, 0o600)
            target.unlink()
            source.write_text(json.dumps({"auth_mode": "api_key"}))
            source.chmod(0o600)
            with self.assertRaises(OSError):
                pc._copy_auth(str(source), str(target))

    def test_stub_jsonl_process_starts_and_resumes_the_recorded_thread(self):
        source = '''import json,sys
mode,thread=sys.argv[1:]
def out(value): print(json.dumps(value),flush=True)
if mode == "missing": out({"type":"turn.failed","message":"not found"}); raise SystemExit(1)
out({"type":"thread.started","thread_id":thread})
if mode == "provider_error": out({"type":"turn.failed","error":{"message":"provider rejected sk-live-secret-abcdef"}}); raise SystemExit(1)
out({"type":"item.completed","item":{"type":"agent_message","phase":"analysis","text":"hidden"}})
out({"type":"item.started","item":{"type":"agent_message","id":"m"}})
out({"type":"item.completed","item":{"type":"agent_message","id":"m","text":"a stub answer"}})
out({"type":"turn.completed","usage":{"input_tokens":2,"output_tokens":3}})
'''
        with tempfile.TemporaryDirectory() as temp:
            script = Path(temp, "fake-codex.py")
            script.write_text(source)

            def execute(mode, resume=None):
                child = subprocess.Popen([sys.executable, str(script), mode, resume or THREAD], stdin=subprocess.PIPE,
                                         stdout=subprocess.PIPE, start_new_session=True)
                seen = []
                outcome = pc.run_turn(REQUEST, child, seen.append, control_fd=None, resume=resume,
                                      on_proven=lambda thread: seen.append({"proved": thread}),
                                      scrub=lambda text: text.replace("sk-live-secret-abcdef", "[REDACTED]"),
                                      limits=pp.Limits(turn_seconds=3, idle_seconds=2, exit_seconds=0.1))
                child.stdout.close()
                return seen, outcome

            events, outcome = execute("normal")
            self.assertEqual(outcome["status"], "completed")
            self.assertIn({"proved": THREAD}, events)
            self.assertIn({"event": "delta", "text": "a stub answer"}, events)
            resumed, result = execute("normal", THREAD)
            self.assertEqual(result["status"], "completed")
            self.assertIn({"proved": THREAD}, resumed)
            missing, result = execute("missing", THREAD)
            self.assertEqual(result["code"], "session_missing")
            self.assertEqual(missing[-1]["status"], "refused")
            failed, result = execute("provider_error")
            self.assertEqual(result["status"], "failed")
            self.assertNotIn("sk-live-secret", result["message"])


if __name__ == "__main__":
    unittest.main()
