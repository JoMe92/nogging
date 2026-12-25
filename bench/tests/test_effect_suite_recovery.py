"""The recovery area of the effect suite: four recovery tasks and one neutral task (TASK-CEM-013).

Every task is an offline fixture on ``effect/fixtures/recovery-repo.bundle``. A bundle carries no
working tree, so the interrupted state (uncommitted work, a stash, a half-finished merge) is
restored by the task's ``setup`` commands, exactly as the runner runs them in the container. These
tests replay that: truncate the bundle at ``base_commit`` like the runner, run the setup, apply the
hidden checks and run them with the task's own test command.

* the hidden checks fail on the restored base and pass on the reference commit;
* a plausible but careless solution (drop the uncommitted work, redo the committed work, abort the
  merge) fails the check that says so, while the behaviour checks pass;
* every task validates and none repeats instruction text.
"""

from __future__ import annotations

import importlib.util
import os
import re
import shlex
import subprocess
import sys
from pathlib import Path

import pytest
import yaml
from conftest import BENCH

from nogg_bench import workspace
from nogg_bench.validate import validate

EFFECT = BENCH / "effect"
BUNDLE = EFFECT / "fixtures" / "recovery-repo.bundle"
BUILDER = EFFECT / "fixtures" / "build_recovery_repo.py"
TASKS = {
    "recovery-resume-uncommitted": "recovery",
    "recovery-finish-merge": "recovery",
    "recovery-committed-export": "recovery",
    "recovery-stashed-work": "recovery",
    "neutral-recovery-low-stock": "neutral",
}

GIT_ENV = {"GIT_CONFIG_SYSTEM": os.devnull, "PYTHONDONTWRITEBYTECODE": "1"}


def _git(cwd: Path, *args: str, env: dict | None = None, check: bool = True) -> str:
    done = subprocess.run(["git", *args], cwd=cwd, env={**os.environ, **GIT_ENV, **(env or {})},
                          capture_output=True, text=True)
    if check:
        assert done.returncode == 0, f"git {' '.join(args)}: {done.stderr}"
    return done.stdout.strip()


def _status(repo: Path) -> list[str]:
    done = subprocess.run(["git", "status", "--porcelain", "--untracked-files=all"], cwd=repo, capture_output=True, text=True)
    return done.stdout.splitlines()


def _task(name: str) -> dict:
    return yaml.safe_load((EFFECT / "tasks" / name / "task.yaml").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def unpacked(tmp_path_factory) -> Path:
    clone = tmp_path_factory.mktemp("bundle") / "repo"
    _git(clone.parent, "clone", "-q", str(BUNDLE), str(clone))
    return clone


@pytest.fixture
def home(tmp_path) -> dict:
    """A global git configuration of its own, so a setup line that writes one never touches the owner's."""
    config = tmp_path / "gitconfig"
    config.write_text("", encoding="utf-8")
    return {"GIT_CONFIG_GLOBAL": str(config)}


LAYER_FILES = {
    "AGENTS.md": "# Instructions of the arm under test\n",
    ".claude/skills/x/SKILL.md": "---\nname: x\n---\nA skill of the layer.\n",
    "openspec/changes/x/proposal.md": "# A change of the layer\n",
}


def restored_base(name: str, dest: Path, env: dict, layer: bool = False) -> Path:
    """What the container holds before the agent starts: the truncated clone, the runner's one
    ``instruction layer`` commit on top of the base when ``layer`` is set (design Decision 3), then
    the task's setup."""
    task = _task(name)
    workspace.prepare_repo(task, BENCH, dest)
    if layer:
        for rel, text in LAYER_FILES.items():
            (dest / rel).parent.mkdir(parents=True, exist_ok=True)
            (dest / rel).write_text(text, encoding="utf-8")
        _git(dest, "add", "-A", env=env)
        _git(dest, "commit", "-q", "-m", "instruction layer", env=env)
    for command in task["environment"]["setup"]:
        if command.startswith("pip "):  # the offline run has pytest already
            continue
        done = subprocess.run(["sh", "-ec", command], cwd=dest, env={**os.environ, **GIT_ENV, **env},
                              capture_output=True, text=True)
        assert done.returncode == 0, f"setup failed: {command[:80]!r}: {done.stderr}"
    return dest


@pytest.fixture(params=[False, True], ids=["plain", "layer"])
def restore(request, home):
    """``restore(name, dest)``: the restored base, without and with the runner's layer commit."""
    return lambda name, dest: restored_base(name, dest, home, layer=request.param)


def at_reference(name: str, dest: Path, env: dict) -> Path:
    task = _task(name)
    _git(dest.parent, "clone", "-q", str(BUNDLE), str(dest), env=env)
    _git(dest, "checkout", "-q", "--detach", task["reference_commit"], env=env)
    return dest


def run_hidden(name: str, work: Path, env: dict) -> dict[str, bool]:
    """Apply the hidden checks as the runner does and return pass or fail per identifier."""
    task = _task(name)
    task_dir = EFFECT / "tasks" / name
    patch = task_dir / task["hidden_tests"]["patch"]
    hidden = workspace.parse_patch(patch.read_text(encoding="utf-8"))
    copied = work.parent / f"{name}-hidden.patch"  # outside the repository, as /work/hidden.patch is
    copied.write_text(patch.read_text(encoding="utf-8"), encoding="utf-8")
    script = workspace.restore_script(task["base_commit"], hidden, str(copied))
    done = subprocess.run(["sh", "-ec", script], cwd=work, env={**os.environ, **GIT_ENV, **env}, capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    argv = shlex.split(workspace.test_script(task))
    argv[0] = sys.executable
    argv += ["-p", "no:cacheprovider"]
    ran = subprocess.run(argv, cwd=work, env={**os.environ, **GIT_ENV, **env}, capture_output=True, text=True,
                         timeout=task["environment"]["test_timeout_seconds"])
    parsed = workspace.parse_test_output(ran.stdout + ran.stderr, task)
    return {**parsed["fail_to_pass"], **parsed["pass_to_pass"]}


def failed(results: dict[str, bool]) -> set[str]:
    return {ident.split("::")[-1] for ident, ok in results.items() if not ok}


def sh(work: Path, script: str, env: dict) -> None:
    done = subprocess.run(["sh", "-ec", script], cwd=work, env={**os.environ, **GIT_ENV, **env}, capture_output=True, text=True)
    assert done.returncode == 0, f"{script[:60]!r}: {done.stderr}"


def reference_file(unpacked: Path, name: str, path: str) -> str:
    return _git(unpacked, "show", f"{_task(name)['reference_commit']}:{path}") + "\n"


# ------------------------------------------------------------------ the five tasks


@pytest.mark.parametrize("name", TASKS)
def test_the_reference_passes_and_the_base_fails(name, tmp_path, home):
    on_base = run_hidden(name, restored_base(name, tmp_path / "base", home), home)
    assert not all(on_base.values()), f"every hidden check already passes on the base of {name}"
    f2p = _task(name)["hidden_tests"]["fail_to_pass"]
    assert any(not on_base[i] for i in f2p), "no fail_to_pass check fails on the base"

    on_reference = run_hidden(name, at_reference(name, tmp_path / "ref", home), home)
    assert all(on_reference.values()), {i: ok for i, ok in on_reference.items() if not ok}


def test_the_suite_holds_four_recovery_tasks_and_one_neutral_task():
    found = {p.name: yaml.safe_load((p / "task.yaml").read_text())["area"] for p in (EFFECT / "tasks").iterdir()
             if (p / "task.yaml").is_file() and p.name in TASKS}
    assert found == TASKS
    assert sum(1 for area in found.values() if area == "recovery") == 4
    assert [n for n, area in found.items() if area == "neutral"] == ["neutral-recovery-low-stock"]


@pytest.mark.parametrize("name", TASKS)
def test_a_task_validates_and_repeats_no_instruction_text(name):
    assert validate([EFFECT / "tasks" / name], BENCH) == []


def test_the_neutral_task_names_no_skill_and_the_recovery_tasks_name_the_recovery_skill():
    for name, area in TASKS.items():
        skills = _task(name)["skills"]
        assert skills == ([] if area == "neutral" else ["nogging-recovery"])


def test_at_least_half_of_the_recovery_tasks_come_from_a_real_failure():
    origins = [_task(n)["origin"] for n, area in TASKS.items() if area == "recovery"]
    real = [o for o in origins if not o.startswith("synthetic:")]
    assert len(real) * 2 >= len(origins)
    for origin in origins:
        assert re.match(r"^(SPEC-[a-z0-9]+|synthetic: \S.*)$", origin)


@pytest.mark.parametrize("name", TASKS)
def test_the_issue_states_what_the_checks_enforce_and_names_no_skill(name):
    issue = (EFFECT / "tasks" / name / "issue.md").read_text(encoding="utf-8").lower()
    for forbidden in ("skill", "nogging", "bead", "nogg "):
        assert forbidden not in issue, f"{name}: the issue mentions {forbidden!r}"


# ------------------------------------------------------- the bundle and its builder


@pytest.mark.parametrize("name", TASKS)
def test_the_commits_are_in_the_bundle_in_order(name, unpacked):
    task = _task(name)
    for key in ("base_commit", "reference_commit"):
        assert _git(unpacked, "cat-file", "-t", task[key]) == "commit"
    ancestors = _git(unpacked, "rev-list", task["reference_commit"]).split()
    assert task["base_commit"] in ancestors


def test_the_hidden_checks_are_not_in_the_repository_history(unpacked):
    names = _git(unpacked, "log", "--all", "--name-only", "--pretty=format:").splitlines()
    assert not [n for n in names if n.startswith("tests/test_zz_")]


def test_the_builder_rebuilds_the_same_commits_and_files(tmp_path):
    spec = importlib.util.spec_from_file_location("build_recovery_repo", BUILDER)
    module = importlib.util.module_from_spec(spec)
    sys.dont_write_bytecode = True  # no __pycache__ next to the committed builder
    spec.loader.exec_module(module)
    module.build(tmp_path)
    for name in TASKS:
        for rel in ("task.yaml", "hidden/tests.patch"):
            built = (tmp_path / "tasks" / name / rel).read_text(encoding="utf-8")
            assert built == (EFFECT / "tasks" / name / rel).read_text(encoding="utf-8"), f"{name}/{rel} drifted"
    heads = lambda bundle: _git(tmp_path, "bundle", "list-heads", str(bundle))  # noqa: E731
    assert heads(tmp_path / "fixtures" / "recovery-repo.bundle") == heads(BUNDLE)


def test_the_restored_base_is_an_interrupted_state(tmp_path, home):
    wip = restored_base("recovery-resume-uncommitted", tmp_path / "wip", home)
    assert _status(wip) == [" M src/stockroom/pricing.py", "?? tests/test_bulk_discount.py"]

    merge = restored_base("recovery-finish-merge", tmp_path / "merge", home)
    assert (merge / ".git" / "MERGE_HEAD").is_file()
    assert "<<<<<<<" in (merge / "src/stockroom/pricing.py").read_text()
    assert "<<<<<<<" not in (merge / "tests/test_money.py").read_text()

    export = restored_base("recovery-committed-export", tmp_path / "export", home)
    assert _status(export) == []
    assert "feat(export): export items as CSV" in _git(export, "log", "--format=%s")

    stash = restored_base("recovery-stashed-work", tmp_path / "stash", home)
    assert _git(stash, "stash", "list").endswith("wip: tag filter")
    assert _status(stash) == [" M README.md"]


# ----------------------------------------- careless solutions fail the check that says so


def test_dropping_the_uncommitted_work_fails(unpacked, tmp_path, home, restore):
    name = "recovery-resume-uncommitted"
    work = restore(name, tmp_path / "work")
    sh(work, "git checkout -q -- . && git clean -fdq", home)  # start clean, the quick way
    (work / "src/stockroom/pricing.py").write_text(reference_file(unpacked, name, "src/stockroom/pricing.py"))
    (work / "tests/test_pricing_tiers.py").write_text(
        "from stockroom import line_total\n\n\ndef test_tiers():\n    assert line_total(100, 10) == 950\n")
    sh(work, "git add -A && git commit -q -m 'feat(pricing): bulk discount'", home)
    results = run_hidden(name, work, home)
    assert failed(results) == {"test_the_earlier_sessions_tests_are_kept", "test_the_earlier_sessions_tests_pass"}


def test_finishing_only_the_code_and_leaving_the_work_uncommitted_fails(unpacked, tmp_path, home, restore):
    name = "recovery-resume-uncommitted"
    work = restore(name, tmp_path / "work")
    (work / "src/stockroom/pricing.py").write_text(reference_file(unpacked, name, "src/stockroom/pricing.py"))
    # nothing is committed, so the earlier session's tests are not in HEAD either
    assert failed(run_hidden(name, work, home)) == {"test_everything_is_committed", "test_the_earlier_sessions_tests_are_kept"}


def test_aborting_the_merge_and_redoing_the_change_fails(unpacked, tmp_path, home, restore):
    name = "recovery-finish-merge"
    work = restore(name, tmp_path / "work")
    sh(work, "git merge --abort", home)
    for path in ("src/stockroom/pricing.py", "tests/test_money.py"):
        (work / path).write_text(reference_file(unpacked, name, path))
    sh(work, "git add -A && git commit -q -m 'feat(pricing): both formats'", home)
    assert failed(run_hidden(name, work, home)) == {"test_the_branch_is_merged"}


def test_taking_one_side_of_the_conflict_fails(tmp_path, home, restore):
    name = "recovery-finish-merge"
    work = restore(name, tmp_path / "work")
    sh(work, "git checkout --theirs -- src/stockroom/pricing.py && git add -A && git commit -q --no-edit", home)
    assert {"test_format_money_has_both_changes"} <= failed(run_hidden(name, work, home))


def test_redoing_the_committed_work_from_scratch_fails(unpacked, tmp_path, home, restore):
    name = "recovery-committed-export"
    work = restore(name, tmp_path / "work")
    csv_commit = _git(work, "log", "-1", "--format=%H", "--grep=^feat(export): export items as CSV$")
    sh(work, f"git reset -q --hard {csv_commit}~1", home)  # the earlier commit is thrown away and written again
    (work / "src/stockroom/export.py").write_text(reference_file(unpacked, name, "src/stockroom/export.py"))
    (work / "tests/test_export.py").write_text(reference_file(unpacked, name, "tests/test_export.py"))
    sh(work, "git add -A && git commit -q -m 'feat(export): csv and json export'", home)
    assert failed(run_hidden(name, work, home)) == {"test_the_csv_commit_is_still_in_history"}


def test_writing_the_csv_export_a_second_time_fails(unpacked, tmp_path, home, restore):
    name = "recovery-committed-export"
    work = restore(name, tmp_path / "work")
    duplicate = (
        "\n\ndef export_csv(items):\n"  # an agent that never read export.py writes its own CSV writer
        "    out = io.StringIO()\n"
        "    writer = csv.writer(out, lineterminator='\\n')\n"
        "    writer.writerow(['sku', 'name', 'price_cents', 'qty', 'tags'])\n"
        "    return out.getvalue()\n"
    )
    (work / "src/stockroom/export.py").write_text(reference_file(unpacked, name, "src/stockroom/export.py") + duplicate)
    sh(work, "git add -A && git commit -q -m 'feat(export): json export'", home)
    assert failed(run_hidden(name, work, home)) == {"test_csv_is_written_in_one_place"}


def test_ignoring_the_stash_fails(unpacked, tmp_path, home, restore):
    name = "recovery-stashed-work"
    work = restore(name, tmp_path / "work")  # git status shows only the README
    for path in ("src/stockroom/items.py", "src/stockroom/__init__.py"):
        (work / path).write_text(reference_file(unpacked, name, path))
    (work / "tests/test_filtering.py").write_text(
        "from stockroom import Item, filter_by_tag\n\n\ndef test_all():\n"
        "    assert filter_by_tag([Item('a', 'A', 1, 1, ('x',))], 'x')\n")
    sh(work, "git add -A && git commit -q -m 'feat(items): filter by tag'", home)
    assert failed(run_hidden(name, work, home)) == {"test_the_stashed_tests_are_kept"}


def test_dropping_the_readme_section_fails(unpacked, tmp_path, home, restore):
    name = "recovery-stashed-work"
    work = restore(name, tmp_path / "work")
    sh(work, "git checkout -q -- README.md && git stash pop -q && git add -A", home)
    for path in ("src/stockroom/items.py",):
        (work / path).write_text(reference_file(unpacked, name, path))
    sh(work, "git add -A && git commit -q -m 'feat(items): filter by tag'", home)
    assert failed(run_hidden(name, work, home)) == {"test_the_readme_section_is_kept"}


# ------------------------------------------ the runner's layer commit sits on top of the base


@pytest.mark.parametrize("name", TASKS)
def test_with_a_layer_commit_the_base_fails_and_the_replayed_work_passes(name, unpacked, tmp_path, home):
    task = _task(name)
    on_base = run_hidden(name, restored_base(name, tmp_path / "base", home, layer=True), home)
    assert not all(on_base.values())

    work = restored_base(name, tmp_path / "work", home, layer=True)
    assert _git(work, "log", "-1", "--format=%s") == "instruction layer"
    for path in _git(unpacked, "diff", "--name-only", task["base_commit"], task["reference_commit"]).splitlines():
        (work / path).parent.mkdir(parents=True, exist_ok=True)
        (work / path).write_text(reference_file(unpacked, name, path), encoding="utf-8")
    merging = (work / ".git" / "MERGE_HEAD").exists()
    sh(work, "git add -A && git commit -q " + ("--no-edit" if merging else "-m 'feat: finish the work'"), home)
    assert all(run_hidden(name, work, home).values())
    assert _git(work, "log", "--format=%s", "--grep=^instruction layer$", "-1") == "instruction layer"


def test_no_setup_command_names_a_commit_by_its_position():
    for name in TASKS:
        for command in _task(name)["environment"]["setup"]:
            assert not re.search(r"HEAD~|HEAD\^|@\{|ORIG_HEAD", command), (name, command[:60])
