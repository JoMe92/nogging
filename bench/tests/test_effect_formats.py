"""The five effect formats, their location rules in ``validate``, and the eight-word guard.

Fixtures live under ``tests/fixtures/effect/{valid,invalid}`` as small bench trees, so
``validate`` sees them by location (``effect/tasks/<id>/task.yaml`` and so on).
"""

from __future__ import annotations

import copy
import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
import yaml
from conftest import BENCH, FIXTURES, fields

from nogg_bench import effect_schema as es
from nogg_bench.effect_guard import OVERLAP_WORDS, find_overlap
from nogg_bench.validate import kind_of, validate

VALID = FIXTURES / "effect" / "valid"
INVALID = FIXTURES / "effect" / "invalid"
REPO_ROOT = BENCH.parent


def _yaml(base: Path, rel: str) -> dict:
    return yaml.safe_load((base / rel).read_text(encoding="utf-8"))


def _lines(base: Path, rel: str) -> list[dict]:
    return [json.loads(line) for line in (base / rel).read_text(encoding="utf-8").splitlines() if line.strip()]


@pytest.fixture
def effect_task() -> dict:
    return _yaml(VALID, "effect/tasks/fixture-debug-task/task.yaml")


@pytest.fixture
def neutral_task() -> dict:
    return _yaml(VALID, "effect/tasks/fixture-neutral-task/task.yaml")


@pytest.fixture
def record() -> dict:
    return _yaml(VALID, "effect/changes/fixture-record/record.yaml")


@pytest.fixture
def line() -> dict:
    return _lines(VALID, "effect/changes/fixture-record/results.jsonl")[0]


@pytest.fixture
def verdict() -> dict:
    return json.loads((VALID / "effect/changes/fixture-record/verdict.json").read_text(encoding="utf-8"))


@pytest.fixture
def calibration() -> dict:
    return _yaml(VALID, "effect/calibration.yaml")


# ------------------------------------------------------------------ task rules


def test_a_valid_effect_task_passes(effect_task, neutral_task):
    assert es.check_effect_task(effect_task, dir_name="fixture-debug-task") == []
    assert es.check_effect_task(neutral_task, dir_name="fixture-neutral-task") == []


def test_a_neutral_task_names_no_skill(neutral_task, effect_task):
    neutral_task["skills"] = ["nogging-debugging"]
    assert fields(es.check_effect_task(neutral_task)) == ["skills"]
    effect_task["skills"] = []
    assert fields(es.check_effect_task(effect_task)) == ["skills"]


def test_a_task_without_an_origin_is_refused(effect_task):
    del effect_task["origin"]
    problems = es.check_effect_task(effect_task)
    assert fields(problems) == ["origin"]
    assert "missing" in problems[0].message


@pytest.mark.parametrize("origin", ["synthetic:", "synthetic", "a thing that happened", "", 7])
def test_an_origin_is_a_real_failure_or_a_stated_synthetic_reason(effect_task, origin):
    effect_task["origin"] = origin
    assert fields(es.check_effect_task(effect_task)) == ["origin"]


@pytest.mark.parametrize(
    "origin",
    ["SPEC-abc12", "PR #1234", "#1234", "https://github.com/o/r/pull/12", "discovery SPEC-abc12", "synthetic: a reason"],
)
def test_every_stated_origin_form_is_accepted(effect_task, origin):
    effect_task["origin"] = origin
    assert es.check_effect_task(effect_task) == []


def test_the_area_is_one_of_seven(effect_task):
    effect_task["area"] = "documentation"
    assert fields(es.check_effect_task(effect_task)) == ["area"]


def test_the_environment_and_hidden_test_checks_of_the_impact_task_apply(effect_task):
    effect_task["environment"]["test_command"] = "pytest"
    effect_task["hidden_tests"]["patch"] = "../elsewhere.patch"
    effect_task["hidden_tests"]["fail_to_pass"] = []
    assert fields(es.check_effect_task(effect_task)) == [
        "environment.test_command", "hidden_tests.patch", "hidden_tests.fail_to_pass",
    ]


def test_an_impact_task_field_is_an_unknown_field_of_an_effect_task(effect_task):
    effect_task["issue_url"] = "https://example.invalid/issues/1"
    effect_task["curation"] = {"status": "example"}
    assert fields(es.check_effect_task(effect_task)) == ["issue_url", "curation"]


def test_the_estimate_counts_tokens_per_kind(effect_task):
    del effect_task["estimate"]["cache_read"]
    effect_task["estimate"]["output"] = -1
    assert fields(es.check_effect_task(effect_task)) == ["estimate.output", "estimate.cache_read"]


def test_a_task_needs_a_reference_commit_and_a_full_base(effect_task):
    del effect_task["reference_commit"]
    effect_task["base_commit"] = "d8c4c55"
    assert fields(es.check_effect_task(effect_task)) == ["base_commit", "reference_commit"]


def test_the_task_id_must_match_its_directory(effect_task):
    assert fields(es.check_effect_task(effect_task, dir_name="other")) == ["id"]


# ----------------------------------------------------------------- record rules


def test_a_valid_record_passes(record):
    assert es.check_record(record) == []


def test_a_credential_directory_is_refused(record):
    record["agent"]["credentials"] = {"dir": "~/.claude"}
    problems = es.check_record(record)
    assert fields(problems) == ["agent.credentials.dir"]
    assert "environment variable" in problems[0].message


def test_a_credential_must_be_a_variable_name_not_a_value(record):
    record["agent"]["credentials"] = {"env": "sk-ant-pasted-key"}
    assert fields(es.check_record(record)) == ["agent.credentials.env"]


def test_a_record_without_a_ceiling_is_refused(record):
    del record["budget"]["ceiling_usd"]
    assert fields(es.check_record(record)) == ["budget.ceiling_usd"]
    record["budget"]["ceiling_usd"] = 0
    assert fields(es.check_record(record)) == ["budget.ceiling_usd"]


def test_an_invalid_record_is_named_by_field(record):
    record["kind"] = "trial"
    record["seed"] = "seven"
    record["repetitions"] = 0
    record["tier"] = 3
    record["before"]["commit"] = "v3.6.0"
    del record["hypothesis"]
    record["flavour"] = "spicy"
    assert fields(es.check_record(record)) == [
        "flavour", "kind", "hypothesis", "before.commit", "repetitions", "seed", "tier",
    ]


def test_margins_alpha_and_exercised_skills_are_optional_but_checked(record):
    del record["margins"], record["alpha"], record["exercised_skills"]
    assert es.check_record(record) == []
    record["margins"] = {"passed_points": 0, "cost_ratio": "ten percent", "other": 1}
    record["alpha"] = 1.5
    record["exercised_skills"] = [""]
    assert fields(es.check_record(record)) == [
        "margins.other", "margins.passed_points", "margins.cost_ratio", "alpha", "exercised_skills[0]",
    ]


def test_the_metric_names_one_metric_and_a_direction(record):
    record["metric"] = {"name": "vibes", "direction": "up"}
    assert fields(es.check_record(record)) == ["metric.name", "metric.direction"]


def test_primary_tasks_are_required_and_the_two_lists_are_disjoint(record):
    record["tasks"]["primary"] = []
    assert fields(es.check_record(record)) == ["tasks.primary"]
    record["tasks"]["primary"] = ["fixture-debug-task"]
    record["tasks"]["overhead"] = ["fixture-debug-task"]
    assert fields(es.check_record(record)) == ["tasks.overhead"]


def test_the_prompt_stays_in_the_record_directory(record):
    record["prompt"] = "../prompt.md"
    assert fields(es.check_record(record)) == ["prompt"]


def test_an_a_a_record_has_two_identical_arms_and_an_effect_record_does_not(record):
    record["kind"] = "a-a"
    assert fields(es.check_record(record)) == ["after"]
    record["after"] = copy.deepcopy(record["before"])
    assert es.check_record(record) == []
    record["kind"] = "effect"
    assert fields(es.check_record(record)) == ["after"]


def test_without_skills_makes_two_equal_refs_differ(record):
    record["after"] = copy.deepcopy(record["before"])
    record["before"]["without_skills"] = ["nogging-debugging"]
    assert es.check_record(record) == []


def test_record_defaults_are_the_documented_ones(record):
    del record["margins"], record["alpha"]
    full = es.with_defaults(record)
    assert full["margins"] == {"passed_points": 15, "cost_ratio": 0.10}
    assert full["alpha"] == 0.05


# ------------------------------------------------------------ result line rules


def test_a_valid_result_line_passes_and_both_arms_are_present():
    lines = _lines(VALID, "effect/changes/fixture-record/results.jsonl")
    assert len(lines) == 8
    for number, one in enumerate(lines, start=1):
        assert es.check_effect_result(one) == [], number
    for pair in range(4):
        assert sorted(l["arm"] for l in lines if l["pair"] == pair) == ["after", "before"]


def test_the_fixture_lines_carry_the_record_hash_of_the_fixture_record():
    data = (VALID / "effect/changes/fixture-record/record.yaml").read_bytes()
    blob = hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()
    assert {l["record_hash"] for l in _lines(VALID, "effect/changes/fixture-record/results.jsonl")} == {blob}


def test_an_invalid_result_line_is_named_by_field(line):
    line["arm"] = "middle"
    del line["layer_digest"]
    line["stub"] = "no"
    line["extra"] = 1
    line["repetition"] = 0
    assert fields(es.check_effect_result(line)) == ["extra", "arm", "repetition", "layer_digest", "stub"]


def test_an_inputs_digest_is_optional_and_a_string(line):
    assert es.check_effect_result(line) == []
    line["inputs_digest"] = "c" * 64
    assert es.check_effect_result(line) == []
    line["inputs_digest"] = 12
    assert fields(es.check_effect_result(line)) == ["inputs_digest"]


def test_passed_must_follow_the_checks(line):
    line["passed"] = not line["passed"]
    assert fields(es.check_effect_result(line)) == ["passed"]


def test_the_record_hash_is_a_git_blob_hash_and_the_digest_a_sha256(line):
    line["record_hash"] = "abc"
    line["layer_digest"] = "c" * 40
    assert fields(es.check_effect_result(line)) == ["record_hash", "layer_digest"]


def test_an_infra_error_line_needs_a_reason_and_may_leave_the_rest_empty(line):
    line.update(status="infra_error", passed=False, tests={"fail_to_pass": {}, "pass_to_pass": {}}, usage={},
                cost_usd=None, diff_stats=None, diff_path=None)
    assert fields(es.check_effect_result(line)) == ["reason"]
    line["reason"] = "container did not start"
    assert es.check_effect_result(line) == []


def test_a_finished_run_needs_usage_and_a_cost(line):
    line["usage"] = {}
    line["cost_usd"] = None
    assert fields(es.check_effect_result(line)) == ["usage", "cost_usd"]


def test_a_stub_line_is_marked(line):
    line["stub"] = True
    assert es.check_effect_result(line) == []


def test_a_run_cannot_end_before_it_starts(line):
    line["ended_at"] = "2026-12-24T00:00:00Z"
    assert fields(es.check_effect_result(line)) == ["ended_at"]


# ----------------------------------------------------------- verdict and calibration


def test_a_valid_verdict_passes(verdict):
    assert es.check_verdict(verdict) == []


def test_an_invalid_verdict_is_named_by_field(verdict):
    verdict["verdict"] = "equal"
    del verdict["after_commit"]
    verdict["stub"] = "no"
    verdict["pairs"]["complete"] = 9
    verdict["passing"]["outcome"] = "equal"
    verdict["cost"]["interval90"] = [1.2, 0.8]
    assert fields(es.check_verdict(verdict)) == [
        "after_commit", "verdict", "stub", "pairs.complete", "passing.outcome", "cost.interval90",
    ]


def test_a_verdict_with_the_score_interval_validates_and_one_without_it_still_does(verdict):
    assert "score_interval90" not in verdict["passing"]  # the committed fixture predates the field
    assert es.check_verdict(verdict) == []
    verdict["passing"]["score_interval90"] = [-25.3, 25.3]
    assert es.check_verdict(verdict) == []
    verdict["passing"]["score_interval90"] = None
    assert es.check_verdict(verdict) == []
    for bad in ([25.3, -25.3], [1.0], "wide"):
        verdict["passing"]["score_interval90"] = bad
        assert fields(es.check_verdict(verdict)) == ["passing.score_interval90"]
    del verdict["passing"]["score_interval90"]
    verdict["cost"]["score_interval90"] = [-1.0, 1.0]  # passing only
    assert fields(es.check_verdict(verdict)) == ["cost.score_interval90"]


@pytest.mark.parametrize("word", es.VERDICTS)
def test_every_one_of_the_eight_verdicts_is_accepted(verdict, word):
    verdict["verdict"] = word
    assert es.check_verdict(verdict) == []


def test_there_are_exactly_eight_verdicts():
    assert es.VERDICTS == (
        "not exercised", "inconclusive (incomplete)", "worse", "better", "same result for less",
        "only more expensive", "no difference shown within the margin", "inconclusive",
    )


def test_a_valid_calibration_passes(calibration):
    assert es.check_calibration(calibration) == []


def test_an_invalid_calibration_is_named_by_field(calibration):
    calibration["calibrated_on"] = "yesterday"
    calibration["log_token_spread"] = -1
    del calibration["a_a"]
    calibration["sensitivity"] = {"bloated": "x"}
    assert fields(es.check_calibration(calibration)) == [
        "calibrated_on", "log_token_spread", "a_a", "sensitivity.damaged",
    ]


# ------------------------------------------------------------------ validate trees


def test_the_effect_kinds_are_recognised_by_location():
    bench = VALID
    expect = {
        "effect/tasks/fixture-debug-task/task.yaml": "effect-task",
        "effect/changes/fixture-record/record.yaml": "effect-record",
        "effect/changes/fixture-record/results.jsonl": "effect-result",
        "effect/changes/fixture-record/verdict.json": "effect-verdict",
        "effect/calibration.yaml": "effect-calibration",
    }
    for rel, kind in expect.items():
        assert kind_of(bench / rel, bench) == kind, rel
    # Not records: run directories, a task file elsewhere is still an impact task, other jsonl.
    assert kind_of(bench / "effect/changes/fixture-record/runs/p0/results.jsonl", bench) is None
    assert kind_of(bench / "effect/changes/fixture-record/prompt.md", bench) is None
    assert kind_of(bench / "tasks/x/task.yaml", bench) == "task"


def _copy_bench(tmp_path: Path, source: Path) -> Path:
    bench = tmp_path / "bench"
    shutil.copytree(source, bench)
    return bench


def test_validate_checks_every_new_kind_over_a_copied_tree(tmp_path):
    bench = _copy_bench(tmp_path, VALID)
    assert validate([], bench) == []
    assert validate([bench / "effect"], bench) == []
    # Everything under effect/ was looked at: break one file of each kind and see five named files.
    task = bench / "effect/tasks/fixture-debug-task/task.yaml"
    task.write_text(task.read_text().replace("origin: \"SPEC-fix01\"\n", ""))
    rec = bench / "effect/changes/fixture-record"
    (rec / "record.yaml").write_text((rec / "record.yaml").read_text().replace("seed: 7", "seed: x"))
    (rec / "results.jsonl").write_text("".join(
        json.dumps({**json.loads(l), "arm": "middle"}) + "\n" for l in (rec / "results.jsonl").read_text().splitlines()[:1]))
    (rec / "verdict.json").write_text(json.dumps({"schema": 1}))
    (bench / "effect/calibration.yaml").write_text("schema: 1\n")
    broken = {Path(p.file.split(":")[0]).relative_to(bench).as_posix() for p in validate([], bench)}
    assert broken == {
        "effect/tasks/fixture-debug-task/task.yaml", "effect/changes/fixture-record/record.yaml",
        "effect/changes/fixture-record/results.jsonl", "effect/changes/fixture-record/verdict.json",
        "effect/calibration.yaml",
    }


def test_the_invalid_tree_is_refused_naming_file_and_field():
    problems = validate([], INVALID)
    got = {(Path(p.file.split(":")[0]).relative_to(INVALID).as_posix(), p.field) for p in problems}
    assert got >= {
        ("effect/tasks/fixture-debug-task/task.yaml", "origin"),
        ("effect/tasks/fixture-debug-task/task.yaml", "flavour"),
        ("effect/tasks/fixture-debug-task/task.yaml", "skills"),
        ("effect/changes/fixture-record/record.yaml", "agent.credentials.dir"),
        ("effect/changes/fixture-record/record.yaml", "budget.ceiling_usd"),
        ("effect/changes/fixture-record/record.yaml", "seed"),
        ("effect/changes/fixture-record/record.yaml", "label"),
        ("effect/changes/fixture-record/results.jsonl", "arm"),
        ("effect/changes/fixture-record/results.jsonl", "layer_digest"),
        ("effect/changes/fixture-record/results.jsonl", "stub"),
        ("effect/changes/fixture-record/results.jsonl", "extra"),
        ("effect/changes/fixture-record/results.jsonl", "passed"),
        ("effect/changes/fixture-record/verdict.json", "verdict"),
        ("effect/changes/fixture-record/verdict.json", "after_commit"),
        ("effect/changes/fixture-record/verdict.json", "pairs.complete"),
        ("effect/calibration.yaml", "calibrated_on"),
        ("effect/calibration.yaml", "log_token_spread"),
        ("effect/calibration.yaml", "sensitivity.damaged"),
    }


def test_a_result_line_is_numbered_and_names_its_record(tmp_path):
    bench = _copy_bench(tmp_path, VALID)
    path = bench / "effect/changes/fixture-record/results.jsonl"
    rows = path.read_text().splitlines()
    other = json.loads(rows[2])
    other["record"] = "someone-else"
    rows[2] = json.dumps(other)
    path.write_text("\n".join(rows) + "\n")
    problems = validate([path], bench)
    assert [(p.file.rsplit(":", 1)[-1], p.field) for p in problems] == [("3", "record")]


def test_a_record_points_at_files_and_tasks_that_exist(tmp_path):
    bench = _copy_bench(tmp_path, VALID)
    rec = bench / "effect/changes/fixture-record/record.yaml"
    text = rec.read_text().replace("prompt.md", "missing.md").replace("- fixture-neutral-task", "- fixture-no-such-task")
    rec.write_text(text)
    assert [p.field for p in validate([rec], bench)] == ["prompt", "tasks.overhead[0]"]
    sens = bench / "effect/changes/fixture-sensitivity/damaged.patch"
    sens.unlink()
    assert [p.field for p in validate([bench / "effect/changes/fixture-sensitivity/record.yaml"], bench)] == ["after.patch"]


def test_the_calibration_names_committed_records_of_the_right_kind(tmp_path):
    bench = _copy_bench(tmp_path, VALID)
    cal = bench / "effect/calibration.yaml"
    cal.write_text(cal.read_text().replace("record: fixture-aa", "record: fixture-record"))
    problems = validate([cal], bench)
    assert [p.field for p in problems] == ["a_a.record"]
    assert "a-a" in problems[0].message


# ------------------------------------------------------------ the eight-word guard


SENTENCE = "never claim a fix is done before you have run the whole test suite once more"


def _guarded_bench(tmp_path: Path, issue_words: str) -> tuple[Path, Path]:
    bench = _copy_bench(tmp_path, VALID)
    root = tmp_path
    skill = root / "templates/skills/nogging-debugging/SKILL.md"
    skill.parent.mkdir(parents=True)
    skill.write_text(f"# Debugging\n\nRules.\n\n- {SENTENCE}.\n- Another line follows here.\n", encoding="utf-8")
    (bench / "effect/watched-paths.txt").write_text("templates/skills/\nAGENTS.md\n", encoding="utf-8")
    issue = bench / "effect/tasks/fixture-debug-task/issue.md"
    issue.write_text(f"# Slugify\n\nThe helper is wrong. {issue_words}\n", encoding="utf-8")
    return bench, issue


def test_a_task_that_repeats_a_skill_is_refused(tmp_path):
    bench, issue = _guarded_bench(tmp_path, "Please: never claim a fix is done before you have run it.")
    task = bench / "effect/tasks/fixture-debug-task/task.yaml"
    problems = validate([task], bench)
    assert [p.field for p in problems] == ["issue"]
    text = problems[0].message
    assert "templates/skills/nogging-debugging/SKILL.md" in text
    assert "never claim a fix is done before you" in text
    assert "issue.md" in text


def test_seven_shared_words_pass(tmp_path):
    bench, _ = _guarded_bench(tmp_path, "Please: never claim a fix is done before.")
    task = bench / "effect/tasks/fixture-debug-task/task.yaml"
    assert validate([task], bench) == []


def test_hidden_checks_are_guarded_too(tmp_path):
    bench, _ = _guarded_bench(tmp_path, "Nothing in common.")
    patch = bench / "effect/tasks/fixture-debug-task/hidden/tests.patch"
    patch.write_text(patch.read_text() + f"\n+    # {SENTENCE}\n")
    problems = validate([bench / "effect/tasks/fixture-debug-task/task.yaml"], bench)
    assert [p.field for p in problems] == ["hidden_tests.patch"]


def test_the_guard_ignores_case_markup_and_line_breaks():
    text = "NEVER, claim\na *fix* is DONE\nbefore you have run the whole"
    found = find_overlap(text, {tuple(SENTENCE.split()[:OVERLAP_WORDS]): "AGENTS.md"})
    assert found == ("AGENTS.md", "never claim a fix is done before you")
    assert find_overlap("never claim a fix is done before", {tuple(SENTENCE.split()[:8]): "AGENTS.md"}) is None


def test_the_real_example_effect_task_validates_against_the_real_instruction_files():
    assert validate([BENCH / "effect"], BENCH) == []


# ------------------------------------------------------ shipped data and the example


def test_the_watched_paths_are_those_of_the_design_and_exist():
    listed = (BENCH / "effect/watched-paths.txt").read_text(encoding="utf-8").splitlines()
    assert listed == [
        "AGENTS.md", "templates/agents-block.md", "templates/skills/", "templates/antigravity/skills/",
        ".agents/skills/", ".claude/agents/", ".claude/commands/", ".codex/prompts/", ".pi/prompts/",
        "templates/t3/roles/", ".nogging/launch-prompts/",
    ]
    for entry in listed:
        assert (REPO_ROOT / entry).exists(), entry


def test_run_directories_are_kept_out_of_git():
    done = subprocess.run(
        ["git", "check-ignore", "-q", "bench/effect/changes/example-stub/runs/p0-before/diff.patch"],
        cwd=REPO_ROOT, capture_output=True,
    )
    assert done.returncode == 0


def test_the_example_stub_record_and_task_validate_and_agree():
    record = _yaml(BENCH, "effect/changes/example-stub/record.yaml")
    assert es.check_record(record) == []
    task = _yaml(BENCH, "effect/tasks/example-slugify/task.yaml")
    assert es.check_effect_task(task, dir_name="example-slugify") == []
    assert record["tasks"]["primary"] == [task["id"]]
    assert task["repo"] == "examples/fixture-repo.bundle"
    # Its commit is a full SHA; `plan` checks that the repository holds it (a shallow clone may not).
    assert len(record["before"]["commit"]) == 40 and record["after"]["commit"] == record["before"]["commit"]


def test_the_example_task_fails_on_its_base_and_passes_on_its_reference(tmp_path):
    task_dir = BENCH / "effect/tasks/example-slugify"
    task = _yaml(BENCH, "effect/tasks/example-slugify/task.yaml")
    clone = tmp_path / "repo"
    git = lambda *a, cwd=clone: subprocess.run(["git", *a], cwd=cwd, capture_output=True, text=True, check=True).stdout.strip()
    git("clone", "-q", str(BENCH / task["repo"]), str(clone), cwd=tmp_path)
    assert git("rev-list", "--parents", "-n", "1", task["reference_commit"]).split()[1] == task["base_commit"]
    patch = (task_dir / task["hidden_tests"]["patch"]).resolve()
    ids = task["hidden_tests"]["fail_to_pass"] + task["hidden_tests"]["pass_to_pass"]

    def outcome(commit: str, name: str) -> dict[str, bool]:
        work = tmp_path / name
        git("worktree", "add", "-q", "--detach", str(work), commit)
        git("apply", str(patch), cwd=work)
        done = subprocess.run([sys.executable, "-m", "pytest", "-q", "-rA", *ids], cwd=work, capture_output=True, text=True)
        passed = {l.split(maxsplit=1)[1].split(" - ")[0] for l in done.stdout.splitlines() if l.startswith("PASSED ")}
        return {i: i in passed for i in ids}

    base = outcome(task["base_commit"], "base")
    assert not any(base[i] for i in task["hidden_tests"]["fail_to_pass"])
    assert all(base[i] for i in task["hidden_tests"]["pass_to_pass"])
    assert all(outcome(task["reference_commit"], "ref").values())
