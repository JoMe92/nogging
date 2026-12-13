"""Small tests of the planning chat's Claude Code client (TASK-NCW-012): runtime detection, the
stdin allow-list, the child's argv and environment, the init proof of a read-only scope, the
normalisation of Claude's stream into chat events, and the refusals of the turn's gate. No
process is started here; scripts/planner-claude.test.sh runs a stub Claude child."""
from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import planner_claude as pc  # noqa: E402
import planner_pi as pp  # noqa: E402

CHAT = "0123456789abcdef0123456789abcdef"
UUID = "01234567-89ab-cdef-0123-456789abcdef"
ROWS = [{"provider": "anthropic", "model": "claude-opus-5-5", "effort": "high"}]
AUTH = {"logged_in": True, "method": "claude.ai", "provider": "firstParty", "projects_dir": "/home/u/.claude/projects"}


def request(**extra):
    base = {"chat": CHAT, "request": "req-00000001", "message": "Compare two options",
            "provider": "anthropic", "model": "claude-opus-5-5", "thinking": "high"}
    base.update(extra)
    return pp.TurnRequest.parse(base, [("anthropic", "claude-opus-5-5")])


def init(**extra):
    frame = {"type": "system", "subtype": "init", "session_id": UUID, "tools": [], "mcp_servers": [],
             "plugins": [], "permissionMode": "dontAsk", "model": "claude-opus-5-5"}
    frame.update(extra)
    return frame


def host(**extra):
    base = dict(enabled=True, billing="subscription", claude="/bin/claude", version=(2, 1, 346), rows=ROWS,
                auth=lambda: AUTH, caller_class="unknown", claim=lambda g: {}, root="/repo",
                state_dir="/s/planner-claude", work_base="/w/claude", env={"PATH": "/bin"},
                spawn=None, ensure_private_dir=lambda p: None)
    base.update(extra)
    return pc.Host(**base)


class FrameTest(unittest.TestCase):
    def test_only_a_user_message_and_an_interrupt_are_sent(self):
        self.assertIn(b'"content": "hi"', pc.encode_frame(pc.user_frame("hi")))
        self.assertTrue(pc.encode_frame(pc.INTERRUPT).endswith(b"\n"))
        for frame in ({"type": "control_request", "request_id": "x", "request": {"subtype": "set_permission_mode"}},
                      {"type": "control_request", "request_id": "x", "request": {"subtype": "interrupt", "mode": "x"}},
                      {"type": "user", "message": {"role": "user", "content": "hi"}, "parent_tool_use_id": "t"},
                      {"type": "user", "message": {"role": "assistant", "content": "hi"}},
                      {"type": "control_response", "response": {}}, {"type": "keep_alive"}):
            with self.assertRaises(pp.Refused) as caught:
                pc.encode_frame(frame)
            self.assertEqual(caught.exception.code, "capability_refused")
        # The prompt holds the owner's message and the material attached to it (TASK-NCW-010).
        self.assertTrue(pc.encode_frame(pc.user_frame("x" * pp.PROMPT_MAX_CHARS)).endswith(b"\n"))
        with self.assertRaises(pp.Refused):
            pc.encode_frame(pc.user_frame("x" * (pp.PROMPT_MAX_CHARS + 1)))


class ChildTest(unittest.TestCase):
    def test_argv_discovers_nothing_and_carries_no_message(self):
        argv = pc.claude_argv("/bin/claude", request(), billing="subscription", resume=False)
        self.assertEqual(argv[argv.index("--tools") + 1], "")
        self.assertEqual(argv[argv.index("--setting-sources") + 1], "")
        self.assertEqual(argv[argv.index("--permission-mode") + 1], "dontAsk")
        self.assertIn("--strict-mcp-config", argv)
        self.assertIn("--disable-slash-commands", argv)
        self.assertEqual(argv[argv.index("--session-id") + 1], UUID)
        self.assertNotIn("--resume", argv)
        self.assertNotIn("--bare", argv)
        self.assertNotIn("--continue", argv)
        self.assertNotIn("Compare two options", " ".join(argv))
        resumed = pc.claude_argv("/bin/claude", request(), billing="api_key", resume=True)
        self.assertEqual(resumed[resumed.index("--resume") + 1], UUID)
        self.assertNotIn("--session-id", resumed)
        self.assertIn("--bare", resumed)

    def test_environment_is_an_allow_list(self):
        base = {"PATH": "/bin", "HOME": "/h", "ANTHROPIC_API_KEY": "k", "GH_TOKEN": "g", "CLAUDECODE": "1",
                "CLAUDE_CODE_SESSION_ID": "s", "NOGG_SESSION_NAME": "n"}
        env = pc.claude_env(base, "subscription")
        self.assertEqual({k for k in env if k not in pc.ENV_FIXED}, {"PATH", "HOME"})
        self.assertEqual(env["CLAUDE_CODE_DISABLE_CLAUDE_MDS"], "1")
        self.assertEqual(pc.claude_env(base, "api_key")["ANTHROPIC_API_KEY"], "k")


class TranslatorTest(unittest.TestCase):
    def proven(self, **kw):
        translator = pc.Translator(request(), **kw)
        started = translator.handle(init())
        self.assertEqual(started[0]["event"], "started")
        self.assertEqual(started[0]["model"]["id"], "claude-opus-5-5")
        return translator

    def refused(self, translator, frame, code):
        with self.assertRaises(pp.Refused) as caught:
            translator.handle(frame)
        self.assertEqual(caught.exception.code, code)

    def test_init_must_prove_scope_model_and_session(self):
        for extra, code in (({"tools": ["Read"]}, "unsafe_tool"), ({"tools": None}, "unsafe_tool"),
                            ({"mcp_servers": [{"name": "x", "status": "connected"}]}, "unsafe_tool"),
                            ({"plugins": [{"name": "p", "path": "/home/u/.claude/plugins/p"}]}, "unsafe_tool"),
                            ({"plugins": [{"name": "b", "path": "builtin"}, {"name": "p"}]}, "unsafe_tool"),
                            ({"plugins": "all"}, "unsafe_tool"),
                            ({"permissionMode": "bypassPermissions"}, "unsafe_tool"),
                            ({"session_id": "ffffffff-89ab-cdef-0123-456789abcdef"}, "session_mismatch"),
                            ({"model": "claude-sonnet-5-5"}, "model_mismatch"), ({"model": None}, "model_mismatch")):
            self.refused(pc.Translator(request()), init(**extra), code)
        self.assertTrue(pc.Translator(request()).handle(init(model="claude-opus-5-5[1m]")))
        # The plugins Claude Code ships inside itself, as 2.1.346 reports them with no tool and no MCP server.
        self.assertTrue(pc.Translator(request()).handle(init(plugins=[{"name": "cc-plugin-privacy", "path": "builtin"}])))

    def test_nothing_is_shown_before_the_proof(self):
        translator = pc.Translator(request())
        self.assertEqual(translator.handle({"type": "system", "subtype": "status"}), [])
        self.refused(translator, {"type": "stream_event", "event": {"type": "content_block_delta",
                                                                    "delta": {"type": "text_delta", "text": "x"}}}, "unproven")
        self.refused(pc.Translator(request(), resume=True), {"type": "result", "is_error": True}, "session_missing")
        self.refused(pc.Translator(request()), {"type": "result", "is_error": True}, "not_started")
        self.refused(pc.Translator(request()), {"type": "control_request", "request": {"subtype": "can_use_tool"}}, "unsafe_tool")

    def test_text_is_sanitised_and_tools_are_refused(self):
        translator = self.proven()
        delta = {"type": "stream_event", "event": {"type": "content_block_delta", "index": 0,
                                                   "delta": {"type": "text_delta", "text": "Hi \x1b[31mthere‮"}}}
        self.assertEqual(translator.handle(delta), [{"event": "delta", "text": "Hi there"}])
        thinking = {"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "thinking_delta", "thinking": "secret"}}}
        self.assertEqual(translator.handle(thinking), [])
        self.assertEqual(translator.handle({"type": "system", "subtype": "api_retry", "attempt": 1, "max_retries": 3}),
                         [{"event": "retry", "attempt": 1, "max": 3}])
        for block in ("tool_use", "server_tool_use", "mcp_tool_use"):
            self.refused(translator, {"type": "stream_event", "event": {"type": "content_block_start",
                                                                        "content_block": {"type": block, "name": "Bash"}}}, "unsafe_tool")
            self.refused(translator, {"type": "assistant", "message": {"content": [{"type": block, "name": "Bash"}]}}, "unsafe_tool")
        self.refused(translator, {"type": "user", "message": {"content": [{"type": "tool_result"}]}}, "unsafe_tool")
        self.refused(translator, init(), "unproven")

    def test_result_and_usage(self):
        translator = self.proven()
        translator.handle({"type": "result", "subtype": "success", "is_error": False, "result": "Done.", "session_id": UUID,
                           "total_cost_usd": 0.5, "usage": {"input_tokens": 3, "cache_read_input_tokens": 4, "output_tokens": 2}})
        self.assertEqual(translator.outcome(), {"event": "done", "status": "completed", "text": "Done."})
        usage = translator.usage_event()
        self.assertEqual(usage["tokens"], {"input": 7, "output": 2, "total": 9})
        self.assertIsNone(usage["cost"])  # a plan's notional cost is not a charge
        billed = self.proven(billing="api_key")
        billed.handle({"type": "result", "subtype": "success", "is_error": False, "result": "x", "total_cost_usd": 0.5, "usage": {}})
        self.assertEqual(billed.usage_event()["cost"], 0.5)
        failed = self.proven()
        failed.handle({"type": "result", "subtype": "error_during_execution", "is_error": True, "errors": ["overloaded"]})
        self.assertEqual(failed.outcome()["code"], "provider_error")
        self.refused(self.proven(), {"type": "result", "session_id": "other"}, "session_mismatch")


class HostTest(unittest.TestCase):
    def test_runtime_detection(self):
        cases = ((dict(enabled=False), "planning chat is off"), (dict(billing=None), "console.planner_claude"),
                 (dict(claude=None), "not installed"), (dict(version=(2, 0, 9)), "too old"), (dict(rows=[]), "no Claude model"),
                 (dict(auth=lambda: {**AUTH, "logged_in": False}), "not signed in"),
                 (dict(auth=lambda: {**AUTH, "provider": "bedrock"}), "another provider"),
                 (dict(auth=lambda: {**AUTH, "method": "api_key"}), "Claude plan"),
                 (dict(billing="api_key"), "ANTHROPIC_API_KEY"))
        for extra, reason in cases:
            self.assertIn(reason, pc.unavailable_reason(host(**extra)), extra)
        self.assertIsNone(pc.unavailable_reason(host()))
        self.assertIsNone(pc.unavailable_reason(host(billing="api_key", env={"ANTHROPIC_API_KEY": "k"}, auth=None)))

    def test_capabilities_disable_modes_with_reasons(self):
        caps = pc.capabilities(host())
        self.assertTrue(caps["available"])
        self.assertEqual(caps["tools"], [])
        self.assertEqual(caps["models"], [{"provider": "anthropic", "model": "claude-opus-5-5", "effort": "high", "state": "ready"}])
        off = [m for m in caps["modes"] if not m["available"]]
        self.assertTrue(off and all(m["reason"] for m in off))
        self.assertIn("plan", caps["charges"])
        self.assertFalse(pc.capabilities(host(claude=None))["available"])

    def test_turn_gate(self):
        events = []
        self.assertEqual(pc.turn(host(caller_class="lead"), "g", 0, events.append)["code"], "not_allowed")
        self.assertEqual(pc.turn(host(), None, 0, events.append)["code"], "not_allowed")
        pi_grant = host(claim=lambda g: {"params": {"chat": CHAT, "provider": "zai"}})
        self.assertEqual(pc.turn(pi_grant, "g", 0, events.append)["code"], "bad_grant")
        logged_out = host(claim=lambda g: {"params": {"runtime": "claude"}}, auth=lambda: {})
        self.assertEqual(pc.turn(logged_out, "g", 0, events.append)["code"], "unavailable")
        self.assertTrue(all(e["event"] == "done" for e in events))

    def test_turn_refuses_an_effort_claude_does_not_have(self):
        read, write = os.pipe()
        message = "hello"
        os.write(write, b'{"message": "hello"}\n')
        params = {"runtime": "claude", "chat": CHAT, "request": "req-00000001", "provider": "anthropic",
                  "model": "claude-opus-5-5", "thinking": "off", "message_sha256": pp.message_digest(message)}
        try:
            done = pc.turn(host(claim=lambda g: {"params": params}), "g", read, lambda e: None)
        finally:
            os.close(read)
            os.close(write)
        self.assertEqual((done["code"], done["status"]), ("bad_request", "refused"))


if __name__ == "__main__":
    unittest.main()
