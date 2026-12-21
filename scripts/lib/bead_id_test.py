"""Small tests for the shared Bead id rule (architecture-improvement-verb-groups TASK-AVG-003)."""
import unittest

import bead_id
import bead_writes


class BeadIdRule(unittest.TestCase):
    def test_accepted_ids(self):
        for value in ("SPEC-zqlcf", "a", "9", "x.y_z-1", "A" * 300, "a..b"):
            self.assertTrue(bead_id.is_bead_id(value), value)

    def test_refused_ids(self):
        for value in ("", "-a", ".a", "_a", "a b", "a/b", "a;b", "SPEC-é", None, 7, b"SPEC-a"):
            self.assertFalse(bead_id.is_bead_id(value), repr(value))

    def test_trailing_newline_is_refused(self):
        self.assertFalse(bead_id.is_bead_id("SPEC-a\n"))
        self.assertFalse(bead_id.is_bead_id("\nSPEC-a"))

    def test_bead_writes_uses_the_shared_rule(self):
        self.assertIs(bead_writes.BEAD_ID_RE, bead_id.BEAD_ID_RE)


if __name__ == "__main__":
    unittest.main()
