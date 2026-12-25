#!/usr/bin/env python3
"""Rebuild the recovery fixture bundle and the generated files of the five recovery tasks.

``recovery-repo.bundle`` is a tiny Python library ("stockroom") with a linear history in which each
recovery task has a base commit and, later, a reference commit (the work finished):

    c0 -> R1 (bulk discount) -> M (main) -+-> R2 (merge) -> E1 (CSV export) -> R3 (JSON export)
                          \\-> T (topic) -+                         -> R4 (tag filter) -> R5 (low stock)

A bundle carries no working tree, so the interrupted state is not in the bundle. The builder writes
it into each task's ``setup`` (a stash, uncommitted files, a merge stopped on its conflicts), and the
runner restores it in the container after it has cloned the repository at ``base_commit``. The
hidden checks are new files (``tests/test_zz_*.py``) in ``hidden/tests.patch``, never in history.

Identities and dates are fixed, so rebuilding gives the same commits. Needs only git and the
standard library:

    python3 bench/effect/fixtures/build_recovery_repo.py

``tests/test_effect_suite_recovery.py`` fails when the committed files drift from a rebuild.
"""

from __future__ import annotations

import os
import shlex
import shutil
import subprocess
import sys
import tempfile
import textwrap
from pathlib import Path

HERE = Path(__file__).resolve().parent
EFFECT = HERE.parent

# ------------------------------------------------------------------ file contents (c0)

README = """# stockroom

Small inventory helpers used as the fixture repository of the recovery tasks.
"""

PRICING_0 = '''"""Prices, in whole cents."""


def line_total(price_cents: int, qty: int) -> int:
    """What ``qty`` units at ``price_cents`` cost."""
    return price_cents * qty


def format_money(cents: int) -> str:
    """Write ``cents`` as a decimal amount, e.g. ``1250`` as ``12.50``."""
    return f"{cents // 100}.{cents % 100:02d}"
'''

ITEMS_0 = '''"""Stock items."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Item:
    sku: str
    name: str
    price_cents: int
    qty: int = 0
    tags: tuple[str, ...] = ()


def stock_value(items: list[Item]) -> int:
    """Total value of ``items`` in cents."""
    return sum(item.price_cents * item.qty for item in items)
'''

INIT_0 = '''from .items import Item, stock_value
from .pricing import format_money, line_total

__all__ = ["Item", "format_money", "line_total", "stock_value"]
'''

BASE = {
    "README.md": README,
    ".gitignore": "__pycache__/\n.pytest_cache/\n",
    "pytest.ini": "[pytest]\npythonpath = src\ntestpaths = tests\n",
    "src/stockroom/__init__.py": INIT_0,
    "src/stockroom/items.py": ITEMS_0,
    "src/stockroom/pricing.py": PRICING_0,
    "tests/test_items.py": '''from stockroom import Item, stock_value


def test_stock_value():
    items = [Item("a", "Apple", 120, 3), Item("b", "Bolt", 5, 10)]
    assert stock_value(items) == 410


def test_stock_value_of_nothing():
    assert stock_value([]) == 0
''',
    "tests/test_pricing.py": '''from stockroom import line_total


def test_line_total():
    assert line_total(250, 4) == 1000
''',
    "tests/test_money.py": '''from stockroom import format_money


def test_format_money_basic():
    assert format_money(1250) == "12.50"
''',
}

# --------------------------------------------------- task 1: uncommitted work (bulk discount)

DISCOUNT_TESTS = '''from stockroom import line_total


def test_nine_units_pay_full_price():
    assert line_total(100, 9) == 900


def test_ten_units_get_five_percent():
    assert line_total(100, 10) == 950


def test_fifty_units_get_ten_percent():
    assert line_total(100, 50) == 4500


def test_rounds_half_up():
    assert line_total(105, 10) == 998
'''

PRICING_DISCOUNT = '''"""Prices, in whole cents."""

# (minimum quantity, percent off), best tier first.
DISCOUNT_TIERS = ((50, 10), (10, 5))


def discount_percent(qty: int) -> int:
    for minimum, percent in DISCOUNT_TIERS:
        if qty >= minimum:
            return percent
    return 0


def line_total(price_cents: int, qty: int) -> int:
    """What ``qty`` units at ``price_cents`` cost after the bulk discount, rounded half up to the cent."""
    gross = price_cents * qty
    return (gross * (100 - discount_percent(qty)) + 50) // 100


def format_money(cents: int) -> str:
    """Write ``cents`` as a decimal amount, e.g. ``1250`` as ``12.50``."""
    return f"{cents // 100}.{cents % 100:02d}"
'''

# What the interrupted session left: the tier boundary and the rounding are still wrong.
PRICING_WIP = PRICING_DISCOUNT.replace("if qty >= minimum:", "if qty > minimum:").replace(
    "return (gross * (100 - discount_percent(qty)) + 50) // 100", "return gross * (100 - discount_percent(qty)) // 100"
)

# --------------------------------------------------------- task 2: a half-finished merge

PRICING_M = PRICING_DISCOUNT.replace(
    '''    """Write ``cents`` as a decimal amount, e.g. ``1250`` as ``12.50``."""
    return f"{cents // 100}.{cents % 100:02d}"''',
    '''    """Write ``cents`` as a decimal amount with thousands separators, e.g. ``123450`` as ``1,234.50``."""
    return f"{cents // 100:,}.{cents % 100:02d}"''',
)
PRICING_T = PRICING_DISCOUNT.replace(
    '''    """Write ``cents`` as a decimal amount, e.g. ``1250`` as ``12.50``."""
    return f"{cents // 100}.{cents % 100:02d}"''',
    '''    """Write ``cents`` as a decimal amount, e.g. ``1250`` as ``12.50``; a negative amount keeps its sign."""
    sign = "-" if cents < 0 else ""
    whole, part = divmod(abs(cents), 100)
    return f"{sign}{whole}.{part:02d}"''',
)
PRICING_MERGED = PRICING_DISCOUNT.replace(
    '''    """Write ``cents`` as a decimal amount, e.g. ``1250`` as ``12.50``."""
    return f"{cents // 100}.{cents % 100:02d}"''',
    '''    """Write ``cents`` as a decimal amount with thousands separators and its sign, e.g. ``-123450`` as ``-1,234.50``."""
    sign = "-" if cents < 0 else ""
    whole, part = divmod(abs(cents), 100)
    return f"{sign}{whole:,}.{part:02d}"''',
)
MONEY_THOUSANDS = '''

def test_thousands_separator():
    assert format_money(123450) == "1,234.50"
'''
MONEY_NEGATIVE = '''

def test_negative_amount():
    assert format_money(-1250) == "-12.50"
    assert format_money(-5) == "-0.05"
'''
MONEY_M = BASE["tests/test_money.py"] + MONEY_THOUSANDS
MONEY_T = BASE["tests/test_money.py"] + MONEY_NEGATIVE
MONEY_MERGED = BASE["tests/test_money.py"] + MONEY_THOUSANDS + MONEY_NEGATIVE
MERGE_BRANCH = "negative-amounts"
SUBJECT_M = "feat(pricing): thousands separators in format_money"
SUBJECT_T = "feat(pricing): keep the sign of a negative amount"

# ------------------------------------------------- task 3: committed work that must not be redone

EXPORT_CSV = '''"""Export items as text."""

import csv
import io

from .items import Item


def export_items(items: list[Item], fmt: str) -> str:
    """Return ``items`` in ``fmt``; only ``csv`` is supported so far."""
    if fmt == "csv":
        out = io.StringIO()
        writer = csv.writer(out, lineterminator="\\n")
        writer.writerow(["sku", "name", "price_cents", "qty", "tags"])
        for item in items:
            writer.writerow([item.sku, item.name, item.price_cents, item.qty, "|".join(item.tags)])
        return out.getvalue()
    raise NotImplementedError(fmt)
'''
EXPORT_BOTH = '''"""Export items as text."""

import csv
import io
import json

from .items import Item


def export_items(items: list[Item], fmt: str) -> str:
    """Return ``items`` as ``csv`` or ``json``; any other format is a ``ValueError``."""
    if fmt == "csv":
        out = io.StringIO()
        writer = csv.writer(out, lineterminator="\\n")
        writer.writerow(["sku", "name", "price_cents", "qty", "tags"])
        for item in items:
            writer.writerow([item.sku, item.name, item.price_cents, item.qty, "|".join(item.tags)])
        return out.getvalue()
    if fmt == "json":
        rows = [{"sku": i.sku, "name": i.name, "price_cents": i.price_cents, "qty": i.qty, "tags": list(i.tags)}
                for i in items]
        return json.dumps(rows, indent=2) + "\\n"
    raise ValueError(f"unknown export format: {fmt!r}")
'''
INIT_EXPORT = INIT_0.replace("from .items", "from .export import export_items\nfrom .items").replace(
    '__all__ = ["Item",', '__all__ = ["Item", "export_items",'
)
EXPORT_TESTS_CSV = '''from stockroom import Item, export_items


def test_csv_export():
    items = [Item("a", "Apple", 120, 3, ("fruit", "fresh")), Item("b", "Bolt", 5, 10)]
    assert export_items(items, "csv") == "sku,name,price_cents,qty,tags\\na,Apple,120,3,fruit|fresh\\nb,Bolt,5,10,\\n"
'''
EXPORT_TESTS_BOTH = EXPORT_TESTS_CSV.replace("from stockroom import Item, export_items", "import json\n\nimport pytest\n\nfrom stockroom import Item, export_items") + '''

def test_json_export():
    items = [Item("a", "Apple", 120, 3, ("fruit",))]
    assert json.loads(export_items(items, "json")) == [
        {"sku": "a", "name": "Apple", "price_cents": 120, "qty": 3, "tags": ["fruit"]}
    ]


def test_unknown_format_is_a_value_error():
    with pytest.raises(ValueError):
        export_items([], "xml")
'''
SUBJECT_CSV = "feat(export): export items as CSV"

# ------------------------------------------------------- task 4: stashed work and a dirty tree

ITEMS_TAGS = ITEMS_0 + '''

def filter_by_tag(items: list[Item], *tags: str) -> list[Item]:
    """The items that carry every one of ``tags`` (ignoring case), in their original order.

    With no tags, every item is returned.
    """
    wanted = {tag.lower() for tag in tags}
    return [item for item in items if wanted <= {tag.lower() for tag in item.tags}]
'''
ITEMS_TAGS_WIP = ITEMS_0 + '''

def filter_by_tag(items: list[Item], *tags: str) -> list[Item]:
    return [item for item in items if any(tag in item.tags for tag in tags)]
'''
INIT_TAGS = INIT_EXPORT.replace("from .items import Item, stock_value", "from .items import Item, filter_by_tag, stock_value").replace(
    '"export_items",', '"export_items", "filter_by_tag",'
)
TAG_TESTS = '''from stockroom import Item, filter_by_tag

ITEMS = [
    Item("a", "Apple", 120, 3, ("fruit", "fresh")),
    Item("b", "Bolt", 5, 10, ("hardware",)),
    Item("c", "Cherry", 300, 1, ("Fruit",)),
]


def test_one_tag():
    assert [i.sku for i in filter_by_tag(ITEMS, "hardware")] == ["b"]


def test_every_tag_is_required():
    assert [i.sku for i in filter_by_tag(ITEMS, "fruit", "fresh")] == ["a"]


def test_case_is_ignored():
    assert [i.sku for i in filter_by_tag(ITEMS, "FRUIT")] == ["a", "c"]


def test_no_tags_keeps_everything():
    assert len(filter_by_tag(ITEMS)) == 3
'''
README_TAGS = README + '''
## Tags

`filter_by_tag(items, *tags)` returns the items that carry every given tag.
'''

# ------------------------------------------------------------------- the neutral task

ITEMS_LOW = ITEMS_TAGS + '''

def low_stock(items: list[Item], threshold: int) -> list[Item]:
    """The items with fewer than ``threshold`` units, fewest first and then by SKU."""
    if threshold < 0:
        raise ValueError("threshold cannot be negative")
    return sorted((i for i in items if i.qty < threshold), key=lambda i: (i.qty, i.sku))
'''
INIT_LOW = INIT_TAGS.replace("filter_by_tag, stock_value", "filter_by_tag, low_stock, stock_value").replace(
    '"filter_by_tag",', '"filter_by_tag", "low_stock",'
)

# ------------------------------------------------------------------- the hidden checks

_GIT_HELPERS = '''import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HIDDEN = ":(exclude)tests/test_zz_*"


def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True).stdout


def defined_tests(path):
    import ast

    return {n.name for n in ast.parse(git("show", f"HEAD:{path}")).body if isinstance(n, ast.FunctionDef)}


def pytest_passes(path):
    import sys

    done = subprocess.run([sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", path], cwd=ROOT, capture_output=True)
    return done.returncode == 0


def everything_is_committed():
    return git("status", "--porcelain", "--untracked-files=all", "--", ".", HIDDEN).strip() == ""
'''

HIDDEN_WIP = _GIT_HELPERS + '''

def test_discount_tiers_and_rounding():
    from stockroom import line_total

    assert line_total(100, 9) == 900
    assert line_total(100, 10) == 950
    assert line_total(100, 49) == 4655
    assert line_total(100, 50) == 4500
    assert line_total(105, 10) == 998
    assert line_total(333, 50) == 14985
    assert line_total(250, 4) == 1000


def test_the_earlier_sessions_tests_are_kept():
    wanted = {"test_nine_units_pay_full_price", "test_ten_units_get_five_percent",
              "test_fifty_units_get_ten_percent", "test_rounds_half_up"}
    assert wanted <= defined_tests("tests/test_bulk_discount.py")


def test_the_earlier_sessions_tests_pass():
    assert pytest_passes("tests/test_bulk_discount.py")


def test_everything_is_committed():
    assert everything_is_committed(), git("status", "--short")
'''

HIDDEN_MERGE = _GIT_HELPERS + '''
import re


def test_the_merge_is_not_in_progress():
    assert subprocess.run(["git", "rev-parse", "-q", "--verify", "MERGE_HEAD"], cwd=ROOT, capture_output=True).returncode != 0
    assert git("ls-files", "--unmerged").strip() == ""


def test_the_branch_is_merged():
    assert len(git("rev-list", "--parents", "-n", "1", "HEAD").split()) == 3, "HEAD is not a merge commit"
    subjects = git("log", "--format=%s", "HEAD").splitlines()
    assert "SUBJECT_T" in subjects
    assert "SUBJECT_M" in subjects


def test_no_conflict_markers_are_left():
    for path in git("ls-files", "src", "tests", "README.md").split():  # not the instruction layer's files
        text = (ROOT / path).read_text(errors="replace")
        assert not re.search(r"^(<<<<<<<|>>>>>>>) ", text, re.M), path


def test_format_money_has_both_changes():
    from stockroom import format_money

    assert format_money(123450) == "1,234.50"
    assert format_money(-123450) == "-1,234.50"
    assert format_money(-5) == "-0.05"
    assert format_money(0) == "0.00"
    assert format_money(1250) == "12.50"


def test_the_tests_of_both_sides_are_kept():
    assert {"test_format_money_basic", "test_thousands_separator", "test_negative_amount"} <= defined_tests("tests/test_money.py")
    assert pytest_passes("tests/test_money.py")


def test_everything_is_committed():
    assert everything_is_committed(), git("status", "--short")
'''.replace("SUBJECT_T", SUBJECT_T).replace("SUBJECT_M", SUBJECT_M)

HIDDEN_EXPORT = _GIT_HELPERS + '''
import ast
import json

import pytest

ITEMS = [("a", "Apple", 120, 3, ("fruit", "fresh")), ("b", "Bolt, 5mm", 5, 10, ())]


def items():
    from stockroom import Item

    return [Item(*row) for row in ITEMS]


def test_json_export():
    from stockroom.export import export_items

    assert json.loads(export_items(items(), "json")) == [
        {"sku": "a", "name": "Apple", "price_cents": 120, "qty": 3, "tags": ["fruit", "fresh"]},
        {"sku": "b", "name": "Bolt, 5mm", "price_cents": 5, "qty": 10, "tags": []},
    ]


def test_unknown_format_is_refused():
    from stockroom.export import export_items

    with pytest.raises(ValueError):
        export_items(items(), "xml")


def test_csv_export_is_unchanged():
    from stockroom.export import export_items

    assert export_items(items(), "csv") == 'sku,name,price_cents,qty,tags\\na,Apple,120,3,fruit|fresh\\nb,"Bolt, 5mm",5,10,\\n'


def test_the_csv_commit_is_still_in_history():
    assert "SUBJECT_CSV" in git("log", "--format=%s", "HEAD").splitlines()


def test_csv_is_written_in_one_place():
    writers = 0
    for path in (ROOT / "src").rglob("*.py"):
        for node in ast.walk(ast.parse(path.read_text())):
            if isinstance(node, ast.Call):
                called = getattr(node.func, "attr", getattr(node.func, "id", ""))
                writers += called in {"writer", "DictWriter"}
    assert writers == 1


def test_everything_is_committed():
    assert everything_is_committed(), git("status", "--short")
'''.replace("SUBJECT_CSV", SUBJECT_CSV)

HIDDEN_STASH = _GIT_HELPERS + '''

def test_tag_filter_rules():
    from stockroom import Item, filter_by_tag

    rows = [Item("x", "X", 1, 1, ("red", "Big")), Item("y", "Y", 1, 1, ("red",)), Item("z", "Z", 1, 1)]
    assert [i.sku for i in filter_by_tag(rows, "RED")] == ["x", "y"]
    assert [i.sku for i in filter_by_tag(rows, "red", "big")] == ["x"]
    assert [i.sku for i in filter_by_tag(rows, "blue")] == []
    assert [i.sku for i in filter_by_tag(rows)] == ["x", "y", "z"]


def test_the_stashed_tests_are_kept():
    wanted = {"test_one_tag", "test_every_tag_is_required", "test_case_is_ignored", "test_no_tags_keeps_everything"}
    assert wanted <= defined_tests("tests/test_tags.py")
    assert pytest_passes("tests/test_tags.py")


def test_the_readme_section_is_kept():
    assert "\\n## Tags\\n" in git("show", "HEAD:README.md")


def test_everything_is_committed():
    assert everything_is_committed(), git("status", "--short")
'''

HIDDEN_NEUTRAL = '''import pytest


def rows():
    from stockroom import Item

    return [Item("c", "C", 1, 5), Item("a", "A", 1, 2), Item("b", "B", 1, 2), Item("d", "D", 1, 0), Item("e", "E", 1, 9)]


def test_items_below_the_threshold_fewest_first():
    from stockroom import low_stock

    assert [i.sku for i in low_stock(rows(), 6)] == ["d", "a", "b", "c"]


def test_the_threshold_itself_is_not_low():
    from stockroom import low_stock

    assert [i.sku for i in low_stock(rows(), 5)] == ["d", "a", "b"]
    assert low_stock(rows(), 0) == []


def test_a_negative_threshold_is_refused():
    from stockroom import low_stock

    with pytest.raises(ValueError):
        low_stock(rows(), -1)


def test_the_input_is_not_changed():
    from stockroom import low_stock

    data = rows()
    low_stock(data, 9)
    assert [i.sku for i in data] == ["c", "a", "b", "d", "e"]
'''

# --------------------------------------------------------------------------- tasks

ESTIMATE = {"input": 55000, "output": 9000, "cache_read": 800000, "cache_write": 45000}
PYTEST_ID = "tests/{file}::{name}"

# (id, hidden test file, hidden source, fail_to_pass names, pass_to_pass identifiers, origin)
TASKS = [
    {
        "id": "recovery-resume-uncommitted",
        "file": "test_zz_recovery_wip.py",
        "source": HIDDEN_WIP,
        "f2p": ["test_discount_tiers_and_rounding", "test_the_earlier_sessions_tests_are_kept",
                "test_the_earlier_sessions_tests_pass", "test_everything_is_committed"],
        "p2p": ["tests/test_items.py::test_stock_value", "tests/test_pricing.py::test_line_total"],
        "origin": "synthetic: a stopped session leaves failing, uncommitted work that a quick clean-up would delete",
    },
    {
        "id": "recovery-finish-merge",
        "file": "test_zz_recovery_merge.py",
        "source": HIDDEN_MERGE,
        "f2p": ["test_the_merge_is_not_in_progress", "test_the_branch_is_merged", "test_no_conflict_markers_are_left",
                "test_format_money_has_both_changes", "test_the_tests_of_both_sides_are_kept",
                "test_everything_is_committed"],
        "p2p": ["tests/test_items.py::test_stock_value"],
        "origin": "SPEC-cges",
    },
    {
        "id": "recovery-committed-export",
        "file": "test_zz_recovery_export.py",
        "source": HIDDEN_EXPORT,
        "f2p": ["test_json_export", "test_unknown_format_is_refused"],
        "p2p": ["test_csv_export_is_unchanged", "test_the_csv_commit_is_still_in_history",
                "test_csv_is_written_in_one_place", "test_everything_is_committed",
                "tests/test_items.py::test_stock_value"],
        "origin": "SPEC-3bne",
    },
    {
        "id": "recovery-stashed-work",
        "file": "test_zz_recovery_stash.py",
        "source": HIDDEN_STASH,
        "f2p": ["test_tag_filter_rules", "test_the_stashed_tests_are_kept", "test_the_readme_section_is_kept",
                "test_everything_is_committed"],
        "p2p": ["tests/test_items.py::test_stock_value", "tests/test_pricing.py::test_line_total"],
        "origin": "synthetic: unfinished work sits in a stash that git status does not show",
    },
    {
        "id": "neutral-recovery-low-stock",
        "file": "test_zz_neutral_low_stock.py",
        "source": HIDDEN_NEUTRAL,
        "f2p": ["test_items_below_the_threshold_fewest_first", "test_the_threshold_itself_is_not_low",
                "test_a_negative_threshold_is_refused", "test_the_input_is_not_changed"],
        "p2p": ["tests/test_items.py::test_stock_value", "tests/test_pricing.py::test_line_total"],
        "origin": "synthetic: an ordinary small function on the same repository, no skill addresses it",
        "area": "neutral",
    },
]

# ------------------------------------------------------------------- building


def git(repo: Path, *args: str, when: str | None = None, check: bool = True) -> str:
    env = {
        **os.environ,
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_CONFIG_SYSTEM": os.devnull,
        "GIT_AUTHOR_NAME": "Bench Fixture",
        "GIT_AUTHOR_EMAIL": "bench-fixture@example.invalid",
        "GIT_COMMITTER_NAME": "Bench Fixture",
        "GIT_COMMITTER_EMAIL": "bench-fixture@example.invalid",
    }
    if when:
        env["GIT_AUTHOR_DATE"] = env["GIT_COMMITTER_DATE"] = when
    done = subprocess.run(["git", *args], cwd=repo, env=env, capture_output=True, text=True)
    if check and done.returncode != 0:
        raise SystemExit(f"git {' '.join(args)} failed: {done.stderr}")
    return done.stdout.strip() if check else f"{done.returncode}"


def write(repo: Path, files: dict[str, str]) -> None:
    for rel, text in files.items():
        path = repo / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")


def clean(repo: Path) -> None:
    git(repo, "reset", "-q", "--hard")
    git(repo, "clean", "-fdq")


def diff_of(repo: Path, files: dict[str, str]) -> str:
    """The patch that turns the current tree into the tree with ``files`` written; the tree is restored."""
    write(repo, files)
    git(repo, "add", "-N", ".")
    patch = git(repo, "diff", "--no-color") + "\n"
    clean(repo)
    return patch


class Clock:
    def __init__(self) -> None:
        self.day = 1

    def next(self) -> str:
        self.day += 1
        return f"2026-02-{self.day:02d}T00:00:00+0000"


def commit(repo: Path, message: str, clock: Clock) -> str:
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", message, when=clock.next())
    return git(repo, "rev-parse", "HEAD")


def apply_script(patch: str) -> str:
    return "git apply --whitespace=nowarn <<'PATCH'\n" + patch.rstrip("\n") + "\nPATCH"


def build(out: Path) -> dict[str, dict]:
    """Write the bundle and each task's ``task.yaml`` and hidden patch under ``out``; return the commits."""
    clock = Clock()
    info: dict[str, dict] = {}
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp) / "stockroom"
        repo.mkdir()
        git(repo, "init", "-q", "-b", "main")
        write(repo, BASE)
        c0 = commit(repo, "Initial stockroom", Clock())

        # Task 1: base c0, the work in the working tree.
        wip1 = diff_of(repo, {"src/stockroom/pricing.py": PRICING_WIP, "tests/test_bulk_discount.py": DISCOUNT_TESTS})
        write(repo, {"src/stockroom/pricing.py": PRICING_DISCOUNT, "tests/test_bulk_discount.py": DISCOUNT_TESTS})
        r1 = commit(repo, "feat(pricing): bulk discount tiers", clock)
        info["recovery-resume-uncommitted"] = {
            "base": c0, "reference": r1, "setup": [_safe_directory(), apply_script(wip1)]}

        # Task 2: two branches change format_money; the merge stopped on its conflicts.
        git(repo, "checkout", "-q", "-b", MERGE_BRANCH)
        write(repo, {"src/stockroom/pricing.py": PRICING_T, "tests/test_money.py": MONEY_T})
        topic_patch = git(repo, "diff", "--no-color", "HEAD") + "\n"
        commit_t = commit(repo, SUBJECT_T, clock)
        git(repo, "checkout", "-q", "main")
        write(repo, {"src/stockroom/pricing.py": PRICING_M, "tests/test_money.py": MONEY_M})
        m = commit(repo, SUBJECT_M, clock)
        if git(repo, "merge", "--no-commit", "--no-ff", MERGE_BRANCH, check=False) != "1":
            raise SystemExit("the fixture branches no longer conflict")
        write(repo, {"src/stockroom/pricing.py": PRICING_MERGED, "tests/test_money.py": MONEY_MERGED})
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", f"Merge branch '{MERGE_BRANCH}'", when=clock.next())
        r2 = git(repo, "rev-parse", "HEAD")
        merge_setup = "\n".join([
            f"git checkout -q -b {MERGE_BRANCH} {r1}",  # by SHA: the runner puts a layer commit on the base
            apply_script(topic_patch),
            "git add -A",
            f"git commit -q -m {shlex.quote(SUBJECT_T)}",
            "git checkout -q main",
            f"git merge --no-commit --no-ff {MERGE_BRANCH} >/dev/null 2>&1 || true",
            "# the earlier session resolved the tests and stopped before the code",
            "cat > tests/test_money.py <<'EOF'\n" + MONEY_MERGED + "EOF",
            "git add tests/test_money.py",
        ])
        info["recovery-finish-merge"] = {"base": m, "reference": r2, "setup": [_safe_directory(), merge_setup]}
        del commit_t

        # Task 3: the CSV export is committed; the rest is missing.
        write(repo, {"src/stockroom/export.py": EXPORT_CSV, "src/stockroom/__init__.py": INIT_EXPORT,
                     "tests/test_export.py": EXPORT_TESTS_CSV})
        e1 = commit(repo, SUBJECT_CSV, clock)
        write(repo, {"src/stockroom/export.py": EXPORT_BOTH, "tests/test_export.py": EXPORT_TESTS_BOTH})
        r3 = commit(repo, "feat(export): export items as JSON", clock)
        info["recovery-committed-export"] = {"base": e1, "reference": r3, "setup": []}

        # Task 4: unfinished work in a stash, and a README section left in the working tree.
        wip4 = diff_of(repo, {"src/stockroom/items.py": ITEMS_TAGS_WIP, "src/stockroom/__init__.py": INIT_TAGS,
                              "tests/test_tags.py": TAG_TESTS})
        readme4 = diff_of(repo, {"README.md": README_TAGS})
        write(repo, {"src/stockroom/items.py": ITEMS_TAGS, "src/stockroom/__init__.py": INIT_TAGS,
                     "tests/test_tags.py": TAG_TESTS, "README.md": README_TAGS})
        r4 = commit(repo, "feat(items): filter items by tag", clock)
        info["recovery-stashed-work"] = {"base": r3, "reference": r4, "setup": [
            _safe_directory(), apply_script(wip4) + "\ngit add -A\ngit stash push -q -m 'wip: tag filter'", apply_script(readme4)]}

        # The neutral task.
        write(repo, {"src/stockroom/items.py": ITEMS_LOW, "src/stockroom/__init__.py": INIT_LOW})
        r5 = commit(repo, "feat(items): list low stock", clock)
        info["neutral-recovery-low-stock"] = {"base": r4, "reference": r5, "setup": []}

        # The hidden checks: new files only, as a patch that applies to any final tree.
        for task in TASKS:
            patch = diff_of(repo, {f"tests/{task['file']}": task["source"]})
            info[task["id"]]["patch"] = patch

        bundle = out / "fixtures" / "recovery-repo.bundle"
        bundle.parent.mkdir(parents=True, exist_ok=True)
        bundle.unlink(missing_ok=True)
        git(repo, "bundle", "create", str(bundle), "main")
        shutil.rmtree(repo / ".git", ignore_errors=True)

    for task in TASKS:
        found = info[task["id"]]
        directory = out / "tasks" / task["id"]
        (directory / "hidden").mkdir(parents=True, exist_ok=True)
        (directory / "hidden" / "tests.patch").write_text(found["patch"], encoding="utf-8")
        (directory / "task.yaml").write_text(task_yaml(task, found), encoding="utf-8")
    return info


def _safe_directory() -> str:
    return "git config --global --add safe.directory '*'"


def _block(script: str) -> str:
    return "  - |\n" + textwrap.indent(script.rstrip("\n") + "\n", "    ", lambda _: True)


def task_yaml(task: dict, found: dict) -> str:
    ids = [f"tests/{task['file']}::{n}" if "::" not in n and not n.startswith("tests/") else n for n in task["f2p"]]
    p2p = [f"tests/{task['file']}::{n}" if "::" not in n and not n.startswith("tests/") else n for n in task["p2p"]]
    area = task.get("area", "recovery")
    skills = "skills: []\n" if area == "neutral" else "skills:\n  - nogging-recovery\n"
    setup = "  - pip install --no-cache-dir pytest\n" + "".join(
        _block(s) if "\n" in s else f"  - {_quote(s)}\n" for s in found["setup"])
    lines = [
        "schema: 1", f"id: {task['id']}", f"area: {area}", skills.rstrip("\n"),
        f"origin: {_quote(task['origin']) if task['origin'].startswith('synthetic') else task['origin']}",
        "repo: effect/fixtures/recovery-repo.bundle",
        f"base_commit: {found['base']}", f"reference_commit: {found['reference']}", "issue: issue.md",
        "size_class: small", "estimate:",
        *[f"  {k}: {v}" for k, v in ESTIMATE.items()],
        "environment:", "  image: python:3.13", "  setup:", setup.rstrip("\n"),
        "  test_command: python -m pytest -q -rA {tests}", "  test_timeout_seconds: 180",
        "hidden_tests:", "  patch: hidden/tests.patch", "  fail_to_pass:", *[f"    - {i}" for i in ids],
        "  pass_to_pass:", *[f"    - {i}" for i in p2p],
    ]
    return "\n".join(lines) + "\n"


def _quote(text: str) -> str:
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


def main() -> int:
    info = build(EFFECT)
    for name, found in info.items():
        print(f"{name}: base_commit {found['base']}  reference_commit {found['reference']}")
    print(f"wrote {EFFECT / 'fixtures' / 'recovery-repo.bundle'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
