#!/usr/bin/env python3
"""Small tests for TASK-AKJ-003: scripts/nogg's chat-send and image-copy delegates give the same
result as scripts/lib/console_send_cli.py, and a missing module fails naming itself."""
from __future__ import annotations

import importlib.machinery
import importlib.util
import sys
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import console_chat_send as cs  # noqa: E402
import console_send_cli  # noqa: E402
import console_ticket_grants as grants  # noqa: E402


def load_nogg():
    loader = importlib.machinery.SourceFileLoader("console_send_cli_nogg", str(HERE.parent / "nogg"))
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
    sys.modules[loader.name] = module
    loader.exec_module(module)
    return module


NOGG = load_nogg()


def refusal(call):
    try:
        call()
    except (grants.GateRefused, cs.Refused) as exc:
        return type(exc).__name__, exc.code, str(exc)
    raise AssertionError("expected a refusal")


class DelegateTest(unittest.TestCase):
    def test_chat_send_without_grant_refuses_the_same(self):
        now = lambda: None
        self.assertEqual(refusal(lambda: NOGG.console_ticket_chat_send(None, None, now)),
                         refusal(lambda: console_send_cli.console_ticket_chat_send(NOGG.WORKTREE_HOST, None, None, now)))

    def test_image_copies_outside_a_worktree_refuse_the_same(self):
        record = {"working_dir": "/nonexistent/akj-003"}
        self.assertEqual(refusal(lambda: NOGG.console_agent_image_copies(record, [], cs)),
                         refusal(lambda: console_send_cli.console_agent_image_copies(NOGG.WORKTREE_HOST, record, [], cs)))

    def test_missing_module_names_itself(self):
        with mock.patch.object(NOGG, "_lib_import", side_effect=ImportError("gone")):
            with self.assertRaisesRegex(RuntimeError, "console_send_cli.py"):
                NOGG.console_ticket_chat_send(None, None, lambda: None)
            self.assertIsNone(NOGG.session_stop_clear_image_copies({"working_dir": "/tmp"}))


if __name__ == "__main__":
    unittest.main()
