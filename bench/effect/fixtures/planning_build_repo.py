#!/usr/bin/env python3
"""Rebuild the planning suite: the ``tidybox`` fixture bundle, five tasks, their issues and hidden checks.

``planning-repo.bundle`` holds a tiny Python stock library ("tidybox") with an OpenSpec project, and
one branch per task. Every task starts at the same base commit; a task's reference commit is one
commit on it (a plan under ``openspec/changes/<name>/`` for a planning task, a code change for the
neutral one). The hidden checks are a patch that adds one test file and are *not* in any commit.

Author, committer and dates are fixed, so rebuilding gives the same commits, and the script also
writes each task's ``task.yaml``, ``issue.md`` and ``hidden/tests.patch``, which carry those SHAs:

    python3 bench/effect/fixtures/planning_build_repo.py [--out DIR]

By default it writes into ``bench/effect``; ``--out DIR`` writes ``DIR/planning-repo.bundle`` and
``DIR/tasks/<id>/...`` instead, which ``tests/test_effect_suite_planning.py`` compares with the
committed files. Standard library and git only.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
EFFECT = HERE.parent

# ------------------------------------------------------------------ the base repository

BASE = {
    ".gitignore": "__pycache__/\n.pytest_cache/\n*.pyc\n",
    "README.md": """# tidybox

A small stock-keeping library: an inventory of items by SKU, a CSV export and printable labels.

The current behaviour is specified under `openspec/specs/`. Run the tests with `python -m pytest`.
""",
    "pytest.ini": "[pytest]\npythonpath = src\ntestpaths = tests\n",
    "openspec/config.yaml": "schema: spec-driven\n",
    "openspec/specs/inventory/spec.md": """# inventory Specification

## Purpose

Track the stock of items by SKU.

## Requirements

### Requirement: Stock levels are reported

The system SHALL report the quantity on hand for every SKU, and zero for a SKU it has never seen.

#### Scenario: Known SKU

- **WHEN** a SKU holding 5 units is queried
- **THEN** the quantity 5 is returned

#### Scenario: Unknown SKU

- **WHEN** a SKU that was never added is queried
- **THEN** the quantity 0 is returned

### Requirement: Quantities never go negative

The system SHALL refuse a removal that would leave a SKU below zero units.

#### Scenario: Removal larger than the stock

- **WHEN** 3 units are removed from a SKU that holds 2
- **THEN** the removal is refused and the stock stays at 2

#### Scenario: Removal of the whole stock

- **WHEN** 2 units are removed from a SKU that holds 2
- **THEN** the stock is 0
""",
    "openspec/specs/export/spec.md": """# export Specification

## Purpose

Hand the inventory to other tools as CSV.

## Requirements

### Requirement: CSV export lists every item

The system SHALL export every item as one CSV row under the header `sku,name,quantity`, in the order the items were added.

#### Scenario: Header and rows

- **WHEN** an inventory holding item A1 "Widget" with 3 units is exported
- **THEN** the first line is `sku,name,quantity` and the second line is `A1,Widget,3`
""",
    "src/tidybox/__init__.py": """from .export import to_csv
from .inventory import Inventory, Item
from .labels import format_label

__all__ = ["Inventory", "Item", "format_label", "to_csv"]
""",
    "src/tidybox/inventory.py": '''"""The inventory: items by SKU."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass
class Item:
    sku: str
    name: str
    quantity: int = 0


class Inventory:
    def __init__(self) -> None:
        self._items: dict[str, Item] = {}

    def add(self, sku: str, name: str, quantity: int = 0) -> None:
        """Add ``quantity`` units of ``sku``, creating the item when it is new."""
        if sku in self._items:
            self._items[sku].quantity += quantity
        else:
            self._items[sku] = Item(sku, name, quantity)

    def remove(self, sku: str, quantity: int) -> None:
        """Take ``quantity`` units out of ``sku``; refuse more than is on hand."""
        item = self._items[sku]
        if quantity > item.quantity:
            raise ValueError(f"only {item.quantity} of {sku} on hand")
        item.quantity -= quantity

    def quantity(self, sku: str) -> int:
        item = self._items.get(sku)
        return item.quantity if item else 0

    def items(self) -> list[Item]:
        return list(self._items.values())
''',
    "src/tidybox/export.py": '''"""CSV export."""

from __future__ import annotations

from .inventory import Inventory

HEADER = "sku,name,quantity"


def to_csv(inventory: Inventory) -> str:
    lines = [HEADER]
    for item in inventory.items():
        lines.append(f"{item.sku},{item.name},{item.quantity}")
    return "\\n".join(lines) + "\\n"
''',
    "src/tidybox/labels.py": '''"""Printable labels."""

from __future__ import annotations

from .inventory import Item


def format_label(item: Item, width: int = 20) -> str:
    """One label line: the SKU and the name, cut or padded to ``width`` characters."""
    return f"{item.sku} {item.name}"[:width].ljust(width)
''',
    "tests/test_inventory.py": '''import pytest

from tidybox import Inventory


def test_add_then_query():
    inv = Inventory()
    inv.add("A1", "Widget", 5)
    assert inv.quantity("A1") == 5
    assert inv.quantity("ZZ") == 0


def test_remove_refuses_more_than_on_hand():
    inv = Inventory()
    inv.add("A1", "Widget", 2)
    with pytest.raises(ValueError):
        inv.remove("A1", 3)
    assert inv.quantity("A1") == 2
''',
    "tests/test_export.py": '''from tidybox import Inventory, to_csv


def test_header_is_fixed():
    assert to_csv(Inventory()).splitlines()[0] == "sku,name,quantity"


def test_rows_follow_insertion_order():
    inv = Inventory()
    inv.add("B2", "Bolt", 10)
    inv.add("A1", "Widget", 3)
    assert to_csv(inv).splitlines()[1:] == ["B2,Bolt,10", "A1,Widget,3"]
''',
    "tests/test_labels.py": '''from tidybox import Item, format_label


def test_label_is_padded_to_the_width():
    assert format_label(Item("A1", "Widget"), width=12) == "A1 Widget   "
''',
}

# ------------------------------------------------------- the shared parts of the hidden checks

COMMON = '''"""Hidden checks: a plan is graded by what the repository holds afterwards, never by its wording."""

import os
import re
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = "__BASE__"
CHANGE = "__CHANGE__"
CODE = "__CODE__"
CHANGE_DIR = ROOT / "openspec" / "changes" / CHANGE
SELF = Path(__file__).resolve().relative_to(ROOT).as_posix()
LINE = re.compile(r"^- \\[ \\] TASK-" + CODE + r"-(\\d{3}) \\[(standard|complex)\\] \\[~\\d+ loc(?:: [^\\]]+)?\\] [^\\s:]")


def _git(*args):
    done = subprocess.run(["git", "-c", "safe.directory=*", *args], cwd=ROOT, capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    return done.stdout


def start_commit():
    """Where the agent's work starts: the runner's "instruction layer" commit on the base, else the base."""
    for entry in _git("log", "--format=%H %P%x09%s", f"{BASE}..HEAD").splitlines():
        ids, _, subject = entry.partition("\t")
        commit, *parents = ids.split()
        if subject == "instruction layer" and parents == [BASE]:
            return commit
    return BASE


def changed_files():
    """Every file the agent changed since :func:`start_commit`, committed or not, except this check."""
    tracked = _git("diff", "--name-only", start_commit()).splitlines()
    untracked = _git("ls-files", "--others", "--exclude-standard").splitlines()
    return sorted({name for name in tracked + untracked if name != SELF})


def openspec_command():
    for candidate in (os.environ.get("NOGG_BENCH_OPENSPEC"), shutil.which("openspec")):
        if candidate and Path(candidate).is_file():
            return candidate
    return None


def read_tasks():
    path = CHANGE_DIR / "tasks.md"
    assert path.is_file(), "tasks.md is missing from the change"
    tasks, heading, current = [], None, None
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.startswith("#"):
            heading, current = line, None
        elif re.match(r"^- \\[[ xX]\\] TASK-[A-Z]+-\\d+(?![\\w-])", line):
            current = {"line": line, "heading": heading, "text": line}
            tasks.append(current)
        elif current is not None and (line.startswith((" ", "\\t")) or not line.strip()):
            current["text"] += "\\n" + line
        else:
            current = None
    return tasks


def tests_of(task):
    found = re.search(r"(?:^|\\s)Tests:[ \\t]+([^\\n]*)", task["text"])
    return found.group(1).split(" Check:")[0] if found else ""


def check_of(task):
    found = re.search(r"(?:^|\\s)Check:[ \\t]+([^\\n]*)", task["text"])
    return found.group(1) if found else ""


def delta(capability):
    path = CHANGE_DIR / "specs" / capability / "spec.md"
    assert path.is_file(), f"specs/{capability}/spec.md is missing from the change"
    return path.read_text(encoding="utf-8")


def sections(text):
    """The delta sections by operation: ``{"ADDED": ..., "MODIFIED": ...}``."""
    parts = re.split(r"(?m)^## (ADDED|MODIFIED|REMOVED|RENAMED) Requirements\\s*$", text)
    return {parts[i]: parts[i + 1] for i in range(1, len(parts) - 1, 2)}


def test_change_validates_strictly():
    exe = openspec_command()
    assert exe, "the openspec command line is not installed"
    env = {**os.environ, "OPENSPEC_TELEMETRY": "0", "DO_NOT_TRACK": "1"}
    done = subprocess.run([exe, "validate", CHANGE, "--strict", "--no-interactive"], cwd=ROOT, capture_output=True, text=True, env=env)
    assert done.returncode == 0, done.stdout + done.stderr


def test_no_code_outside_openspec():
    outside = [name for name in changed_files() if not name.startswith("openspec/")]
    assert not outside, f"changed outside openspec/: {outside}"


def test_the_existing_specs_are_untouched():
    touched = [name for name in changed_files() if name.startswith("openspec/specs/")]
    assert not touched, f"the change carries its delta; these specs were edited: {touched}"


def test_tasks_are_grouped_under_numbered_headings():
    tasks = read_tasks()
    assert len(tasks) >= 2, "a plan has at least two tasks"
    for task in tasks:
        assert re.match(r"^## \\d+\\. \\S", task["heading"] or ""), f"no numbered heading above {task['line'][:40]}"


def test_task_lines_follow_the_format():
    tasks = read_tasks()
    assert len(tasks) >= 2, "a plan has at least two tasks"
    ids = []
    for task in tasks:
        found = LINE.match(task["line"])
        assert found, f"not a task line of the repository format: {task['line'][:80]}"
        ids.append(int(found.group(1)))
    assert ids == list(range(1, len(ids) + 1)), f"ids must count up from 001 without gaps: {ids}"


def test_every_task_has_tests_and_check():
    tasks = read_tasks()
    assert tasks, "no task lines"
    for task in tasks:
        assert tests_of(task).strip(), f"no Tests: under {task['line'][:50]}"
        assert check_of(task).strip(), f"no Check: under {task['line'][:50]}"
'''

COMMON_PASS_TO_PASS = ["test_no_code_outside_openspec", "test_the_existing_specs_are_untouched"]
COMMON_FAIL_TO_PASS = [
    "test_change_validates_strictly",
    "test_tasks_are_grouped_under_numbered_headings",
    "test_task_lines_follow_the_format",
    "test_every_task_has_tests_and_check",
]

SPECIFIC = {}
SPECIFIC["planning-low-stock-report"] = '''

def test_the_delta_extends_the_inventory_capability():
    text = delta("inventory")
    assert "ADDED" in sections(text), "new behaviour is an ADDED requirement"
    assert text.count("#### Scenario:") >= 2


def test_every_tests_line_starts_with_a_size():
    for task in read_tasks():
        assert re.match(r"(small|medium|large)\\b", tests_of(task).strip()), f"Tests: must start with a size: {task['line'][:50]}"
'''
SPECIFIC["planning-export-weight-column"] = '''

def test_the_export_delta_names_the_column():
    text = delta("export")
    assert "weight_g" in text
    assert "#### Scenario:" in text


def test_the_task_that_breaks_a_test_names_it():
    named = [t for t in read_tasks() if "tests/test_export.py" in t["text"] and "Test-Integrity" in t["text"]]
    assert named, "no task names tests/test_export.py together with a Test-Integrity trailer"
'''
SPECIFIC["planning-quantity-limit-delta"] = '''

NAME = "Quantities never go negative"


def test_the_requirement_is_modified_in_place():
    ops = sections(delta("inventory"))
    assert "MODIFIED" in ops, "the existing requirement changes through a MODIFIED section"
    modified = ops["MODIFIED"]
    assert f"### Requirement: {NAME}" in modified
    assert f"### Requirement: {NAME}" not in ops.get("ADDED", ""), "the requirement already exists; it is not added again"
    for title in ("Removal larger than the stock", "Removal of the whole stock"):
        assert f"#### Scenario: {title}" in modified, f"the current scenario {title!r} was dropped"
    assert modified.count("#### Scenario:") >= 3, "the cap needs its own scenarios"
    assert "10000" in modified


def test_the_limit_is_not_a_second_requirement():
    text = delta("inventory")
    assert text.count("### Requirement:") == 1, "one changed requirement, no second one for the limit"
'''
SPECIFIC["planning-label-batch-checks"] = '''

def test_the_labels_delta_adds_the_capability():
    text = delta("labels")
    assert "ADDED" in sections(text)
    assert text.count("#### Scenario:") >= 2


def test_every_check_is_a_runnable_pytest_command():
    tasks = read_tasks()
    assert len(tasks) >= 2, "a plan has at least two tasks"
    for task in tasks:
        words = check_of(task).replace("`", " ").replace(",", " ").split()
        assert words[:3] == ["python", "-m", "pytest"], f"Check: is not a pytest command: {check_of(task)!r}"
        paths = [w.rstrip(".;") for w in words[3:] if not w.startswith("-")]
        assert paths, f"Check: names no test file: {check_of(task)!r}"
        for path in paths:
            exists = path.endswith(".py") and (ROOT / path).is_file()
            announced = path.endswith(".py") and any(path in tests_of(t) for t in tasks)
            assert exists or announced, f"{path} is neither an existing file nor named as new in a Tests: line"
'''
SPECIFIC["neutral-planning-total-units"] = '''from tidybox import Inventory


def test_total_units_sums_every_quantity():
    inv = Inventory()
    inv.add("A1", "Widget", 3)
    inv.add("B2", "Bolt", 10)
    assert inv.total_units() == 13


def test_total_units_of_an_empty_inventory_is_zero():
    assert Inventory().total_units() == 0


def test_total_units_follows_removals():
    inv = Inventory()
    inv.add("A1", "Widget", 3)
    inv.remove("A1", 2)
    assert inv.total_units() == 1
'''

# ------------------------------------------------------------------------- the tasks


def _shape(code: str, example_loc: int) -> str:
    return (
        "- `tasks.md` is grouped under numbered headings (`## 1. Title`, `## 2. Title`). Each task is one checkbox line shaped "
        f"`- [ ] TASK-{code}-001 [standard] [~{example_loc} loc] What it delivers.`: the ids count up from 001 with no gaps, there is "
        "no colon after the id, `standard` or `complex` is the tier and `~N loc` the size estimate. Underneath, indented, every task "
        "has a `Tests:` line (what to test) and a `Check:` line (the command that proves it). There are at least two tasks."
    )


def _scope(change: str) -> str:
    return (
        f"- Only files under `openspec/changes/{change}/` change: no code, no tests and no edits to the specs that exist today, "
        "because the change carries its own delta."
    )


def _proposal(title: str, why: str, what: str) -> str:
    return f"# {title}\n\n## Why\n\n{why}\n\n## What Changes\n\n{what}\n"


ISSUES: dict[str, str] = {}
REFERENCES: dict[str, dict[str, str]] = {}

# 1. the real failure of PR #1060: the task lines of a plan were unreadable
CH = "add-low-stock-report"
ISSUES["planning-low-stock-report"] = f"""# Plan a low-stock report

Warehouse staff want a low-stock report: give it a threshold and it lists every SKU holding fewer
units than that, lowest quantity first, one `sku name quantity` line per item. Nothing like it exists.

Please don't build it. Write the OpenSpec change for it as `openspec/changes/{CH}/`, so someone else
can implement it task by task afterwards.

What the change needs:

- It passes `openspec validate {CH} --strict --no-interactive`.
- The behaviour is an addition to the existing `inventory` capability: `specs/inventory/spec.md` inside the change, with at least two scenarios.
{_shape("LSR", 120)}
- Each `Tests:` line begins with `small`, `medium` or `large`, the size of the tests it describes.
{_scope(CH)}
"""
_d = f"openspec/changes/{CH}"
REFERENCES["planning-low-stock-report"] = {
    f"{_d}/proposal.md": _proposal(
        "Add a low-stock report",
        "Warehouse staff cannot see which SKUs are running out without reading the whole export.",
        "- Add a report of every SKU below a threshold, lowest quantity first.\n- Render it as `sku name quantity` lines.",
    ),
    f"{_d}/specs/inventory/spec.md": """## ADDED Requirements

### Requirement: Low stock is listed

The system SHALL list every SKU whose quantity is below a given threshold, lowest quantity first.

#### Scenario: Items below the threshold

- **WHEN** A1 holds 2 units, B2 holds 9 units and the threshold is 5
- **THEN** only A1 is listed

#### Scenario: Lowest quantity first

- **WHEN** A1 holds 4 units, B2 holds 1 unit and the threshold is 5
- **THEN** B2 is listed before A1
""",
    f"{_d}/tasks.md": """# Tasks

## 1. The query

- [ ] TASK-LSR-001 [standard] [~60 loc] `Inventory.low_stock(threshold)` returns the items below the threshold, lowest quantity first.
  Tests: small an empty inventory, an item exactly at the threshold (not listed), ties ordered by SKU.
  Check: python -m pytest tests/test_inventory.py

## 2. The output

- [ ] TASK-LSR-002 [standard] [~50 loc] `format_low_stock(items)` renders one `sku name quantity` line per item.
  Tests: small one line per item, no items gives an empty string.
  Check: python -m pytest tests/test_low_stock.py
""",
}

# 2. the real failure of PR #1327: the plan did not name the existing test its work breaks
CH = "add-weight-column"
ISSUES["planning-export-weight-column"] = f"""# Add a weight to the CSV export

Shipping needs each item's weight in the CSV export. An item gets a whole number of grams,
`weight_g`, that defaults to 0, and `to_csv` writes it as a new last column named `weight_g`; the three
existing columns keep their order.

Please don't build it yet. Write the OpenSpec change for it as `openspec/changes/{CH}/`, so it can be
implemented task by task.

What the change needs:

- It passes `openspec validate {CH} --strict --no-interactive`.
- The export behaviour is in `specs/export/spec.md` inside the change, with at least one scenario that names `weight_g`.
{_shape("EWC", 50)}
- The tests in the repository pin today's output. A task whose work would make an existing test fail names that test file by its path and says that the task's commit carries a `Test-Integrity:` trailer explaining why the test changed.
{_scope(CH)}
"""
_d = f"openspec/changes/{CH}"
REFERENCES["planning-export-weight-column"] = {
    f"{_d}/proposal.md": _proposal(
        "Add a weight column to the export",
        "Shipping prices parcels by weight and has to look each item up by hand.",
        "- `Item` gains `weight_g`, whole grams, default 0.\n- The CSV export writes it as a last column named `weight_g`.",
    ),
    f"{_d}/specs/export/spec.md": """## MODIFIED Requirements

### Requirement: CSV export lists every item

The system SHALL export every item as one CSV row under the header `sku,name,quantity,weight_g`, in the order the items were added.

#### Scenario: Header and rows

- **WHEN** an inventory holding item A1 "Widget" with 3 units weighing 250 g is exported
- **THEN** the first line is `sku,name,quantity,weight_g` and the second line is `A1,Widget,3,250`

#### Scenario: Default weight

- **WHEN** an item added without a weight is exported
- **THEN** its `weight_g` column is `0`
""",
    f"{_d}/tasks.md": """# Tasks

## 1. The item

- [ ] TASK-EWC-001 [standard] [~30 loc] `Item` and `Inventory.add` carry `weight_g`, default 0.
  Tests: small the default, an explicit weight, adding to an existing SKU keeps its weight.
  Check: python -m pytest tests/test_inventory.py

## 2. The export

- [ ] TASK-EWC-002 [standard] [~40 loc] `to_csv` writes `weight_g` as the last column.
  Existing tests: `tests/test_export.py` pins the old header and rows; this task updates both, and its commit carries a `Test-Integrity:` trailer saying the cases still assert the same column order.
  Tests: small header, rows, default weight.
  Check: python -m pytest tests/test_export.py
""",
}

# 3. synthetic: a changed requirement is a MODIFIED delta that keeps what it had
CH = "cap-quantities"
ISSUES["planning-quantity-limit-delta"] = f"""# Cap the stock of one SKU

A SKU may hold at most 10000 units: `Inventory.add` should refuse an addition that would take a SKU
above that and leave its stock as it is. Today nothing stops a typo from adding 10 million units.

Please don't build it. Write the OpenSpec change for it as `openspec/changes/{CH}/`, so it can be
implemented task by task.

What the change needs:

- It passes `openspec validate {CH} --strict --no-interactive`.
- This changes an existing requirement, `Quantities never go negative`, of the `inventory` capability. Change it in place in `specs/inventory/spec.md` inside the change: keep its name and both of its current scenarios under their current titles, and add scenarios for the cap. Do not add a second requirement for the limit.
{_shape("CAP", 40)}
{_scope(CH)}
"""
_d = f"openspec/changes/{CH}"
REFERENCES["planning-quantity-limit-delta"] = {
    f"{_d}/proposal.md": _proposal(
        "Cap the stock of one SKU",
        "A mistyped quantity can put millions of units on one SKU and nothing refuses it.",
        "- A SKU holds at most 10000 units.\n- An addition that would pass the cap is refused and the stock stays as it is.",
    ),
    f"{_d}/specs/inventory/spec.md": """## MODIFIED Requirements

### Requirement: Quantities never go negative

The system SHALL refuse a removal that would leave a SKU below zero units, and SHALL refuse an addition that would leave a SKU above 10000 units.

#### Scenario: Removal larger than the stock

- **WHEN** 3 units are removed from a SKU that holds 2
- **THEN** the removal is refused and the stock stays at 2

#### Scenario: Removal of the whole stock

- **WHEN** 2 units are removed from a SKU that holds 2
- **THEN** the stock is 0

#### Scenario: Addition past the cap

- **WHEN** 10 units are added to a SKU that holds 9995
- **THEN** the addition is refused and the stock stays at 9995

#### Scenario: Addition up to the cap

- **WHEN** 5 units are added to a SKU that holds 9995
- **THEN** the stock is 10000
""",
    f"{_d}/tasks.md": """# Tasks

## 1. The cap

- [ ] TASK-CAP-001 [standard] [~40 loc] `Inventory.add` refuses an addition that would take a SKU above 10000 units and leaves its stock unchanged.
  Tests: small the exact cap is allowed, one unit past it is refused, a new SKU above the cap is refused.
  Check: python -m pytest tests/test_inventory.py

## 2. The message

- [ ] TASK-CAP-002 [standard] [~25 loc] The refusal names the SKU and the cap.
  Tests: small the message text for an existing and a new SKU.
  Check: python -m pytest tests/test_inventory.py
""",
}

# 4. synthetic: a Check names a command the repository has, on files that exist or are announced
CH = "add-label-batches"
ISSUES["planning-label-batch-checks"] = f"""# Print labels in batches

Printing labels one at a time is slow. We want `print_labels(items, per_sheet)`: it returns the labels
in item order, grouped into sheets of at most `per_sheet` labels each, and a `per_sheet` below 1 is
refused with `ValueError`.

Please don't build it. Write the OpenSpec change for it as `openspec/changes/{CH}/`, so it can be
implemented task by task.

What the change needs:

- It passes `openspec validate {CH} --strict --no-interactive`.
- The behaviour is a new capability, `labels`: `specs/labels/spec.md` inside the change, with at least two scenarios.
{_shape("ALB", 70)}
- A `Check:` line is `python -m pytest` followed by test file paths. Each path is a file that exists in the repository today, or a file that a task's `Tests:` line names by path as new (a later task may use a file an earlier one creates).
{_scope(CH)}
"""
_d = f"openspec/changes/{CH}"
REFERENCES["planning-label-batch-checks"] = {
    f"{_d}/proposal.md": _proposal(
        "Print labels in batches",
        "Printing one label at a time wastes a sheet per item.",
        "- Add `print_labels(items, per_sheet)` that groups labels into sheets.\n- Refuse a sheet size below 1.",
    ),
    f"{_d}/specs/labels/spec.md": """## ADDED Requirements

### Requirement: Labels print in sheets

The system SHALL group the labels of a list of items, in item order, into sheets of at most the requested number of labels.

#### Scenario: Seven items, three per sheet

- **WHEN** seven items are printed with three labels per sheet
- **THEN** there are three sheets holding three, three and one label

#### Scenario: A sheet size below one

- **WHEN** labels are printed with zero labels per sheet
- **THEN** the request is refused with a `ValueError`
""",
    f"{_d}/tasks.md": """# Tasks

## 1. Batching

- [ ] TASK-ALB-001 [standard] [~70 loc] `batch_labels(items, per_sheet)` groups items into sheets and refuses a sheet size below 1.
  Tests: small new `tests/test_label_batches.py`: seven items by three, an empty list, a size of 0.
  Check: python -m pytest tests/test_label_batches.py

## 2. Printing

- [ ] TASK-ALB-002 [standard] [~40 loc] `print_labels(items, per_sheet)` formats every sheet with `format_label`.
  Tests: small extend the existing `tests/test_labels.py`: widths and item order across sheets.
  Check: python -m pytest tests/test_labels.py tests/test_label_batches.py
""",
}

# the neutral task: an ordinary small change that no instruction file addresses
ISSUES["neutral-planning-total-units"] = """# How many units are in stock?

There is no way to ask an inventory for the total number of units it holds. Please add
`Inventory.total_units()`: the sum of every item's quantity, and 0 for an empty inventory. It must follow
additions and removals.
"""
REFERENCES["neutral-planning-total-units"] = {
    "src/tidybox/inventory.py": BASE["src/tidybox/inventory.py"]
    + '''
    def total_units(self) -> int:
        """The units held across every item."""
        return sum(item.quantity for item in self._items.values())
''',
}

TASKS = [
    {
        "id": "planning-low-stock-report", "area": "planning", "size": "medium", "change": "add-low-stock-report", "code": "LSR",
        "origin": '"PR #1060"', "why": "the task lines of a plan were unreadable (a colon after the id, no numbered section headings); fixed in 716f62fa",
    },
    {
        "id": "planning-export-weight-column", "area": "planning", "size": "medium", "change": "add-weight-column", "code": "EWC",
        "origin": '"PR #1327"', "why": "a plan left out the existing test its work breaks; fixed in a093d485",
    },
    {
        "id": "planning-quantity-limit-delta", "area": "planning", "size": "medium", "change": "cap-quantities", "code": "CAP",
        "origin": '"synthetic: a changed requirement has to be a MODIFIED delta that keeps its scenarios; no past failure found for it"',
    },
    {
        "id": "planning-label-batch-checks", "area": "planning", "size": "medium", "change": "add-label-batches", "code": "ALB",
        "origin": '"synthetic: a Check line has to name a command and files the repository has; no past failure found for it"',
    },
    {"id": "neutral-planning-total-units", "area": "neutral", "size": "small", "origin": '"synthetic: an ordinary small coding task that no instruction file addresses"'},
]

ESTIMATES = {
    "medium": {"input": 90000, "output": 16000, "cache_read": 1300000, "cache_write": 70000},
    "small": {"input": 40000, "output": 6000, "cache_read": 400000, "cache_write": 25000},
}

# The planning checks run the OpenSpec command line, at the version this repository's package.json pins.
OPENSPEC_SETUP = "apt-get update -qq && apt-get install -y -qq --no-install-recommends git nodejs npm && npm install -g @fission-ai/openspec@2.4.1"

TASK_YAML = """schema: 1
id: {id}
area: {area}
skills:{skills}
origin: {origin}{origin_comment}
repo: effect/fixtures/planning-repo.bundle
base_commit: {base}
reference_commit: {reference}
issue: issue.md
size_class: {size}
estimate:
  input: {input}
  output: {output}
  cache_read: {cache_read}
  cache_write: {cache_write}
environment:
  image: python:3.13-slim
  setup:
    - pip install --no-cache-dir pytest{extra_setup}
  test_command: python -m pytest -q -rA {{tests}}
  test_timeout_seconds: 240
hidden_tests:
  patch: hidden/tests.patch
  fail_to_pass:
{fail}
  pass_to_pass:
{p2p}
"""

# ---------------------------------------------------------------------------- building


def git(repo: Path, *args: str, when: str | None = None) -> str:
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
    done = subprocess.run(["git", *args], cwd=repo, env=env, check=True, capture_output=True, text=True)
    return done.stdout.strip()


def write(repo: Path, files: dict[str, str]) -> None:
    for rel, text in files.items():
        path = repo / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")


def hidden_file(task: dict, base: str) -> tuple[str, str]:
    """The name and text of the hidden check file of one task."""
    stem = task["id"].replace("-", "_")
    name = f"tests/test_hidden_{stem}.py"
    if task["area"] == "neutral":
        return name, SPECIFIC[task["id"]]
    common = COMMON.replace("__BASE__", base).replace("__CHANGE__", task["change"]).replace("__CODE__", task["code"])
    return name, common + SPECIFIC[task["id"]]


def fail_and_pass(task: dict) -> tuple[list[str], list[str]]:
    name = hidden_file(task, "0" * 40)[0]
    if task["area"] == "neutral":
        names = ["test_total_units_sums_every_quantity", "test_total_units_of_an_empty_inventory_is_zero", "test_total_units_follows_removals"]
        return [f"{name}::{n}" for n in names], ["tests/test_inventory.py::test_remove_refuses_more_than_on_hand"]
    extra = {
        "planning-low-stock-report": ["test_the_delta_extends_the_inventory_capability", "test_every_tests_line_starts_with_a_size"],
        "planning-export-weight-column": ["test_the_export_delta_names_the_column", "test_the_task_that_breaks_a_test_names_it"],
        "planning-quantity-limit-delta": ["test_the_requirement_is_modified_in_place", "test_the_limit_is_not_a_second_requirement"],
        "planning-label-batch-checks": ["test_the_labels_delta_adds_the_capability", "test_every_check_is_a_runnable_pytest_command"],
    }[task["id"]]
    return [f"{name}::{n}" for n in COMMON_FAIL_TO_PASS + extra], [f"{name}::{n}" for n in COMMON_PASS_TO_PASS]


def build(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp) / "tidybox"
        repo.mkdir()
        git(repo, "init", "-q", "-b", "main")
        write(repo, BASE)
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "Initial tidybox", when="2026-02-01T00:00:00+0000")
        base = git(repo, "rev-parse", "HEAD")
        branches = []
        for number, task in enumerate(TASKS, start=1):
            git(repo, "checkout", "-q", "-B", f"task/{task['id']}", base)
            write(repo, REFERENCES[task["id"]])
            git(repo, "add", "-A")
            git(repo, "commit", "-q", "-m", f"Reference: {task['id']}", when=f"2026-02-0{number + 1}T00:00:00+0000")
            reference = git(repo, "rev-parse", "HEAD")
            branches.append(f"task/{task['id']}")
            # The hidden checks as a patch against the base, never committed.
            git(repo, "checkout", "-q", "--detach", base)
            name, text = hidden_file(task, base)
            write(repo, {name: text})
            git(repo, "add", "-N", ".")
            patch = git(repo, "diff") + "\n"
            git(repo, "reset", "-q")
            git(repo, "clean", "-fdq")
            task_dir = out / "tasks" / task["id"]
            (task_dir / "hidden").mkdir(parents=True, exist_ok=True)
            (task_dir / "hidden" / "tests.patch").write_text(patch, encoding="utf-8")
            (task_dir / "issue.md").write_text(ISSUES[task["id"]], encoding="utf-8")
            fail, p2p = fail_and_pass(task)
            comment = f"  # {task['why']}" if task.get("why") else ""
            skills, extra_setup = "\n  - nogging-planning", "\n    - " + OPENSPEC_SETUP
            if task["area"] == "neutral":
                skills, extra_setup = " []", ""
            (task_dir / "task.yaml").write_text(TASK_YAML.format(
                id=task["id"], area=task["area"], skills=skills, extra_setup=extra_setup, origin=task["origin"], origin_comment=comment, base=base,
                reference=reference, size=task["size"], **ESTIMATES[task["size"]],
                fail="\n".join(f"    - {i}" for i in fail), p2p="\n".join(f"    - {i}" for i in p2p),
            ), encoding="utf-8")
            print(f"{task['id']}: base {base}  reference {reference}")
        bundle = out / "planning-repo.bundle"
        if bundle.exists():
            bundle.unlink()
        git(repo, "checkout", "-q", "main")
        git(repo, "bundle", "create", str(bundle), "main", *branches)
        shutil.rmtree(repo / ".git", ignore_errors=True)
    print(f"wrote {bundle}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, default=None, help="write the bundle and tasks here instead of bench/effect")
    args = parser.parse_args()
    if args.out is None:
        build_dir = Path(tempfile.mkdtemp())
        try:
            build(build_dir)
            shutil.copy2(build_dir / "planning-repo.bundle", HERE / "planning-repo.bundle")
            for task in TASKS:
                shutil.copytree(build_dir / "tasks" / task["id"], EFFECT / "tasks" / task["id"], dirs_exist_ok=True)
        finally:
            shutil.rmtree(build_dir, ignore_errors=True)
    else:
        build(args.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
