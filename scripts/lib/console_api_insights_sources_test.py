"""Pure source tests for TASK-CDB-002's bounded insights readers."""
import json
import sys
import tempfile
import unittest
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import console_api_insights_sources as sources  # noqa: E402


class GitReaderTests(unittest.TestCase):
    def test_large_history_counts_in_steps_and_cache_never_stores_author(self):
        class Clock:
            value = 0.0
            def __call__(self): return self.value
        clock = Clock()
        rows = [f"sha-{n}\x1f{1000+n}\x1ffix: item [SPEC-{n}]" for n in range(3)]
        rows.append("rebased-copy\x1f1000\x1ffix: item [SPEC-0]")
        def run(argv, **kwargs):
            args = argv[5:]
            if args[0] == "for-each-ref":
                return SimpleNamespace(returncode=0, stdout="same refs", stderr="")
            if args[0] == "log":
                return SimpleNamespace(returncode=0, stdout="\n".join(rows), stderr="")
            if args[0] == "show":
                clock.value += 3
                return SimpleNamespace(returncode=0, stdout="1\t2\tsrc/a.py\n", stderr="")
            raise AssertionError(args)
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / "repo"
            repo.mkdir()
            cache = Path(tmp) / "cache"
            now = lambda: datetime(2026, 12, 14, tzinfo=timezone.utc)
            first = sources.read_git(repo, cache, lambda text: text, run=run, clock=clock, now=now)
            self.assertEqual((first["state"], first["counted"], first["total"]), ("partial", 2, 3))
            second = sources.read_git(repo, cache, lambda text: text, run=run, clock=clock, now=now)
            self.assertEqual((second["state"], second["counted"]), ("fresh", 3))
            path = next((cache / "console-insights").glob("*/git.json"))
            raw = path.read_text()
            self.assertNotIn("author", raw)
            self.assertNotIn("email", raw)
            self.assertEqual(second["rows"][0]["production_lines"], 3)


class TokenCacheTests(unittest.TestCase):
    def test_unchanged_collection_does_not_touch_store(self):
        class Store:
            def __init__(self, root):
                self.root, self.database = root, root / "database"
                self.database.mkdir(parents=True)
                (self.database / ".dolt").touch()
                (self.root / "collector").mkdir()
                (self.root / "collector/status.json").write_text('{"last_success_at":"then"}')
        with tempfile.TemporaryDirectory() as tmp:
            store = Store(Path(tmp) / "state")
            calls = []
            def load_report(): calls.append("report"); raise AssertionError("must use cache")
            # Seed the exact private cache document the reader consumes.
            saved = sources._private_cache(store.root, Path(tmp) / "cache", lambda: datetime.now(timezone.utc))
            saved.write_document("tokens.json", {"collected_at": "then", "snapshot": {"by_day": {}}})
            snapshot, reason = sources.read_tokens(lambda: store, load_report, Path(tmp) / "cache")
            self.assertEqual(snapshot, {"by_day": {}})
            self.assertIsNone(reason)
            self.assertEqual(calls, [])

    def test_busy_collector_returns_cache_without_opening_report(self):
        class Store:
            def __init__(self, root):
                self.root, self.database = root, root / "database"
                self.database.mkdir(parents=True)
                (self.database / ".dolt").touch()
                (self.root / "collector").mkdir()
                (self.root / "collector/status.json").write_text('{"last_success_at":"later"}')
            @contextmanager
            def read_lease(self):
                raise sources.report.LeaseBusy("busy")
                yield
        with tempfile.TemporaryDirectory() as tmp:
            store = Store(Path(tmp) / "state")
            now = lambda: datetime.now(timezone.utc)
            saved = sources._private_cache(store.root, Path(tmp) / "cache", now)
            saved.write_document("tokens.json", {"collected_at": "before", "snapshot": {"known": 5}})
            snapshot, reason = sources.read_tokens(lambda: store, lambda: sources.report, Path(tmp) / "cache", now=now)
            self.assertEqual(snapshot, {"known": 5})
            self.assertEqual(reason, "busy")


if __name__ == "__main__":
    unittest.main()
