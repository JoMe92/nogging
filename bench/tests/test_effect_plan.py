"""``nogg-bench effect plan``: the schedule, the estimate against the ceiling, the smallest
detectable effects, and the refusals. ``plan`` writes nothing."""

from __future__ import annotations

import copy
import json
import os
import shutil
import subprocess
from pathlib import Path
from statistics import median

import pytest
import yaml
from conftest import BENCH, FIXTURES
from effect_fixtures import FORGED

from nogg_bench import cli
from nogg_bench import effect_plan as ep
from nogg_bench import effect_text
from nogg_bench.effect_schema import with_defaults
from nogg_bench.prices import load_prices

VALID = FIXTURES / "effect" / "valid"
PRICES = load_prices(BENCH / "prices.yaml")


def _record() -> dict:
    return with_defaults(yaml.safe_load((VALID / "effect/changes/fixture-record/record.yaml").read_text()))


def _tasks() -> dict[str, dict]:
    return {
        path.parent.name: yaml.safe_load(path.read_text())
        for path in sorted((VALID / "effect/tasks").glob("*/task.yaml"))
    }


def _earlier() -> list[dict]:
    text = (VALID / "effect/changes/fixture-record/results.jsonl").read_text()
    return [json.loads(l) for l in text.splitlines()]


# ------------------------------------------------------------------ the schedule


def _three_by_two() -> dict:
    record = _record()
    record["tasks"] = {"primary": ["t-a", "t-b"], "overhead": ["t-c"]}
    record["repetitions"] = 2
    return record


def test_the_schedule_interleaves_the_arms():
    schedule = ep.schedule(_three_by_two())
    assert len(schedule) == 6
    assert sorted((p.task, p.repetition) for p in schedule) == [
        ("t-a", 1), ("t-a", 2), ("t-b", 1), ("t-b", 2), ("t-c", 1), ("t-c", 2),
    ]
    assert [p.index for p in schedule] == list(range(6))
    for pair in schedule:
        assert sorted(pair.order) == ["after", "before"]
    runs = ep.runs(schedule)
    assert len(runs) == 12
    for first, second in zip(runs[0::2], runs[1::2]):
        assert (first.pair, first.task, first.repetition) == (second.pair, second.task, second.repetition)
        assert first.arm != second.arm


def test_the_same_seed_gives_the_same_schedule_and_other_seeds_differ():
    record = _three_by_two()
    first = ep.schedule(record)
    assert ep.schedule(copy.deepcopy(record)) == first
    seen = set()
    for seed in range(12):
        record["seed"] = seed
        seen.add(tuple((p.task, p.repetition, p.order) for p in ep.schedule(record)))
    assert len(seen) > 6
    # Both arm orders occur: interleaving is not "before first, always".
    orders = {p.order for seed in range(12) for p in ep.schedule({**record, "seed": seed})}
    assert orders == {("before", "after"), ("after", "before")}


def test_the_schedule_does_not_depend_on_the_other_fields_of_the_record():
    record = _three_by_two()
    other = copy.deepcopy(record)
    other["hypothesis"] = "something else"
    other["budget"]["ceiling_usd"] = 999
    assert ep.schedule(other) == ep.schedule(record)


# ---------------------------------------------------------------- the estimate


def test_the_estimate_from_task_estimates():
    estimate = ep.estimate(_record(), _tasks(), PRICES, [])
    assert estimate.per_task["fixture-debug-task"].usd == pytest.approx(0.80)
    assert estimate.per_task["fixture-neutral-task"].usd == pytest.approx(1.05)
    assert estimate.per_task["fixture-debug-task"].source == "task estimate"
    # two tasks, two repetitions, two arms
    assert estimate.runs == 8
    assert estimate.total == pytest.approx(4 * 0.80 + 4 * 1.05)


def test_the_estimate_from_earlier_committed_results():
    earlier = _earlier()
    estimate = ep.estimate(_record(), _tasks(), PRICES, earlier)
    for task in ("fixture-debug-task", "fixture-neutral-task"):
        costs = [l["cost_usd"] for l in earlier if l["task"] == task]
        assert estimate.per_task[task].usd == pytest.approx(median(costs))
        assert estimate.per_task[task].source == f"median of {len(costs)} earlier runs"
    assert estimate.total == pytest.approx(
        4 * median([l["cost_usd"] for l in earlier if l["task"] == "fixture-debug-task"])
        + 4 * median([l["cost_usd"] for l in earlier if l["task"] == "fixture-neutral-task"])
    )


def test_stub_failed_infra_and_other_model_lines_are_not_a_measurement():
    earlier = _earlier()
    for line in earlier:
        if line["task"] == "fixture-debug-task":
            line["stub"] = True
    earlier[4]["status"] = "infra_error"
    earlier[4]["cost_usd"] = None
    other_model = copy.deepcopy(earlier[5])
    other_model["usage"] = {"claude-sonnet-5-5": other_model["usage"]["claude-opus-5-5"]}
    other_model["cost_usd"] = 99.0
    estimate = ep.estimate(_record(), _tasks(), PRICES, [*earlier, other_model])
    assert estimate.per_task["fixture-debug-task"].source == "task estimate"
    assert estimate.per_task["fixture-neutral-task"].source == "median of 3 earlier runs"


def test_a_model_without_a_price_is_refused():
    record = _record()
    record["agent"]["model"] = "claude-future-9"
    with pytest.raises(ep.PlanError, match="claude-future-9"):
        ep.estimate(record, _tasks(), PRICES, [])


def test_a_task_the_record_names_must_exist():
    tasks = _tasks()
    del tasks["fixture-neutral-task"]
    with pytest.raises(ep.PlanError, match="fixture-neutral-task"):
        ep.estimate(_record(), tasks, PRICES, [])


# ------------------------------------------------------------ detectable effects


def test_the_smallest_detectable_effects_follow_the_design_table():
    # Decision 9: 8 pairs -> 77 points and about 70 percent; 50 pairs -> 31 and 24; 150 -> 18 and 13.
    eight = ep.smallest_detectable(primary_pairs=8, pairs=8, spread=0.35)
    assert round(eight.passing_points) == 77
    assert round(eight.cost_percent) in (71, 72)
    fifty = ep.smallest_detectable(primary_pairs=50, pairs=50, spread=0.35)
    assert round(fifty.passing_points) == 31
    assert round(fifty.cost_percent) == 24
    big = ep.smallest_detectable(primary_pairs=150, pairs=150, spread=0.35)
    assert round(big.passing_points) == 18
    assert round(big.cost_percent) == 13


def test_a_calibrated_spread_replaces_the_default():
    default = ep.smallest_detectable(primary_pairs=50, pairs=50, spread=ep.DEFAULT_SPREAD)
    narrow = ep.smallest_detectable(primary_pairs=50, pairs=50, spread=0.2)
    assert ep.DEFAULT_SPREAD == 0.35
    assert narrow.cost_percent < default.cost_percent
    assert narrow.passing_points == default.passing_points  # worst case p = 0.5 does not use the spread


# ------------------------------------------------------ plan in a git repository

GIT_ENV = {
    "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid", "GIT_COMMITTER_NAME": "t",
    "GIT_COMMITTER_EMAIL": "t@example.invalid", "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_SYSTEM": "/dev/null",
}


class Project:
    """A temporary git repository holding ``bench/`` with the fixture tasks, a record and prices."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.bench = root / "bench"
        self.record_dir = self.bench / "effect/changes/plan-record"

    def git(self, *args: str) -> str:
        done = subprocess.run(["git", *args], cwd=self.root, capture_output=True, text=True, env={**os.environ, **GIT_ENV})
        assert done.returncode == 0, done.stderr
        return done.stdout.strip()

    def commit(self, message: str = "change") -> str:
        self.git("add", "-A")
        self.git("commit", "-q", "-m", message)
        return self.git("rev-parse", "HEAD")

    @property
    def record_path(self) -> Path:
        return self.record_dir / "record.yaml"

    def edit(self, change) -> None:
        data = yaml.safe_load(self.record_path.read_text())
        change(data)
        self.record_path.write_text(yaml.safe_dump(data, sort_keys=False))

    def plan(self, *extra: str, name: str = "plan-record") -> int:
        return cli.main(["effect", "plan", "--change", name, "--bench-dir", str(self.bench), *extra])

    def snapshot(self) -> dict[str, bytes]:
        return {str(p.relative_to(self.root)): p.read_bytes() for p in sorted(self.root.rglob("*")) if p.is_file() and ".git/" not in str(p)}


@pytest.fixture
def project(tmp_path) -> Project:
    proj = Project(tmp_path / "repo")
    proj.root.mkdir()
    proj.git("init", "-q")
    shutil.copytree(VALID / "effect/tasks", proj.bench / "effect/tasks")
    shutil.copy(BENCH / "prices.yaml", proj.bench / "prices.yaml")
    (proj.root / "a.txt").write_text("one\n")
    first = proj.commit("one")
    proj.git("tag", "v1")
    (proj.root / "a.txt").write_text("two\n")
    second = proj.commit("two")
    proj.git("tag", "v2")
    (proj.root / "a.txt").write_text("three\n")
    proj.third = proj.commit("three")
    proj.first, proj.second = first, second
    proj.record_dir.mkdir(parents=True)
    shutil.copy(VALID / "effect/changes/fixture-record/prompt.md", proj.record_dir / "prompt.md")
    data = yaml.safe_load((VALID / "effect/changes/fixture-record/record.yaml").read_text())
    data["before"].update(ref="v1", commit=first)
    data["after"].update(ref="v2", commit=second)
    proj.record_path.write_text(yaml.safe_dump(data, sort_keys=False))
    return proj


def _out(capsys) -> tuple[str, str]:
    captured = capsys.readouterr()
    return captured.out, captured.err


def test_an_uncommitted_record_is_refused(project, capsys):
    assert project.plan() == 1
    out, err = _out(capsys)
    assert "plan-record" in err and "not committed" in err
    assert out == ""
    project.commit("record")
    project.edit(lambda d: d.update(seed=99))
    assert project.plan() == 1
    assert "uncommitted changes" in _out(capsys)[1]


def test_a_committed_record_prints_schedule_estimate_and_smallest_effects(project, capsys):
    project.commit("record")
    before = project.snapshot()
    assert project.plan() == 0
    assert project.snapshot() == before, "plan writes nothing"
    assert project.git("status", "--porcelain") == ""
    out, err = _out(capsys)
    assert err == ""
    assert "4 pairs" in out and "8 runs" in out
    assert out.count("fixture-debug-task") >= 3 and "rep 1" in out and "rep 2" in out
    assert "USD 7.40" in out and "USD 60.00" in out
    assert "passing" in out and "points" in out and "cost" in out and "percent" in out
    assert "not yet calibrated" in out
    assert project.first in out and project.second in out


def test_a_moved_ref_does_not_change_the_comparison(project, capsys):
    project.commit("record")
    project.git("tag", "-f", "v2", project.third)
    assert project.plan() == 0
    out, _ = _out(capsys)
    assert project.second in out
    assert project.third not in out
    assert "moved" in out


def test_a_draft_may_be_planned_before_it_is_committed(project, capsys):
    assert project.plan("--draft") == 0
    out, _ = _out(capsys)
    assert "draft" in out
    assert project.git("status", "--porcelain").startswith("??")


def test_a_draft_whose_commit_does_not_match_its_ref_is_refused(project, capsys):
    project.edit(lambda d: d["after"].update(commit=project.third))
    assert project.plan("--draft") == 1
    err = _out(capsys)[1]
    assert "after" in err and "v2" in err and "does not match" in err


def test_a_commit_that_is_not_in_the_repository_is_refused(project, capsys):
    project.edit(lambda d: d["before"].update(commit="9" * 40))
    project.commit("record")
    assert project.plan() == 1
    assert "9" * 40 in _out(capsys)[1]


def test_an_estimate_above_the_ceiling_is_refused(project, capsys):
    project.edit(lambda d: d["budget"].update(ceiling_usd=5))
    project.commit("record")
    assert project.plan() == 1
    out, err = _out(capsys)
    assert "USD 7.40" in err and "USD 5.00" in err and "above" in err


def test_a_record_without_a_ceiling_is_refused(project, capsys):
    project.edit(lambda d: d["budget"].pop("ceiling_usd"))
    project.commit("record")
    assert project.plan() == 1
    assert "budget.ceiling_usd" in _out(capsys)[1]


def test_a_model_without_a_price_is_refused_by_plan(project, capsys):
    project.edit(lambda d: d["agent"].update(model="claude-future-9"))
    project.commit("record")
    assert project.plan() == 1
    assert "claude-future-9" in _out(capsys)[1]


def _control(text: str) -> list[str]:
    return [c for c in text if (ord(c) < 0x20 or 0x7F <= ord(c) <= 0x9F or c in "\u2028\u2029") and c != "\n"]


def test_forged_text_in_a_refusal_does_not_reach_the_terminal(project, capsys):
    project.edit(lambda d: d["agent"].update(model=FORGED))
    project.commit("record")
    assert project.plan() == 1
    err = _out(capsys)[1]
    assert _control(err) == [] and effect_text.show(FORGED) in err
    assert not any(l.startswith("forged line") for l in err.splitlines())


def test_forged_text_in_a_planned_record_does_not_reach_the_terminal(project, capsys):
    project.edit(lambda d: d.update(hypothesis="slow " + FORGED))
    project.edit(lambda d: d["before"].update(without_skills=[FORGED]))
    project.commit("record")
    assert project.plan("--draft") == 0
    out = _out(capsys)[0]
    assert _control(out) == [] and effect_text.show(FORGED) in out
    assert not any(l.startswith("forged line") for l in out.splitlines())


def test_a_credential_directory_is_refused_by_plan(project, capsys):
    project.edit(lambda d: d["agent"].update(credentials={"dir": "~/.claude"}))
    project.commit("record")
    assert project.plan() == 1
    assert "agent.credentials.dir" in _out(capsys)[1]


def test_equal_arms_of_an_effect_record_are_refused_by_plan(project, capsys):
    project.edit(lambda d: d.update(after=copy.deepcopy(d["before"])))
    project.commit("record")
    assert project.plan() == 1
    assert "after" in _out(capsys)[1]


def test_the_estimate_uses_committed_results_of_earlier_records(project, capsys):
    other = project.bench / "effect/changes/fixture-record"
    other.mkdir(parents=True)
    shutil.copy(VALID / "effect/changes/fixture-record/results.jsonl", other / "results.jsonl")
    project.commit("record and earlier results")
    assert project.plan() == 0
    out, _ = _out(capsys)
    assert "median of 4 earlier runs" in out


def test_the_calibrated_spread_is_used_when_a_calibration_exists(project, capsys):
    project.commit("record")
    project.plan()
    default = _out(capsys)[0]
    assert "spread 0.35" in default
    shutil.copy(VALID / "effect/calibration.yaml", project.bench / "effect/calibration.yaml")
    shutil.copytree(VALID / "effect/changes/fixture-aa", project.bench / "effect/changes/fixture-aa")
    shutil.copytree(VALID / "effect/changes/fixture-sensitivity", project.bench / "effect/changes/fixture-sensitivity")
    project.commit("calibration")
    project.plan()
    calibrated = _out(capsys)[0]
    assert "spread 0.31" in calibrated
    assert "not yet calibrated" not in calibrated


def test_a_record_can_be_named_by_its_directory_path(project, capsys):
    project.commit("record")
    assert project.plan(name=str(project.record_dir)) == 0
    assert project.plan(name=str(project.record_path)) == 0


def test_an_unknown_record_is_refused(project, capsys):
    project.commit("record")
    assert project.plan(name="no-such-record") == 1
    assert "no-such-record" in _out(capsys)[1]


# ------------------------------------------------------------------ the command group


def test_the_effect_group_registers_plan_and_answers_not_available_for_missing_modules(monkeypatch, capsys):
    parser = cli.build_parser()
    args = parser.parse_args(["effect", "plan", "--change", "x"])
    assert args.handler is not None
    monkeypatch.setattr(cli, "EFFECT_COMMANDS", {**cli.EFFECT_COMMANDS, "run": "nogg_bench.effect_not_written_yet"})
    args = cli.build_parser().parse_args(["effect", "run", "--change", "x"])
    assert args.handler(args) == 2
    assert "effect run" in capsys.readouterr().err
    assert set(cli.EFFECT_COMMANDS) == {"plan", "run", "report", "simulate"}


def test_the_effect_group_is_named_in_the_top_level_help(capsys):
    with pytest.raises(SystemExit):
        cli.main(["--help"])
    assert "effect" in capsys.readouterr().out
