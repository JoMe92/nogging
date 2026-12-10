"""Composer ownership: only text this host recorded before pasting it is ours (SPEC-hgwg)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
import session_composer as c

LOOP = "[nogg loop console-progress run console-progress-20261208T170000Z]\nCheck the sessions,\nopen PRs and ready Beads."
WAKE = "[nogg wake w-1]\n" + "\n".join(f"- item {i}: review it" for i in range(12))


def entries(*messages):
    return [c.fingerprint(message, "2026-12-08T17:00:00Z") for message in messages]


class OwnedTail(unittest.TestCase):
    def test_a_fully_visible_message_of_ours_is_cleared_whole(self):
        owned = c.owned_tail(LOOP, False, entries(LOOP))
        self.assertEqual(owned, {"erase": len(LOOP), "consumed": [0], "entries": 1, "partial": False,
                                 "whole": True})

    def test_a_scrolled_leftover_with_pastes_matches_entry_by_entry(self):
        # What the orchestrator's composer showed: the end of a typed loop prompt,
        # then collapsed pastes, its head scrolled out above `── ↑ 16 more ──`.
        view = "open PRs and ready Beads.[Pasted text #11 +12\n  lines][Pasted text #12 +12 lines]"
        owned = c.owned_tail(view, True, entries(LOOP, WAKE, WAKE))
        self.assertEqual((owned["erase"], owned["entries"], owned["whole"]), (len(LOOP) + 2, 3, False))

    def test_a_view_starting_inside_a_placeholder_counts_it_once(self):
        view = "lines][Pasted text #13 +12 lines]"
        self.assertEqual(c.owned_tail(view, True, entries(WAKE, WAKE))["entries"], 2)
        self.assertIsNone(c.owned_tail(view, False, entries(WAKE, WAKE)))

    def test_text_nobody_recorded_is_never_ours(self):
        self.assertIsNone(c.owned_tail("please also check CI", False, entries(LOOP)))
        self.assertIsNone(c.owned_tail(LOOP, False, []))
        # A person typing after our leftover makes the tail foreign: nothing is erased.
        self.assertIsNone(c.owned_tail(LOOP + " and fix it", False, entries(LOOP)))
        # Text before our leftover is visible and unrecorded.
        self.assertIsNone(c.owned_tail("note: " + LOOP, False, entries(LOOP)))
        # More pastes than recorded sends.
        self.assertIsNone(c.owned_tail("[Pasted text #1 +3 lines][Pasted text #2 +3 lines]", False, entries(WAKE)))

    def test_the_head_of_a_message_whose_typing_stopped_short_is_ours(self):
        owned = c.owned_tail(WAKE + LOOP[:40], False, entries(WAKE, LOOP))
        self.assertEqual((owned["partial"], owned["consumed"], owned["whole"]), (True, [0], True))
        # Clipped: only the cut-short head is erased, then the view is read again.
        owned = c.owned_tail(LOOP[30:] + LOOP[:40], True, entries(LOOP, LOOP))
        self.assertEqual((owned["partial"], owned["erase"], owned["consumed"]), (True, len(c._squash(LOOP[:40])), []))
        # A head shorter than PREFIX_MIN counts only once erasing it has begun.
        self.assertIsNone(c.owned_tail(LOOP + "[nogg", False, entries(LOOP)))
        self.assertTrue(c.owned_tail(LOOP + "[nogg", False, entries(LOOP), prefix_min=1)["partial"])

    def test_known_loop_messages_match_any_run_any_number_of_times(self):
        known = [c.loop_message("console-progress", "Check the sessions,\nopen PRs and ready Beads.")]
        copies = "".join(LOOP.replace("170000Z", stamp) for stamp in ("063000Z", "070000Z", "073000Z"))
        self.assertIsNone(c.owned_tail(copies, False, []))
        owned = c.owned_tail(copies, False, [], known)
        self.assertEqual((owned["whole"], owned["entries"], owned["erase"]), (True, 0, 3 * len(LOOP)))
        self.assertTrue(c.owned_tail(copies + LOOP[:20], False, [], known)["partial"])
        self.assertIsNone(c.owned_tail(copies + " and fix CI", False, [], known))
        self.assertIsNone(c.owned_tail("Check the sessions", False, [], known))

    def test_forget_drops_one_record_of_exactly_that_message(self):
        kept = c.forget(entries(WAKE, LOOP, WAKE), WAKE)
        self.assertEqual([e["sha256"] for e in kept], [e["sha256"] for e in entries(WAKE, LOOP)])
        self.assertEqual(c.placeholders("x[Pasted text #4 +9\n  lines]y"), 1)


if __name__ == "__main__":
    unittest.main()
