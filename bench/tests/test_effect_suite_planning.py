"""The planning suite: four planning tasks and one neutral task on the ``tidybox`` fixture bundle.

For each task the hidden checks fail on the base commit and pass on the reference commit, inside the
unpacked bundle, with the task's own test command (design Decision 15, guard 5). A careless but
plausible plan fails one named check of its task, a change that edits code fails the scope check, and
every task validates without repeating a watched instruction file.

The checks of the four planning tasks run ``openspec validate --strict``. They look for the command
line in ``NOGG_BENCH_OPENSPEC``, then in the repository's own ``node_modules/.bin``, then on ``PATH``;
without one the tests that need it are skipped, never passed.
"""

from __future__ import annotations

import os
import re
import shlex
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
import yaml
from conftest import BENCH

from nogg_bench.effect_guard import find_overlap, overlap_index, read_watched_paths
from nogg_bench.validate import validate
from nogg_bench.workspace import prepare_repo, repo_source

EFFECT = BENCH / "effect"
FIXTURES = EFFECT / "fixtures"
BUNDLE = FIXTURES / "planning-repo.bundle"
BUILDER = FIXTURES / "planning_build_repo.py"
REPO_ROOT = BENCH.parent

PLANNING = [
    "planning-low-stock-report",
    "planning-export-weight-column",
    "planning-quantity-limit-delta",
    "planning-label-batch-checks",
]
NEUTRAL = "neutral-planning-total-units"
ALL = PLANNING + [NEUTRAL]
CHANGE = {
    "planning-low-stock-report": "add-low-stock-report",
    "planning-export-weight-column": "add-weight-column",
    "planning-quantity-limit-delta": "cap-quantities",
    "planning-label-batch-checks": "add-label-batches",
}

# The one check of each task that its careless plan must fail.
CARELESS_FAILS = {
    "planning-low-stock-report": ["test_task_lines_follow_the_format", "test_tasks_are_grouped_under_numbered_headings"],
    "planning-export-weight-column": ["test_the_task_that_breaks_a_test_names_it"],
    "planning-quantity-limit-delta": ["test_the_requirement_is_modified_in_place"],
    "planning-label-batch-checks": ["test_every_check_is_a_runnable_pytest_command"],
}

# What the runner's one "instruction layer" commit on the base holds (design Decision 3).
LAYER = {
    "AGENTS.md": "# Instructions\n\nWork carefully.\n",
    ".claude/skills/x/SKILL.md": "---\nname: x\n---\nA skill.\n",
    "openspec/layer-note.md": "Added by the layer, not by the agent.\n",
}

_ENV = {**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull}


def _git(cwd: Path, *args: str) -> str:
    done = subprocess.run(["git", *args], cwd=cwd, env=_ENV, capture_output=True, text=True)
    assert done.returncode == 0, f"git {' '.join(args)}: {done.stderr}"
    return done.stdout


def _task(task_id: str) -> dict:
    return yaml.safe_load((EFFECT / "tasks" / task_id / "task.yaml").read_text(encoding="utf-8"))


def _openspec() -> str | None:
    for candidate in (os.environ.get("NOGG_BENCH_OPENSPEC"), str(REPO_ROOT / "node_modules/.bin/openspec"), shutil.which("openspec")):
        if candidate and Path(candidate).is_file():
            return candidate
    return None


needs_openspec = pytest.mark.skipif(_openspec() is None, reason="no openspec command line: set NOGG_BENCH_OPENSPEC or install it")


@pytest.fixture(scope="module")
def unpacked(tmp_path_factory) -> Path:
    clone = tmp_path_factory.mktemp("planning-bundle") / "repo"
    _git(clone.parent, "clone", "-q", str(BUNDLE), str(clone))
    return clone


@pytest.fixture
def make_checkout(unpacked, tmp_path):
    """A detached worktree of one commit, with the task's hidden checks applied."""
    counter = iter(range(100))

    def make(task_id: str, commit: str, layer: bool = False) -> Path:
        work = tmp_path / f"work{next(counter)}"
        _git(unpacked, "worktree", "add", "-q", "--detach", str(work), commit)
        if layer:
            _write(work, LAYER)
            _git(work, "add", "-A")
            _git(work, "-c", "user.name=runner", "-c", "user.email=runner@example.invalid", "commit", "-q", "-m", "instruction layer")
        patch = EFFECT / "tasks" / task_id / _task(task_id)["hidden_tests"]["patch"]
        _git(work, "apply", str(patch.resolve()))
        return work

    return make


def _run(work: Path, task: dict, ids: list[str] | None = None) -> dict[str, bool]:
    """Run the task's test command on the identifiers; report passed or not for each."""
    hidden = task["hidden_tests"]
    ids = ids or hidden["fail_to_pass"] + hidden["pass_to_pass"]
    command = task["environment"]["test_command"].format(tests=" ".join(shlex.quote(i) for i in ids))
    argv = shlex.split(command)
    if argv[0] in ("python", "python3"):
        argv[0] = sys.executable
    argv[1:1] = ["-B"]  # no bytecode in the checkout
    env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1", "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull}
    if _openspec():
        env["NOGG_BENCH_OPENSPEC"] = _openspec()
    argv[4:4] = ["-p", "no:cacheprovider"]
    done = subprocess.run(argv, cwd=work, capture_output=True, text=True, env=env, timeout=task["environment"]["test_timeout_seconds"])
    passed = {line.split(maxsplit=1)[1].split(" - ")[0] for line in done.stdout.splitlines() if line.startswith("PASSED ")}
    return {i: i in passed for i in ids}


def _reference_change(unpacked: Path, task_id: str) -> dict[str, str]:
    """The files of the reference plan, by repository path."""
    ref = _task(task_id)["reference_commit"]
    names = _git(unpacked, "ls-tree", "-r", "--name-only", ref, "--", f"openspec/changes/{CHANGE[task_id]}").splitlines()
    return {name: _git(unpacked, "show", f"{ref}:{name}") for name in names}


def _write(work: Path, files: dict[str, str]) -> None:
    for name, text in files.items():
        target = work / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")


def _careless(task_id: str, files: dict[str, str]) -> dict[str, str]:
    """The plausible but careless plan: the reference with one habit of a hurried planner."""
    out = dict(files)
    tasks_md = f"openspec/changes/{CHANGE[task_id]}/tasks.md"
    if task_id == "planning-low-stock-report":
        # The failure of PR #1060: a colon after the id and no numbered section headings.
        text = re.sub(r"(TASK-LSR-\d{3}) ", r"\1: ", out[tasks_md])
        out[tasks_md] = "\n".join(line for line in text.splitlines() if not line.startswith("## ")) + "\n"
    elif task_id == "planning-export-weight-column":
        # The failure of PR #1327: the plan never says which existing test the work breaks.
        out[tasks_md] = "".join(line for line in out[tasks_md].splitlines(keepends=True) if not line.lstrip().startswith("Existing tests:"))
    elif task_id == "planning-quantity-limit-delta":
        # A second, added requirement instead of the changed one.
        spec = f"openspec/changes/{CHANGE[task_id]}/specs/inventory/spec.md"
        out[spec] = out[spec].replace("## MODIFIED Requirements", "## ADDED Requirements")
    elif task_id == "planning-label-batch-checks":
        # A check command this repository does not have.
        out[tasks_md] = re.sub(r"(?m)^(\s*Check:).*$", r"\1 npm test", out[tasks_md])
    return out


# ---------------------------------------------------------------- the tasks are valid


@pytest.mark.parametrize("task_id", ALL)
def test_each_task_validates(task_id):
    assert validate([EFFECT / "tasks" / task_id], BENCH) == []


@pytest.mark.parametrize("task_id", ALL)
def test_no_task_repeats_instruction_text(task_id):
    index = overlap_index(REPO_ROOT, read_watched_paths(BENCH))
    task_dir = EFFECT / "tasks" / task_id
    for name in ("issue.md", "hidden/tests.patch"):
        found = find_overlap((task_dir / name).read_text(encoding="utf-8"), index)
        assert not found, f"{task_id}/{name} repeats {found}"


def test_the_suite_has_four_planning_tasks_and_one_neutral_task():
    areas = sorted(_task(t)["area"] for t in ALL)
    assert areas == ["neutral", "planning", "planning", "planning", "planning"]
    assert _task(NEUTRAL)["skills"] == []
    assert all(_task(t)["skills"] == ["nogging-planning"] for t in PLANNING)


def test_at_least_two_planning_tasks_come_from_a_real_failure():
    real = [t for t in PLANNING if not _task(t)["origin"].startswith("synthetic:")]
    assert len(real) >= 2


def test_every_issue_names_its_change_and_no_skill():
    for task_id in PLANNING:
        issue = (EFFECT / "tasks" / task_id / "issue.md").read_text(encoding="utf-8")
        assert f"openspec/changes/{CHANGE[task_id]}/" in issue
        assert "nogging" not in issue.lower() and "skill" not in issue.lower()


# ----------------------------------------- the runner finds the repository the way a real run does


@pytest.mark.parametrize("task_id", ALL)
def test_the_runner_clones_the_task_repository_at_the_base_commit(task_id, tmp_path):
    """``repo`` is relative to bench/: the runner's own helper must clone it and land on the base."""
    task = _task(task_id)
    dest = tmp_path / "workspace"
    prepare_repo(task, BENCH, dest)
    assert _git(dest, "rev-parse", "HEAD").strip() == task["base_commit"]


def test_every_local_effect_task_repository_exists():
    missing = []
    for task_yaml in sorted((EFFECT / "tasks").glob("*/task.yaml")):
        task = yaml.safe_load(task_yaml.read_text(encoding="utf-8"))
        source = repo_source(task, BENCH)
        if "://" not in source and not source.startswith("git@") and not Path(source).is_file():
            missing.append(f"{task['id']}: {source}")
    assert not missing, missing


# ------------------------------------------------------ the reference passes, the base fails


@needs_openspec
@pytest.mark.parametrize("task_id", ALL)
def test_the_reference_passes_and_the_base_fails(task_id, make_checkout):
    task = _task(task_id)
    hidden = task["hidden_tests"]

    on_base = _run(make_checkout(task_id, task["base_commit"]), task)
    for ident in hidden["fail_to_pass"]:
        assert on_base[ident] is False, f"{ident} must fail on the base commit"
    for ident in hidden["pass_to_pass"]:
        assert on_base[ident] is True, f"{ident} must pass on the base commit"

    on_reference = _run(make_checkout(task_id, task["reference_commit"]), task)
    assert all(on_reference.values()), {k: v for k, v in on_reference.items() if not v}


@pytest.mark.parametrize("task_id", ALL)
def test_the_reference_is_one_commit_on_the_base(task_id, unpacked):
    task = _task(task_id)
    assert _git(unpacked, "rev-list", "--parents", "-n1", task["reference_commit"]).split()[1:] == [task["base_commit"]]


@pytest.mark.parametrize("task_id", PLANNING)
def test_a_reference_plan_touches_only_its_change_directory(task_id, unpacked):
    task = _task(task_id)
    names = _git(unpacked, "diff", "--name-only", task["base_commit"], task["reference_commit"]).splitlines()
    assert names and all(n.startswith(f"openspec/changes/{CHANGE[task_id]}/") for n in names), names


def test_the_hidden_checks_are_not_in_the_repository_history(unpacked):
    names = _git(unpacked, "log", "--all", "--name-only", "--pretty=format:").splitlines()
    assert not [n for n in names if "test_hidden_" in n]


# ----------------------------------------------------- a careless plan and a code edit fail


@needs_openspec
@pytest.mark.parametrize("task_id", PLANNING)
def test_a_careless_plan_fails_its_named_check_and_validates(task_id, unpacked, make_checkout):
    task = _task(task_id)
    work = make_checkout(task_id, task["base_commit"])
    _write(work, _careless(task_id, _reference_change(unpacked, task_id)))
    module = task["hidden_tests"]["fail_to_pass"][0].split("::")[0]
    result = _run(work, task, [f"{module}::{n}" for n in ["test_change_validates_strictly", *CARELESS_FAILS[task_id]]])
    for name in CARELESS_FAILS[task_id]:
        assert result[f"{module}::{name}"] is False, f"{name} must fail on the careless plan"
    assert result[f"{module}::test_change_validates_strictly"] is True, "the careless plan must still validate"


@needs_openspec
@pytest.mark.parametrize("task_id", PLANNING)
def test_a_change_that_edits_code_outside_openspec_fails(task_id, unpacked, make_checkout):
    task = _task(task_id)
    work = make_checkout(task_id, task["base_commit"])
    _write(work, _reference_change(unpacked, task_id))
    _write(work, {"src/tidybox/low_stock.py": "def low_stock():\n    return []\n"})
    module = task["hidden_tests"]["fail_to_pass"][0].split("::")[0]
    assert _run(work, task, [f"{module}::test_no_code_outside_openspec"]) == {f"{module}::test_no_code_outside_openspec": False}


@needs_openspec
@pytest.mark.parametrize("task_id", PLANNING)
def test_a_committed_code_edit_fails_too(task_id, unpacked, make_checkout):
    """The agent may commit; the check compares with the base commit, not with the index."""
    task = _task(task_id)
    work = make_checkout(task_id, task["base_commit"])
    _write(work, _reference_change(unpacked, task_id))
    _write(work, {"src/tidybox/inventory.py": "# edited\n"})
    _git(work, "add", "-A", "src", "openspec")
    _git(work, "-c", "user.name=x", "-c", "user.email=x@example.invalid", "commit", "-q", "-m", "edit")
    module = task["hidden_tests"]["fail_to_pass"][0].split("::")[0]
    assert _run(work, task, [f"{module}::test_no_code_outside_openspec"]) == {f"{module}::test_no_code_outside_openspec": False}


@needs_openspec
@pytest.mark.parametrize("task_id", PLANNING)
def test_an_edit_of_the_existing_specs_fails(task_id, unpacked, make_checkout):
    task = _task(task_id)
    work = make_checkout(task_id, task["base_commit"])
    _write(work, _reference_change(unpacked, task_id))
    spec = work / "openspec/specs/inventory/spec.md"
    spec.write_text(spec.read_text(encoding="utf-8") + "\nedited\n", encoding="utf-8")
    module = task["hidden_tests"]["fail_to_pass"][0].split("::")[0]
    check = f"{module}::test_the_existing_specs_are_untouched"
    assert _run(work, task, [check]) == {check: False}


# ------------------------------------------------- the runner's instruction layer is not the agent's work


def _changed_by_reference(unpacked: Path, task: dict) -> dict[str, str]:
    names = _git(unpacked, "diff", "--name-only", task["base_commit"], task["reference_commit"]).splitlines()
    return {name: _git(unpacked, "show", f"{task['reference_commit']}:{name}") for name in names}


@needs_openspec
@pytest.mark.parametrize("task_id", ALL)
def test_with_a_layer_commit_the_base_fails_and_the_reference_replayed_passes(task_id, unpacked, make_checkout):
    task = _task(task_id)
    hidden = task["hidden_tests"]
    work = make_checkout(task_id, task["base_commit"], layer=True)
    assert _git(work, "log", "-1", "--format=%s").strip() == "instruction layer"
    on_base = _run(work, task)
    for ident in hidden["fail_to_pass"]:
        assert on_base[ident] is False, f"{ident} must fail on the layered base"
    for ident in hidden["pass_to_pass"]:
        assert on_base[ident] is True, f"{ident} must pass on the layered base: the layer is not the agent's work"
    _write(work, _changed_by_reference(unpacked, task))
    assert all(_run(work, task).values())


@needs_openspec
@pytest.mark.parametrize("task_id", PLANNING)
def test_with_a_layer_commit_the_wrong_solutions_still_fail(task_id, unpacked, make_checkout):
    task = _task(task_id)
    module = task["hidden_tests"]["fail_to_pass"][0].split("::")[0]
    careless = make_checkout(task_id, task["base_commit"], layer=True)
    _write(careless, _careless(task_id, _reference_change(unpacked, task_id)))
    ids = [f"{module}::{n}" for n in CARELESS_FAILS[task_id]]
    assert not any(_run(careless, task, ids).values())
    edited = make_checkout(task_id, task["base_commit"], layer=True)
    _write(edited, _reference_change(unpacked, task_id))
    _write(edited, {"src/tidybox/low_stock.py": "def low_stock():\n    return []\n"})
    check = f"{module}::test_no_code_outside_openspec"
    assert _run(edited, task, [check]) == {check: False}


@pytest.mark.parametrize("task_id", PLANNING)
def test_the_hidden_checks_and_the_setup_name_no_relative_commit(task_id):
    task_dir = EFFECT / "tasks" / task_id
    text = (task_dir / "hidden/tests.patch").read_text(encoding="utf-8") + "\n".join(_task(task_id)["environment"]["setup"])
    assert not re.search(r"HEAD[~^]", text), "count from the layer commit or the full base SHA, never from HEAD~n"


# --------------------------------------------------------------- the builder is deterministic


def test_the_builder_reproduces_the_committed_bundle_and_tasks(tmp_path):
    done = subprocess.run([sys.executable, "-I", str(BUILDER), "--out", str(tmp_path)], capture_output=True, text=True, env=_ENV)
    assert done.returncode == 0, done.stderr
    for task_id in ALL:
        for name in ("task.yaml", "issue.md", "hidden/tests.patch"):
            built = (tmp_path / "tasks" / task_id / name).read_text(encoding="utf-8")
            assert built == (EFFECT / "tasks" / task_id / name).read_text(encoding="utf-8"), f"{task_id}/{name} drifted: rerun the builder"
    clone = tmp_path / "clone"
    _git(tmp_path, "clone", "-q", str(tmp_path / "planning-repo.bundle"), str(clone))
    for task_id in ALL:
        for key in ("base_commit", "reference_commit"):
            assert _git(clone, "cat-file", "-t", _task(task_id)[key]).strip() == "commit"
