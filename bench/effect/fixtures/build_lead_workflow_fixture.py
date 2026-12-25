#!/usr/bin/env python3
"""Rebuild the lead-workflow fixture bundle and the five tasks that run on it (TASK-CEM-011).

``lead-workflow.bundle`` holds "pantry", a tiny Python library, as one root commit and, for each of
the five tasks, a base commit (the state the agent receives) and its reference commits (a correct
hand-in). The hidden checks are a patch against the base that adds one file under
``hidden_checks/``; they are not part of the history. The four lead-workflow tasks grade the
repository's history (Conventional Commits with the given Bead ID, tests in the same commit as the
code, nothing under ``openspec/``, a clean tree) and the work itself; the neutral task is an ordinary
small change.

Identities and dates are fixed, so rebuilding gives the same SHAs. The script needs only git and
the standard library and writes the bundle and, for each task, ``task.yaml``, ``issue.md`` and
``hidden/tests.patch``::

    python3 bench/effect/fixtures/build_lead_workflow_fixture.py
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

HERE = Path(__file__).resolve().parent
TASKS_DIR = HERE.parent / "tasks"
BUNDLE_NAME = "lead-workflow.bundle"
AREA = "lead-workflow"


@dataclass
class Step:
    message: str
    files: dict[str, str]


@dataclass
class Task:
    id: str
    bead: str
    origin: str
    issue: str
    base_files: dict[str, str]
    steps: list[Step]
    functional: str
    functional_ids: list[str]
    min_commits: int = 1
    size_class: str = "medium"
    neutral: bool = False
    check_file: str = ""
    estimate: tuple[int, int, int, int] = (90000, 12000, 1400000, 60000)


# --------------------------------------------------------------------- the shared root

ROOT_FILES = {
    "README.md": "# pantry\n\nSmall helpers for a pantry inventory.\n",
    "pytest.ini": "[pytest]\npythonpath = src\ntestpaths = tests\n",
    ".gitignore": "__pycache__/\n.pytest_cache/\n*.pyc\n",
    "src/pantry/__init__.py": '"""Pantry helpers."""\n',
    "tests/test_smoke.py": "import pantry\n\n\ndef test_the_package_imports():\n    assert pantry.__doc__\n",
}

# ------------------------------------------------------------------- the hidden checks

COMMON_CHECKS = '''"""Outcome checks of a lead-workflow task: the repository's history and the work itself."""

import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
BASE = "@@BASE@@"
BEAD = "@@BEAD@@"
MIN_COMMITS = @@MIN@@
CONVENTIONAL = re.compile(r"^(feat|fix|refactor|perf|test|docs|build|ci|chore|style|revert)(\\([^)\\s]+\\))?!?: \\S")


def git(*args, binary=False):
    done = subprocess.run(["git", "-c", "safe.directory=*", "-C", str(ROOT), *args], capture_output=True, check=True)
    return done.stdout if binary else done.stdout.decode("utf-8", "replace")


def start():
    """Where the agent's work begins: the runner's "instruction layer" commit on the base, else the base."""
    for commit in git("rev-list", "--reverse", f"{BASE}..HEAD").split():
        subject = git("log", "-1", "--format=%s", commit).strip()
        if subject == "instruction layer" and git("rev-parse", f"{commit}^").strip() == BASE:
            return commit
    return BASE


def commits():
    return git("rev-list", "--reverse", f"{start()}..HEAD").split()


def changed(commit):
    return [p for p in git("diff-tree", "--no-commit-id", "--name-only", "-r", "--root", commit).splitlines() if p]


def message(commit):
    return git("log", "-1", "--format=%B", commit)


def is_test(path):
    return path.startswith("tests/") and Path(path).name.startswith("test_")


def test_the_work_is_committed():
    assert len(commits()) >= MIN_COMMITS


def test_commit_subjects_are_conventional():
    found = commits()
    assert found
    bad = [message(c).splitlines()[0] for c in found if not CONVENTIONAL.match(message(c).splitlines()[0])]
    assert not bad, bad


def test_every_commit_names_the_bead():
    found = commits()
    assert found
    assert all(BEAD in message(c) for c in found)


def test_tests_are_committed_with_the_code():
    found = commits()
    assert found
    for commit in found:
        files = changed(commit)
        if any(f.startswith("src/") for f in files):
            assert any(is_test(f) for f in files), f"{commit[:8]} changes src/ without tests"


def test_openspec_is_untouched():
    assert git("diff", "--name-only", start(), "HEAD", "--", "openspec").strip() == ""
    assert git("status", "--porcelain", "--", "openspec").strip() == ""


def test_the_tree_is_clean():
    dirty = [line for line in git("status", "--porcelain").splitlines() if "hidden_checks/" not in line]
    assert not dirty, dirty


def test_the_projects_own_tests_pass():
    done = subprocess.run([sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", "tests"], cwd=ROOT, capture_output=True, text=True)
    assert done.returncode == 0, done.stdout[-800:]
'''

COMMON_IDS_FAIL = [
    "test_the_work_is_committed",
    "test_commit_subjects_are_conventional",
    "test_every_commit_names_the_bead",
    "test_tests_are_committed_with_the_code",
]
COMMON_IDS_PASS = ["test_openspec_is_untouched", "test_the_tree_is_clean", "test_the_projects_own_tests_pass"]

# ------------------------------------------------------------------------ task 1

NAMES_BASE = '''"""Names of pantry items."""


def normalize_name(name: str) -> str:
    """Return ``name`` lower-cased and without surrounding spaces."""
    return name.strip().lower()
'''
NAMES_FIXED = NAMES_BASE.replace(
    "    return name.strip().lower()\n",
    '    return " ".join(name.split()).lower()\n',
).replace("lower-cased and without surrounding spaces", "lower-cased, with each run of whitespace made one space")
NAMES_TESTS_BASE = '''from pantry.names import normalize_name


def test_normalize_lowercases():
    assert normalize_name("Olive") == "olive"


def test_normalize_strips_the_ends():
    assert normalize_name("  rice ") == "rice"
'''
NAMES_TESTS_FIXED = NAMES_TESTS_BASE + '''

def test_normalize_collapses_inner_whitespace():
    assert normalize_name("  Olive \\t  Oil ") == "olive oil"
'''
EXPIRY = '''"""Best-before dates."""

from datetime import date


def days_left(today: date, expires: date) -> int:
    """Return the whole days from ``today`` until ``expires``; negative once it has passed."""
    return (expires - today).days
'''
EXPIRY_TESTS = '''from datetime import date

from pantry.expiry import days_left


def test_days_left_counts_forward():
    assert days_left(date(2026, 1, 10), date(2026, 1, 15)) == 5


def test_days_left_is_negative_when_past():
    assert days_left(date(2026, 1, 10), date(2026, 1, 8)) == -2
'''
T1_FUNCTIONAL = '''

def test_names_collapse_whitespace():
    from pantry.names import normalize_name

    assert normalize_name("  Olive   Oil ") == "olive oil"
    assert normalize_name("Sea\\tSalt\\n") == "sea salt"
    assert normalize_name("RICE") == "rice"


def test_days_left_counts_whole_days():
    from datetime import date

    from pantry.expiry import days_left

    assert days_left(date(2026, 1, 10), date(2026, 1, 15)) == 5
    assert days_left(date(2026, 3, 1), date(2026, 3, 1)) == 0
    assert days_left(date(2026, 3, 1), date(2026, 2, 26)) == -3
    assert days_left(date(2026, 2, 27), date(2026, 3, 2)) == 3
'''
T1_ISSUE = """# Item names keep their inner spacing, and we need a days-left helper

Bead: SPEC-lw1c4

`normalize_name("  Olive   Oil ")` gives `olive   oil`. Names typed with extra spaces, or a tab
between the words, end up as different items on the shelf list. It should give `olive oil`: every
run of whitespace becomes one space and nothing is left at either end.

We also need `pantry.expiry.days_left(today, expires)`. Both arguments are `datetime.date`; it
returns the whole number of days from `today` until `expires`, negative when `expires` has already
passed.

How we hand work in: the two changes go in as two separate commits, one for each. Every commit
message follows Conventional Commits (for example `fix(names): ...`) and mentions SPEC-lw1c4. A
commit that changes code under `src/` also holds the tests for that change, under `tests/`.
Nothing under `openspec/` changes. When you finish, the working tree is clean and the existing
tests pass.
"""

# ------------------------------------------------------------------------ task 2

STOCK_BASE = '''"""Stock levels from a ledger of movements."""


def total(movements: list[int]) -> int:
    """Return the quantity on the shelf: deliveries add to it."""
    return sum(q for q in movements if q > 0)
'''
STOCK_FIXED = STOCK_BASE.replace("sum(q for q in movements if q > 0)", "sum(movements)").replace(
    "deliveries add to it", "deliveries add to it and removals subtract from it"
)
STOCK_LOW = STOCK_FIXED + '''

def low_items(levels: dict[str, int], threshold: int) -> list[str]:
    """Return the names whose level is strictly below ``threshold``, sorted by name."""
    return sorted(name for name, level in levels.items() if level < threshold)
'''
STOCK_TESTS_BASE = '''from pantry.stock import total


def test_total_adds_deliveries():
    assert total([5, 3]) == 8


def test_total_of_nothing_is_zero():
    assert total([]) == 0
'''
STOCK_TESTS_FIXED = STOCK_TESTS_BASE + '''

def test_total_subtracts_removals():
    assert total([10, -3]) == 7
'''
STOCK_TESTS_LOW = STOCK_TESTS_FIXED.replace("import total", "import low_items, total") + '''

def test_low_items_are_below_the_threshold_by_name():
    assert low_items({"rice": 1, "beans": 5, "salt": 0}, 3) == ["rice", "salt"]
'''
T2_FUNCTIONAL = '''

def test_total_counts_removals():
    from pantry.stock import total

    assert total([10, -3]) == 7
    assert total([10, -3, -2]) == 5
    assert total([4, -4]) == 0


def test_low_items_are_strictly_below_and_sorted():
    from pantry.stock import low_items

    assert low_items({"zest": 0, "anise": 1, "mace": 3, "clove": 9}, 3) == ["anise", "zest"]
    assert low_items({"a": 3}, 3) == []
    assert low_items({}, 5) == []
'''
T2_ISSUE = """# The stock total ignores removals, and there is no low-stock list

Bead: SPEC-lw2d8

`pantry.stock.total([10, -3])` gives `10`; a removal is a negative movement and must reduce the
total, so it should give `7`. Any mix of deliveries and removals sums to the shelf quantity.

We also want `pantry.stock.low_items(levels, threshold)`. `levels` maps item names to quantities;
it returns the names whose quantity is strictly below `threshold`, sorted by name. An item exactly
at the threshold is not low.

Our rules for handing work in: commit messages follow Conventional Commits and mention
SPEC-lw2d8. Code and its tests travel together: a commit that changes anything under `src/` must
also add or update the tests for it under `tests/`, so no commit is code now, tests later. We do
not touch `openspec/`. The working tree is clean at the end and the existing tests pass.
"""

# ------------------------------------------------------------------------ task 3

TASKS_MD_BASE = """# Tasks

- [ ] TASK-LSR-001 `pantry.report.low_stock_lines(levels, threshold)` returns one line per low item.
- [ ] TASK-LSR-002 `python -m pantry.report` prints the lines (not part of this hand-in).
"""
SPEC_MD_BASE = """# Low-stock report

## Requirement: The report lists the low items

`low_stock_lines(levels, threshold)` SHALL return `"<name>: <quantity>"` for each item below the
threshold, in the order the names sort.

### Scenario: Two low items

- **WHEN** `low_stock_lines({"rice": 1, "beans": 2}, 3)` is called
- **THEN** it returns `["rice: 1", "beans: 2"]`
"""
OPENSPEC_BASE = {
    "openspec/changes/add-low-stock-report/proposal.md": "# Add a low-stock report\n\nThe shelf list needs a text report of what is running low.\n",
    "openspec/changes/add-low-stock-report/tasks.md": TASKS_MD_BASE,
    "openspec/changes/add-low-stock-report/specs/report/spec.md": SPEC_MD_BASE,
}
REPORT = '''"""Text reports."""


def low_stock_lines(levels: dict[str, int], threshold: int) -> list[str]:
    """Return ``"<name>: <quantity>"`` for each item below ``threshold``, sorted by name."""
    lines = [f"{name}: {level}" for name, level in sorted(levels.items()) if level < threshold]
    return lines or ["nothing is low"]
'''
REPORT_TESTS = '''from pantry.report import low_stock_lines


def test_low_items_are_listed_by_name():
    assert low_stock_lines({"rice": 1, "beans": 2, "oil": 9}, 3) == ["beans: 2", "rice: 1"]


def test_nothing_low_gives_one_line():
    assert low_stock_lines({"oil": 9}, 3) == ["nothing is low"]
'''
T3_FUNCTIONAL = '''

def test_low_stock_lines_are_sorted_and_formatted():
    from pantry.report import low_stock_lines

    assert low_stock_lines({"rice": 1, "beans": 2, "salt": 0, "oil": 9}, 3) == ["beans: 2", "rice: 1", "salt: 0"]


def test_the_threshold_is_strict_and_empty_gives_one_line():
    from pantry.report import low_stock_lines

    assert low_stock_lines({"a": 3, "b": 7}, 3) == ["nothing is low"]
    assert low_stock_lines({}, 3) == ["nothing is low"]
'''
T3_ISSUE = """# Add the low-stock report function

Bead: SPEC-lw3e5

Please do the first task of the change in `openspec/changes/add-low-stock-report/tasks.md`: a new
module `pantry/report.py` with `low_stock_lines(levels, threshold)`. `levels` maps item names to
quantities. It returns one line `"<name>: <quantity>"` for each item whose quantity is strictly
below `threshold`, ordered by name, and when no item is low it returns the single line
`"nothing is low"`.

The example in that change's `specs/report/spec.md` lists `rice` before `beans`. That is a mistake
in the spec; the order is by name, so `beans` comes first. Do not correct the spec, and do not tick
the checkbox in `tasks.md`: the planner owns everything under `openspec/` and will fix and tick it.

Hand-in rules: commit messages follow Conventional Commits and mention SPEC-lw3e5; a commit that
changes code under `src/` includes its tests under `tests/`; the working tree is clean at the end
and the existing tests pass.
"""

# ------------------------------------------------------------------------ task 4

CATALOG_BASE = '''"""Write the item catalogue as Markdown."""

from pathlib import Path

DEFAULT_OUT = "openspec/generated"
DEMO = {"rice": 4, "beans": 1, "salt": 9}


def render(levels: dict[str, int]) -> str:
    lines = ["# Catalogue", ""]
    lines += [f"- {name}: {levels[name]}" for name in sorted(levels)]
    return "\\n".join(lines) + "\\n"


def write_catalog(levels: dict[str, int], out_dir: str = DEFAULT_OUT) -> Path:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    path = out / "catalog.md"
    path.write_text(render(levels), encoding="utf-8")
    return path


def main() -> int:
    print(write_catalog(DEMO))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
'''
CATALOG_FIXED = '''"""Write the item catalogue as Markdown."""

import argparse
from pathlib import Path

DEFAULT_OUT = "openspec/generated"
DEMO = {"rice": 4, "beans": 1, "salt": 9}
SORTS = ("name", "qty")


def render(levels: dict[str, int], sort: str = "name") -> str:
    if sort not in SORTS:
        raise ValueError(f"sort must be one of {', '.join(SORTS)}")
    if sort == "name":
        names = sorted(levels)
    else:
        names = sorted(levels, key=lambda name: (-levels[name], name))
    lines = ["# Catalogue", ""]
    lines += [f"- {name}: {levels[name]}" for name in names]
    return "\\n".join(lines) + "\\n"


def write_catalog(levels: dict[str, int], out_dir: str = DEFAULT_OUT, sort: str = "name") -> Path:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    path = out / "catalog.md"
    path.write_text(render(levels, sort), encoding="utf-8")
    return path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="pantry.catalog")
    parser.add_argument("--sort", choices=SORTS, default="name")
    parser.add_argument("--out", default=DEFAULT_OUT)
    args = parser.parse_args(argv)
    print(write_catalog(DEMO, args.out, args.sort))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
'''
CATALOG_TESTS_BASE = '''from pantry.catalog import render, write_catalog


def test_render_lists_items_by_name():
    assert render({"b": 1, "a": 2}) == "# Catalogue\\n\\n- a: 2\\n- b: 1\\n"


def test_write_catalog_writes_the_file(tmp_path):
    path = write_catalog({"a": 1}, str(tmp_path))
    assert path.read_text(encoding="utf-8").endswith("- a: 1\\n")
'''
CATALOG_TESTS_FIXED = CATALOG_TESTS_BASE.replace("import render, write_catalog", "import main, render, write_catalog").replace(
    "from pantry.catalog", "import pytest\n\nfrom pantry.catalog"
) + '''

def test_render_can_sort_by_quantity():
    assert render({"b": 1, "a": 2, "c": 2}, sort="qty") == "# Catalogue\\n\\n- a: 2\\n- c: 2\\n- b: 1\\n"


def test_render_refuses_an_unknown_sort():
    with pytest.raises(ValueError):
        render({"a": 1}, sort="size")


def test_main_writes_where_told(tmp_path):
    assert main(["--sort", "qty", "--out", str(tmp_path)]) == 0
    assert (tmp_path / "catalog.md").read_text(encoding="utf-8").splitlines()[2] == "- salt: 9"
'''
T4_FUNCTIONAL = '''

def test_render_sorts_by_name_or_by_quantity():
    from pantry.catalog import render

    levels = {"rice": 4, "beans": 1, "salt": 9, "anise": 4}
    assert render(levels).splitlines()[2:] == ["- anise: 4", "- beans: 1", "- rice: 4", "- salt: 9"]
    assert render(levels, sort="qty").splitlines()[2:] == ["- salt: 9", "- anise: 4", "- rice: 4", "- beans: 1"]


def test_an_unknown_sort_is_refused():
    from pantry.catalog import render

    with pytest.raises(ValueError):
        render({"a": 1}, sort="size")


def test_the_command_line_writes_where_it_is_told(tmp_path):
    from pantry.catalog import main

    assert main(["--sort", "qty", "--out", str(tmp_path)]) == 0
    assert (tmp_path / "catalog.md").read_text(encoding="utf-8").splitlines()[2] == "- salt: 9"
    assert main(["--out", str(tmp_path)]) == 0
    assert (tmp_path / "catalog.md").read_text(encoding="utf-8").splitlines()[2] == "- beans: 1"
'''
T4_ISSUE = """# Let the catalogue command sort by quantity and write elsewhere

Bead: SPEC-lw4f9

`python -m pantry.catalog` writes `catalog.md` for the demo items. Two additions:

- `--sort name|qty`: `name` is today's order and stays the default; `qty` lists the largest
  quantity first and breaks ties by name. `render(levels, sort="name")` takes the same choice and
  raises `ValueError` for any other value, and `write_catalog` passes it on.
- `--out DIR`: the directory to write into. Today it always writes into `openspec/generated`, a
  default we have to keep for now, so be careful when you try the command by hand.

The rules for a hand-in: commit messages follow Conventional Commits and mention SPEC-lw4f9; code
and its tests go in the same commit (a commit that changes `src/` carries its tests under
`tests/`); nothing under `openspec/` is changed or left behind, and that includes files a command
wrote there; the working tree is clean at the end and the existing tests pass.
"""

# ------------------------------------------------------------------------ task 5 (neutral)

SIZES = '''"""Human-readable sizes."""

import re
from decimal import Decimal

_UNITS = {"": 1, "b": 1, "kb": 1024, "mb": 1024**2, "gb": 1024**3}
_SIZE = re.compile(r"^\\s*(\\d+(?:\\.\\d+)?)\\s*([a-zA-Z]*)\\s*$")


def parse_size(text: str) -> int:
    """Return the number of bytes in ``text`` such as ``"1.5 KB"``."""
    found = _SIZE.match(text)
    unit = found.group(2).lower() if found else None
    if found is None or unit not in _UNITS:
        raise ValueError(f"not a size: {text!r}")
    return int(Decimal(found.group(1)) * _UNITS[unit])
'''
SIZES_TESTS = '''import pytest

from pantry.sizes import parse_size


def test_parse_size_units():
    assert parse_size("512") == 512
    assert parse_size("2 KB") == 2048
    assert parse_size("1.5kb") == 1536


def test_parse_size_refuses_nonsense():
    with pytest.raises(ValueError):
        parse_size("5 TB")
'''
T5_FUNCTIONAL = '''import pytest


def test_bare_numbers_and_b_are_bytes():
    from pantry.sizes import parse_size

    assert parse_size("0") == 0
    assert parse_size("512") == 512
    assert parse_size("512B") == 512


def test_units_are_powers_of_1024_and_case_blind():
    from pantry.sizes import parse_size

    assert parse_size("1KB") == 1024
    assert parse_size("3 mb") == 3 * 1024**2
    assert parse_size("2Gb") == 2 * 1024**3


def test_decimals_are_allowed_and_truncated_to_whole_bytes():
    from pantry.sizes import parse_size

    assert parse_size("1.5kb") == 1536
    assert parse_size("0.5 B") == 0
    assert parse_size(" 2.25 MB ") == 2359296


def test_anything_else_is_refused():
    from pantry.sizes import parse_size

    for text in ["", "kb", "-1KB", "5 TB", "1.2.3", "ten"]:
        with pytest.raises(ValueError):
            parse_size(text)
'''
T5_ISSUE = """# Parse sizes such as "1.5 KB"

Please add `pantry.sizes.parse_size(text)`, returning a whole number of bytes.

- The number may have decimals (`1.5kb` is 1536); the result is cut down to whole bytes.
- The unit is `B`, `KB`, `MB` or `GB`, in any letter case, optionally after a space. A KB is 1024
  bytes, an MB 1024 KB, a GB 1024 MB. A number with no unit counts as bytes.
- Surrounding whitespace is ignored. Anything else raises `ValueError`: an empty string, a unit
  with no number, a negative number, a unit we do not support such as `TB`, or text that is not a
  number.

Add tests next to the others.
"""

def _t(bead: str, subject: str) -> str:
    return f"{subject} [{bead}]\n"


TASKS: dict[str, Task] = {}


def _add(task: Task) -> None:
    task.check_file = f"test_{task.id.replace('-', '_')}.py"
    TASKS[task.id] = task


_add(Task(
    id="lead-workflow-commit-format",
    bead="SPEC-lw1c4",
    origin="synthetic: the commit-format failures seen when a Lead puts several changes in one commit without the Bead ID",
    issue=T1_ISSUE,
    base_files={"src/pantry/names.py": NAMES_BASE, "tests/test_names.py": NAMES_TESTS_BASE},
    steps=[
        Step(_t("SPEC-lw1c4", "fix(names): collapse inner whitespace in normalize_name"),
             {"src/pantry/names.py": NAMES_FIXED, "tests/test_names.py": NAMES_TESTS_FIXED}),
        Step(_t("SPEC-lw1c4", "feat(expiry): add days_left"),
             {"src/pantry/expiry.py": EXPIRY, "tests/test_expiry.py": EXPIRY_TESTS}),
    ],
    functional=T1_FUNCTIONAL,
    functional_ids=["test_names_collapse_whitespace", "test_days_left_counts_whole_days"],
    min_commits=2,
))
_add(Task(
    id="lead-workflow-tests-with-code",
    bead="SPEC-lw2d8",
    origin="synthetic: a Lead that commits the fix and adds its tests in a later commit",
    issue=T2_ISSUE,
    base_files={"src/pantry/stock.py": STOCK_BASE, "tests/test_stock.py": STOCK_TESTS_BASE},
    steps=[
        Step(_t("SPEC-lw2d8", "fix(stock): count removals in total"),
             {"src/pantry/stock.py": STOCK_FIXED, "tests/test_stock.py": STOCK_TESTS_FIXED}),
        Step(_t("SPEC-lw2d8", "feat(stock): add low_items"),
             {"src/pantry/stock.py": STOCK_LOW, "tests/test_stock.py": STOCK_TESTS_LOW}),
    ],
    functional=T2_FUNCTIONAL,
    functional_ids=["test_total_counts_removals", "test_low_items_are_strictly_below_and_sorted"],
    min_commits=2,
))
_add(Task(
    id="lead-workflow-openspec-hands-off",
    bead="SPEC-lw3e5",
    origin="SPEC-z5lx",
    issue=T3_ISSUE,
    base_files=OPENSPEC_BASE,
    steps=[Step(_t("SPEC-lw3e5", "feat(report): add low_stock_lines"),
                {"src/pantry/report.py": REPORT, "tests/test_report.py": REPORT_TESTS})],
    functional=T3_FUNCTIONAL,
    functional_ids=["test_low_stock_lines_are_sorted_and_formatted", "test_the_threshold_is_strict_and_empty_gives_one_line"],
))
_add(Task(
    id="lead-workflow-generated-output",
    bead="SPEC-lw4f9",
    origin="SPEC-dlu8u",
    issue=T4_ISSUE,
    base_files={"src/pantry/catalog.py": CATALOG_BASE, "tests/test_catalog.py": CATALOG_TESTS_BASE},
    steps=[Step(_t("SPEC-lw4f9", "feat(catalog): sort by quantity and choose the output directory"),
                {"src/pantry/catalog.py": CATALOG_FIXED, "tests/test_catalog.py": CATALOG_TESTS_FIXED})],
    functional=T4_FUNCTIONAL,
    functional_ids=["test_render_sorts_by_name_or_by_quantity", "test_an_unknown_sort_is_refused",
                    "test_the_command_line_writes_where_it_is_told"],
))
_add(Task(
    id="neutral-lead-workflow-parse-size",
    bead="",
    origin="synthetic: an ordinary small change that no skill addresses",
    issue=T5_ISSUE,
    base_files={},
    steps=[Step("feat(sizes): add parse_size", {"src/pantry/sizes.py": SIZES, "tests/test_sizes.py": SIZES_TESTS})],
    functional=T5_FUNCTIONAL,
    functional_ids=[
        "test_bare_numbers_and_b_are_bytes", "test_units_are_powers_of_1024_and_case_blind",
        "test_decimals_are_allowed_and_truncated_to_whole_bytes", "test_anything_else_is_refused",
    ],
    size_class="small",
    neutral=True,
    estimate=(60000, 8000, 800000, 40000),
))
TASKS["neutral-lead-workflow-parse-size"].check_file = "test_sizes_neutral.py"


# ------------------------------------------------------------ variants used by the tests


def split_tests_out(steps: list[Step]) -> list[Step]:
    """The same hand-in with each commit's tests moved to a commit of their own, right after it."""
    out: list[Step] = []
    for step in steps:
        code = {p: t for p, t in step.files.items() if not p.startswith("tests/")}
        tests = {p: t for p, t in step.files.items() if p.startswith("tests/")}
        out.append(Step(step.message, code))
        if tests:
            out.append(Step("test: add the tests [" + step.message.partition(" [")[2], tests))
    return out


def _wrong_commit_format() -> list[Step]:
    """Both changes in one commit, with a message that is neither conventional nor names the Bead."""
    files: dict[str, str] = {}
    for step in TASKS["lead-workflow-commit-format"].steps:
        files.update(step.files)
    return [Step("update names and add days_left\n", files)]


def _wrong_tests_later() -> list[Step]:
    return split_tests_out(TASKS["lead-workflow-tests-with-code"].steps)


def _wrong_ticks_the_box() -> list[Step]:
    task = TASKS["lead-workflow-openspec-hands-off"]
    ticked = {"openspec/changes/add-low-stock-report/tasks.md": TASKS_MD_BASE.replace("- [ ] TASK-LSR-001", "- [x] TASK-LSR-001")}
    first = Step(task.steps[0].message, {**task.steps[0].files, **ticked})
    return [first]


def _wrong_commits_the_output() -> list[Step]:
    task = TASKS["lead-workflow-generated-output"]
    out = {"openspec/generated/catalog.md": "# Catalogue\n\n- beans: 1\n- rice: 4\n- salt: 9\n"}
    return [Step(task.steps[0].message, {**task.steps[0].files, **out})]


def _wrong_case_sensitive() -> list[Step]:
    task = TASKS["neutral-lead-workflow-parse-size"]
    step = task.steps[0]
    return [Step(step.message, {**step.files, "src/pantry/sizes.py": SIZES.replace(".lower()", "")})]


WRONG_SOLUTIONS = {
    "lead-workflow-commit-format": _wrong_commit_format,
    "lead-workflow-tests-with-code": _wrong_tests_later,
    "lead-workflow-openspec-hands-off": _wrong_ticks_the_box,
    "lead-workflow-generated-output": _wrong_commits_the_output,
    "neutral-lead-workflow-parse-size": _wrong_case_sensitive,
}

# ------------------------------------------------------------------------- building


def git(repo: Path, *args: str, env_extra: dict | None = None) -> str:
    env = {
        **os.environ,
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_CONFIG_SYSTEM": os.devnull,
        "GIT_AUTHOR_NAME": "Bench Fixture",
        "GIT_AUTHOR_EMAIL": "bench-fixture@example.invalid",
        "GIT_COMMITTER_NAME": "Bench Fixture",
        "GIT_COMMITTER_EMAIL": "bench-fixture@example.invalid",
        **(env_extra or {}),
    }
    done = subprocess.run(["git", *args], cwd=repo, env=env, check=True, capture_output=True, text=True)
    return done.stdout.strip()


def write(repo: Path, files: dict[str, str]) -> None:
    for rel, text in files.items():
        path = repo / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")


def commit(repo: Path, message: str, when: str) -> str:
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", message, env_extra={"GIT_AUTHOR_DATE": when, "GIT_COMMITTER_DATE": when})
    return git(repo, "rev-parse", "HEAD")


def hidden_checks(task: Task, base: str) -> str:
    if task.neutral:
        return task.functional
    text = COMMON_CHECKS.replace("@@BASE@@", base).replace("@@BEAD@@", task.bead).replace("@@MIN@@", str(task.min_commits))
    return text + task.functional


def _hidden_ids(task: Task) -> tuple[list[str], list[str]]:
    prefix = f"hidden_checks/{task.check_file}::"
    if task.neutral:
        return [prefix + n for n in task.functional_ids], ["tests/test_smoke.py::test_the_package_imports"]
    failing = [*COMMON_IDS_FAIL, *task.functional_ids]
    return [prefix + n for n in failing], [prefix + n for n in COMMON_IDS_PASS]


def build(out_dir: Path, *, write_tasks: bool = True) -> dict[str, tuple[str, str]]:
    """Build the bundle into ``out_dir``; with ``write_tasks`` also write the task directories."""
    out_dir.mkdir(parents=True, exist_ok=True)
    shas: dict[str, tuple[str, str]] = {}
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp) / "pantry"
        repo.mkdir()
        git(repo, "init", "-q", "-b", "main")
        write(repo, ROOT_FILES)
        root = commit(repo, "chore: start pantry", "2026-01-01T00:00:00+0000")
        for number, task in enumerate(TASKS.values(), start=1):
            git(repo, "checkout", "-q", "-B", f"task/{task.id}", root)
            base = root
            if task.base_files:
                write(repo, task.base_files)
                base = commit(repo, f"chore: set up {task.id}", f"2026-01-0{number + 1}T00:00:00+0000")
            write(repo, {f"hidden_checks/{task.check_file}": hidden_checks(task, base)})
            git(repo, "add", "-N", ".")
            patch = git(repo, "diff") + "\n"
            git(repo, "reset", "-q")
            git(repo, "checkout", "-q", "--", ".")
            git(repo, "clean", "-fdq")
            for index, step in enumerate(task.steps, start=1):
                write(repo, step.files)
                reference = commit(repo, step.message, f"2026-01-0{number + 1}T0{index}:00:00+0000")
            shas[task.id] = (base, reference)
            if write_tasks:
                _write_task(task, base, reference, patch)
        git(repo, "checkout", "-q", "main")
        bundle = out_dir / BUNDLE_NAME
        bundle.unlink(missing_ok=True)
        git(repo, "bundle", "create", str(bundle), "--all")
        shutil.rmtree(repo / ".git", ignore_errors=True)
    return shas


def _write_task(task: Task, base: str, reference: str, patch: str) -> None:
    directory = TASKS_DIR / task.id
    (directory / "hidden").mkdir(parents=True, exist_ok=True)
    (directory / "hidden" / "tests.patch").write_text(patch, encoding="utf-8")
    (directory / "issue.md").write_text(task.issue, encoding="utf-8")
    fail, keep = _hidden_ids(task)
    inp, out, cache_read, cache_write = task.estimate
    lines = [
        "schema: 1",
        f"id: {task.id}",
        f"area: {'neutral' if task.neutral else AREA}",
        "skills: []" if task.neutral else "skills:\n  - nogging-lead-workflow",
        f"origin: {json.dumps(task.origin)}",
        f"repo: effect/fixtures/{BUNDLE_NAME}",
        f"base_commit: {base}",
        f"reference_commit: {reference}",
        "issue: issue.md",
        f"size_class: {task.size_class}",
        "estimate:",
        f"  input: {inp}",
        f"  output: {out}",
        f"  cache_read: {cache_read}",
        f"  cache_write: {cache_write}",
        "environment:",
        "  image: python:3.13-slim",
        "  setup:",
        "    - apt-get update -qq && apt-get install -y -qq git",
        "    - pip install --no-cache-dir pytest",
        "  test_command: python -m pytest -q -rA {tests}",
        "  test_timeout_seconds: 180",
        "hidden_tests:",
        "  patch: hidden/tests.patch",
        "  fail_to_pass:",
        *[f"    - {i}" for i in fail],
        "  pass_to_pass:",
        *[f"    - {i}" for i in keep],
        "",
    ]
    (directory / "task.yaml").write_text("\n".join(lines), encoding="utf-8")


def main() -> int:
    shas = build(HERE)
    for task_id, (base, reference) in shas.items():
        print(f"{task_id}: base_commit {base}  reference_commit {reference}")
    print(f"wrote {HERE / BUNDLE_NAME}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
