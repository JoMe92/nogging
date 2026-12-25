"""``nogg-bench effect report``: pairing, the metrics per arm, the refusals and the two files it writes.

Medium tests: a temporary git repository holding a copy of ``bench/`` with the TASK-CEM-001
fixture record committed and its fixture result lines re-hashed to the committed record. No real
run, no container, no agent.
"""

from __future__ import annotations

import copy
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml
from conftest import BENCH, FIXTURES

from nogg_bench import cli
from nogg_bench import effect_report as rep
from nogg_bench.effect_schema import check_verdict
from nogg_bench.validate import validate

VALID = FIXTURES / "effect" / "valid"
NAME = "fixture-record"
GIT_ENV = {
    "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid", "GIT_COMMITTER_NAME": "t",
    "GIT_COMMITTER_EMAIL": "t@example.invalid", "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_SYSTEM": "/dev/null",
}
FAST = {"resamples": 1000}


class Project:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.bench = root / "bench"
        self.record_dir = self.bench / "effect/changes" / NAME

    def git(self, *args: str, date: str | None = None) -> str:
        env = {**os.environ, **GIT_ENV}
        if date:
            env.update(GIT_AUTHOR_DATE=date, GIT_COMMITTER_DATE=date)
        done = subprocess.run(["git", *args], cwd=self.root, capture_output=True, text=True, env=env)
        assert done.returncode == 0, done.stderr
        return done.stdout.strip()

    def commit(self, message: str = "change", date: str | None = None) -> str:
        self.git("add", "-A")
        self.git("commit", "-q", "-m", message, date=date)
        return self.git("rev-parse", "HEAD")

    @property
    def record_path(self) -> Path:
        return self.record_dir / "record.yaml"

    @property
    def results(self) -> Path:
        return self.record_dir / "results.jsonl"

    def record_hash(self) -> str:
        return self.git("rev-parse", f"HEAD:bench/effect/changes/{NAME}/record.yaml")

    def edit_record(self, change) -> None:
        data = yaml.safe_load(self.record_path.read_text())
        change(data)
        self.record_path.write_text(yaml.safe_dump(data, sort_keys=False))

    def lines(self) -> list[dict]:
        return [json.loads(l) for l in self.results.read_text().splitlines() if l.strip()]

    def write_lines(self, lines: list[dict]) -> None:
        self.results.write_text("".join(json.dumps(l) + "\n" for l in lines))

    def edit_lines(self, change) -> None:
        lines = self.lines()
        change(lines)
        self.write_lines(lines)

    def report(self) -> int:
        return cli.main(["effect", "report", "--change", NAME, "--bench-dir", str(self.bench)])

    def build(self) -> rep.Report:
        return rep.build(self.bench, NAME, settings=FAST)

    def md(self) -> str:
        return (self.record_dir / "report.md").read_text()

    def verdict(self) -> dict:
        return json.loads((self.record_dir / "verdict.json").read_text())


def fixture_lines() -> list[dict]:
    text = (VALID / f"effect/changes/{NAME}/results.jsonl").read_text()
    return [json.loads(l) for l in text.splitlines()]


def make_project(root: Path, record_date: str = "2026-12-25T11:00:00Z") -> Project:
    proj = Project(root)
    proj.root.mkdir()
    proj.git("init", "-q")
    skill = proj.root / "templates/skills/nogging-debugging/SKILL.md"
    skill.parent.mkdir(parents=True)
    skill.write_text("Find the root cause first.\n")
    (proj.root / "README.md").write_text("fixture\n")
    proj.first = proj.commit("before", date="2026-12-24T09:00:00Z")
    proj.git("tag", "v3.6.0")
    skill.write_text("Find the root cause first, then write a failing test.\n")
    proj.second = proj.commit("after", date="2026-12-24T10:00:00Z")
    proj.git("tag", "v3.7.0")
    shutil.copytree(VALID / "effect/tasks", proj.bench / "effect/tasks")
    shutil.copy(BENCH / "effect/watched-paths.txt", proj.bench / "effect/watched-paths.txt")
    proj.record_dir.mkdir(parents=True)
    shutil.copy(VALID / f"effect/changes/{NAME}/prompt.md", proj.record_dir / "prompt.md")
    data = yaml.safe_load((VALID / f"effect/changes/{NAME}/record.yaml").read_text())
    data["before"]["commit"], data["after"]["commit"] = proj.first, proj.second
    proj.record_path.write_text(yaml.safe_dump(data, sort_keys=False))
    proj.commit("record", date=record_date)
    record_hash = proj.record_hash()
    proj.write_lines([{**line, "record_hash": record_hash} for line in fixture_lines()])
    return proj


@pytest.fixture
def project(tmp_path) -> Project:
    return make_project(tmp_path / "repo")


def _err(capsys) -> str:
    return capsys.readouterr().err


def _nothing_written(project: Project) -> bool:
    return not (project.record_dir / "report.md").exists() and not (project.record_dir / "verdict.json").exists()


# ----------------------------------------------------------------- a complete record


def test_the_token_ratio_has_an_interval(project, capsys):
    assert project.report() == 0
    out = capsys.readouterr().out
    verdict = project.verdict()
    assert verdict["tokens"]["ratio"] > 0
    low, high = verdict["tokens"]["interval95"]
    assert low <= verdict["tokens"]["ratio"] <= high
    low, high = verdict["cost"]["interval95"]
    assert low <= verdict["cost"]["ratio"] <= high
    md = project.md()
    assert "| tokens, all tasks | 4 |" in md and "| cost, all tasks | 4 |" in md
    assert f"verdict: {verdict['verdict']}" in out


def test_verdict_json_validates_as_the_effect_verdict_kind(project):
    assert project.report() == 0
    verdict = project.verdict()
    assert check_verdict(verdict) == []
    assert validate([project.record_dir / "verdict.json"], project.bench) == []
    assert verdict["record_hash"] == project.record_hash()
    assert (verdict["before_commit"], verdict["after_commit"]) == (project.first, project.second)
    assert verdict["pairs"] == {"planned": 4, "complete": 4}
    assert verdict["passing"]["n_pairs"] == 2 and verdict["cost"]["n_pairs"] == 4
    assert verdict["stub"] is False and verdict["calibrated"] is False
    assert verdict["exercised_skills"] == {"nogging-debugging": 0.5}


def test_the_report_shows_every_agreed_metric_per_arm(project):
    assert project.report() == 0
    md = project.md()
    assert md.index("**Verdict:") < md.index("## Passing")  # plain words first, then the numbers
    for group in ("all tasks", "primary tasks", "overhead tasks"):
        assert f"## Per arm, {group}" in md
    for metric in ("pass rate", "pass^k", "pass@k", "fresh input tokens", "cache read tokens", "cache write tokens",
                   "output tokens", "cost, total", "cost per solved run", "turns, median", "tool calls, median",
                   "wall time, median", "loaded nogging-debugging"):
        assert metric in md, metric
    assert "on these 2 tasks" in md
    assert "The result holds for the work these 2 tasks represent" in md
    assert "instrument not yet calibrated" in md
    # Two primary pairs can show no passing effect at all: said in words, not as "350 points".
    assert "no pass effect at all" in project.verdict()["summary"]
    assert "above 100, so no passing effect can be seen" in md
    assert "## Per task" in md and "| cost, overhead tasks |" in md
    # The fixture's before arm passed the debugging task once in two: pass^k 50 percent over both tasks.
    section = md.split("## Per arm, all tasks")[1].split("##")[0]
    assert "| pass^k (all repetitions passed) | 50% | 100% |" in section


def test_the_same_record_gives_the_same_report(project):
    assert project.report() == 0
    first = (project.md(), project.verdict())
    assert project.report() == 0
    assert (project.md(), project.verdict()) == first


# ---------------------------------------------------------- failed and stub runs


def _infra(line: dict) -> None:
    line.update(status="infra_error", reason="docker daemon went away", passed=False, cost_usd=None, usage={},
                diff_stats=None, diff_path=None)
    line["tests"] = {"fail_to_pass": {}, "pass_to_pass": {}}


def test_failed_and_stub_runs_are_visible(project):
    def change(lines):
        _infra(lines[4])  # neutral task rep 1, before
        lines[0].update(status="timeout", passed=False)  # debugging rep 1, before: already not passed
        stub = copy.deepcopy(lines[1])
        stub.update(stub=True, run_id="fixture-record-stub-x")
        lines.append(stub)
    project.edit_lines(change)
    assert project.report() == 0
    md = project.md()
    runs = md.split("## Runs")[1]
    assert "Infrastructure errors, their pairs left out (1)" in runs and "docker daemon went away" in runs
    assert "Agent failures, counted as not passed (1)" in runs and "fixture-record-p0-before" in runs
    assert "Stub lines kept apart, not analysed (1): fixture-record-stub-x" in runs
    assert project.verdict()["pairs"] == {"planned": 4, "complete": 3}
    assert "stub run, not evidence" not in md
    # 3 of 4 pairs is below 90 percent.
    assert project.verdict()["verdict"] == "inconclusive (incomplete)"


def test_a_stub_record_is_labelled_stub_run_not_evidence(project):
    project.edit_lines(lambda lines: [line.update(stub=True) for line in lines])
    assert project.report() == 0
    verdict = project.verdict()
    assert verdict["stub"] is True
    assert verdict["summary"].startswith("stub run, not evidence: ")
    assert "**stub run, not evidence.**" in project.md()


def test_a_timed_out_run_is_not_passed_even_when_its_checks_pass(project):
    # The format allows a timeout whose leftover diff passes every hidden check (passed: true).
    project.edit_lines(lambda lines: lines[1].update(status="timeout"))  # debugging rep 1, after; checks pass
    report = project.build()
    assert report.analysis.complete == 4
    # Before failed rep 1 and the after run timed out: concordant, not a pass for the after arm.
    assert (report.analysis.passing.after_only, report.analysis.passing.before_only) == (0, 0)
    assert report.metrics["primary tasks"]["after"]["pass_rate"] == 0.5
    assert report.metrics["primary tasks"]["after"]["timeouts"] == 1
    assert "Agent failures, counted as not passed (1)" in rep.render(report)


def test_a_later_line_for_the_same_run_replaces_the_earlier_one(project):
    def change(lines):
        _infra(lines[4])
        retried = copy.deepcopy(fixture_lines()[4])
        retried.update(record_hash=lines[0]["record_hash"], run_id="fixture-record-p2-before-retry")
        lines.append(retried)
    project.edit_lines(change)
    report = project.build()
    assert report.analysis.complete == 4
    assert [l.number for l in report.selection.superseded] == [5]


def test_planned_runs_without_a_line_make_the_run_incomplete(project):
    project.edit_lines(lambda lines: lines.pop(7))  # neutral rep 2, before: never ran
    assert project.report() == 0
    verdict = project.verdict()
    assert verdict["verdict"] == "inconclusive (incomplete)"
    assert verdict["pairs"] == {"planned": 4, "complete": 3}
    assert "fixture-neutral-task rep 2, before" in project.md()


def test_an_after_arm_with_zero_tokens_still_writes_a_valid_verdict(project):
    # A broken layer that makes the agent exit at once: no tokens and no cost in every after run.
    def change(lines):
        for line in lines:
            if line["arm"] == "after":
                line.update(cost_usd=0.0, usage={"claude-opus-5-5": dict.fromkeys(("input", "output", "cache_read", "cache_write"), 0)})
    project.edit_lines(change)
    assert project.report() == 0
    verdict = project.verdict()
    assert check_verdict(verdict) == []
    # A zero counts as half the smallest positive value seen: lower, finite, and above zero.
    assert 0 < verdict["tokens"]["ratio"] < 1 and 0 < verdict["cost"]["ratio"] < 1
    assert "Pairs with a zero, counted at the floor (see Method): 4 for cost, 4 for tokens." in project.md()


def test_a_tiny_ratio_keeps_its_significant_digits():
    # Rounded to decimal places, 5e-7 would become 0.0, which the verdict format refuses.
    assert rep._r(5e-7) == 5e-7
    assert rep._r(0.123456789) == 0.123457
    assert rep._ri((1e-9, 2.5)) == [1e-9, 2.5]


def test_a_pair_with_a_zero_cost_keeps_a_finite_ratio(project):
    project.edit_lines(lambda lines: lines[5].update(cost_usd=0.0))
    assert project.report() == 0
    verdict = project.verdict()
    assert verdict["cost"]["n_pairs"] == 4
    assert verdict["cost"]["ratio"] > 0


# ------------------------------------------------------------------ refusals


def test_mixed_record_hashes_are_refused(project, capsys):
    project.edit_lines(lambda lines: lines[3].update(record_hash="0" * 40))
    assert project.report() == 1
    err = _err(capsys)
    assert "mix record hashes" in err and "on lines 4" in err
    assert _nothing_written(project)


def test_a_record_edited_after_its_first_run_is_refused(project, capsys):
    project.edit_record(lambda data: data["margins"].update(passed_points=30))
    project.commit("widen the margin after looking")
    assert project.report() == 1
    assert "edited after its runs" in _err(capsys)
    assert _nothing_written(project)


def test_an_uncommitted_record_is_refused(project, capsys):
    project.edit_record(lambda data: data.update(repetitions=3))
    assert project.report() == 1
    assert "not committed as it is" in _err(capsys)


def test_differing_inputs_digests_are_refused(project, capsys):
    def change(lines):
        for i, line in enumerate(lines):
            line["inputs_digest"] = "c" * 64 if i else "d" * 64
    project.edit_lines(change)
    assert project.report() == 1
    assert "mix inputs digests" in _err(capsys)
    # One digest on every line, or on only some lines, is fine.
    project.edit_lines(lambda lines: [line.update(inputs_digest="c" * 64) for line in lines])
    assert project.report() == 0
    project.edit_lines(lambda lines: lines[0].pop("inputs_digest"))
    assert project.report() == 0


def test_differing_layer_digests_of_one_arm_are_refused(project, capsys):
    project.edit_lines(lambda lines: lines[3].update(layer_digest="e" * 64))  # a before line
    assert project.report() == 1
    assert "before arm's lines mix layer digests" in _err(capsys)


def test_an_invalid_line_is_refused_by_field(project, capsys):
    project.edit_lines(lambda lines: lines[2].update(arm="sideways"))
    assert project.report() == 1
    err = _err(capsys)
    assert "results.jsonl:3" in err and "arm" in err


def test_a_line_of_an_unplanned_task_is_refused(project, capsys):
    project.edit_lines(lambda lines: lines[2].update(repetition=3))
    assert project.report() == 1
    assert "does not plan" in _err(capsys)


def test_a_record_without_results_is_refused(project, capsys):
    project.results.unlink()
    assert project.report() == 1
    assert "no results yet" in _err(capsys)


# ----------------------------------------------------- the record's first commit


def test_lines_older_than_the_records_first_commit_are_listed(tmp_path, project):
    assert project.build().older == []  # committed at 11:00, the runs started from 12:00
    late = make_project(tmp_path / "late", record_date="2026-12-25T12:30:00Z")
    report = late.build()
    assert [l["run_id"] for l in report.older] == [l["run_id"] for l in fixture_lines()[:3]]
    md = rep.render(report)
    assert "Lines that started before the record's first commit (3)" in md
    # A later commit of the record does not move its first commit.
    (late.root / "README.md").write_text("later\n")
    late.commit("unrelated", date="2026-12-26T09:00:00Z")
    assert len(late.build().older) == 3


# ---------------------------------------------------------------- the verdict rules


def test_a_skill_that_never_loaded_gives_not_exercised(project):
    project.edit_lines(lambda lines: [line["skills_loaded"].update({"nogging-debugging": False}) for line in lines])
    assert project.report() == 0
    verdict = project.verdict()
    assert verdict["verdict"] == "not exercised"
    assert verdict["exercised_skills"] == {"nogging-debugging": 0.0}
    assert "templates/skills/nogging-debugging/SKILL.md" in project.md()


def test_without_named_skills_the_changed_skill_files_name_them(project):
    project.edit_record(lambda data: data.pop("exercised_skills"))
    project.commit("record without exercised skills", date="2026-12-25T11:05:00Z")
    project.edit_lines(lambda lines: [line.update(record_hash=project.record_hash()) or
                                      line["skills_loaded"].update({"nogging-debugging": False}) for line in lines])
    report = project.build()
    assert report.exercised == ["nogging-debugging"]
    assert report.analysis.verdict == "not exercised"
    assert "their files differ between the arms: nogging-debugging" in rep.render(report)


def test_stub_lines_may_carry_inputs_of_their_own(project):
    def change(lines):
        for line in lines:
            line["inputs_digest"] = "c" * 64
        stub = copy.deepcopy(lines[1])
        stub.update(stub=True, run_id="fixture-record-stub-x", inputs_digest="f" * 64)
        lines.append(stub)
    project.edit_lines(change)
    assert project.report() == 0


def test_a_change_outside_the_skills_is_never_not_exercised(project):
    (project.root / "AGENTS.md").write_text("Run the tests.\n")
    third = project.commit("agents block", date="2026-12-25T11:10:00Z")
    project.edit_record(lambda data: data["after"].update(commit=third))
    project.commit("record points at the agents change", date="2026-12-25T11:20:00Z")
    project.edit_lines(lambda lines: [line.update(record_hash=project.record_hash()) or
                                      line["skills_loaded"].update({"nogging-debugging": False}) for line in lines])
    report = project.build()
    assert "AGENTS.md" in report.changed_paths
    assert report.analysis.verdict != "not exercised"


def test_skills_in_names_the_directory_below_skills():
    assert rep.skills_in({"templates/skills/a/SKILL.md", ".agents/skills/b/x/y.md", "skills/c", "AGENTS.md"}) == ["a", "b", "c"]
    assert rep.skills_in({"AGENTS.md"}) == []


def test_touches_only_skills():
    assert rep.touches_only_skills({"templates/skills/a/SKILL.md", ".agents/skills/b/SKILL.md"})
    assert rep.touches_only_skills({"skills/nogging-debugging"})
    assert not rep.touches_only_skills({"templates/skills/a/SKILL.md", "AGENTS.md"})
    assert not rep.touches_only_skills(set())


def test_patch_paths_are_read_from_the_patch(tmp_path):
    patch = tmp_path / "x.patch"
    patch.write_text("diff --git a/.claude/skills/x/SKILL.md b/.claude/skills/x/SKILL.md\n"
                     "--- a/.claude/skills/x/SKILL.md\n+++ b/.claude/skills/x/SKILL.md\n@@ -1 +1 @@\n-a\n+b\n"
                     "--- /dev/null\n+++ b/AGENTS.md\n@@ -0,0 +1 @@\n+c\n")
    assert rep._patch_paths(patch) == {".claude/skills/x/SKILL.md", "AGENTS.md"}


# ------------------------------------------------------------------- calibration


def test_a_calibration_naming_committed_records_removes_the_uncalibrated_line(project):
    for name in ("fixture-aa", "fixture-sensitivity"):
        shutil.copytree(VALID / "effect/changes" / name, project.bench / "effect/changes" / name)
    shutil.copy(VALID / "effect/calibration.yaml", project.bench / "effect/calibration.yaml")
    assert project.build().calibrated is False  # the named records are not committed yet
    project.commit("calibration", date="2026-12-25T11:30:00Z")
    report = project.build()
    assert report.calibrated is True
    assert report.analysis.settings.spread == pytest.approx(0.31)
    assert "instrument not yet calibrated" not in rep.render(report)


def test_the_effect_group_registers_report():
    args = cli.build_parser().parse_args(["effect", "report", "--change", "x"])
    assert args.handler.__module__ == "nogg_bench.effect_report"
