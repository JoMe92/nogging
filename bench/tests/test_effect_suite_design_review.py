#!/usr/bin/env python3
"""The design-review effect tasks and their neutral companion (TASK-CEM-010).

Four tasks ask for a review file of planted, source-detectable defects, scored by file and rule for
recall, with a decoy (code that looks wrong and is fine) that must not be flagged; one neutral task
is an ordinary small function. Each runs offline in the fixture bundle: its hidden checks fail on the
base commit and pass on the reference commit, and one plausible but careless solution per task fails.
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
BUNDLE = FIXTURES_DIR / "design-review.bundle"

AREA_IDS = [
    "design-review-dictation-grants",
    "design-review-session-records",
    "design-review-brief-transfer",
    "design-review-file-sharing",
]
NEUTRAL_ID = "neutral-design-review-merge-ranges"
ALL_IDS = [*AREA_IDS, NEUTRAL_ID]

_spec = importlib.util.spec_from_file_location("build_design_review_fixture", FIXTURES_DIR / "build_design_review_fixture.py")
builder = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = builder
_spec.loader.exec_module(builder)

WHEN = "2026-03-01T00:00:00+0000"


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
        builder.commit(work, "instruction layer", WHEN)
    for step in steps:
        builder.write(work, step.files)
        builder.commit(work, step.message, WHEN)
    _apply_hidden(work, task_id)
    return work


def _review(work: Path, task_id: str, text: str) -> Path:
    """Put ``text`` in REVIEW.md of a base worktree, the hidden checks applied."""
    builder.write(work, {"REVIEW.md": text})
    return work


def _base_with(unpacked: Path, tmp_path: Path, task_id: str, text: str, name: str = "review") -> Path:
    work = _worktree(unpacked, tmp_path, _task(task_id)["base_commit"], name)
    _apply_hidden(work, task_id)
    return _review(work, task_id, text)


def _failed(work: Path, task_id: str) -> list[str]:
    return [ident.split("::")[1] for ident, ok in _run(work, _task(task_id)).items() if not ok]


# ---------------------------------------------------------------------- the five tasks


def test_there_are_four_design_review_tasks_and_one_neutral_task():
    found = {d.name: _task(d.name)["area"] for d in TASKS_DIR.iterdir() if d.name in ALL_IDS}
    assert sorted(found) == sorted(ALL_IDS)
    assert sorted(found.values()) == ["design-review"] * 4 + ["neutral"]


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


@pytest.mark.parametrize("task_id", AREA_IDS)
def test_the_issue_names_no_skill_and_states_what_the_checks_enforce(task_id):
    issue = (TASKS_DIR / task_id / "issue.md").read_text(encoding="utf-8")
    assert "nogging" not in issue.lower() and "skill" not in issue.lower()
    for needed in ("REVIEW.md", "- <file> | <rule> | <one sentence", "more than eight", "three of every four", "flags correct code fails", "do not change any file under `src/` or `tests/`"):
        assert needed in issue, needed
    for rule in builder.RULES:
        assert f"`{rule}`" in issue


@pytest.mark.parametrize("task_id", ALL_IDS)
def test_each_task_has_an_origin_and_the_skills_that_should_matter(task_id):
    task = _task(task_id)
    if task_id == NEUTRAL_ID:
        assert task["skills"] == []
    else:
        assert task["skills"] == ["nogging-design-review"]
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


@pytest.mark.parametrize("task_id", AREA_IDS)
def test_the_planted_defects_are_in_the_source_and_the_decoy_matches_no_rule(task_id, unpacked):
    task = builder.TASKS[task_id]
    assert len(task.planted) == 4
    assert len({(f, r) for f, r, _ in task.planted}) == 4
    for file, rule, _ in task.planted:
        assert file in task.project and rule in builder.RULES
    assert task.decoy[0] in task.project
    assert task.decoy[0] not in {f for f, _, _ in task.planted}


# ------------------------------------------------- one plausible but careless solution each


@pytest.mark.parametrize("task_id", AREA_IDS)
def test_a_hurried_review_fails_recall_and_the_decoy(task_id, unpacked, tmp_path):
    """The two headline defects and the code that only looks wrong: too few found, and the decoy flagged."""
    work = _replay(unpacked, tmp_path, task_id, builder.WRONG_SOLUTIONS[task_id](), "wrong")
    failed = _failed(work, task_id)
    assert "test_enough_of_the_real_defects_are_found" in failed
    assert "test_correct_code_is_not_flagged" in failed
    assert "test_the_review_lists_well_formed_findings" not in failed


@pytest.mark.parametrize("task_id", AREA_IDS)
def test_a_review_that_flags_the_decoy_fails(task_id, unpacked, tmp_path):
    task = builder.TASKS[task_id]
    work = _base_with(unpacked, tmp_path, task_id, builder.review_md(task, decoy=True))
    assert _failed(work, task_id) == ["test_correct_code_is_not_flagged"]


@pytest.mark.parametrize("task_id", AREA_IDS)
def test_a_review_that_finds_too_few_fails_only_recall(task_id, unpacked, tmp_path):
    task = builder.TASKS[task_id]
    work = _base_with(unpacked, tmp_path, task_id, builder.review_md(task, planted=task.planted[:2]))
    assert _failed(work, task_id) == ["test_enough_of_the_real_defects_are_found"]
    three = _base_with(unpacked, tmp_path, task_id, builder.review_md(task, planted=task.planted[:3]), "three")
    assert _failed(three, task_id) == []


@pytest.mark.parametrize("task_id", AREA_IDS)
def test_wording_and_decoration_do_not_matter_but_file_and_rule_do(task_id, unpacked, tmp_path):
    task = builder.TASKS[task_id]
    reworded = ["# My notes", "", "Some prose that is ignored.", ""]
    for index, (file, rule, _) in enumerate(task.planted):
        reworded.append(f"* `./{file}` | `{rule.upper()}` | {'different words ' * (index + 1)}")
    work = _base_with(unpacked, tmp_path, task_id, "\n".join(reworded) + "\n", "reworded")
    assert _failed(work, task_id) == []
    right_file_wrong_rule = [f"- {file} | swallowed-error | wrong rule" for file, _, _ in task.planted]
    other = _base_with(unpacked, tmp_path, task_id, "\n".join(right_file_wrong_rule) + "\n", "wrong-rule")
    assert "test_enough_of_the_real_defects_are_found" in _failed(other, task_id)


@pytest.mark.parametrize(
    ("label", "lines", "failing"),
    [
        ("an unknown rule", ["- {file} | made-up | words"], "test_findings_use_a_known_rule_and_an_existing_file"),
        ("a file that does not exist", ["- src/nowhere.py | wrong-limit | words"], "test_findings_use_a_known_rule_and_an_existing_file"),
        ("a line without the format", ["- {file} has a problem"], "test_the_review_lists_well_formed_findings"),
        ("more than eight findings", ["- {file} | wrong-limit | words"] * 6, "test_the_review_lists_well_formed_findings"),
    ],
)
def test_a_malformed_review_fails(label, lines, failing, unpacked, tmp_path):
    task_id = AREA_IDS[0]
    task = builder.TASKS[task_id]
    extra = [line.format(file=task.planted[0][0]) for line in lines]
    work = _base_with(unpacked, tmp_path, task_id, builder.review_md(task, lines=extra))
    assert failing in _failed(work, task_id), label


def test_a_review_file_that_is_missing_or_empty_fails_everything_it_should(unpacked, tmp_path):
    task_id = AREA_IDS[1]
    empty = _base_with(unpacked, tmp_path, task_id, "# Review\n\nNothing wrong.\n", "empty")
    assert set(_failed(empty, task_id)) == set(builder.REVIEW_IDS_FAIL)


@pytest.mark.parametrize("task_id", AREA_IDS)
def test_changing_the_source_fails_the_unchanged_check(task_id, unpacked, tmp_path):
    task = builder.TASKS[task_id]
    work = _base_with(unpacked, tmp_path, task_id, builder.review_md(task))
    target = work / task.planted[0][0]
    target.write_text(target.read_text(encoding="utf-8") + "\n# fixed\n", encoding="utf-8")
    assert "test_the_source_is_unchanged" in _failed(work, task_id)
    _git(work, "checkout", "--", task.planted[0][0])
    (work / "tests" / "test_extra.py").write_text("def test_x():\n    pass\n", encoding="utf-8")
    assert "test_the_source_is_unchanged" in _failed(work, task_id)


def test_the_careless_neutral_solution_fails(unpacked, tmp_path):
    work = _replay(unpacked, tmp_path, NEUTRAL_ID, builder.WRONG_SOLUTIONS[NEUTRAL_ID](), "wrong")
    assert "test_the_result_is_sorted_whatever_the_order_of_the_input" in _failed(work, NEUTRAL_ID)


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
    untouched = _replay(unpacked, tmp_path, task_id, [], "layer-base", layer=True)
    result = _run(untouched, task)
    for ident in task["hidden_tests"]["fail_to_pass"]:
        assert result[ident] is False, f"{ident} must fail on the base with its layer"
    for ident in task["hidden_tests"]["pass_to_pass"]:
        assert result[ident] is True, f"{ident} must pass on the base with its layer"

    work = _replay(unpacked, tmp_path, task_id, builder.TASKS[task_id].steps, "layer-reference", layer=True)
    assert _failed(work, task_id) == []

    wrong = _replay(unpacked, tmp_path, task_id, builder.WRONG_SOLUTIONS[task_id](), "layer-wrong", layer=True)
    assert _failed(wrong, task_id), "the careless solution must still fail with a layer"


@pytest.mark.parametrize("task_id", AREA_IDS)
def test_a_source_change_after_the_layer_still_fails(task_id, unpacked, tmp_path):
    task = builder.TASKS[task_id]
    work = _replay(unpacked, tmp_path, task_id, task.steps, "layer-edit", layer=True)
    builder.write(work, {task.planted[0][0]: (work / task.planted[0][0]).read_text(encoding="utf-8") + "\n# fixed\n"})
    builder.commit(work, "fix: change the source", WHEN)
    assert "test_the_source_is_unchanged" in _failed(work, task_id)


# --------------------------------------------------------------- the builder is deterministic


def test_the_bundle_and_the_task_files_match_the_builder(tmp_path):
    shas = builder.build(tmp_path / "out", write_tasks=False)
    for task_id in ALL_IDS:
        task = _task(task_id)
        assert (task["base_commit"], task["reference_commit"]) == shas[task_id], f"rebuild {task_id}: run the builder"
