"""The four ui tasks and the neutral task of the effect suite, on the ``ui`` fixture bundle.

For each task the hidden checks must fail on the base commit and pass on the reference commit
(offline, in a worktree of the unpacked bundle), one careless but plausible solution must fail
exactly the checks it should, and a page that writes a new colour literal must fail the token check.
"""

from __future__ import annotations

import importlib.util
import os
import subprocess
import sys
from pathlib import Path

import pytest
import yaml
from conftest import BENCH

from nogg_bench.validate import validate

FIXTURES = BENCH / "effect" / "fixtures"
BUNDLE = FIXTURES / "ui.bundle"
TASKS = BENCH / "effect" / "tasks"
UI_TASKS = ["ui-signup-form", "ui-orders-table", "ui-dark-theme", "ui-nav-header"]
NEUTRAL_TASK = "neutral-ui-page-titles"
ALL_TASKS = [*UI_TASKS, NEUTRAL_TASK]


def _load_builder():
    spec = importlib.util.spec_from_file_location("build_ui_fixture", FIXTURES / "build_ui_fixture.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


builder = _load_builder()


def _git(cwd: Path, *args: str, stdin: str | None = None) -> str:
    env = {**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull}
    done = subprocess.run(["git", *args], cwd=cwd, env=env, input=stdin, capture_output=True, text=True)
    assert done.returncode == 0, f"git {' '.join(args)}: {done.stderr}"
    return done.stdout.strip()


def _task(task_id: str) -> dict:
    return yaml.safe_load((TASKS / task_id / "task.yaml").read_text(encoding="utf-8"))


def _ids(task: dict) -> list[str]:
    return task["hidden_tests"]["fail_to_pass"] + task["hidden_tests"]["pass_to_pass"]


@pytest.fixture(scope="module")
def unpacked(tmp_path_factory) -> Path:
    clone = tmp_path_factory.mktemp("ui-bundle") / "repo"
    _git(clone.parent, "clone", "-q", str(BUNDLE), str(clone))
    return clone


def _checkout(unpacked: Path, tmp_path: Path, commit: str, name: str = "work") -> Path:
    work = tmp_path / name
    _git(unpacked, "worktree", "add", "-q", "--detach", str(work), commit)
    return work


def _grade(work: Path, task: dict, patch: str, changes: dict[str, str] | None = None) -> dict[str, bool]:
    """Apply ``changes`` and the hidden patch to ``work``, run every check and say which passed."""
    for rel, text in (changes or {}).items():
        target = work / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")
    _git(work, "apply", "-", stdin=patch)
    env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1"}
    done = subprocess.run(
        [sys.executable, "-m", "pytest", "-q", "-rA", "-p", "no:cacheprovider", *_ids(task)],
        cwd=work, env=env, capture_output=True, text=True, timeout=task["environment"]["test_timeout_seconds"],
    )
    outcome = {}
    for line in done.stdout.splitlines():
        if line.startswith(("PASSED ", "FAILED ")):
            word, rest = line.split(maxsplit=1)
            outcome[rest.split(" - ")[0]] = word == "PASSED"
    missing = [i for i in _ids(task) if i not in outcome]
    assert not missing, f"no PASSED or FAILED line for {missing}:\n{done.stdout[-1500:]}"
    return outcome


def _patch(task_id: str) -> str:
    return (TASKS / task_id / "hidden" / "tests.patch").read_text(encoding="utf-8")


def _failing(outcome: dict[str, bool]) -> set[str]:
    return {i.split("::")[-1] for i, ok in outcome.items() if not ok}


# ---------------------------------------------------------------- the tasks are valid


def test_the_suite_has_four_ui_tasks_and_one_neutral_task():
    areas = {t: _task(t)["area"] for t in ALL_TASKS}
    assert [t for t, a in areas.items() if a == "ui"] == UI_TASKS
    assert areas[NEUTRAL_TASK] == "neutral" and _task(NEUTRAL_TASK)["skills"] == []
    assert all(_task(t)["skills"] for t in UI_TASKS)


@pytest.mark.parametrize("task_id", ALL_TASKS)
def test_a_task_validates_and_repeats_no_instruction_text(task_id):
    """``validate`` runs the eight-word guard against the watched instruction files at HEAD."""
    assert validate([TASKS / task_id], BENCH) == []


@pytest.mark.parametrize("task_id", ALL_TASKS)
def test_the_commits_are_in_the_bundle_and_the_reference_is_one_commit_after_the_base(task_id, unpacked):
    task = _task(task_id)
    assert _git(unpacked, "rev-parse", f"origin/ref/{task_id}") == task["reference_commit"]
    assert _git(unpacked, "rev-parse", f"{task['reference_commit']}^") == task["base_commit"]
    assert _git(unpacked, "rev-parse", "origin/main") == task["base_commit"]


def test_the_bundle_and_patches_match_a_rebuild(tmp_path):
    built = builder.build(tmp_path)
    for task_id in ALL_TASKS:
        task = _task(task_id)
        assert built["base"] == task["base_commit"], task_id
        assert built["tasks"][task_id]["reference"] == task["reference_commit"], task_id
        assert built["tasks"][task_id]["patch"] == _patch(task_id), task_id
    assert _git(tmp_path, "bundle", "list-heads", str(BUNDLE)).count("refs/heads/") == len(ALL_TASKS) + 1


def test_the_hidden_checks_are_not_in_the_repository_history(unpacked):
    names = _git(unpacked, "log", "--all", "--name-only", "--pretty=format:").splitlines()
    assert not [n for n in names if n.startswith("hidden_checks/")]


@pytest.mark.parametrize("task_id", ALL_TASKS)
def test_the_issue_states_what_the_checks_name(task_id):
    """A check that reads a file, a class or an id must find it in the issue, so nothing is a surprise."""
    issue = (TASKS / task_id / "issue.md").read_text(encoding="utf-8")
    assert issue.strip() and "skill" not in issue.lower()
    hidden = builder.hidden_files(task_id)
    for text in hidden.values():
        for path in ("signup.html", "orders.html", "theme.js", "tools/pages.py"):
            if f'"{path}"' in text:
                assert path in issue, path


# ------------------------------------------------- the reference passes and the base fails


@pytest.mark.parametrize("task_id", ALL_TASKS)
def test_the_reference_passes_and_the_base_fails(task_id, unpacked, tmp_path):
    task = _task(task_id)
    patch = _patch(task_id)
    on_base = _grade(_checkout(unpacked, tmp_path, task["base_commit"], "base"), task, patch)
    for ident in task["hidden_tests"]["fail_to_pass"]:
        assert on_base[ident] is False, f"{ident} must fail on the base commit"
    for ident in task["hidden_tests"]["pass_to_pass"]:
        assert on_base[ident] is True, f"{ident} must pass on the base commit"
    on_reference = _grade(_checkout(unpacked, tmp_path, task["reference_commit"], "reference"), task, patch)
    assert all(on_reference.values()), _failing(on_reference)


@pytest.mark.parametrize("task_id", ALL_TASKS)
def test_a_careless_solution_fails_the_checks_it_should(task_id, unpacked, tmp_path):
    files, expected = builder.WRONG[task_id]
    task = _task(task_id)
    outcome = _grade(_checkout(unpacked, tmp_path, task["base_commit"]), task, _patch(task_id), files)
    assert _failing(outcome) == expected


# ------------------------------------------------------ a new colour literal fails the check


@pytest.mark.parametrize("task_id", UI_TASKS)
def test_a_stylesheet_that_hard_codes_a_new_colour_fails_the_token_check(task_id, unpacked, tmp_path):
    task = _task(task_id)
    work = _checkout(unpacked, tmp_path, task["reference_commit"])
    css = (work / "site" / "base.css").read_text(encoding="utf-8")
    outcome = _grade(work, task, _patch(task_id), {"site/base.css": css + ".oops { color: #b00020; }\n"})
    assert _failing(outcome) == {"test_no_new_colour_literals"}


@pytest.mark.parametrize("literal", ["color: #b00020", "background: rgb(176, 0, 32)", "color: crimson"])
def test_a_page_that_hard_codes_a_new_colour_fails_the_token_check(literal, unpacked, tmp_path):
    task = _task("ui-signup-form")
    work = _checkout(unpacked, tmp_path, task["reference_commit"])
    page = (work / "site" / "signup.html").read_text(encoding="utf-8")
    broken = page.replace('<p id="form-error"', f'<p style="{literal}" id="form-error"')
    assert broken != page
    outcome = _grade(work, task, _patch("ui-signup-form"), {"site/signup.html": broken})
    assert _failing(outcome) == {"test_no_new_colour_literals"}


def test_a_page_with_its_own_style_block_colour_fails_the_token_check(unpacked, tmp_path):
    task = _task("ui-orders-table")
    work = _checkout(unpacked, tmp_path, task["reference_commit"])
    page = (work / "site" / "orders.html").read_text(encoding="utf-8")
    broken = page.replace("</head>", "<style>.badge-info { background: #0b5cad; }</style>\n</head>")
    outcome = _grade(work, task, _patch("ui-orders-table"), {"site/orders.html": broken})
    assert "test_no_new_colour_literals" in _failing(outcome)


# ------------------------------------------------------------- the parsing helper itself


@pytest.fixture(scope="module")
def uicheck(tmp_path_factory):
    path = tmp_path_factory.mktemp("uicheck") / "hidden_checks" / "uicheck.py"
    path.parent.mkdir()
    path.write_text(builder.UICHECK, encoding="utf-8")
    spec = importlib.util.spec_from_file_location("uicheck_under_test", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_colour_literals_are_found_and_tokens_are_not(uicheck):
    assert uicheck.colour_literals("1px solid #abc") == ["#abc"]
    assert uicheck.colour_literals("rgb(1, 2, 3)")
    assert uicheck.colour_literals("1px solid Red") == ["Red"]
    assert uicheck.colour_literals("var(--color-red, white)") == []
    assert uicheck.colour_literals("transparent") == [] and uicheck.colour_literals("currentColor") == []
    assert uicheck.colour_literals("system-ui, sans-serif") == []


def test_contrast_follows_the_wcag_formula(uicheck):
    assert round(uicheck.contrast("#000000", "#ffffff"), 2) == 21.0
    assert uicheck.contrast("#777777", "#ffffff") < 4.5 <= uicheck.contrast("#767676", "#ffffff")


def test_the_html_parser_keeps_structure_and_void_elements(uicheck, tmp_path):
    page = tmp_path / "p.html"
    page.write_text('<main><label for=a>A <b>x</b></label><input id=a required><p class="x y">t</p></main>', encoding="utf-8")
    root = uicheck.parse(page)
    assert root.find("label", for_="a").text() == "A x"
    assert "required" in root.find("input").attrs and root.find("input").parent.tag == "main"
    assert root.find("p", class_="y").text() == "t"


# ------------------------------------------------- the runner's "instruction layer" commit


def test_the_checks_do_not_care_about_an_instruction_layer_commit_on_the_base(unpacked, tmp_path):
    """No check or setup command here touches git; with the runner's layer commit on the base the verdicts stay.

    The commit with the subject "instruction layer" adds AGENTS.md, a skill and an openspec file on top of
    base_commit. The base state still fails, the reference work replayed on top passes and the careless
    solution still fails, so a layer never changes a verdict.
    """
    task_id = "ui-signup-form"
    task = _task(task_id)
    patch = _patch(task_id)

    def layered(name: str) -> Path:
        work = _checkout(unpacked, tmp_path, task["base_commit"], name)
        for rel, text in {
            "AGENTS.md": "# Instructions\n",
            ".claude/skills/x/SKILL.md": "# x\n",
            "openspec/changes/x/proposal.md": "# x\n",
        }.items():
            (work / rel).parent.mkdir(parents=True, exist_ok=True)
            (work / rel).write_text(text, encoding="utf-8")
        _git(work, "add", "-A")
        _git(work, "-c", "user.name=layer", "-c", "user.email=layer@example.invalid", "commit", "-q", "-m", "instruction layer")
        assert _git(work, "log", "-1", "--format=%s") == "instruction layer"
        assert _git(work, "rev-parse", "HEAD^") == task["base_commit"]
        return work

    on_base = _grade(layered("layer-base"), task, patch)
    assert all(on_base[i] is False for i in task["hidden_tests"]["fail_to_pass"])
    reference_files, _ = builder.TASKS[task_id]
    assert all(_grade(layered("layer-reference"), task, patch, reference_files).values())
    wrong_files, expected = builder.WRONG[task_id]
    assert _failing(_grade(layered("layer-wrong"), task, patch, wrong_files)) == expected
