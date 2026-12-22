"""Tests for scripts/lib/acceptance_report.py, the acceptance report's name and signature state
(t3-remove-console Decision 1). Small: a temporary `docs/acceptance/`; the cases are those of the
release section's old tests."""
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import acceptance_report as report  # noqa: E402


class AcceptanceReportTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        (self.home / "docs/acceptance").mkdir(parents=True)

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, name, text):
        (self.home / "docs/acceptance" / name).write_text(text)

    def test_a_signature_needs_a_value(self):
        self.assertEqual(report.report_state("Signed-off-by: Product Owner\n"), "signed")
        for text in ("Signed-off-by:\n", "Signed-off-by:   \n", "# Report\nno line\n", "  Signed-off-by: x\n"):
            self.assertEqual(report.report_state(text), "unsigned", text)

    def test_the_name_needs_the_whole_input(self):
        named = report.ACCEPTANCE_NAME.match("2026-12-17-some-change.md")
        self.assertEqual(named.groups(), ("2026-12-17", "some-change"))
        for bad in ("notes.md", "2026-12-17-Some.md", "2026-12-17-x.md\n", "2026-12-17-x.md ", "2026-12-17-x.txt"):
            self.assertIsNone(report.ACCEPTANCE_NAME.match(bad), bad)

    def test_the_newest_report_of_the_change_decides(self):
        self.write("2026-12-05-console-observability.md", "Signed-off-by:\n")
        self.write("2026-12-09-console-observability.md", "Signed-off-by: Product Owner\n")
        self.write("2026-12-02-board-filters.md", "Signed-off-by:   \n")
        self.write("2026-12-10-other-board-filters.md", "Signed-off-by: x\n")
        self.assertEqual(report.newest_report(self.home, "console-observability"),
                         ("docs/acceptance/2026-12-09-console-observability.md", True))
        self.assertEqual(report.newest_report(self.home, "board-filters"),
                         ("docs/acceptance/2026-12-02-board-filters.md", False))

    def test_no_report_or_no_change(self):
        self.assertEqual(report.newest_report(self.home, "roadmap-view"), (None, None))
        self.assertEqual(report.newest_report(self.home, None), (None, None))
        self.assertEqual(report.newest_report(self.home / "missing", "roadmap-view"), (None, None))

    def test_an_unreadable_report_is_named_without_a_state(self):
        (self.home / "docs/acceptance/2026-12-09-x.md").mkdir()
        self.assertEqual(report.newest_report(self.home, "x"), ("docs/acceptance/2026-12-09-x.md", None))


if __name__ == "__main__":
    unittest.main()
