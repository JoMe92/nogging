"""Small tests: the orchestrator's selection and its versioned state
(dual-runtime-orchestrator design Decision 2), with every fact passed in."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
import orchestrator_selection as o

REPO = "/srv/work/repo"
CLAUDE, CODEX_NATIVE, CODEX_HAPPIER = (o.Selection("claude", "native"), o.Selection("codex", "native"),
                                       o.Selection("codex", "happier"))


class ResolveTest(unittest.TestCase):
    def test_no_state_and_no_arguments_is_claude_native(self):
        self.assertEqual(o.resolve(), CLAUDE)

    def test_codex_without_a_control_defaults_to_happier(self):
        self.assertEqual(o.resolve("codex"), CODEX_HAPPIER)
        self.assertEqual(o.resolve("codex", saved=CLAUDE), CODEX_HAPPIER)

    def test_a_prior_codex_selection_keeps_its_control(self):
        self.assertEqual(o.resolve("codex", saved=CODEX_NATIVE), CODEX_NATIVE)
        self.assertEqual(o.resolve(saved=CODEX_NATIVE), CODEX_NATIVE)

    def test_a_changed_agent_resolves_its_own_control(self):
        self.assertEqual(o.resolve("claude", saved=CODEX_HAPPIER), CLAUDE)

    def test_an_explicit_control_overrides_the_saved_one(self):
        self.assertEqual(o.resolve(control="native", saved=CODEX_HAPPIER), CODEX_NATIVE)
        self.assertEqual(o.resolve("codex", "native"), CODEX_NATIVE)

    def test_claude_happier_is_refused(self):
        for args in (("claude", "happier"), (None, "happier")):
            with self.assertRaises(o.Refused) as caught:
                o.resolve(*args)
            self.assertIn("claude/happier is not a supported", str(caught.exception))
            self.assertIn("Nothing was changed", str(caught.exception))

    def test_unknown_values_are_refused(self):
        for args in (("pi", None), (None, "remote")):
            with self.assertRaises(o.Refused):
                o.resolve(*args)

    def test_only_claude_native_is_launchable_in_this_version(self):
        self.assertIsNone(o.launch_refusal(CLAUDE))
        for selection in (CODEX_NATIVE, CODEX_HAPPIER):
            self.assertIn("cannot launch", o.launch_refusal(selection))


class StateTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = Path(self.dir.name) / "state" / "orchestrator.json"

    def tearDown(self):
        self.dir.cleanup()

    def test_missing_state_is_no_state_not_a_problem(self):
        self.assertEqual(o.read_state(self.path), (None, None))

    def test_a_written_selection_reads_back_with_one_slot_per_selection(self):
        state = o.with_selection(None, CODEX_HAPPIER, "2026-12-12T00:00:00Z", "operator")
        o.write_state(self.path, state)
        read, problem = o.read_state(self.path)
        self.assertIsNone(problem)
        self.assertEqual(o.saved_selection(read), CODEX_HAPPIER)
        self.assertEqual(read["version"], o.STATE_VERSION)
        self.assertEqual(sorted(read["checkpoints"]), ["claude/native", "codex/happier", "codex/native"])
        self.assertEqual([p.name for p in self.path.parent.iterdir()], ["orchestrator.json"])

    def test_a_new_selection_keeps_every_checkpoint(self):
        state = o.with_selection(None, CLAUDE, "t0", "operator")
        state["checkpoints"]["claude/native"] = {"conversation_id": "c-1"}
        state["checkpoints"]["codex/native"] = {"conversation_id": "x-1"}
        switched = o.with_selection(state, CODEX_HAPPIER, "t1", "operator")
        self.assertEqual(switched["checkpoints"]["claude/native"], {"conversation_id": "c-1"})
        self.assertEqual(switched["checkpoints"]["codex/native"], {"conversation_id": "x-1"})
        self.assertEqual(state["selection"]["agent"], "claude", "the input state is not modified")

    def test_corrupt_and_unknown_states_are_problems(self):
        cases = {
            "{not json": "is not valid JSON",
            "[]": "is not a JSON object",
            json.dumps({"selection": None, "checkpoints": {}}): "has no integer version",
            json.dumps({"version": 2, "selection": None, "checkpoints": {}}): "unknown version 2",
            json.dumps({"version": 1, "selection": {"agent": "claude", "control": "happier"},
                        "checkpoints": {}}): "invalid selection",
            json.dumps({"version": 1, "selection": None, "checkpoints": []}): "no checkpoints",
            json.dumps({"version": 1, "selection": None,
                        "checkpoints": {"pi/native": None}}): "unknown selection",
        }
        self.path.parent.mkdir(parents=True)
        for text, expected in cases.items():
            self.path.write_text(text)
            state, problem = o.read_state(self.path)
            self.assertIsNone(state, text)
            self.assertIn(expected, problem, text)

    def test_the_refusal_names_the_file_and_leaves_it(self):
        refusal = o.state_refusal(self.path, "is not valid JSON")
        self.assertIn(str(self.path), refusal)
        self.assertIn("left untouched", refusal)
        self.assertIn("move it aside", refusal)
        self.assertIn("another Nogging version", o.state_refusal(self.path, "has unknown version 9 (x)"))

    def test_an_invalid_state_is_never_written(self):
        with self.assertRaises(ValueError):
            o.write_state(self.path, {"version": 7})
        self.assertFalse(self.path.exists())


if __name__ == "__main__":
    unittest.main(verbosity=1)
