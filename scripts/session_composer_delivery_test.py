#!/usr/bin/env python3
"""Delivery into a Claude composer never leaves or piles up text (SPEC-hgwg).

The fake pane renders a composer the way Claude Code 2.1.x does: framed by two
rules, a long paste collapsed to `[Pasted text #N +M lines]`, and more rows than
the box shows scrolled out under a `── ↑ N more ──` top rule. Nothing here
touches a real tmux server.
"""
import io
import json
import tempfile
import unittest
from contextlib import ExitStack, redirect_stdout
from importlib.machinery import SourceFileLoader
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
m = SourceFileLoader("session_composer_delivery", str(ROOT / "scripts/nogg")).load_module()

WIDTH, ROWS, RULE = 60, 4, "─" * 60
TIMING = {"session_submit_delay_seconds": .3, "session_submit_verify_delay_seconds": .5,
          "session_delivery_timeout_seconds": 3., "session_startup_timeout_seconds": 4.,
          "session_clear_key_delay_seconds": .05}
LONG = "[nogg loop console-progress run r1]\n" + " ".join(f"step{i:02d} check the queue" for i in range(16))
WAKE = "[nogg wake w-1]\n" + "\n".join(f"- item {i}: review it" for i in range(12))


class Pane:
    """A Claude composer: a token list (characters and collapsed pastes)."""

    def __init__(self, tokens=(), *, enter="accept", frame=True, busy=False):
        self.tokens, self.pastes, self.enter, self.frame, self.busy = list(tokens), 0, enter, frame, busy
        self.submitted, self.keys, self.texts = [], [], []
        self.cut = None  # characters of the next paste that arrive; the rest is lost

    def paste(self, text):
        if self.cut is not None:
            text, self.cut = text[:self.cut], None
        if text.count("\n") > 3:
            self.pastes += 1
            self.tokens.append(f"[Pasted text #{self.pastes} +{text.count(chr(10))} lines]")
        else:
            self.tokens.extend(text)

    def key(self, key, clock):
        self.keys.append((key, clock.now))
        if key == "backspace" and self.tokens:
            self.tokens.pop()
        elif key == "ctrl+u":
            while self.tokens and self.tokens[-1] != "\n":
                self.tokens.pop()
        elif key == "enter" and self.enter == "accept":
            self.submitted.append("".join(self.tokens))
            self.tokens, self.busy = [], True

    def render(self):
        rows = []
        for line in "".join(self.tokens).split("\n"):
            rows.extend([line[i:i + WIDTH] for i in range(0, len(line), WIDTH)] or [""])
        footer = "  ⏵⏵ bypass permissions on" + (" · esc to interrupt" if self.busy else " (shift+tab to cycle)")
        if not self.frame:
            return f"some transcript\n{footer}\n"
        if len(rows) > ROWS:
            top = f"─── \x1b[2m↑ {len(rows) - ROWS} more\x1b[0m {'─' * 40}"
            body = ["  " + row for row in rows[-ROWS:]]
        else:
            top, body = RULE, ["❯ " + rows[0]] + ["  " + row for row in rows[1:]]
        return "\n".join(["✻ Baking… (3s)" if self.busy else "", top, *body, RULE, "", footer]) + "\n"


class Clock:
    now = 0.0
    def monotonic(self): return self.now
    def sleep(self, seconds): self.now += seconds


class Delivery(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.clock = Clock()
        self.pane = Pane()
        self.rec = {"name": "s", "agent": "claude", "role": "orchestrator", "working_dir": str(self.root)}
        backend = SimpleNamespace(capabilities=SimpleNamespace(capture_attributes=True))

        def action(name, op, *args, **kwargs):
            if op == "capture":
                return self.pane.render()
            if op == "agent_status":
                return None
            if op == "send_text":
                self.pane.texts.append(args[0])
                self.pane.paste(args[0])
                return None
            if op == "send_keys":
                self.pane.key(args[0], self.clock)
                return None
            raise AssertionError(op)

        self.stack = ExitStack()
        for target, value in (("load_session", lambda name: (self.root / "s.json", self.rec)),
                              ("tmux_has_session", lambda name: True), ("tmux_sessions", lambda: {"s"}),
                              ("reconciled_state", lambda rec, live: "running"),
                              ("backend_for_name", lambda name, _backend=None: (backend, {})),
                              ("session_action", action), ("sessions_dir", lambda: self.root),
                              ("dispatch_dir", lambda: self.root / "dispatch"),
                              ("validate_session_timing_config", lambda cfg=None: dict(TIMING))):
            self.stack.enter_context(patch.object(m, target, side_effect=value))
        self.stack.enter_context(patch.object(m.time, "monotonic", self.clock.monotonic))
        self.stack.enter_context(patch.object(m.time, "sleep", self.clock.sleep))
        self.assertFalse(m._is_legacy_mock(), "the real delivery path must run")

    def tearDown(self):
        self.stack.close()
        self.temp.cleanup()

    def send(self, message, **kwargs):
        with redirect_stdout(io.StringIO()):
            try:
                m.session_send("s", message, verify=True, **kwargs)
            except RuntimeError as exc:
                return str(exc)
        return "sent"

    def ledger(self):
        return m.typed_ledger("s")

    def remember(self, *messages):
        module = m.composer_module()
        ledger = {"entries": [module.fingerprint(msg, "2026-12-08T17:00:00+00:00") for msg in messages]}
        m._write_typed_ledger("s", ledger)

    def test_a_message_longer_than_the_box_is_identified_and_sent_once(self):
        # Scrolled out under `↑ N more`, the box was read as empty: the send timed
        # out with the message left behind, and the next send pasted onto it.
        self.assertEqual(self.send(LONG), "sent")
        self.assertEqual(self.pane.submitted, [LONG])
        self.assertEqual(self.ledger()["entries"], [])

    def test_a_leftover_of_ours_is_erased_with_paced_single_keys_before_the_send(self):
        self.pane.paste(LONG)
        self.pane.paste(WAKE)
        self.pane.paste(WAKE)
        self.remember(LONG, WAKE, WAKE)
        self.assertEqual(self.send(LONG), "sent")
        self.assertEqual(self.pane.submitted, [LONG])
        erase = [at for key, at in self.pane.keys if key in ("backspace", "ctrl+u")]
        self.assertTrue(erase)
        self.assertTrue(all(b - a >= TIMING["session_clear_key_delay_seconds"] - 1e-9 for a, b in zip(erase, erase[1:])))

    def test_an_earlier_failed_copy_of_the_same_message_is_replaced(self):
        self.pane.paste(LONG)
        self.remember(LONG)
        self.assertEqual(self.send(LONG), "sent")
        self.assertEqual(self.pane.submitted, [LONG])

    def test_text_a_person_typed_is_never_erased(self):
        self.pane.paste("please also look at PR 12")
        self.remember(WAKE)
        self.assertIn("composer is other; nothing was typed", self.send("report the queue"))
        self.assertEqual((self.pane.texts, self.pane.keys), ([], []))
        self.assertEqual("".join(self.pane.tokens), "please also look at PR 12")
        self.assertEqual(self.ledger()["blocked"]["reason"], "other")

    def test_a_timed_out_send_removes_its_text_and_the_retry_pastes_once(self):
        self.pane.enter = "ignore"
        failure = self.send(WAKE)
        self.assertIn("nothing was submitted; the typed text was removed", failure)
        self.assertEqual(self.pane.tokens, [])
        self.pane.enter = "accept"
        self.assertEqual(self.send(WAKE), "sent")
        self.assertEqual(self.pane.submitted, ["[Pasted text #2 +12 lines]"])

    def test_a_working_target_holds_the_send_with_nothing_typed(self):
        self.pane.busy = True
        result = self.send(WAKE, hold_when_working=True)
        self.assertIn("target is working; held, nothing was typed", result)
        self.assertEqual((self.pane.texts, self.pane.keys), ([], []))

    def test_an_unknown_composer_is_refused_with_nothing_typed(self):
        self.pane.frame = False
        self.assertIn("composer is unknown; nothing was typed", self.send(WAKE))
        self.assertEqual((self.pane.texts, self.pane.keys), ([], []))

    def test_doctor_warns_about_a_blocked_composer_and_a_stuck_delivery(self):
        self.pane.paste(LONG)
        self.pane.paste(WAKE)
        m._write_typed_ledger("s", {"entries": [], "blocked": {"since": "2026-12-08T17:00:00+00:00",
                                                               "reason": "other"}})
        (self.root / "dispatch").mkdir()
        (self.root / "dispatch/queue.json").write_text(json.dumps(
            {"failing_since": "2026-12-08T17:00:00+00:00", "last_error": "composer is other"}))
        moment = m.parse_iso("2026-12-08T18:00:00+00:00")
        with patch.object(m, "orchestrator_target", return_value=(self.rec, "idle")), \
             patch.object(m, "orchestrator_sessions_dir", return_value=self.root):
            warnings, _notes = m.doctor_module_cli().orchestrator_delivery_diagnostics(m.DOCTOR_HOST, moment)
        self.assertEqual(len(warnings), 2, warnings)
        self.assertIn("wake delivery has failed for 1h", warnings[0])
        self.assertIn("1 paste placeholder(s)", warnings[1])
        self.assertIn("blocked for 1h", warnings[1])


    def test_the_fingerprint_is_on_disk_before_the_first_character_is_typed(self):
        seen = []
        original = self.pane.paste
        self.pane.paste = lambda text: (seen.append(m.typed_ledger("s")["entries"]), original(text))
        self.assertEqual(self.send(LONG), "sent")
        self.assertEqual([e["sha256"] for e in seen[0]],
                         [m.composer_module().fingerprint(LONG, "")["sha256"]])

    def test_a_paste_that_stops_short_is_removed_again(self):
        # Typing that stopped mid-sentence must not stay behind: a send is all or nothing.
        self.pane.cut = 150
        failure = self.send(LONG)
        self.assertIn("nothing was submitted; the typed text was removed", failure)
        self.assertEqual(self.pane.tokens, [])
        self.assertEqual(self.ledger()["entries"], [])
        self.assertEqual(self.send(LONG), "sent")
        self.assertEqual(self.pane.submitted, [LONG])

    def test_a_recorded_leftover_cut_short_is_erased_before_the_send(self):
        self.pane.paste(LONG[:200])
        self.remember(LONG)
        self.assertEqual(self.send(WAKE), "sent")
        self.assertEqual(self.pane.submitted, ["[Pasted text #1 +12 lines]"])

    def test_an_unreadable_target_state_holds_the_send(self):
        with patch.object(m, "classify_session", side_effect=RuntimeError("no events")):
            result = self.send(WAKE, hold_when_working=True)
        self.assertIn("target is unknown; held, nothing was typed", result)
        self.assertEqual((self.pane.texts, self.pane.keys), ([], []))

    def test_a_turn_that_starts_while_a_leftover_is_cleared_holds_the_send(self):
        self.pane.paste(LONG)
        self.remember(LONG)
        with patch.object(m, "_target_hold", side_effect=[None, "working"]):
            result = self.send(WAKE, hold_when_working=True)
        self.assertIn("target is working; held, nothing was typed", result)
        self.assertEqual(self.pane.texts, [])

    def test_unrecorded_loop_copies_are_cleared_after_a_long_block(self):
        # 2026-12-09: three runs of the old sender each left a full copy in the
        # orchestrator composer and no record; every send was refused for hours.
        prompt = "Entwickle die Console weiter. Frag mich nur bei Entscheidungen. Berichte in höchstens drei Sätzen."
        for run in ("063000", "070000", "073000"):
            self.pane.paste(f"[nogg loop console-progress run console-progress-20261209T{run}Z]\n{prompt}")
        known = [m.composer_module().loop_message("console-progress", prompt)]
        with patch.object(m, "_known_loop_messages", return_value=known):
            self.assertIn("composer is other", self.send(WAKE))
            self.assertEqual(self.pane.keys, [])
            ledger = self.ledger()
            ledger["blocked"]["since"] = "2026-12-09T23:00:00+00:00"
            m._write_typed_ledger("s", ledger)
            self.assertEqual(self.send(WAKE), "sent")
        self.assertEqual(self.pane.submitted, ["[Pasted text #1 +12 lines]"])

    def test_a_long_block_never_clears_what_a_person_typed(self):
        self.pane.paste("[nogg loop console-progress run console-progress-20261209T063000Z]\nBerichte. and also fix CI")
        m._write_typed_ledger("s", {"entries": [], "blocked": {"since": "2026-12-09T00:00:00+00:00",
                                                               "reason": "other"}})
        known = [m.composer_module().loop_message("console-progress", "Berichte.")]
        with patch.object(m, "_known_loop_messages", return_value=known):
            self.assertIn("composer is other", self.send(WAKE))
        self.assertEqual(self.pane.keys, [])


if __name__ == "__main__":
    unittest.main()
