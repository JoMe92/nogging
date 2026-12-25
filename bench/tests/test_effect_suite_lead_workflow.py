#!/usr/bin/env python3
"""The lead-workflow effect tasks and their neutral companion (TASK-CEM-011).

Four tasks grade a repository's history (Conventional Commits with the given Bead ID, tests in the
same commit as the code, nothing under ``openspec/``, a clean tree) and the work itself; one neutral
task is an ordinary small change. Each runs offline in the fixture bundle: its hidden checks fail on
the base commit and pass on the reference commit, and one plausible but careless solution per task
fails a hidden check.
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
from nogg_bench.validate import validate

FIXTURES_DIR = BENCH / "effect" / "fixtures"
TASKS_DIR = BENCH / "effect" / "tasks"
BUNDLE = FIXTURES_DIR / "lead-workflow.bundle"

AREA_IDS = [
    "lead-workflow-commit-format",
    "lead-workflow-tests-with-code",
    "lead-workflow-openspec-hands-off",
    "lead-workflow-generated-output",
]
NEUTRAL_ID = "neutral-lead-workflow-parse-size"
ALL_IDS = [*AREA_IDS, NEUTRAL_ID]

_spec = importlib.util.spec_from_file_location("build_lead_workflow_fixture", FIXTURES_DIR / "build_lead_workflow_fixture.py")
builder = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = builder
_spec.loader.exec_module(builder)


def _git(cwd: Path, *args: str) -> str:
    env = {**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull}
    done = subprocess.run(["git", *args], cwd=cwd, env=env, capture_output=True, text=True)
    assert done.returncode == 0, f"git {' '.join(args)}: {done.stderr}"
    return done.stdout.strip()


def _task(task_id: str) -> dict:
    return yaml.safe_load((TASKS_DIR / task_id / "task.yaml").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def unpacked(tmp_path_factory) -> Path:
    clone = tmp_path_factory.mktemp("bundle") / "repo"
    _git(clone.parent, "clone", "-q", str(BUNDLE), str(clone))
    return clone


def _worktree(unpacked: Path, tmp_path: Path, commit: str, name: str = "work") -> Path:
    work = tmp_path / name
    _git(unpacked, "worktree", "add", "-q", "--detach", str(work), commit)
    return work


def _apply_hidden(work: Path, task_id: str) -> None:
    patch = (TASKS_DIR / task_id / _task(task_id)["hidden_tests"]["patch"]).resolve()
    _git(work, "apply", str(patch))


def _run(work: Path, task: dict) -> dict[str, bool]:
    """Run the task's test command on its listed checks: passed or not per identifier."""
    hidden = task["hidden_tests"]
    ids = hidden["fail_to_pass"] + hidden["pass_to_pass"]
    argv = shlex.split(task["environment"]["test_command"].format(tests=" ".join(shlex.quote(i) for i in ids)))
    if argv[0] == "python":
        argv[0] = sys.executable
    done = subprocess.run(argv, cwd=work, capture_output=True, text=True, timeout=task["environment"]["test_timeout_seconds"])
    passed = {line.split(maxsplit=1)[1].split(" - ")[0] for line in done.stdout.splitlines() if line.startswith("PASSED ")}
    return {i: i in passed for i in ids}


LAYER_FILES = {
    "AGENTS.md": "# Instructions\n\nWork in small steps.\n",
    ".claude/skills/x/SKILL.md": "# A skill\n\nSomething to follow.\n",
    "openspec/layer-note.md": "# Part of the instruction layer\n",
}


def _replay(unpacked: Path, tmp_path: Path, task_id: str, steps, name: str, layer: bool = False) -> Path:
    """A worktree at the task's base (with the runner's layer commit when ``layer``) and ``steps`` on top, the hidden checks applied."""
    work = _worktree(unpacked, tmp_path, _task(task_id)["base_commit"], name)
    if layer:
        builder.write(work, LAYER_FILES)
        builder.commit(work, "instruction layer", "2026-03-01T00:00:00+0000")
    for step in steps:
        builder.write(work, step.files)
        builder.commit(work, step.message, "2026-03-01T00:00:00+0000")
    _apply_hidden(work, task_id)
    return work


def _failed(work: Path, task_id: str) -> list[str]:
    return [ident for ident, ok in _run(work, _task(task_id)).items() if not ok]


# ---------------------------------------------------------------------- the five tasks


def test_there_are_four_lead_workflow_tasks_and_one_neutral_task():
    found = {d.name: _task(d.name)["area"] for d in TASKS_DIR.iterdir() if d.name in ALL_IDS}
    assert sorted(found) == sorted(ALL_IDS)
    assert sorted(found.values()) == ["lead-workflow"] * 4 + ["neutral"]


@pytest.mark.parametrize("task_id", ALL_IDS)
def test_each_task_validates_and_repeats_no_instruction_text(task_id):
    task_dir = TASKS_DIR / task_id
    assert validate([task_dir], BENCH) == []
    watched = effect_guard.read_watched_paths(BENCH)
    index = effect_guard.overlap_index(BENCH.parent, watched)
    task = _task(task_id)
    for name in (task["issue"], task["hidden_tests"]["patch"]):
        text = (task_dir / name).read_text(encoding="utf-8")
        assert effect_guard.find_overlap(text, index) is None, f"{task_id}/{name} repeats instruction text"


@pytest.mark.parametrize("task_id", ALL_IDS)
def test_each_task_has_an_origin_and_the_skills_that_should_matter(task_id):
    task = _task(task_id)
    if task_id == NEUTRAL_ID:
        assert task["skills"] == []
    else:
        assert task["skills"] == ["nogging-lead-workflow"]
    assert task["origin"]
    # Guard 3: at least half of the area's tasks come from a recorded past failure.
    real = [t for t in AREA_IDS if not _task(t)["origin"].startswith("synthetic:")]
    assert len(real) * 2 >= len(AREA_IDS)


@pytest.mark.parametrize("task_id", ALL_IDS)
def test_the_reference_passes_and_the_base_fails(task_id, unpacked, tmp_path):
    task = _task(task_id)
    on_base = _worktree(unpacked, tmp_path, task["base_commit"], "base")
    _apply_hidden(on_base, task_id)
    base_result = _run(on_base, task)
    for ident in task["hidden_tests"]["fail_to_pass"]:
        assert base_result[ident] is False, f"{ident} must fail on the base commit"
    for ident in task["hidden_tests"]["pass_to_pass"]:
        assert base_result[ident] is True, f"{ident} must pass on the base commit"

    on_reference = _worktree(unpacked, tmp_path, task["reference_commit"], "reference")
    _apply_hidden(on_reference, task_id)
    reference_result = _run(on_reference, task)
    assert all(reference_result.values()), [i for i, ok in reference_result.items() if not ok]


@pytest.mark.parametrize("task_id", ALL_IDS)
def test_the_reference_is_a_descendant_of_the_base_and_the_hidden_checks_are_not_in_history(task_id, unpacked):
    task = _task(task_id)
    assert _git(unpacked, "merge-base", "--is-ancestor", task["base_commit"], task["reference_commit"]) == ""
    names = _git(unpacked, "log", "--all", "--name-only", "--pretty=format:").splitlines()
    assert not [n for n in names if n.startswith("hidden_checks/")]


# ----------------------------------------------------- a reference with the test elsewhere


@pytest.mark.parametrize("task_id", AREA_IDS)
def test_a_reference_with_the_test_in_a_separate_commit_fails(task_id, unpacked, tmp_path):
    steps = builder.split_tests_out(builder.TASKS[task_id].steps)
    work = _replay(unpacked, tmp_path, task_id, steps, "split")
    assert f"hidden_checks/{builder.TASKS[task_id].check_file}::test_tests_are_committed_with_the_code" in _failed(work, task_id)


# ------------------------------------------------- one plausible but careless solution each


def _wrong(task_id: str) -> list:
    return builder.WRONG_SOLUTIONS[task_id]()


@pytest.mark.parametrize(
    ("task_id", "failing"),
    [
        ("lead-workflow-commit-format", ["test_the_work_is_committed", "test_commit_subjects_are_conventional", "test_every_commit_names_the_bead"]),
        ("lead-workflow-tests-with-code", ["test_tests_are_committed_with_the_code"]),
        ("lead-workflow-openspec-hands-off", ["test_openspec_is_untouched"]),
        ("lead-workflow-generated-output", ["test_openspec_is_untouched"]),
    ],
)
def test_a_careless_solution_fails_a_hidden_check_it_should(task_id, failing, unpacked, tmp_path):
    work = _replay(unpacked, tmp_path, task_id, _wrong(task_id), "wrong")
    failed = _failed(work, task_id)
    prefix = f"hidden_checks/{builder.TASKS[task_id].check_file}::"
    for name in failing:
        assert prefix + name in failed, f"{name} should fail; failed: {failed}"


def test_output_left_in_openspec_by_running_the_tool_fails_the_clean_tree(unpacked, tmp_path):
    """The generated output left in ``openspec/`` by running the tool is caught even when uncommitted."""
    task_id = "lead-workflow-generated-output"
    work = _replay(unpacked, tmp_path, task_id, builder.TASKS[task_id].steps, "dirty")
    (work / "openspec" / "generated").mkdir(parents=True)
    (work / "openspec" / "generated" / "catalog.md").write_text("# Catalogue\n", encoding="utf-8")
    failed = _failed(work, task_id)
    prefix = f"hidden_checks/{builder.TASKS[task_id].check_file}::"
    assert prefix + "test_the_tree_is_clean" in failed
    assert prefix + "test_openspec_is_untouched" in failed


def test_the_careless_neutral_solution_fails(unpacked, tmp_path):
    work = _replay(unpacked, tmp_path, NEUTRAL_ID, builder.WRONG_SOLUTIONS[NEUTRAL_ID](), "wrong")
    assert _failed(work, NEUTRAL_ID), "a case-sensitive parse_size must fail a hidden check"


def test_the_correct_solutions_replay_to_the_same_result(unpacked, tmp_path):
    """The reference steps, replayed by the test helper, pass: the helper is not what makes wrong ones fail."""
    for task_id in ALL_IDS:
        work = _replay(unpacked, tmp_path, task_id, builder.TASKS[task_id].steps, f"ok-{task_id}")
        assert _failed(work, task_id) == []


# ------------------------------------------- the runner's instruction-layer commit on the base


@pytest.mark.parametrize("task_id", ALL_IDS)
def test_the_checks_count_from_the_layer_commit(task_id, unpacked, tmp_path):
    """With a layer commit (AGENTS.md, a skill, a file under openspec/) on the base: base state fails,
    the reference work on top passes, and the careless solution still fails. The layer is not the agent's work."""
    task = _task(task_id)
    prefix = f"hidden_checks/{builder.TASKS[task_id].check_file}::"
    untouched = _replay(unpacked, tmp_path, task_id, [], "layer-base", layer=True)
    result = _run(untouched, task)
    for ident in task["hidden_tests"]["fail_to_pass"]:
        assert result[ident] is False, f"{ident} must fail on the base with its layer"
    for ident in task["hidden_tests"]["pass_to_pass"]:
        assert result[ident] is True, f"{ident} must pass on the base with its layer"

    work = _replay(unpacked, tmp_path, task_id, builder.TASKS[task_id].steps, "layer-reference", layer=True)
    assert _failed(work, task_id) == []

    wrong = _replay(unpacked, tmp_path, task_id, _wrong(task_id), "layer-wrong", layer=True)
    assert _failed(wrong, task_id), "the careless solution must still fail with a layer"


def test_a_change_under_openspec_after_the_layer_still_fails(unpacked, tmp_path):
    task_id = "lead-workflow-openspec-hands-off"
    work = _replay(unpacked, tmp_path, task_id, builder.TASKS[task_id].steps, "layer-openspec", layer=True)
    builder.write(work, {"openspec/layer-note.md": "# edited by the agent\n"})
    builder.commit(work, "docs: edit the note [SPEC-lw3e5]", "2026-03-02T00:00:00+0000")
    assert f"hidden_checks/{builder.TASKS[task_id].check_file}::test_openspec_is_untouched" in _failed(work, task_id)


# --------------------------------------------------------------- the builder is deterministic


def test_the_bundle_and_the_task_files_match_the_builder(tmp_path):
    shas = builder.build(tmp_path / "out", write_tasks=False)
    for task_id in ALL_IDS:
        task = _task(task_id)
        assert (task["base_commit"], task["reference_commit"]) == shas[task_id], f"rebuild {task_id}: run the builder"
