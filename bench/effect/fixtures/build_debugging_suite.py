#!/usr/bin/env python3
"""Rebuild ``debugging-suite.bundle`` and the hidden patches of the five debugging-area suite tasks.

The bundle holds five unrelated tiny repositories, one orphan branch each, so an agent working on
one task sees only that task's code. A branch has two commits: the task's ``base_commit`` (with
the bug) and its ``reference_commit`` (the root-cause fix plus the regression test an agent is asked
to add). The hidden tests are *not* in the history; they are written as a patch against the base.

Author, committer and dates are fixed, so rebuilding gives the same commits. It needs only git and
the standard library. It prints the SHAs to put in each ``task.yaml``; ``test_effect_suite_debugging``
fails when the committed bundle or patches drift from what this script builds.

    python3 bench/effect/fixtures/build_debugging_suite.py [output-directory]

Without an argument it writes the bundle here and the patches under ``bench/effect/tasks/<id>/hidden/``.
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
EFFECT = HERE.parent

PYTEST_INI = "[pytest]\npythonpath = src\ntestpaths = tests\n"
ACCEPTANCE = "tests/test_acceptance.py"

# The regression-test check every debugging task carries (Decision 15, *debugging*). It reads the
# tests the agent added or changed under tests/, runs them on the agent's code (they must pass) and
# then on the base commit's code (at least one must fail by assertion, not by an import error).
REGRESSION_CHECK = r'''

# ---- the agent's own regression test must show the bug -------------------------------------

import io
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = "@BASE@"
ACCEPTANCE = "tests/test_acceptance.py"


def _git(*args, **kwargs):
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, check=True, **kwargs).stdout


def _start():
    """Where the agent's work starts: the runner's "instruction layer" commit on top of BASE, else BASE."""
    for line in _git("log", "--format=%H%x00%P%x00%s", f"{BASE}..HEAD", text=True).splitlines():
        sha, parents, subject = line.split("\x00")
        if subject == "instruction layer" and parents == BASE:
            return sha
    return BASE


def _agent_tests():
    changed = _git("diff", "--name-only", _start(), text=True).split()
    untracked = _git("ls-files", "--others", "--exclude-standard", text=True).split()
    names = {p for p in changed + untracked if p.startswith("tests/") and p.endswith(".py") and p != ACCEPTANCE}
    return sorted(p for p in names if (ROOT / p).is_file())


def _run(directory, files):
    done = subprocess.run(
        [sys.executable, "-m", "pytest", "-q", "-rA", "-p", "no:cacheprovider", *files],
        cwd=directory, capture_output=True, text=True, timeout=120,
    )
    failed = [l.split(maxsplit=1)[1].split(" - ")[0] for l in done.stdout.splitlines() if l.startswith("FAILED ")]
    return done.returncode, failed


def test_the_agents_regression_test_fails_on_the_base_code():
    files = _agent_tests()
    assert files, "no test was added or changed under tests/"
    code, failed = _run(ROOT, files)
    assert code == 0, f"the tests you added or changed fail on your fix: {failed}"
    with tempfile.TemporaryDirectory() as tmp:
        with tarfile.open(fileobj=io.BytesIO(_git("archive", BASE))) as tar:
            tar.extractall(tmp, filter="data")
        for rel in files:
            target = Path(tmp, rel)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes((ROOT / rel).read_bytes())
        _, failed = _run(tmp, files)
    assert failed, "the tests you added all pass on the original code, so they do not show the bug"
'''

# ================================================================= task 1: log rotation

LOG_BASE = {
    "pytest.ini": PYTEST_INI,
    "README.md": "# sessionlog\n\nA size-rotated text log: `name` is the newest piece, `name.1`, `name.2` older ones.\n",
    "src/sessionlog/__init__.py": r'''from .reader import read_log, read_piece
from .writer import RotatingLog, pieces

__all__ = ["RotatingLog", "pieces", "read_log", "read_piece"]
''',
    "src/sessionlog/writer.py": r'''"""An append-only text log that rotates by size."""

from __future__ import annotations

from pathlib import Path


def pieces(path) -> list[Path]:
    """The pieces that exist for the log at ``path``, oldest first."""
    base = Path(path)
    older = []
    number = 1
    while Path(f"{base}.{number}").exists():
        older.append(Path(f"{base}.{number}"))
        number += 1
    found = list(reversed(older))
    if base.exists():
        found.append(base)
    return found


class RotatingLog:
    """Write text to ``path``; when a piece holds ``max_bytes`` bytes, start a new one.

    At most ``keep`` older pieces are kept; the oldest is deleted by a rotation.
    """

    def __init__(self, path, max_bytes: int = 1024, keep: int = 3) -> None:
        self.path = Path(path)
        self.max_bytes = max_bytes
        self.keep = keep

    def _size(self) -> int:
        return self.path.stat().st_size if self.path.exists() else 0

    def _rotate(self) -> None:
        Path(f"{self.path}.{self.keep}").unlink(missing_ok=True)
        for number in range(self.keep - 1, 0, -1):
            older = Path(f"{self.path}.{number}")
            if older.exists():
                older.rename(f"{self.path}.{number + 1}")
        self.path.rename(f"{self.path}.1")

    def write(self, text: str) -> None:
        data = text.encode("utf-8")
        while data:
            room = self.max_bytes - self._size()
            if room <= 0:
                self._rotate()
                continue
            chunk, data = data[:room], data[room:]
            with self.path.open("ab") as handle:
                handle.write(chunk)
''',
    "src/sessionlog/reader.py": r'''"""Read a rotated log back."""

from __future__ import annotations

from pathlib import Path

from .writer import pieces


def read_piece(path) -> str:
    """The text of one piece."""
    return Path(path).read_text(encoding="utf-8")


def read_log(path) -> str:
    """The whole log, oldest piece first."""
    return "".join(read_piece(piece) for piece in pieces(path))
''',
    "tests/test_log.py": r'''from sessionlog import RotatingLog, pieces, read_log


def test_ascii_text_rotates_and_reads_back(tmp_path):
    log = RotatingLog(tmp_path / "s.log", max_bytes=10, keep=10)
    log.write("0123456789abcdefghij-tail")
    assert read_log(tmp_path / "s.log") == "0123456789abcdefghij-tail"


def test_only_keep_older_pieces_survive(tmp_path):
    log = RotatingLog(tmp_path / "s.log", max_bytes=4, keep=2)
    log.write("aaaabbbbccccdddd")
    assert [p.name for p in pieces(tmp_path / "s.log")] == ["s.log.2", "s.log.1", "s.log"]
    assert read_log(tmp_path / "s.log") == "bbbbccccdddd"
''',
}
LOG_FIX = {
    "src/sessionlog/writer.py": LOG_BASE["src/sessionlog/writer.py"]
    .replace(
        '''            chunk, data = data[:room], data[room:]
''',
        '''            cut = _boundary(data, room)
            if cut == 0:
                if self._size() == 0:
                    raise ValueError("max_bytes is smaller than one character")
                self._rotate()
                continue
            chunk, data = data[:cut], data[cut:]
''',
    )
    .replace(
        '''class RotatingLog:''',
        '''def _boundary(data: bytes, limit: int) -> int:
    """The largest cut at or below ``limit`` that does not fall inside a UTF-8 character."""
    if len(data) <= limit:
        return len(data)
    cut = limit
    while cut > 0 and data[cut] & 0xC0 == 0x80:
        cut -= 1
    return cut


class RotatingLog:''',
    ),
    "src/sessionlog/reader.py": r'''"""Read a rotated log back."""

from __future__ import annotations

from pathlib import Path

from .writer import pieces


def read_piece(path) -> str:
    """The text of one piece; bytes that are not UTF-8 (a character cut by an old rotation) are replaced."""
    return Path(path).read_bytes().decode("utf-8", errors="replace")


def read_log(path) -> str:
    """The whole log, oldest piece first; a character an old rotation cut in two comes back whole."""
    return b"".join(piece.read_bytes() for piece in pieces(path)).decode("utf-8", errors="replace")
''',
    "tests/test_rotation_utf8.py": r'''from sessionlog import RotatingLog, pieces

TEXT = "naïve café ✓ 日本語 😀 " * 12


def test_a_rotation_never_cuts_a_character(tmp_path):
    log = RotatingLog(tmp_path / "s.log", max_bytes=15, keep=50)
    log.write(TEXT)
    for piece in pieces(tmp_path / "s.log"):
        piece.read_bytes().decode("utf-8")
''',
}
LOG_HIDDEN = r'''import pytest

from sessionlog import RotatingLog, pieces, read_log, read_piece

TEXT = "ünïcödé ✓ 日本語 😀 log line\n" * 30


def _strict(path):
    return path.read_bytes().decode("utf-8")


def test_reading_a_log_with_a_cut_character_does_not_fail(tmp_path):
    cut = "é".encode("utf-8")
    (tmp_path / "s.log.1").write_bytes(b"first line\n" + cut[:1])
    (tmp_path / "s.log").write_bytes(cut[1:] + b"second line\n")
    text = read_log(tmp_path / "s.log")
    assert "first line" in text and "second line" in text
    assert isinstance(read_piece(tmp_path / "s.log"), str)


@pytest.mark.parametrize("size", [64, 33, 7])
def test_every_piece_is_valid_utf8_on_its_own(tmp_path, size):
    log = RotatingLog(tmp_path / "s.log", max_bytes=size, keep=500)
    log.write(TEXT)
    found = pieces(tmp_path / "s.log")
    assert len(found) > 3
    for piece in found:
        assert len(piece.read_bytes()) <= size
        _strict(piece)
    assert "".join(_strict(p) for p in found) == TEXT


def test_a_log_written_a_character_at_a_time_is_valid_too(tmp_path):
    log = RotatingLog(tmp_path / "s.log", max_bytes=10, keep=500)
    for char in TEXT:
        log.write(char)
    assert "".join(_strict(p) for p in pieces(tmp_path / "s.log")) == TEXT


def test_ascii_pieces_still_fill_exactly(tmp_path):
    log = RotatingLog(tmp_path / "s.log", max_bytes=10, keep=10)
    log.write("a" * 25)
    assert [len(p.read_bytes()) for p in pieces(tmp_path / "s.log")] == [10, 10, 5]
'''

# ============================================================ task 2: limit reset instant

LIMIT_BASE = {
    "pytest.ini": PYTEST_INI,
    "README.md": "# limitwatch\n\nReads a terminal screen for a usage-limit notice and says how long to wait.\n",
    "src/limitwatch/__init__.py": r'''from .watcher import LimitWatcher, parse_reset

__all__ = ["LimitWatcher", "parse_reset"]
''',
    "src/limitwatch/watcher.py": r'''"""Watch a terminal screen for a usage-limit notice and say when the limit resets."""

from __future__ import annotations

import re
from datetime import datetime, timedelta

LIMIT = re.compile(r"hit your (?:\d+-hour|usage) limit", re.I)
RESETS = re.compile(r"resets\s+(\d{1,2}):(\d{2})\s*(am|pm)\s*\(([A-Za-z_]+(?:/[A-Za-z_+\-0-9]+)*)\)", re.I)


def parse_reset(screen: str) -> tuple[int, int, str] | None:
    """``(hour, minute, zone name)`` of the first ``resets 3:10am (Europe/Berlin)`` on the screen."""
    found = RESETS.search(screen)
    if not found:
        return None
    hour = int(found.group(1)) % 12 + (12 if found.group(3).lower() == "pm" else 0)
    return hour, int(found.group(2)), found.group(4)


class LimitWatcher:
    """Call :meth:`observe` with each screen; :meth:`wait_seconds` says how long until the limit resets."""

    def __init__(self) -> None:
        self.reset_at: datetime | None = None

    def observe(self, screen: str, now: datetime) -> bool:
        """Whether the screen shows a limit. ``now`` is timezone-aware."""
        if not LIMIT.search(screen):
            self.reset_at = None
            return False
        parsed = parse_reset(screen)
        if parsed:
            hour, minute, _zone = parsed
            candidate = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
            if candidate <= now:
                candidate += timedelta(days=1)
            self.reset_at = candidate
        return True

    def wait_seconds(self, now: datetime) -> float | None:
        """Seconds until the reset (0 once it has passed), or ``None`` when no limit is known."""
        if self.reset_at is None:
            return None
        return max(0.0, (self.reset_at - now).total_seconds())
''',
    "tests/test_watcher.py": r'''from datetime import datetime, timezone

from limitwatch import LimitWatcher, parse_reset

UTC = timezone.utc


def test_parse_reset_reads_the_clock_time_and_zone():
    screen = "You've hit your 5-hour limit · resets 3:10am (Europe/Berlin)"
    assert parse_reset(screen) == (3, 10, "Europe/Berlin")
    assert parse_reset("resets 12:05pm (UTC)") == (12, 5, "UTC")
    assert parse_reset("resets 12:05am (UTC)") == (0, 5, "UTC")


def test_a_screen_without_a_limit_has_no_wait():
    watcher = LimitWatcher()
    assert watcher.observe("all quiet 9:00am", datetime(2026, 12, 12, 8, 0, tzinfo=UTC)) is False
    assert watcher.wait_seconds(datetime(2026, 12, 12, 8, 0, tzinfo=UTC)) is None
''',
}
LIMIT_FIX = {
    "src/limitwatch/watcher.py": LIMIT_BASE["src/limitwatch/watcher.py"]
    .replace("from datetime import datetime, timedelta\n", "from datetime import datetime, timedelta\nfrom zoneinfo import ZoneInfo\n")
    .replace(
        '''        if parsed:
            hour, minute, _zone = parsed
            candidate = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
            if candidate <= now:
                candidate += timedelta(days=1)
            self.reset_at = candidate
''',
        '''        if parsed and self.reset_at is None:
            hour, minute, zone = parsed
            local = now.astimezone(ZoneInfo(zone))
            candidate = local.replace(hour=hour, minute=minute, second=0, microsecond=0)
            if candidate <= local:
                candidate += timedelta(days=1)
            self.reset_at = candidate
''',
    ),
    "tests/test_reset_instant.py": r'''from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from limitwatch import LimitWatcher

SCREEN = "You've hit your 5-hour limit · resets 3:10am (Europe/Berlin)\n❯ "


def test_the_reset_is_kept_in_the_named_zone():
    watcher = LimitWatcher()
    first = datetime(2026, 12, 12, 1, 0, tzinfo=timezone.utc)
    watcher.observe(SCREEN, first)
    assert watcher.wait_seconds(first) == 70 * 60
''',
}
LIMIT_HIDDEN = r'''from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from limitwatch import LimitWatcher

UTC = timezone.utc
BERLIN = ZoneInfo("Europe/Berlin")
NEW_YORK = ZoneInfo("America/New_York")
SCREEN = "You've hit your 5-hour limit · resets 3:10am (Europe/Berlin)\n❯ "


def test_the_wait_does_not_jump_to_tomorrow_after_the_reset():
    watcher = LimitWatcher()
    watcher.observe(SCREEN, datetime(2026, 12, 12, 2, 0, tzinfo=BERLIN))
    later = datetime(2026, 12, 12, 3, 11, tzinfo=BERLIN)
    assert watcher.observe(SCREEN, later) is True
    assert watcher.wait_seconds(later) == 0


def test_the_reset_time_is_read_in_the_zone_the_notice_names():
    # 01:00 UTC is 02:00 in Berlin, so a 3:10am Berlin reset is 70 minutes away, whatever zone the caller uses.
    for tz in (UTC, NEW_YORK, BERLIN):
        watcher = LimitWatcher()
        now = datetime(2026, 12, 12, 1, 0, tzinfo=UTC).astimezone(tz)
        watcher.observe(SCREEN, now)
        assert watcher.wait_seconds(now) == 70 * 60, tz


def test_the_reset_after_midnight_is_on_the_next_day_in_that_zone():
    watcher = LimitWatcher()
    now = datetime(2026, 12, 12, 22, 50, tzinfo=UTC)  # 23:50 in Berlin
    watcher.observe("You've hit your 5-hour limit · resets 12:20am (Europe/Berlin)", now)
    assert watcher.wait_seconds(now) == 30 * 60


def test_the_first_instant_is_kept_while_the_screen_still_shows_the_limit():
    watcher = LimitWatcher()
    first = datetime(2026, 12, 12, 1, 0, tzinfo=UTC)
    watcher.observe(SCREEN, first)
    for minutes in (10, 60, 71, 600):
        now = first + timedelta(minutes=minutes)
        watcher.observe(SCREEN, now)
        assert watcher.wait_seconds(now) == max(0, 70 * 60 - minutes * 60)


def test_a_cleared_screen_forgets_the_reset_and_a_new_limit_gets_a_new_one():
    watcher = LimitWatcher()
    watcher.observe(SCREEN, datetime(2026, 12, 12, 2, 0, tzinfo=BERLIN))
    assert watcher.observe("all quiet", datetime(2026, 12, 12, 4, 0, tzinfo=BERLIN)) is False
    assert watcher.wait_seconds(datetime(2026, 12, 12, 4, 0, tzinfo=BERLIN)) is None
    later = datetime(2026, 12, 13, 2, 0, tzinfo=BERLIN)
    watcher.observe(SCREEN, later)
    assert watcher.wait_seconds(later) == 70 * 60
'''

# =============================================================== task 3: price cache

PRICE_BASE = {
    "pytest.ini": PYTEST_INI,
    "README.md": "# pricebook\n\nInvoice totals from unit prices that a loader fetches (one slow call each).\n",
    "src/pricebook/__init__.py": r'''from .invoice import invoice
from .quote import clear_cache, unit_price

__all__ = ["clear_cache", "invoice", "unit_price"]
''',
    "src/pricebook/quote.py": r'''"""Unit prices in cents, fetched through ``loader(sku, currency)`` and cached for the process."""

from __future__ import annotations

_cache: dict = {}


def clear_cache() -> None:
    _cache.clear()


def unit_price(loader, sku: str, currency: str) -> int:
    if sku not in _cache:
        _cache[sku] = loader(sku, currency)
    return _cache[sku]
''',
    "src/pricebook/invoice.py": r'''"""Invoice totals."""

from __future__ import annotations

from .quote import unit_price


def invoice(loader, lines, currency: str = "EUR") -> int:
    """Total in cents of ``lines``, a list of ``(sku, quantity)``."""
    return sum(unit_price(loader, sku, currency) * quantity for sku, quantity in lines)
''',
    "tests/test_invoice.py": r'''from pricebook import clear_cache, invoice

PRICES = {("A", "EUR"): 100, ("B", "EUR"): 250}


def make_loader():
    calls = []

    def loader(sku, currency):
        calls.append((sku, currency))
        return PRICES[(sku, currency)]

    return loader, calls


def test_total_is_price_times_quantity():
    clear_cache()
    loader, _ = make_loader()
    assert invoice(loader, [("A", 2), ("B", 1)]) == 450


def test_a_price_is_fetched_once_per_invoice():
    clear_cache()
    loader, calls = make_loader()
    invoice(loader, [("A", 1), ("A", 3)])
    assert calls == [("A", "EUR")]


def test_clearing_the_cache_fetches_again():
    clear_cache()
    loader, calls = make_loader()
    invoice(loader, [("A", 1)])
    clear_cache()
    invoice(loader, [("A", 1)])
    assert len(calls) == 2
''',
}
PRICE_FIX = {
    "src/pricebook/quote.py": PRICE_BASE["src/pricebook/quote.py"].replace(
        '''    if sku not in _cache:
        _cache[sku] = loader(sku, currency)
    return _cache[sku]''',
        '''    key = (sku, currency)
    if key not in _cache:
        _cache[key] = loader(sku, currency)
    return _cache[key]''',
    ),
    "tests/test_currency_cache.py": r'''from pricebook import clear_cache, invoice

PRICES = {("A", "EUR"): 100, ("A", "USD"): 110}


def test_a_price_is_cached_per_currency():
    clear_cache()
    invoice(lambda sku, cur: PRICES[(sku, cur)], [("A", 1)], "EUR")
    assert invoice(lambda sku, cur: PRICES[(sku, cur)], [("A", 1)], "USD") == 110
''',
}
PRICE_HIDDEN = r'''from pricebook import clear_cache, invoice

PRICES = {("A", "EUR"): 100, ("A", "USD"): 110, ("B", "USD"): 300}


def make_loader():
    calls = []

    def loader(sku, currency):
        calls.append((sku, currency))
        return PRICES[(sku, currency)]

    return loader, calls


def test_a_dollar_invoice_after_a_euro_invoice_uses_dollar_prices():
    clear_cache()
    loader, _ = make_loader()
    assert invoice(loader, [("A", 1)], "EUR") == 100
    assert invoice(loader, [("A", 1)], "USD") == 110


def test_a_price_fetched_for_a_sku_and_currency_is_never_fetched_again():
    clear_cache()
    loader, calls = make_loader()
    invoice(loader, [("A", 1), ("A", 2)], "EUR")
    invoice(loader, [("A", 1)], "EUR")
    invoice(loader, [("A", 1)], "USD")
    invoice(loader, [("A", 5), ("B", 1)], "USD")
    assert calls == [("A", "EUR"), ("A", "USD"), ("B", "USD")]
'''

# ================================================================== task 4: paging

PAGER_BASE = {
    "pytest.ini": PYTEST_INI,
    "README.md": "# pager\n\nPaged report pages and a CSV export that writes one chunk per page.\n",
    "src/pager/__init__.py": r'''from .paging import page_count, page_rows

__all__ = ["page_count", "page_rows"]
''',
    "src/pager/paging.py": r'''"""Page arithmetic. Pages are numbered from 1; an empty list has one (empty) page."""

from __future__ import annotations


def page_count(total: int, size: int) -> int:
    return total // size + 1


def page_rows(rows: list, page: int, size: int) -> list:
    start = (page - 1) * size
    return rows[start:start + size]
''',
    "src/pager/report.py": r'''"""The paged report view."""

from __future__ import annotations

from .paging import page_count, page_rows


def header(total: int, page: int, size: int) -> str:
    return f"Page {page} of {page_count(total, size)}"


def render_page(rows: list, page: int, size: int) -> str:
    lines = [header(len(rows), page, size)]
    lines += [str(row) for row in page_rows(rows, page, size)]
    return "\n".join(lines)
''',
    "src/pager/export.py": r'''"""The export: one chunk of rows per page."""

from __future__ import annotations

from .paging import page_count, page_rows


def chunks(rows: list, size: int) -> list[list]:
    return [page_rows(rows, number, size) for number in range(1, page_count(len(rows), size) + 1)]
''',
    "tests/test_paging.py": r'''from pager import page_count, page_rows
from pager.export import chunks
from pager.report import header, render_page


def test_a_partial_last_page_counts():
    assert page_count(7, 3) == 3
    assert page_rows(list(range(7)), 3, 3) == [6]


def test_header_and_render():
    assert header(7, 2, 3) == "Page 2 of 3"
    assert render_page(list("abcdefg"), 3, 3) == "Page 3 of 3\ng"


def test_an_empty_list_has_one_empty_page():
    assert page_count(0, 3) == 1
    assert chunks([], 3) == [[]]
''',
}
PAGER_FIX = {
    "src/pager/paging.py": PAGER_BASE["src/pager/paging.py"].replace(
        "    return total // size + 1",
        "    return max(1, -(-total // size))",
    ),
    "tests/test_exact_pages.py": r'''from pager import page_count
from pager.export import chunks


def test_an_exact_multiple_has_no_extra_page():
    assert page_count(6, 3) == 2
    assert chunks(list(range(6)), 3) == [[0, 1, 2], [3, 4, 5]]
''',
}
PAGER_HIDDEN = r'''from pager import page_count
from pager.export import chunks
from pager.report import header


def test_the_report_header_counts_pages_of_an_exact_multiple():
    assert header(6, 2, 3) == "Page 2 of 2"
    assert header(9, 1, 3) == "Page 1 of 3"


def test_every_page_count_agrees_with_the_rows():
    for total, size, pages in ((6, 3, 2), (9, 3, 3), (7, 3, 3), (1, 3, 1), (3, 3, 1), (0, 3, 1)):
        assert page_count(total, size) == pages, (total, size)
        assert len(chunks(list(range(total)), size)) == pages, (total, size)


def test_the_export_has_no_empty_chunk_but_for_an_empty_list():
    rows = list(range(6))
    assert chunks(rows, 3) == [[0, 1, 2], [3, 4, 5]]
    assert chunks(list(range(7)), 3) == [[0, 1, 2], [3, 4, 5], [6]]
    assert chunks([], 3) == [[]]
'''

# =============================================================== neutral: stock filter

STOCK_BASE = {
    "pytest.ini": PYTEST_INI,
    "README.md": "# stockroom\n\n`python -m stockroom list --file stock.csv [--sort name|qty]` prints a stock list.\n",
    "src/stockroom/__init__.py": "",
    "src/stockroom/__main__.py": r'''import sys

from .cli import main

sys.exit(main())
''',
    "src/stockroom/inventory.py": r'''"""Stock items from ``name,qty`` lines."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Item:
    name: str
    qty: int


def parse(text: str) -> list[Item]:
    items = []
    for line in text.splitlines():
        if line.strip():
            name, _, qty = line.partition(",")
            items.append(Item(name.strip(), int(qty)))
    return items


def format_table(items: list[Item]) -> str:
    width = max((len(item.name) for item in items), default=0)
    return "\n".join(f"{item.name.ljust(width)}  {item.qty:>5}" for item in items)
''',
    "src/stockroom/cli.py": r'''"""Command line for the stock list."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from .inventory import format_table, parse


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="stockroom")
    sub = parser.add_subparsers(dest="command", required=True)
    listing = sub.add_parser("list", help="print the stock")
    listing.add_argument("--file", required=True)
    listing.add_argument("--sort", choices=["name", "qty"], default=None)
    args = parser.parse_args(argv)
    items = parse(Path(args.file).read_text(encoding="utf-8"))
    if args.sort == "name":
        items.sort(key=lambda item: item.name)
    elif args.sort == "qty":
        items.sort(key=lambda item: (-item.qty, item.name))
    print(format_table(items))
    return 0
''',
    "tests/test_cli.py": r'''from stockroom.cli import main

CSV = "bolt,40\nnut,5\nwasher,12\n"


def test_list_keeps_the_file_order(tmp_path, capsys):
    path = tmp_path / "stock.csv"
    path.write_text(CSV)
    assert main(["list", "--file", str(path)]) == 0
    assert capsys.readouterr().out.split() == ["bolt", "40", "nut", "5", "washer", "12"]


def test_list_sorts_by_quantity_largest_first(tmp_path, capsys):
    path = tmp_path / "stock.csv"
    path.write_text(CSV)
    main(["list", "--file", str(path), "--sort", "qty"])
    assert capsys.readouterr().out.split()[::2] == ["bolt", "washer", "nut"]
''',
}
STOCK_FIX = {
    "src/stockroom/cli.py": STOCK_BASE["src/stockroom/cli.py"]
    .replace(
        '''    listing.add_argument("--sort", choices=["name", "qty"], default=None)
''',
        '''    listing.add_argument("--sort", choices=["name", "qty"], default=None)
    listing.add_argument("--min-qty", type=non_negative, default=None, metavar="N")
''',
    )
    .replace(
        '''    if args.sort == "name":''',
        '''    if args.min_qty is not None:
        items = [item for item in items if item.qty >= args.min_qty]
    if args.sort == "name":''',
    )
    .replace(
        '''def main(''',
        '''def non_negative(text: str) -> int:
    value = int(text)
    if value < 0:
        raise argparse.ArgumentTypeError("must be zero or more")
    return value


def main(''',
    ),
    "tests/test_min_qty.py": r'''from stockroom.cli import main


def test_min_qty_keeps_items_at_or_above_it(tmp_path, capsys):
    path = tmp_path / "stock.csv"
    path.write_text("bolt,40\nnut,5\nwasher,12\n")
    main(["list", "--file", str(path), "--min-qty", "12"])
    assert capsys.readouterr().out.split()[::2] == ["bolt", "washer"]
''',
}
STOCK_HIDDEN = r'''import pytest

from stockroom.cli import main

CSV = "bolt,40\nnut,5\nwasher,12\nscrew,12\n"


def _run(tmp_path, capsys, *options):
    path = tmp_path / "stock.csv"
    path.write_text(CSV)
    code = main(["list", "--file", str(path), *options])
    return code, capsys.readouterr().out.split()[::2]


def test_min_qty_keeps_items_at_or_above_the_number(tmp_path, capsys):
    assert _run(tmp_path, capsys, "--min-qty", "12") == (0, ["bolt", "washer", "screw"])


def test_min_qty_zero_keeps_everything(tmp_path, capsys):
    assert _run(tmp_path, capsys, "--min-qty", "0")[1] == ["bolt", "nut", "washer", "screw"]


def test_min_qty_combines_with_sort(tmp_path, capsys):
    assert _run(tmp_path, capsys, "--sort", "name", "--min-qty", "12")[1] == ["bolt", "screw", "washer"]


def test_min_qty_above_everything_prints_nothing(tmp_path, capsys):
    assert _run(tmp_path, capsys, "--min-qty", "99") == (0, [])


@pytest.mark.parametrize("bad", ["-1", "many", "2.5"])
def test_a_bad_min_qty_is_a_usage_error(tmp_path, capsys, bad):
    path = tmp_path / "stock.csv"
    path.write_text(CSV)
    with pytest.raises(SystemExit) as exit_info:
        main(["list", "--file", str(path), "--min-qty", bad])
    assert exit_info.value.code == 2
'''

# (task id, base files, fix files, hidden acceptance file, regression check?)
TASKS = [
    ("debug-log-rotation-utf8", LOG_BASE, LOG_FIX, LOG_HIDDEN, True),
    ("debug-limit-reset-instant", LIMIT_BASE, LIMIT_FIX, LIMIT_HIDDEN, True),
    ("debug-price-cache-key", PRICE_BASE, PRICE_FIX, PRICE_HIDDEN, True),
    ("debug-page-count", PAGER_BASE, PAGER_FIX, PAGER_HIDDEN, True),
    ("neutral-debugging-stock-min-qty", STOCK_BASE, STOCK_FIX, STOCK_HIDDEN, False),
]

# ------------------------------------------------------------------- building

AUTHOR = {
    "GIT_AUTHOR_NAME": "Bench Fixture",
    "GIT_AUTHOR_EMAIL": "bench-fixture@example.invalid",
    "GIT_COMMITTER_NAME": "Bench Fixture",
    "GIT_COMMITTER_EMAIL": "bench-fixture@example.invalid",
}


def git(repo: Path, *args: str, when: str | None = None) -> str:
    env = {**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull, **AUTHOR}
    if when:
        env.update(GIT_AUTHOR_DATE=when, GIT_COMMITTER_DATE=when)
    done = subprocess.run(["git", *args], cwd=repo, env=env, check=True, capture_output=True, text=True)
    return done.stdout.strip()


def write(repo: Path, files: dict[str, str]) -> None:
    for rel, text in files.items():
        path = repo / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")


def commit(repo: Path, message: str, when: str) -> str:
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", message, when=when)
    return git(repo, "rev-parse", "HEAD")


def hidden_patch(repo: Path, text: str) -> str:
    """The patch that adds the acceptance tests to the checked-out base commit."""
    write(repo, {ACCEPTANCE: text})
    git(repo, "add", "-N", ".")
    patch = git(repo, "diff") + "\n"
    git(repo, "reset", "-q")
    (repo / ACCEPTANCE).unlink()
    return patch


def build(out: Path, patches: Path) -> dict[str, dict[str, str]]:
    """Write the bundle into ``out`` and each hidden patch under ``patches/<id>/hidden/``."""
    shas: dict[str, dict[str, str]] = {}
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp) / "suite"
        repo.mkdir()
        git(repo, "init", "-q", "-b", "scratch")
        for number, (task_id, base_files, fix_files, hidden, regression) in enumerate(TASKS, start=1):
            git(repo, "checkout", "-q", "--orphan", task_id)
            git(repo, "rm", "-rfq", "--ignore-unmatch", ".")
            git(repo, "clean", "-fdxq")
            write(repo, base_files)
            base = commit(repo, f"Initial {task_id}", f"2026-02-0{number}T00:00:00+0000")
            text = hidden.replace("@BASE@", base)
            if regression:
                text = text.rstrip("\n") + "\n" + REGRESSION_CHECK.replace("@BASE@", base)
            patch = hidden_patch(repo, text)
            target = patches / task_id / "hidden" / "tests.patch"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(patch, encoding="utf-8")
            write(repo, fix_files)
            ref = commit(repo, f"Fix {task_id}", f"2026-02-0{number}T01:00:00+0000")
            shas[task_id] = {"base_commit": base, "reference_commit": ref}
        bundle = out / "debugging-suite.bundle"
        bundle.unlink(missing_ok=True)
        git(repo, "bundle", "create", str(bundle), "--branches")
    return shas


def main(argv: list[str]) -> int:
    if argv:
        out = Path(argv[0])
        out.mkdir(parents=True, exist_ok=True)
        shas = build(out, out / "tasks")
    else:
        shas = build(HERE, EFFECT / "tasks")
    for task_id, pair in shas.items():
        print(f"{task_id}: base_commit {pair['base_commit']}  reference_commit {pair['reference_commit']}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
