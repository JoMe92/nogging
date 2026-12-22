"""Small tests for the task titles `plan_records.task_rows` reads from a `tasks.md` text
(t3-remove-console, `beads-sync`: a wrapped task summary becomes the whole Bead title)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from plan_records import task_rows  # noqa: E402


class TaskTitles(unittest.TestCase):
    def test_summary_wrapped_over_two_lines_joins_with_one_space(self):
        text = "- [ ] TASK-GRT-001 [standard] [~40 loc] Add the\n  greeting command to the CLI.\n"
        self.assertEqual(task_rows(text), [("TASK-GRT-001", "[standard] [~40 loc] Add the greeting command to the CLI.")])

    def test_one_line_summary_followed_by_follow_keeps_its_title(self):
        text = "- [ ] TASK-A-001 Do the thing.\n  Follow the `x` requirement.\n- [ ] TASK-A-002 Next\n"
        self.assertEqual(task_rows(text), [("TASK-A-001", "Do the thing."), ("TASK-A-002", "Next")])

    def test_summary_ending_before_tests_stops_at_the_field(self):
        text = "- [ ] TASK-A-001 Wraps over\n  a second line\n  Tests: small (x).\n  Check: scripts/a.test.sh\n"
        self.assertEqual(task_rows(text), [("TASK-A-001", "Wraps over a second line")])

    def test_blank_line_and_the_next_task_end_the_summary(self):
        text = "- [ ] TASK-A-001 Open\n\n  not part\n- [x] TASK-A-002 Open\n- [ ] TASK-A-003 Last"
        self.assertEqual([title for _, title in task_rows(text)], ["Open", "Open", "Last"])

    def test_sentence_end_marks_and_three_lines(self):
        text = "- [ ] TASK-A-001 One\n  two\n  three?\n  Follow on.\n"
        self.assertEqual(task_rows(text), [("TASK-A-001", "One two three?")])


if __name__ == "__main__":
    unittest.main()
