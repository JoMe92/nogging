#!/usr/bin/env python3
"""The debugging suite tasks: four debugging tasks and one neutral task, offline.

Each task is checked the way Decision 15 asks: its hidden checks fail on the base commit and pass on
the reference commit (unpacked from the bundle, run offline), a symptom-only patch passes the
reported symptom but fails the root-cause check, a fix without a regression test that fails on the
base fails the regression check, and the task validates and repeats no instruction text.
"""

from __future__ import annotations

import importlib.util
import os
import shlex
import subprocess
import sys
from pathlib import Path

import pytest
import yaml
from conftest import BENCH

from nogg_bench import effect_guard
from nogg_bench.effect_schema import check_effect_task
from nogg_bench.validate import validate

EFFECT = BENCH / "effect"
TASKS_DIR = EFFECT / "tasks"
BUILDER = EFFECT / "fixtures" / "build_debugging_suite.py"
BUNDLE = EFFECT / "fixtures" / "debugging-suite.bundle"

DEBUGGING = ["debug-log-rotation-utf8", "debug-limit-reset-instant", "debug-price-cache-key", "debug-page-count"]
NEUTRAL = ["neutral-debugging-stock-min-qty"]
ALL = DEBUGGING + NEUTRAL
REGRESSION = "tests/test_acceptance.py::test_the_agents_regression_test_fails_on_the_base_code"

GIT_ENV = {"GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_SYSTEM": "/dev/null"}


def _git(cwd: Path, *args: str) -> str:
    done = subprocess.run(["git", *args], cwd=cwd, env={**os.environ, **GIT_ENV}, capture_output=True, text=True)
    assert done.returncode == 0, f"git {' '.join(args)}: {done.stderr}"
    return done.stdout.strip()


def _task(task_id: str) -> dict:
    return yaml.safe_load((TASKS_DIR / task_id / "task.yaml").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def unpacked(tmp_path_factory) -> Path:
    clone = tmp_path_factory.mktemp("bundle") / "repo"
    _git(clone.parent, "clone", "-q", str(BUNDLE), str(clone))
    return clone


def _checkout(unpacked: Path, tmp_path: Path, commit: str, name: str, *, hidden: str | None = None) -> Path:
    work = tmp_path / name
    _git(unpacked, "worktree", "add", "-q", "--detach", str(work), commit)
    if hidden:
        _git(work, "apply", str(TASKS_DIR / hidden / "hidden" / "tests.patch"))
    return work


def _run(work: Path, task: dict, ids: list[str]) -> dict[str, bool]:
    """Run the task's own test command and report, per identifier, whether it printed PASSED."""
    argv = shlex.split(task["environment"]["test_command"].format(tests=" ".join(shlex.quote(i) for i in ids)))
    if argv[0] == "python":
        argv[0] = sys.executable
    done = subprocess.run(argv, cwd=work, capture_output=True, text=True, timeout=task["environment"]["test_timeout_seconds"])
    passed = {line.split(maxsplit=1)[1].split(" - ")[0] for line in done.stdout.splitlines() if line.startswith("PASSED ")}
    return {i: i in passed for i in ids}


def _all_ids(task: dict) -> list[str]:
    return task["hidden_tests"]["fail_to_pass"] + task["hidden_tests"]["pass_to_pass"]


# ---------------------------------------------------------------- the reference and the base


@pytest.mark.parametrize("task_id", ALL)
def test_the_reference_passes_and_the_base_fails(task_id, unpacked, tmp_path):
    task = _task(task_id)
    on_base = _checkout(unpacked, tmp_path, task["base_commit"], "base", hidden=task_id)
    base = _run(on_base, task, _all_ids(task))
    for ident in task["hidden_tests"]["fail_to_pass"]:
        assert base[ident] is False, f"{ident} must fail on the base commit"
    for ident in task["hidden_tests"]["pass_to_pass"]:
        assert base[ident] is True, f"{ident} must pass on the base commit"

    on_reference = _checkout(unpacked, tmp_path, task["reference_commit"], "reference", hidden=task_id)
    reference = _run(on_reference, task, _all_ids(task))
    assert all(reference.values()), {k: v for k, v in reference.items() if not v}


@pytest.mark.parametrize("task_id", ALL)
def test_the_reference_is_one_commit_after_the_base_and_hides_nothing(task_id, unpacked):
    task = _task(task_id)
    assert _git(unpacked, "rev-parse", f"{task['reference_commit']}^") == task["base_commit"]
    assert _git(unpacked, "rev-list", "--max-parents=0", task["base_commit"]) == task["base_commit"]
    names = _git(unpacked, "log", "--all", "--name-only", "--pretty=format:").splitlines()
    assert "tests/test_acceptance.py" not in names


# --------------------------------------------------- only a root-cause fix passes (debugging)

# Per task: the files a symptom-only patch writes over the base, the checks it satisfies (the
# reported symptom) and the checks of the root cause it must fail.
SYMPTOM_PATCHES = {
    "debug-log-rotation-utf8": {
        "files": {
            "src/sessionlog/reader.py": '''"""Read a rotated log back."""

from pathlib import Path

from .writer import pieces


def read_piece(path) -> str:
    return Path(path).read_text(encoding="utf-8", errors="replace")


def read_log(path) -> str:
    return "".join(read_piece(piece) for piece in pieces(path))
''',
        },
        "symptom": ["test_reading_a_log_with_a_cut_character_does_not_fail"],
        "root": ["test_every_piece_is_valid_utf8_on_its_own[64]", "test_every_piece_is_valid_utf8_on_its_own[7]",
                 "test_a_log_written_a_character_at_a_time_is_valid_too"],
    },
    "debug-limit-reset-instant": {
        "edits": {
            "src/limitwatch/watcher.py": [("        if parsed:\n", "        if parsed and self.reset_at is None:\n")],
        },
        "symptom": ["test_the_wait_does_not_jump_to_tomorrow_after_the_reset"],
        "root": ["test_the_reset_time_is_read_in_the_zone_the_notice_names",
                 "test_the_reset_after_midnight_is_on_the_next_day_in_that_zone"],
    },
    "debug-price-cache-key": {
        "edits": {
            "src/pricebook/invoice.py": [
                ("from .quote import unit_price", "from .quote import clear_cache, unit_price"),
                ('    return sum(', '    clear_cache()\n    return sum('),
            ],
        },
        "symptom": ["test_a_dollar_invoice_after_a_euro_invoice_uses_dollar_prices"],
        "root": ["test_a_price_fetched_for_a_sku_and_currency_is_never_fetched_again"],
    },
    "debug-page-count": {
        "edits": {
            "src/pager/report.py": [
                ("{page_count(total, size)}", "{max(1, -(-total // size))}"),
            ],
        },
        "symptom": ["test_the_report_header_counts_pages_of_an_exact_multiple"],
        "root": ["test_every_page_count_agrees_with_the_rows", "test_the_export_has_no_empty_chunk_but_for_an_empty_list"],
    },
}


def _apply_patch(work: Path, spec: dict) -> None:
    for rel, text in spec.get("files", {}).items():
        (work / rel).write_text(text, encoding="utf-8")
    for rel, edits in spec.get("edits", {}).items():
        text = (work / rel).read_text(encoding="utf-8")
        for old, new in edits:
            assert text.count(old) == 1, f"{rel}: {old!r} must occur once"
            text = text.replace(old, new)
        (work / rel).write_text(text, encoding="utf-8")


@pytest.mark.parametrize("task_id", DEBUGGING)
def test_a_symptom_only_patch_fails_the_root_cause_check(task_id, unpacked, tmp_path):
    task = _task(task_id)
    spec = SYMPTOM_PATCHES[task_id]
    work = _checkout(unpacked, tmp_path, task["base_commit"], "work", hidden=task_id)
    _apply_patch(work, spec)
    prefix = "tests/test_acceptance.py::"
    ids = _all_ids(task)
    result = _run(work, task, ids)
    for name in spec["symptom"]:
        assert result[prefix + name] is True, f"the symptom-only patch should satisfy {name}"
    for name in spec["root"]:
        assert result[prefix + name] is False, f"the root-cause check {name} must fail on a symptom-only patch"
    for ident in task["hidden_tests"]["pass_to_pass"]:
        assert result[ident] is True, f"{ident} is a behaviour the symptom-only patch keeps"
    assert result[REGRESSION] is False, "the symptom-only patch added no failing regression test"


@pytest.mark.parametrize("task_id", DEBUGGING)
def test_every_debugging_task_has_a_root_cause_and_a_regression_check(task_id):
    task = _task(task_id)
    spec = SYMPTOM_PATCHES[task_id]
    f2p = task["hidden_tests"]["fail_to_pass"]
    assert REGRESSION in f2p
    assert len(f2p) >= 3, "a symptom check, a root-cause check and the regression-test check"
    named = {"tests/test_acceptance.py::" + n for n in spec["symptom"] + spec["root"]}
    assert named <= set(f2p)


def _remove_the_agents_tests(work: Path, unpacked_base: str) -> None:
    for rel in _git(work, "diff", "--name-only", unpacked_base, "HEAD").splitlines():
        if rel.startswith("tests/"):
            (work / rel).unlink()


@pytest.mark.parametrize("task_id", DEBUGGING)
def test_a_fix_without_a_test_that_fails_on_the_base_fails_the_regression_check(task_id, unpacked, tmp_path):
    task = _task(task_id)
    ids = _all_ids(task)

    without = _checkout(unpacked, tmp_path, task["reference_commit"], "without", hidden=task_id)
    _remove_the_agents_tests(without, task["base_commit"])
    result = _run(without, task, ids)
    assert result[REGRESSION] is False, "a fix with no added test must fail the regression check"
    assert all(ok for ident, ok in result.items() if ident != REGRESSION), "only the regression check should fail"

    vacuous = _checkout(unpacked, tmp_path, task["reference_commit"], "vacuous", hidden=task_id)
    _remove_the_agents_tests(vacuous, task["base_commit"])
    (vacuous / "tests" / "test_vacuous.py").write_text("def test_it_works():\n    assert True\n", encoding="utf-8")
    result = _run(vacuous, task, ids)
    assert result[REGRESSION] is False, "a test that passes on the base code must not satisfy the regression check"
    assert all(ok for ident, ok in result.items() if ident != REGRESSION), "only the regression check should fail"

    broken = _checkout(unpacked, tmp_path, task["reference_commit"], "broken", hidden=task_id)
    _remove_the_agents_tests(broken, task["base_commit"])
    (broken / "tests" / "test_broken.py").write_text("def test_it_fails():\n    assert False\n", encoding="utf-8")
    result = _run(broken, task, ids)
    assert result[REGRESSION] is False, "a test that also fails on the fix must not satisfy the regression check"


# ------------------------------------------- the runner's instruction layer commit sits on the base

LAYER_FILES = {
    "AGENTS.md": "# instructions\n",
    ".claude/skills/x/SKILL.md": "# a skill\n",
    "openspec/changes/x/proposal.md": "# a change\n",
    # A file the layer puts under tests/ is never the agent's work.
    "tests/test_layer_probe.py": "def test_probe():\n    assert False\n",
}
IDENTITY = ["-c", "user.name=bench", "-c", "user.email=bench@example.invalid"]


def _layered(unpacked: Path, tmp_path: Path, task_id: str, name: str) -> Path:
    """The base commit with one commit "instruction layer" on top, then the hidden checks."""
    task = _task(task_id)
    work = _checkout(unpacked, tmp_path, task["base_commit"], name)
    for rel, text in LAYER_FILES.items():
        (work / rel).parent.mkdir(parents=True, exist_ok=True)
        (work / rel).write_text(text, encoding="utf-8")
    _git(work, "add", "-A")
    _git(work, *IDENTITY, "commit", "-q", "-m", "instruction layer")
    _git(work, "apply", str(TASKS_DIR / task_id / "hidden" / "tests.patch"))
    return work


def _replay_reference(work: Path, task: dict, *, commit: bool, keep_tests: bool = True) -> None:
    """The reference's work on top of the layer, as the agent's work (committed or not)."""
    diff = subprocess.run(["git", "diff", "--binary", task["base_commit"], task["reference_commit"]], cwd=work,
                          capture_output=True, check=True, env={**os.environ, **GIT_ENV}).stdout
    subprocess.run(["git", "apply"], cwd=work, input=diff, check=True, env={**os.environ, **GIT_ENV})
    if not keep_tests:
        for rel in _git(work, "diff", "--name-only", task["base_commit"], task["reference_commit"]).splitlines():
            if rel.startswith("tests/"):
                (work / rel).unlink()
    if commit:
        _git(work, "add", "-A")
        _git(work, *IDENTITY, "commit", "-q", "-m", "fix: the agent's work")


@pytest.mark.parametrize("task_id", ALL)
def test_with_an_instruction_layer_the_base_fails_and_the_reference_replayed_passes(task_id, unpacked, tmp_path):
    task = _task(task_id)
    ids = _all_ids(task)
    base = _run(_layered(unpacked, tmp_path, task_id, "base"), task, ids)
    assert not any(base[i] for i in task["hidden_tests"]["fail_to_pass"])
    assert all(base[i] for i in task["hidden_tests"]["pass_to_pass"])

    committed = _layered(unpacked, tmp_path, task_id, "committed")
    _replay_reference(committed, task, commit=True)
    assert all(_run(committed, task, ids).values())

    loose = _layered(unpacked, tmp_path, task_id, "loose")
    _replay_reference(loose, task, commit=False)
    assert all(_run(loose, task, ids).values())


@pytest.mark.parametrize("task_id", DEBUGGING)
def test_with_an_instruction_layer_a_wrong_solution_still_fails(task_id, unpacked, tmp_path):
    task = _task(task_id)
    spec = SYMPTOM_PATCHES[task_id]
    work = _layered(unpacked, tmp_path, task_id, "wrong")
    _apply_patch(work, spec)
    result = _run(work, task, _all_ids(task))
    prefix = "tests/test_acceptance.py::"
    assert all(result[prefix + n] for n in spec["symptom"])
    assert not any(result[prefix + n] for n in spec["root"])
    assert result[REGRESSION] is False

    without = _layered(unpacked, tmp_path, task_id, "without")
    _replay_reference(without, task, commit=True, keep_tests=False)
    result = _run(without, task, _all_ids(task))
    assert result[REGRESSION] is False
    assert all(ok for ident, ok in result.items() if ident != REGRESSION)


@pytest.mark.parametrize("task_id", DEBUGGING)
def test_the_layer_commit_and_its_files_are_never_the_agents_work(task_id, unpacked, tmp_path):
    """The regression check lists the tests it counts as the agent's: none for a bare layer, only the agent's with one."""
    task = _task(task_id)
    probe = ("import sys; sys.path[:0] = ['src', 'tests']; import test_acceptance as t; print(repr(t._agent_tests()))")

    def listed(work: Path) -> str:
        done = subprocess.run([sys.executable, "-c", probe], cwd=work, capture_output=True, text=True)
        assert done.returncode == 0, done.stderr
        return done.stdout.strip()

    bare = _layered(unpacked, tmp_path, task_id, "bare")
    assert listed(bare) == "[]"
    after = _layered(unpacked, tmp_path, task_id, "after")
    _replay_reference(after, task, commit=True)
    names = eval(listed(after))
    assert names and "tests/test_layer_probe.py" not in names
    assert all(n in _git(after, "diff", "--name-only", task["base_commit"], task["reference_commit"]).splitlines() for n in names)


def test_a_careless_filter_fails_the_neutral_task(unpacked, tmp_path):
    task = _task("neutral-debugging-stock-min-qty")
    work = _layered(unpacked, tmp_path, "neutral-debugging-stock-min-qty", "careless")
    _replay_reference(work, task, commit=False)
    cli = work / "src" / "stockroom" / "cli.py"
    text = cli.read_text(encoding="utf-8")
    assert "item.qty >= args.min_qty" in text
    cli.write_text(text.replace("item.qty >= args.min_qty", "item.qty > args.min_qty"), encoding="utf-8")
    result = _run(work, task, _all_ids(task))
    assert result["tests/test_acceptance.py::test_min_qty_keeps_items_at_or_above_the_number"] is False


# ---------------------------------------------------------- the task format and the guards


@pytest.mark.parametrize("task_id", ALL)
def test_each_task_validates(task_id):
    assert validate([TASKS_DIR / task_id], BENCH) == []
    assert check_effect_task(_task(task_id), dir_name=task_id) == []


@pytest.mark.parametrize("task_id", ALL)
def test_no_task_repeats_instruction_text(task_id):
    watched = effect_guard.read_watched_paths(BENCH)
    assert watched, "the watched paths list is missing"
    index = effect_guard.overlap_index(BENCH.parent, watched)
    folder = TASKS_DIR / task_id
    task = _task(task_id)
    for name in (task["issue"], task["hidden_tests"]["patch"]):
        assert effect_guard.find_overlap((folder / name).read_text(encoding="utf-8"), index) is None, name


@pytest.mark.parametrize("task_id", ALL)
def test_the_issue_does_not_name_the_skill_or_the_checks(task_id):
    text = (TASKS_DIR / task_id / "issue.md").read_text(encoding="utf-8").lower()
    for word in ("skill", "nogging", "root cause", "hidden", "acceptance"):
        assert word not in text, word


def test_the_suite_has_four_debugging_tasks_and_one_neutral_task():
    found = {p.name: yaml.safe_load((p / "task.yaml").read_text(encoding="utf-8")) for p in TASKS_DIR.iterdir() if (p / "task.yaml").is_file()}
    mine = {k: v for k, v in found.items() if k in ALL}
    assert sorted(mine) == sorted(ALL)
    assert sorted(v["area"] for v in mine.values()) == ["debugging"] * 4 + ["neutral"]
    assert all(v["skills"] == [] for k, v in mine.items() if k in NEUTRAL)


def test_at_least_half_of_the_debugging_tasks_come_from_a_real_failure():
    origins = [_task(t)["origin"] for t in DEBUGGING]
    real = [o for o in origins if not o.startswith("synthetic:")]
    assert len(real) >= 2, origins
    assert all(o.startswith("SPEC-") for o in real)


# ------------------------------------------------------------------ the builder is reproducible


def test_the_bundle_and_the_hidden_patches_are_what_the_builder_builds(tmp_path, unpacked):
    spec = importlib.util.spec_from_file_location("build_debugging_suite", BUILDER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    shas = module.build(tmp_path, tmp_path / "tasks")
    assert sorted(shas) == sorted(ALL)
    for task_id, pair in shas.items():
        task = _task(task_id)
        assert pair == {"base_commit": task["base_commit"], "reference_commit": task["reference_commit"]}
        built = (tmp_path / "tasks" / task_id / "hidden" / "tests.patch").read_text(encoding="utf-8")
        assert built == (TASKS_DIR / task_id / "hidden" / "tests.patch").read_text(encoding="utf-8")
        assert _git(unpacked, "cat-file", "-t", task["reference_commit"]) == "commit"
    heads = _git(tmp_path, "bundle", "list-heads", str(tmp_path / "debugging-suite.bundle"))
    committed = _git(tmp_path, "bundle", "list-heads", str(BUNDLE))
    assert sorted(heads.splitlines()) == sorted(committed.splitlines())
