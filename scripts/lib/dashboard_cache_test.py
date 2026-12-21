"""Small tests for what is left of `dashboard_cache`."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import dashboard_cache as cache


class DashboardCacheTest(unittest.TestCase):
    def test_unknown_kind_reads_error(self):
        self.assertEqual(cache.SourceError("disk_on_fire").kind, "error")

    def test_known_kind_is_kept(self):
        for kind in cache.REASONS:
            self.assertEqual(cache.SourceError(kind).kind, kind)
        self.assertEqual(cache.SourceError().kind, "error")

    def test_absent_carries_no_text(self):
        self.assertEqual(str(cache.Absent()), "")

    def test_exports_exactly_three_names(self):
        public = {n for n in vars(cache) if not n.startswith("_") and n != "annotations"}
        self.assertEqual(public, {"SourceError", "Absent", "REASONS"})
        self.assertEqual(set(cache.__all__), public)


if __name__ == "__main__":
    unittest.main()
