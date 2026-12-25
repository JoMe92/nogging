"""``nogg-bench effect run``: small rules, and medium whole runs against the stub ``docker``, a stub
agent, an injected clock and a temporary Nogging-like repository (``effect_fixtures``). The large
test needs ``NOGG_BENCH_DOCKER=1`` and a real Docker; CI never sets it. No test starts a real agent."""

from __future__ import annotations

import fcntl
import json
import os
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
import yaml
from conftest import BENCH
from effect_fixtures import (
    FORGED, MODEL, RECORD, SECRET, TASK, agent_execs, agent_saw, docker_calls, docker_env, git, make_repo, record_data,
    result_lines, stub_agent, write_record,
)

from nogg_bench import cli, effect_plan, workspace
from nogg_bench import effect_record as er
from nogg_bench import effect_text
from nogg_bench import effect_run as er_run
from nogg_bench.docker import Done
from nogg_bench.prices import load_prices
from nogg_bench.effect_schema import check_effect_result

T0 = datetime(2026, 12, 25, 12, 0, tzinfo=timezone.utc)


def ticking_clock():
    moments = iter(T0 + timedelta(minutes=3 * i) for i in range(100000))
    return lambda: next(moments)


# ===================================================================== small


def test_claude_runs_as_one_print_call_with_web_tools_off():
    agent = {"cli": "claude", "model": MODEL, "effort": "high", "disabled_tools": ["WebSearch", "WebFetch"],
             "timebox_minutes": 30}
    script = er_run.agent_script(agent)
    assert script == ("set -e\nclaude -p --model claude-opus-5-5 --effort high --output-format stream-json --verbose "
                      "--disallowedTools=WebSearch,WebFetch --dangerously-skip-permissions < ../brief.md\n")
    assert "plan" not in script and "--continue" not in script  # one call, no plan mode
    assert er_run.launch_command(agent) == (
        "exec timeout --kill-after=30 1800 sh ../bench/agent.sh > ../bench/agent.log 2>&1")


def test_codex_runs_as_one_exec_json_call():
    agent = {"cli": "codex", "model": "gpt-5.3-codex", "effort": "high", "disabled_tools": ["web_search"],
             "timebox_minutes": 10}
    assert er_run.agent_script(agent) == (
        "set -e\ncodex exec --json --model gpt-5.3-codex -c model_reasoning_effort=high -c tools.web_search=false "
        "--dangerously-bypass-approvals-and-sandbox --skip-git-repo-check - < ../brief.md\n")


def test_the_brief_is_the_prompt_with_the_issue():
    assert er_run.brief("Fix it.\n\n{issue}\n", "# Bug\n") == "Fix it.\n\n# Bug\n\n"
    assert er_run.brief("Fix it, no session.\n", "# Bug\n") == "Fix it, no session.\n\n# Bug\n"


def _line(**overrides) -> dict:
    line = {
        "schema": 1, "record": "r", "record_hash": "e" * 40, "inputs_digest": "d" * 64, "run_id": "r-p0-before",
        "pair": 0, "task": "t", "arm": "before", "repetition": 1, "started_at": "2026-12-25T12:00:00Z",
        "ended_at": "2026-12-25T12:01:00Z", "wall_clock_seconds": 60.0, "status": "completed", "passed": True,
        "tests": {"fail_to_pass": {"a": True}, "pass_to_pass": {}}, "usage": {MODEL: {"input": 1, "output": 1,
                  "cache_read": 0, "cache_write": 0}}, "cost_usd": 0.1, "turns": 1, "tool_calls": 0,
        "skills_loaded": {}, "layer_digest": "a" * 64, "stub": True,
        "diff_stats": {"files_changed": 1, "insertions": 1, "deletions": 1}, "diff_path": "x",
    }
    line.update(overrides)
    return line


def test_the_inputs_digest_is_an_optional_sha256():
    assert check_effect_result(_line()) == []
    line = _line()
    del line["inputs_digest"]
    assert check_effect_result(line) == []


def test_the_invalid_fixture_names_a_bad_inputs_digest():
    from conftest import FIXTURES

    from nogg_bench.validate import validate

    invalid = FIXTURES / "effect" / "invalid"
    path = invalid / "effect/changes/fixture-record/results.jsonl"
    assert ("1", "inputs_digest") in {(p.file.rsplit(":", 1)[-1], p.field) for p in validate([path], invalid)}


def test_history_refuses_another_hash_another_digest_and_mixed_stub_flags():
    lines = [_line()]
    assert er_run.history_problems(lines, "e" * 40, "d" * 64, True) == []
    [hash_problem] = er_run.history_problems(lines, "f" * 40, "d" * 64, True)
    assert "record hash " + "e" * 40 in hash_problem and "cannot change after its first run" in hash_problem
    [digest_problem] = er_run.history_problems(lines, "e" * 40, "c" * 64, True)
    assert "inputs digest " + "d" * 64 in digest_problem
    [stub_problem] = er_run.history_problems(lines, "e" * 40, "d" * 64, False)
    assert "keep stub and real runs of a record apart" in stub_problem


def _saved(runs: Path, run_id: str, **data) -> None:
    (runs / run_id).mkdir()
    (runs / run_id / er_run.AGENT_FILE).write_text(json.dumps({"task": "t", "regrade_blocked": None, **data}))


def test_progress_follows_the_last_line_of_each_slot(tmp_path):
    failed = dict(status="infra_error", passed=False, cost_usd=None, usage={}, reason=er_run.GRADING_FAILED + "x")
    lines = [
        _line(),
        _line(run_id="r-p1-before", pair=1, repetition=2, status="infra_error", passed=False,
              reason="docker failed", cost_usd=None, usage={}),
        _line(run_id="r-p1-after", arm="after", pair=1, repetition=2, **failed),
        _line(run_id="r-p0-after", arm="after", **failed),
        _line(run_id="r-p0-after-r2", arm="after", **failed),  # its regrade failed as well
    ]
    _saved(tmp_path, "r-p1-after")
    _saved(tmp_path, "r-p0-after")
    _saved(tmp_path, "r-p0-after-r2", regrade_of="r-p0-after", regrade_blocked="grading it again failed as well")
    progress = er_run.Progress.of(lines, tmp_path)
    assert progress.done == {("t", 1, "before")}
    assert set(progress.regrade) == {("t", 2, "after")}
    # A slot whose regrade failed again waits for --retry-infra instead of being regraded forever.
    assert set(progress.infra) == {("t", 2, "before"), ("t", 1, "after")}
    assert progress.infra[("t", 1, "after")]["run_id"] == "r-p0-after-r2"


def test_every_agent_that_ran_is_counted_once_toward_the_ceiling(tmp_path):
    graded = _line(run_id="r-p0-before", cost_usd=0.5)
    no_agent = _line(run_id="r-p0-after", arm="after", status="infra_error", passed=False, cost_usd=None,
                     usage={}, reason="docker failed")
    paid = _line(run_id="r-p1-before", pair=1, repetition=2, status="infra_error", passed=False, cost_usd=None,
                 usage={}, reason="saving the diff failed")  # the agent ran; its line could not be priced
    failed = _line(run_id="r-p1-after", arm="after", pair=1, repetition=2, status="infra_error", passed=False,
                   cost_usd=None, usage={}, reason=er_run.GRADING_FAILED + "x")
    regraded = _line(run_id="r-p1-after-r2", arm="after", pair=1, repetition=2, cost_usd=0.25)
    estimate = {"t": 2.0}
    _saved(tmp_path, "r-p0-before")
    assert er_run.spent([graded, no_agent], tmp_path, estimate) == pytest.approx(0.5)
    _saved(tmp_path, "r-p1-before", regrade_blocked="the run failed before its diff and transcripts were saved")
    _saved(tmp_path, "r-p1-after")
    assert er_run.spent([graded, no_agent, paid, failed], tmp_path, estimate) == pytest.approx(4.5)
    _saved(tmp_path, "r-p1-after-r2", regrade_of="r-p1-after")
    assert er_run.spent([graded, no_agent, paid, failed, regraded], tmp_path, estimate) == pytest.approx(2.75)
    # An agent cut off before any line (Ctrl-C, a crash): its directory alone counts it, at the estimate.
    _saved(tmp_path, "r-p2-before", regrade_blocked="the run was cut off before the agent finished")
    assert er_run.spent([graded, no_agent, paid, failed, regraded], tmp_path, estimate) == pytest.approx(4.75)
    # A priced line whose run directory is elsewhere still counts at its price.
    elsewhere = _line(run_id="r-p3-before", pair=3, repetition=4, cost_usd=1.0)
    assert er_run.spent([graded, no_agent, paid, failed, regraded, elsewhere], tmp_path,
                        estimate) == pytest.approx(5.75)


def _state(*extra: str, head: str = "a" * 40, symref: str = "refs/heads/main") -> str:
    return "\n".join([f"head {head}", f"symref {symref}", f"ref refs/heads/main {head}", *extra]) + "\n"


def test_a_regrade_is_faithful_only_without_commits_and_after_a_clean_setup():
    clean = _state()
    assert er_run.regrade_blocked(clean, clean) is None
    assert "moved HEAD" in er_run.regrade_blocked(clean, _state(head="b" * 40))
    assert er_run.regrade_blocked(_state("dirty", "stash"), clean) == (
        "the task's setup left the repository not clean (dirty, stash)")
    assert "merge" in er_run.regrade_blocked(_state("merge"), clean)


def test_a_regrade_is_blocked_by_changed_refs_branch_or_ignored_files_but_not_by_caches():
    clean = _state("ignored " + "1" * 64 + " build/out.bin")
    assert "switched the branch" in er_run.regrade_blocked(clean, _state("ignored " + "1" * 64 + " build/out.bin",
                                                                         symref="refs/heads/side"))
    branched = clean + "ref refs/heads/side " + "a" * 40 + "\n"
    assert er_run.regrade_blocked(clean, branched) == (
        "the agent changed refs (refs/heads/side), which a diff does not carry")
    assert "ignored files (build/out.bin)" in er_run.regrade_blocked(clean, _state("ignored " + "2" * 64
                                                                                   + " build/out.bin"))
    assert "ignored files (dist/new file)" in er_run.regrade_blocked(clean, clean + "ignored " + "3" * 64
                                                                     + " dist/new file\n")
    caches = clean + "".join(f"ignored {'4' * 64} {p}\n" for p in (
        "src/__pycache__/app.cpython-312.pyc", ".pytest_cache/v/cache/nodeids", "app.pyc"))
    assert er_run.regrade_blocked(clean, caches) is None  # every test run makes these


@pytest.mark.parametrize("saved,refusal", [
    ('{"regrade_blocked": null}', None),
    ('{"regrade_blocked": "the agent moved HEAD"}', "the agent moved HEAD"),
    ("{}", "does not record the repository's state"),
    ("not json", "cannot be read"),
])
def test_a_saved_agent_file_decides_the_regrade(tmp_path, saved, refusal):
    line = _line(run_id="r-p0-before", status="infra_error", passed=False, reason=er_run.GRADING_FAILED + "x",
                 cost_usd=None, usage={})
    (tmp_path / "r-p0-before").mkdir()
    (tmp_path / "r-p0-before" / er_run.AGENT_FILE).write_text(saved)
    got = er_run.regrade_refusal(line, tmp_path)
    assert got is None if refusal is None else refusal in got
    assert er_run._regradable(line, tmp_path) is (refusal is None)


# ---------------------------------------------------------- text from a run is shown safely


def has_control(text: str, *, newlines_ok: bool = False) -> bool:
    return any((ord(c) < 0x20 or 0x7F <= ord(c) <= 0x9F or c in "\u2028\u2029") and not (newlines_ok and c == "\n")
               for c in text)


@pytest.mark.parametrize("raw, shown", [
    ("\x1b[2J", "\\x1b[2J"),  # an escape character
    ("\x1b]0;title\x07", "\\x1b]0;title\\x07"),  # an operating-system command ended by a bell
    ("\x1b]0;title\x1b\\", "\\x1b]0;title\\x1b\\"),  # ... ended by a string terminator
    ("a\rb", "a\\rb"),  # a carriage return
    ("a\nb", "a\\nb"),  # a newline
    ("\x85", "\\x85"), ("\x9b31m", "\\x9b31m"),  # C1 controls
    ("\x7f", "\\x7f"),  # DEL
    ("a\u2028b\u2029c", "a\\u2028b\\u2029c"),  # the line and paragraph separators
    ("a\tb\x00", "a\\tb\\x00"),
])
def test_the_filter_shows_every_control_character_as_a_visible_escape(raw, shown):
    assert effect_text.show(raw) == shown
    assert not has_control(effect_text.show(raw))


def test_the_filter_leaves_ordinary_text_unchanged():
    for text in ("claude-opus-5-5", "Größe naïve café Ελληνικά 日本語 😀", "a / b: c [d] (e) \\ f", ""):
        assert effect_text.show(text) == text
    assert effect_text.show(None) == "None" and effect_text.show(3) == "3"


def test_the_filter_can_keep_the_newlines_of_a_message_that_is_already_several_lines():
    assert effect_text.show("a\nb\rc\x1b", keep_newlines=True) == "a\nb\\rc\\x1b"
    assert not has_control(effect_text.show(FORGED, keep_newlines=True), newlines_ok=True)


def test_the_filter_applies_to_the_whole_forged_sample():
    shown = effect_text.show(FORGED)
    assert not has_control(shown) and "\n" not in shown and shown.startswith("x\\x1b[2J")
    assert "forged line" in shown and shown.endswith("end")


# ===================================================================== medium


@pytest.fixture
def repo(tmp_path) -> dict:
    return make_repo(tmp_path)


@pytest.fixture
def denv(tmp_path, monkeypatch) -> dict:
    return docker_env(tmp_path, monkeypatch)


def effect_run(repo: dict, *extra: str, record: str = RECORD, stub: Path | None = None,
               environ: dict | None = None) -> int:
    argv = ["effect", "run", "--change", record, "--bench-dir", str(repo["bench"])]
    if stub is not None:
        argv += ["--agent-stub", str(stub)]
    args = cli.build_parser().parse_args([*argv, *extra])
    environ = {"CLAUDE_CODE_OAUTH_TOKEN": SECRET, "PATH": os.environ["PATH"]} if environ is None else environ
    return er_run.command(args, environ=environ, clock=ticking_clock())


def run_tree(repo: dict, record: str = RECORD) -> str:
    directory = repo["bench"] / "effect" / "changes" / record
    return "".join(p.read_text(errors="replace") for p in directory.rglob("*") if p.is_file())


@pytest.fixture(scope="module")
def stub_run(tmp_path_factory) -> dict:
    """One whole stub run of the demo record, shared by the tests that only read what it left."""
    tmp = tmp_path_factory.mktemp("stub-run")
    with pytest.MonkeyPatch.context() as monkeypatch:
        repo = make_repo(tmp)
        denv = docker_env(tmp, monkeypatch)
        from io import StringIO
        from contextlib import redirect_stdout
        out = StringIO()
        with redirect_stdout(out):
            status = effect_run(repo, stub=stub_agent(tmp))
    return {"repo": repo, "denv": denv, "status": status, "out": out.getvalue()}


def test_a_stub_record_runs_every_scheduled_run_and_appends_valid_lines(stub_run):
    repo, denv, out = stub_run["repo"], stub_run["denv"], stub_run["out"]
    assert stub_run["status"] == 0
    assert out.splitlines()[0].startswith(f"effect run: {RECORD}: estimate USD ")  # the estimate comes first
    lines = result_lines(repo["root"])
    assert len(lines) == 4 and all(check_effect_result(line) == [] for line in lines)
    blob = git(repo["root"], "rev-parse", f"HEAD:bench/effect/changes/{RECORD}/record.yaml").strip()
    assert {line["record_hash"] for line in lines} == {blob}
    assert len({line["inputs_digest"] for line in lines}) == 1
    assert all(line["stub"] is True and line["status"] == "completed" and line["passed"] for line in lines)
    digests = {arm: {line["layer_digest"] for line in lines if line["arm"] == arm} for arm in ("before", "after")}
    assert len(digests["before"]) == len(digests["after"]) == 1 and digests["before"] != digests["after"]
    # The pairs of the schedule, each arm adjacent to its partner.
    for pair in (0, 1):
        assert sorted(line["arm"] for line in lines if line["pair"] == pair) == ["after", "before"]
    first = lines[0]
    assert first["usage"] == {MODEL: {"input": 1000, "output": 200, "cache_read": 5000, "cache_write": 300}}
    assert first["cost_usd"] == pytest.approx(0.0105)
    assert (first["turns"], first["tool_calls"]) == (1, 0)
    assert first["skills_loaded"] == {"nogging-ui": False}  # the changed skill, computed from the layers
    assert first["agent_cli_version"] == "2.1.326 (Claude Code)"
    assert first["wall_clock_seconds"] == 180  # the agent's own time on the injected clock
    run_dir = repo["bench"] / "effect" / "changes" / RECORD / first["diff_path"].rsplit("/", 1)[0]
    assert "+fixed" in (run_dir / "diff.patch").read_text()
    assert list((run_dir / "transcripts" / "claude").rglob("*.jsonl"))
    [saw] = [s for s in agent_saw(denv)][:1]
    assert "app.txt says broken" in saw["brief"] and "Work without a Nogging session" in saw["brief"]
    assert "--disallowedTools=WebSearch,WebFetch" in saw["argv"] and "-p" in saw["argv"]
    assert len(agent_execs(denv)) == 4
    assert not denv["tmux"].exists()  # no tmux, so no Nogging session either
    assert "4 of 4" not in out and "2 of 2 pairs complete" in out


def test_the_scripts_come_from_the_before_ref_in_the_container(stub_run):
    repo, denv = stub_run["repo"], stub_run["denv"]
    assert stub_run["status"] == 0
    repos = list(denv["root"].glob("*/work/repo"))
    assert len(repos) == 4
    for container_repo in repos:
        assert (container_repo / "scripts" / "tool.sh").read_text() == "echo tool v1\n"
        assert json.loads((container_repo / ".nogging" / "config.json").read_text()) == {"version": "1"}
    skills = {(r / ".claude/skills/nogging-ui/SKILL.md").read_text().count("Check every label") for r in repos}
    assert skills == {0, 1}  # before without, after with the changed line


def test_checks_cannot_read_the_transcript(stub_run):
    repo, denv = stub_run["repo"], stub_run["denv"]
    assert stub_run["status"] == 0
    for line in result_lines(repo["root"]):
        assert line["tests"]["pass_to_pass"]["tests/check.sh::blind"] is True
    calls = docker_calls(denv)
    agent = next(i for i, c in enumerate(calls) if c[0] == "exec" and "../bench/agent.sh" in c[-1])
    removal = next(i for i, c in enumerate(calls) if c[0] == "exec" and c[-1].startswith("rm -rf -- /home/bench/ "))
    hidden = next(i for i, c in enumerate(calls) if c[0] == "cp" and c[2].endswith(":/work/hidden.patch"))
    copied_out = [i for i, c in enumerate(calls[:hidden]) if c[0] == "cp" and ":/home/bench/.claude/projects" in c[1]]
    assert agent < copied_out[0] < removal < hidden
    assert "--user" not in calls[removal]  # as root: the agent cannot keep them


def test_hidden_checks_arrive_only_after_the_agent(stub_run):
    repo, denv = stub_run["repo"], stub_run["denv"]
    assert stub_run["status"] == 0
    calls = docker_calls(denv)
    agent = next(i for i, c in enumerate(calls) if c[0] == "exec" and "../bench/agent.sh" in c[-1])
    before = json.dumps(calls[:agent])
    for needle in (str(repo["task_dir"] / "hidden"), "hidden.patch", "tests.patch", "check.sh"):
        assert needle not in before
    [first_run] = [c for c in calls if c[0] == "run"][:1]
    assert not {"-v", "--volume", "--mount"} & set(first_run) and "--privileged" not in first_run
    restart = next(i for i, c in enumerate(calls) if c[0] == "restart")
    assert agent < restart
    assert all(saw["hidden_visible"] == [] for saw in agent_saw(denv))
    assert calls[agent][calls[agent].index("--user") + 1] == "bench"


def test_two_refs_with_equal_instruction_sets_are_refused(tmp_path, repo, denv, capsys):
    write_record(repo["root"], record_data(repo["v1"], repo["v1b"]), "equal")
    assert effect_run(repo, record="equal", stub=stub_agent(tmp_path)) == 2
    err = capsys.readouterr().err
    assert "both arms install the same instruction set (digest " in err
    assert docker_calls(denv) == [] and result_lines(repo["root"], "equal") == []


def test_an_a_a_record_with_different_layers_is_refused(tmp_path, repo, denv, capsys):
    (repo["root"] / "NONDETERMINISTIC").write_text("")
    git(repo["root"], "add", "NONDETERMINISTIC")
    git(repo["root"], "commit", "-qm", "an installer that is not deterministic")
    head = git(repo["root"], "rev-parse", "HEAD").strip()
    data = record_data(head, head, kind="a-a")
    data["before"]["ref"] = data["after"]["ref"] = "main"
    write_record(repo["root"], data, "aa")
    assert effect_run(repo, record="aa", stub=stub_agent(tmp_path)) == 2
    assert "an a-a record needs equal instruction layers" in capsys.readouterr().err
    assert docker_calls(denv) == []


def test_a_run_resumes_without_paying_twice(tmp_path, repo, denv, monkeypatch):
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=3), "resume")
    stub = stub_agent(tmp_path)
    real_run, real_grade = er_run.Runner.run, er_run.Runner._grade
    calls = {"run": 0, "grade": 0}

    def interrupted(self, slot):
        calls["run"] += 1
        if calls["run"] > 4:
            raise KeyboardInterrupt  # the operator stops the run after four runs
        return real_run(self, slot)

    def flaky_grade(self, *args):
        calls["grade"] += 1
        if calls["grade"] == 2:
            raise er_run.GradingError("the hidden checks timed out on a busy host")
        return real_grade(self, *args)

    monkeypatch.setattr(er_run.Runner, "run", interrupted)
    monkeypatch.setattr(er_run.Runner, "_grade", flaky_grade)
    with pytest.raises(KeyboardInterrupt):
        effect_run(repo, record="resume", stub=stub)
    lines = result_lines(repo["root"], "resume")
    assert len(lines) == 4 and [l["status"] for l in lines].count("infra_error") == 1
    failed = next(l for l in lines if l["status"] == "infra_error")
    assert failed["reason"].startswith(er_run.GRADING_FAILED)
    assert len(agent_execs(denv)) == 4

    monkeypatch.setattr(er_run.Runner, "run", real_run)
    monkeypatch.setattr(er_run.Runner, "_grade", real_grade)
    denv["log"].unlink()
    assert effect_run(repo, record="resume", stub=stub) == 0
    lines = result_lines(repo["root"], "resume")
    assert len(agent_execs(denv)) == 2  # only the two runs that never started
    regraded = lines[4]
    assert (regraded["task"], regraded["repetition"], regraded["arm"]) == (failed["task"], failed["repetition"], failed["arm"])
    assert regraded["status"] == "completed" and regraded["passed"] and regraded["run_id"] == failed["run_id"] + "-r2"
    assert regraded["cost_usd"] == pytest.approx(0.0105)  # counted from the saved transcripts
    slots = {(l["task"], l["repetition"], l["arm"]) for l in lines if l["status"] != "infra_error"}
    assert len(slots) == 6 and len(lines) == 7
    denv["log"].unlink()
    assert effect_run(repo, record="resume", stub=stub) == 0
    assert docker_calls(denv) == [] and len(result_lines(repo["root"], "resume")) == 7  # nothing left to do


def test_regrade_starts_no_agent(tmp_path, repo, denv, monkeypatch, capsys):
    stub = stub_agent(tmp_path)
    real_grade = er_run.Runner._grade
    monkeypatch.setattr(er_run.Runner, "_grade", lambda *a: (_ for _ in ()).throw(er_run.GradingError("checks broke")))
    assert effect_run(repo, stub=stub) == 1
    assert [l["status"] for l in result_lines(repo["root"])] == ["infra_error"] * 4
    monkeypatch.setattr(er_run.Runner, "_grade", real_grade)
    denv["log"].unlink()
    # No credential at all: grading needs none.
    assert effect_run(repo, "--regrade", stub=stub, environ={"PATH": os.environ["PATH"]}) == 0
    assert agent_execs(denv) == [] and not any("--env-file" in c for c in docker_calls(denv))
    lines = result_lines(repo["root"])
    assert [l["status"] for l in lines[4:]] == ["completed"] * 4 and all(l["passed"] for l in lines[4:])
    assert "regrade done; 2 of 2 pairs complete" in capsys.readouterr().out


def _fail_grading_once(monkeypatch) -> None:
    real_grade = er_run.Runner._grade
    calls = {"n": 0}

    def grade(self, *args):
        calls["n"] += 1
        if calls["n"] == 1:
            raise er_run.GradingError("the hidden checks timed out on a busy host")
        return real_grade(self, *args)

    monkeypatch.setattr(er_run.Runner, "_grade", grade)


@pytest.mark.parametrize("cause", ["the agent committed", "the agent made a branch", "the setup left work"])
def test_an_unfaithful_regrade_is_not_made(tmp_path, repo, denv, monkeypatch, capsys, cause):
    if cause == "the agent committed":
        monkeypatch.setenv("STUB_AGENT_MODE", "commit")
        expect = "the agent moved HEAD"
    elif cause == "the agent made a branch":
        monkeypatch.setenv("STUB_AGENT_MODE", "branch")
        expect = "the agent changed refs (refs/heads/side)"
    else:
        task_file = repo["task_dir"] / "task.yaml"
        task = yaml.safe_load(task_file.read_text())
        task["environment"]["setup"] = ["echo built > build.log"]
        task_file.write_text(yaml.safe_dump(task, sort_keys=False))
        git(repo["root"], "commit", "-qam", "a setup that leaves a file")
        expect = "the task's setup left the repository not clean (dirty)"
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=1), "unfaithful")
    stub = stub_agent(tmp_path)
    _fail_grading_once(monkeypatch)
    assert effect_run(repo, record="unfaithful", stub=stub) == 1
    failed = next(l for l in result_lines(repo["root"], "unfaithful") if l["status"] == "infra_error")
    capsys.readouterr()
    denv["log"].unlink()
    assert effect_run(repo, record="unfaithful", stub=stub) == 0
    out = capsys.readouterr().out
    assert f"{failed['run_id']} cannot be graded again from its saved files: {expect}" in out
    assert "runs again with --retry-infra" in out
    assert docker_calls(denv) == [] and len(result_lines(repo["root"], "unfaithful")) == 2  # no regrade line
    assert effect_run(repo, "--regrade", record="unfaithful", stub=stub) == 0
    assert docker_calls(denv) == []  # --regrade does not make it either
    assert effect_run(repo, "--retry-infra", record="unfaithful", stub=stub) == 0
    lines = result_lines(repo["root"], "unfaithful")
    assert len(agent_execs(denv)) == 1  # the run is made again, with its agent
    again = lines[-1]
    assert (again["arm"], again["status"], again["passed"]) == (failed["arm"], "completed", True)
    assert not any(l["status"] != "infra_error" and not l["passed"] for l in lines)  # no failure from a regrade


def test_a_regrade_that_fails_again_waits_for_retry_infra(tmp_path, repo, denv, monkeypatch, capsys):
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=1), "twice")
    stub = stub_agent(tmp_path)
    real_grade = er_run.Runner._grade
    _fail_grading_once(monkeypatch)
    assert effect_run(repo, record="twice", stub=stub) == 1
    monkeypatch.setattr(er_run.Runner, "_grade",
                        lambda *a: (_ for _ in ()).throw(er_run.GradingError("still broken")))
    assert effect_run(repo, "--regrade", record="twice", stub=stub) == 1  # the regrade fails as well
    capsys.readouterr()
    denv["log"].unlink()
    assert effect_run(repo, "--regrade", record="twice", stub=stub) == 0
    assert docker_calls(denv) == []  # not regraded a second time
    assert "grading it again from the saved files failed as well" in capsys.readouterr().out
    monkeypatch.setattr(er_run.Runner, "_grade", real_grade)
    assert effect_run(repo, "--retry-infra", record="twice", stub=stub) == 0
    lines = result_lines(repo["root"], "twice")
    assert len(agent_execs(denv)) == 1 and lines[-1]["status"] == "completed" and lines[-1]["run_id"].endswith("-r3")


def _per_run(repo: dict) -> float:
    """What one run of the demo task is estimated to cost (the stub agent spends exactly that)."""
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=1), "probe")
    files = er.locate(repo["bench"], "probe")
    record = er.load_record(files, repo["bench"])
    est = effect_plan.estimate(record, er.load_tasks(repo["bench"], [TASK]), load_prices(repo["bench"] / "prices.yaml"), [])
    return est.per_task[TASK].usd


def test_an_interrupted_run_leaves_its_directory_to_itself(tmp_path, repo, denv, monkeypatch, capsys):
    per_run = _per_run(repo)
    # Room for two runs and a half: the run cut off below counts as one of them.
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=1,
                                           budget={"ceiling_usd": round(2.5 * per_run, 6)}), "cut")
    stub = stub_agent(tmp_path)
    real_restart = er_run.Docker.restart

    def interrupted(self, *args):
        raise KeyboardInterrupt  # Ctrl-C (or a host crash) right after the agent: no diff, no line

    monkeypatch.setattr(er_run.Docker, "restart", interrupted)
    with pytest.raises(KeyboardInterrupt):
        effect_run(repo, record="cut", stub=stub)
    monkeypatch.setattr(er_run.Docker, "restart", real_restart)
    assert result_lines(repo["root"], "cut") == []
    runs = repo["bench"] / "effect" / "changes" / "cut" / er_run.RUNS
    assert er_run.spent([], runs, {TASK: per_run}) == pytest.approx(per_run)  # the paid agent is counted
    capsys.readouterr()
    assert effect_run(repo, record="cut", stub=stub) == 3  # one more run fits, the second does not
    assert "ceiling reached after 0 of 1 pairs" in capsys.readouterr().out
    lines = result_lines(repo["root"], "cut")
    assert len(lines) == 1 and lines[0]["run_id"].endswith("-r2")
    # Its usage is its own session's only, not the interrupted attempt's as well.
    assert lines[0]["usage"][MODEL]["output"] == 200 and lines[0]["turns"] == 1


def test_a_second_run_of_the_same_record_is_refused(tmp_path, repo, denv, capsys):
    runs = repo["bench"] / "effect" / "changes" / RECORD / er_run.RUNS
    runs.mkdir(parents=True, exist_ok=True)
    with open(runs / er_run.LOCK_FILE, "w") as held:
        fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)  # the other effect run
        assert effect_run(repo, stub=stub_agent(tmp_path)) == 2
    assert f"another effect run of record {RECORD} is running" in capsys.readouterr().err
    assert docker_calls(denv) == [] and result_lines(repo["root"]) == []
    assert effect_run(repo, stub=stub_agent(tmp_path)) == 0  # released: it runs


def _checks_end(monkeypatch, returncode, stderr: str, stdout: str = "") -> None:
    """The hidden-check exec ends with ``returncode`` (None: it timed out) without running."""
    real_exec = er_run.Docker.exec

    def exec_(self, name, script, **kwargs):
        if script.startswith("TRANSCRIPTS="):  # the task's test command
            self.log.write("$ docker exec ... (the hidden checks)")
            return Done(returncode, stdout, stderr)
        return real_exec(self, name, script, **kwargs)

    monkeypatch.setattr(er_run.Docker, "exec", exec_)


def test_a_docker_failure_in_the_hidden_checks_is_not_a_failed_run(tmp_path, repo, denv, monkeypatch):
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=1), "gone")
    _checks_end(monkeypatch, 125, "Error response from daemon: container 1234 is not running")
    assert effect_run(repo, record="gone", stub=stub_agent(tmp_path)) == 1
    lines = result_lines(repo["root"], "gone")
    assert {l["status"] for l in lines} == {"infra_error"}
    assert all(l["reason"].startswith(er_run.GRADING_FAILED + "the hidden checks did not run: docker exec exited 125")
               for l in lines)


ALL_PASSED = "PASSED tests/check.sh::fixed\nPASSED tests/check.sh::keeps\nPASSED tests/check.sh::blind\n"


def _inspections(denv: dict) -> list[list[str]]:
    return [c for c in docker_calls(denv) if c[:2] == ["container", "inspect"]]


def test_exit_125_of_the_hidden_checks_is_an_infra_error_while_the_container_runs(tmp_path, repo, denv, monkeypatch):
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=1), "daemon")
    _checks_end(monkeypatch, 125, "Error response from daemon: OCI runtime exec failed", ALL_PASSED)
    assert effect_run(repo, record="daemon", stub=stub_agent(tmp_path)) == 1
    lines = result_lines(repo["root"], "daemon")
    assert {(l["status"], l["passed"]) for l in lines} == {("infra_error", False)}
    assert all("docker exec exited 125" in l["reason"] for l in lines)
    assert _inspections(denv) == []  # 125 never depends on the container's state


@pytest.mark.parametrize("code", [126, 137])
def test_a_check_killed_inside_a_running_container_fails_the_run(tmp_path, repo, denv, monkeypatch, code):
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=1), f"killed-{code}")
    # Even a check step that printed PASSED for every check before it was killed does not pass.
    _checks_end(monkeypatch, code, "Killed", ALL_PASSED)
    assert effect_run(repo, record=f"killed-{code}", stub=stub_agent(tmp_path)) == 0
    lines = result_lines(repo["root"], f"killed-{code}")
    assert len(lines) == 2 and all(check_effect_result(l) == [] for l in lines)
    for line in lines:
        assert (line["status"], line["passed"]) == ("completed", False)
        assert f"exited {code}" in line["reason"] and "still running" in line["reason"]
        assert not any(v for group in line["tests"].values() for v in group.values())
        assert isinstance(line["cost_usd"], float)  # a graded run: its agent is priced
    inspections = _inspections(denv)
    assert len(inspections) == 2 and all("--env-file" not in c and SECRET not in json.dumps(c) for c in inspections)


@pytest.mark.parametrize("gone", ["stopped", "removed"])
@pytest.mark.parametrize("code", [126, 137])
def test_a_check_killed_with_its_container_is_an_infra_error(tmp_path, repo, denv, monkeypatch, code, gone):
    name = f"gone-{code}-{gone}"
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=1), name)
    _checks_end(monkeypatch, code, "Killed", ALL_PASSED)
    monkeypatch.setenv("STUB_DOCKER_GONE", gone)
    assert effect_run(repo, record=name, stub=stub_agent(tmp_path)) == 1
    lines = result_lines(repo["root"], name)
    assert {(l["status"], l["passed"]) for l in lines} == {("infra_error", False)}
    for line in lines:
        assert line["reason"].startswith(er_run.GRADING_FAILED + f"the hidden checks did not run: docker exec exited {code}")
        assert "no longer running" in line["reason"]
    assert len(_inspections(denv)) == 2


def _checks_by_name(line: dict) -> dict[str, bool]:
    return {**line["tests"]["fail_to_pass"], **line["tests"]["pass_to_pass"]}


def test_output_that_is_not_utf8_is_graded(tmp_path, repo, denv, monkeypatch):
    monkeypatch.setenv("STUB_DOCKER_NOISE", "1")  # invalid bytes around the PASSED and FAILED lines
    monkeypatch.setenv("STUB_AGENT_MODE", "nothing")  # so ::fixed FAILS while the other two pass
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=1), "noisy")
    assert effect_run(repo, record="noisy", stub=stub_agent(tmp_path)) == 0
    lines = result_lines(repo["root"], "noisy")
    assert len(lines) == 2
    for line in lines:
        assert (line["status"], line["passed"]) == ("completed", False)
        assert _checks_by_name(line) == {"tests/check.sh::fixed": False, "tests/check.sh::keeps": True,
                                         "tests/check.sh::blind": True}
        log = (repo["bench"] / "effect" / "changes" / "noisy" / er_run.RUNS / line["run_id"] / "tests.log").read_text()
        assert "\ufffd" in log and "FAILED tests/check.sh::fixed" in log


def test_output_that_is_not_utf8_is_graded_in_a_regrade(tmp_path, repo, denv, monkeypatch):
    monkeypatch.setenv("STUB_DOCKER_NOISE", "1")
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=1), "noisy-regrade")
    stub = stub_agent(tmp_path)
    _fail_grading_once(monkeypatch)
    assert effect_run(repo, record="noisy-regrade", stub=stub) == 1
    failed = next(l for l in result_lines(repo["root"], "noisy-regrade") if l["status"] == "infra_error")
    assert effect_run(repo, "--regrade", record="noisy-regrade", stub=stub) == 0
    lines = result_lines(repo["root"], "noisy-regrade")
    regraded = lines[-1]
    assert regraded["run_id"] == failed["run_id"] + "-r2" and len(lines) == 3
    assert (regraded["status"], regraded["passed"]) == ("completed", True)
    assert set(_checks_by_name(regraded).values()) == {True}
    assert {(l["status"], l["passed"]) for l in lines if l["run_id"] != failed["run_id"]} == {("completed", True)}


def test_a_regrade_that_breaks_unexpectedly_leaves_an_infra_error_line(tmp_path, repo, denv, monkeypatch):
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=1), "broken-regrade")
    stub = stub_agent(tmp_path)
    _fail_grading_once(monkeypatch)
    assert effect_run(repo, record="broken-regrade", stub=stub) == 1
    failed = next(l for l in result_lines(repo["root"], "broken-regrade") if l["status"] == "infra_error")

    def broken(*args, **kwargs):
        raise RuntimeError("a bug in the regrade")

    monkeypatch.setattr(er_run.Runner, "_prepare_container", staticmethod(broken))
    assert effect_run(repo, "--regrade", record="broken-regrade", stub=stub) == 1
    line = result_lines(repo["root"], "broken-regrade")[-1]
    assert line["run_id"] == failed["run_id"] + "-r2" and line["status"] == "infra_error"
    assert line["reason"] == er_run.GRADING_FAILED + "unexpected RuntimeError: a bug in the regrade"
    saved = json.loads((repo["bench"] / "effect" / "changes" / "broken-regrade" / er_run.RUNS / line["run_id"]
                        / er_run.AGENT_FILE).read_text())
    assert saved["regrade_blocked"] == "grading it again from the saved files failed as well"


def test_the_effect_docker_reads_undecodable_bytes_and_keeps_the_refusals(tmp_path):
    from nogg_bench.credentials import Redactor
    from nogg_bench.docker import DockerError, RunLog

    binary = tmp_path / "fake-docker"
    binary.write_text("#!/bin/sh\nprintf 'PASSED a\\n\\377\\376caf\\351\\n'\nprintf 'err \\351\\n' >&2\nexit 3\n")
    binary.chmod(0o755)
    log = RunLog(tmp_path / "run.log", Redactor([SECRET]))
    docker = er_run.EffectDocker(log, str(binary))
    done = docker.call(["exec", "c", "sh", "-c", "true"])
    assert done.returncode == 3 and done.stdout == "PASSED a\n\ufffd\ufffdcaf\ufffd\n" and done.stderr == "err \ufffd\n"
    assert "err \ufffd" in (tmp_path / "run.log").read_text()  # the log line went through the redactor
    with pytest.raises(DockerError, match="credential value"):
        docker.call(["exec", "--env", f"T={SECRET}", "c", "true"])
    with pytest.raises(DockerError, match="privileged"):
        docker.call(["run", "--privileged", "img"])
    with pytest.raises(DockerError, match="privileged"):
        docker.call(["run", "--cap-add=SYS_ADMIN", "img"])
    assert SECRET not in (tmp_path / "run.log").read_text()
    slow = tmp_path / "slow-docker"
    slow.write_text("#!/bin/sh\nprintf '\\377 partial\\n'\nexec sleep 5\n")
    slow.chmod(0o755)
    timed = er_run.EffectDocker(log, str(slow)).call(["exec", "c", "true"], timeout=1)
    assert timed.returncode is None and "partial" in timed.stdout


def test_a_timeout_of_the_hidden_checks_fails_the_work_and_says_so(tmp_path, repo, denv, monkeypatch):
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=1), "slow")
    _checks_end(monkeypatch, None, "")
    assert effect_run(repo, record="slow", stub=stub_agent(tmp_path)) == 0
    lines = result_lines(repo["root"], "slow")
    assert {(l["status"], l["passed"]) for l in lines} == {("completed", False)}
    assert all("the hidden checks timed out after" in l["reason"] for l in lines)


def test_a_timeout_after_every_check_printed_passed_still_fails_the_run(tmp_path, repo, denv, monkeypatch):
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=1), "hung")
    # The checks print PASSED for every id, then hang until the limit: the step did not complete.
    _checks_end(monkeypatch, None, "", ALL_PASSED)
    assert effect_run(repo, record="hung", stub=stub_agent(tmp_path)) == 0
    lines = result_lines(repo["root"], "hung")
    assert len(lines) == 2 and all(check_effect_result(l) == [] for l in lines)
    for line in lines:
        assert (line["status"], line["passed"]) == ("completed", False)
        assert "the hidden checks timed out after 60 s" in line["reason"]
        assert not any(v for group in line["tests"].values() for v in group.values())


def test_a_patch_names_a_file_that_is_not_utf8():
    patch = ('diff --git "a/caf\\351.txt" "b/caf\\351.txt"\nnew file mode 100644\n--- /dev/null\n'
             '+++ "b/caf\\351.txt"\n@@ -0,0 +1 @@\n+x\n')
    assert workspace.parse_patch(patch).diff_stats() == {"files_changed": 1, "insertions": 1, "deletions": 0}


def test_a_file_name_that_is_not_utf8_does_not_end_a_paid_run(tmp_path, repo, denv, monkeypatch):
    monkeypatch.setenv("STUB_AGENT_MODE", "latin1")
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=1), "latin1")
    assert effect_run(repo, record="latin1", stub=stub_agent(tmp_path)) == 0
    lines = result_lines(repo["root"], "latin1")
    assert {l["status"] for l in lines} == {"completed"}
    diff = (repo["bench"] / "effect" / "changes" / "latin1" / lines[0]["diff_path"]).read_bytes()
    assert b"caf\xe9\n" in diff  # kept byte for byte


def test_a_missing_credential_variable_is_refused_before_any_line(tmp_path, repo, denv, capsys):
    assert effect_run(repo, stub=stub_agent(tmp_path), environ={"PATH": os.environ["PATH"]}) == 2
    assert "credential variable CLAUDE_CODE_OAUTH_TOKEN is not set" in capsys.readouterr().err
    assert docker_calls(denv) == [] and result_lines(repo["root"]) == []


def test_a_model_that_used_no_tokens_is_not_priced(tmp_path, repo, denv, monkeypatch):
    monkeypatch.setenv("STUB_AGENT_MODE", "synthetic")  # Claude Code's "<synthetic>" error message, no tokens
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=1), "synthetic")
    assert effect_run(repo, record="synthetic", stub=stub_agent(tmp_path)) == 0
    assert {model for line in result_lines(repo["root"], "synthetic") for model in line["usage"]} == {MODEL}


def test_the_ceiling_stops_a_run(tmp_path, repo, denv, monkeypatch, capsys):
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], budget={"ceiling_usd": 1}), "capped")
    monkeypatch.setenv("STUB_AGENT_MODE", "expensive")  # 2 million output tokens: USD 40 in one run
    assert effect_run(repo, record="capped", stub=stub_agent(tmp_path)) == 3
    out = capsys.readouterr().out
    assert "ceiling reached after 0 of 2 pairs" in out
    assert len(result_lines(repo["root"], "capped")) == 1 and len(agent_execs(denv)) == 1


def test_an_estimate_above_the_ceiling_is_refused(tmp_path, repo, denv, capsys):
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], budget={"ceiling_usd": 0.01}), "too-dear")
    assert effect_run(repo, record="too-dear", stub=stub_agent(tmp_path)) == 2
    captured = capsys.readouterr()
    assert "estimate USD 0.04 of ceiling USD 0.01" in captured.out
    assert "is above the ceiling USD 0.01" in captured.err and docker_calls(denv) == []


def test_a_model_without_a_price_is_refused(tmp_path, repo, denv, capsys):
    data = record_data(repo["v1"], repo["v2"])
    data["agent"]["model"] = "claude-unpriced-1"
    write_record(repo["root"], data, "unpriced")
    assert effect_run(repo, record="unpriced", stub=stub_agent(tmp_path)) == 2
    assert "model claude-unpriced-1 has no price" in capsys.readouterr().err and docker_calls(denv) == []


def test_a_forged_model_name_does_not_reach_the_terminal(tmp_path, repo, denv, monkeypatch, capsys):
    monkeypatch.setenv("STUB_AGENT_MODEL", FORGED)  # the agent's own transcript names a model that has no price
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=1), "forged-model")
    assert effect_run(repo, record="forged-model", stub=stub_agent(tmp_path)) == 1
    captured = capsys.readouterr()
    for text in (captured.out, captured.err):
        assert not has_control(text, newlines_ok=True), text.encode()
    printed = [l for l in captured.out.splitlines() if l.startswith("effect run: demo-record") or "forged-model-p" in l]
    assert printed and all(effect_text.show(FORGED) in l for l in printed)
    assert not any(l.startswith("forged line") for l in (captured.out + captured.err).splitlines())
    lines = result_lines(repo["root"], "forged-model")
    assert len(lines) == 2 and {l["status"] for l in lines} == {"infra_error"}
    for line in lines:  # the stored value is the name exactly as it came
        assert FORGED in line["reason"]
    raw = (repo["bench"] / "effect" / "changes" / "forged-model" / "results.jsonl").read_text()
    assert not has_control(raw, newlines_ok=True) and json.dumps(FORGED)[1:-1] in raw


def test_a_forged_error_line_does_not_reach_the_terminal(tmp_path, repo, denv, monkeypatch, capsys):
    write_record(repo["root"], record_data(repo["v1"], repo["v2"], repetitions=1), "forged-error")
    last = "ok\n" + FORGED.replace("\r\n", "").replace("\x85", "").replace("\u2028", "")  # one last line of error output
    _checks_end(monkeypatch, 125, "Error response from daemon\n" + last)
    assert effect_run(repo, record="forged-error", stub=stub_agent(tmp_path)) == 1
    captured = capsys.readouterr()
    for text in (captured.out, captured.err):
        assert not has_control(text, newlines_ok=True), text.encode()
    shown = effect_text.show(last.split("\n")[-1])
    assert any(shown in l and l.startswith("effect run: forged-error-") for l in captured.out.splitlines())
    lines = result_lines(repo["root"], "forged-error")
    assert {l["status"] for l in lines} == {"infra_error"} and all(last.split("\n")[-1] in l["reason"] for l in lines)


def test_a_refusal_shows_text_from_the_record_safely(tmp_path, repo, denv, capsys):
    data = record_data(repo["v1"], repo["v2"])
    data["agent"]["model"] = FORGED  # no price, so `run` refuses before any container
    write_record(repo["root"], data, "forged-refusal")
    assert effect_run(repo, record="forged-refusal", stub=stub_agent(tmp_path)) == 2
    err = capsys.readouterr().err
    assert not has_control(err, newlines_ok=True) and effect_text.show(FORGED) in err and docker_calls(denv) == []


def test_an_uncommitted_record_is_refused(tmp_path, repo, denv, capsys):
    record = repo["bench"] / "effect" / "changes" / RECORD / "record.yaml"
    record.write_text(record.read_text().replace("repetitions: 2", "repetitions: 3"))
    assert effect_run(repo, stub=stub_agent(tmp_path)) == 2
    err = capsys.readouterr().err
    assert f"record {RECORD} is not committed as it is" in err and "record.yaml has uncommitted changes" in err
    git(repo["root"], "checkout", "-q", "--", ".")
    (repo["task_dir"] / "notes.txt").write_text("not committed\n")
    assert effect_run(repo, stub=stub_agent(tmp_path)) == 2
    assert f"task {TASK} has files that are not committed as they are" in capsys.readouterr().err
    assert docker_calls(denv) == []


def test_a_record_edited_after_its_first_run_is_refused(tmp_path, repo, denv, capsys):
    stub = stub_agent(tmp_path)
    assert effect_run(repo, stub=stub) == 0
    before = len(result_lines(repo["root"]))
    record = repo["bench"] / "effect" / "changes" / RECORD / "record.yaml"
    record.write_text(record.read_text().replace("repetitions: 2", "repetitions: 3"))
    git(repo["root"], "commit", "-qam", "more repetitions after looking")
    denv["log"].unlink()
    assert effect_run(repo, stub=stub) == 2
    assert "cannot change after its first run" in capsys.readouterr().err
    assert docker_calls(denv) == [] and len(result_lines(repo["root"])) == before


def test_the_prompt_and_tasks_cannot_change_after_the_first_run(tmp_path, repo, denv, capsys):
    stub = stub_agent(tmp_path)
    assert effect_run(repo, stub=stub) == 0
    prompt = repo["bench"] / "effect" / "changes" / RECORD / "prompt.md"
    prompt.write_text(prompt.read_text() + "Be quick.\n")
    git(repo["root"], "commit", "-qam", "a different prompt")
    assert effect_run(repo, stub=stub) == 2
    assert "the prompt, patches and task files now give" in capsys.readouterr().err
    git(repo["root"], "revert", "--no-edit", "HEAD")
    issue = repo["task_dir"] / "issue.md"
    issue.write_text(issue.read_text() + "Also check keep.txt.\n")
    git(repo["root"], "commit", "-qam", "a different issue")
    assert effect_run(repo, stub=stub) == 2
    assert "inputs digest" in capsys.readouterr().err


def test_a_changed_layer_digest_is_refused(tmp_path, repo, denv, capsys):
    stub = stub_agent(tmp_path)
    assert effect_run(repo, stub=stub) == 0
    path = repo["bench"] / "effect" / "changes" / RECORD / "results.jsonl"
    rows = [json.loads(x) for x in path.read_text().splitlines()]
    for row in rows:
        if row["arm"] == "after":
            row["layer_digest"] = "f" * 64  # as if the after layer had been built from other files
    path.write_text("".join(json.dumps(r) + "\n" for r in rows))
    denv["log"].unlink()
    assert effect_run(repo, stub=stub) == 2
    err = capsys.readouterr().err
    assert f"the after layer of task {TASK} now has digest" in err and "f" * 64 in err
    assert docker_calls(denv) == []


def test_a_credential_directory_is_refused(tmp_path, repo, denv, capsys):
    login = tmp_path / "login"
    login.mkdir()
    (login / ".credentials.json").write_text('{"claudeAiOauth": {"accessToken": "tok-never-read-0123"}}')
    login.chmod(0)  # reading anything here would fail loudly
    try:
        data = record_data(repo["v1"], repo["v2"])
        data["agent"]["credentials"] = {"dir": str(login)}
        write_record(repo["root"], data, "login-dir")
        assert effect_run(repo, record="login-dir", stub=stub_agent(tmp_path)) == 2
    finally:
        login.chmod(0o700)
    assert "a credential directory is refused" in capsys.readouterr().err
    assert docker_calls(denv) == []


def test_the_token_never_leaves_the_environment_file(tmp_path, repo, denv, monkeypatch, capsys):
    monkeypatch.setenv("STUB_AGENT_MODE", "echo-env")  # into its transcript, its output and a file in the repo
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", SECRET)  # as in the shell that starts a real run
    assert effect_run(repo, stub=stub_agent(tmp_path)) == 0
    captured = capsys.readouterr()
    assert SECRET not in captured.out + captured.err
    assert SECRET not in denv["log"].read_text()  # no docker argument
    assert SECRET not in run_tree(repo)  # result lines, logs, diffs, agent output and transcripts
    assert "[REDACTED]" in run_tree(repo)  # the stub did echo it, and it was redacted
    assert all(saw["key_present"] for saw in agent_saw(denv))
    entries = [json.loads(x) for x in denv["log"].read_text().splitlines()]
    with_env = [e for e in entries if "--env-file" in e["argv"]]
    assert len(with_env) == 4 and all("../bench/agent.sh" in e["argv"][-1] for e in with_env)
    assert {e["env_file_mode"] for e in with_env} == {"0o600"}
    # Setup, install, state reads and the hidden checks run without the credential variable.
    execs = [e for e in entries if e["argv"][0] == "exec" and "env_names" in e]
    others = [e for e in execs if e not in with_env]
    assert any("tests/check.sh" in e["argv"][-1] for e in others) and any("symbolic-ref" in e["argv"][-1] for e in others)
    assert all("CLAUDE_CODE_OAUTH_TOKEN" not in e["env_names"] for e in others)
    assert all("CLAUDE_CODE_OAUTH_TOKEN" in e["env_names"] for e in with_env)
    env_file = Path(with_env[0]["argv"][with_env[0]["argv"].index("--env-file") + 1])
    assert not env_file.exists() and not env_file.parent.exists()
    assert all(SECRET not in json.dumps(line) for line in result_lines(repo["root"]))


def test_infra_errors_are_run_again_only_on_request(tmp_path, repo, denv, monkeypatch):
    stub = stub_agent(tmp_path)
    monkeypatch.setenv("STUB_DOCKER_FAIL", "run")
    assert effect_run(repo, stub=stub) == 1
    assert [l["status"] for l in result_lines(repo["root"])] == ["infra_error"] * 4
    monkeypatch.delenv("STUB_DOCKER_FAIL")
    denv["log"].unlink()
    assert effect_run(repo, stub=stub) == 0
    assert agent_execs(denv) == []  # an infra_error line is recorded
    assert effect_run(repo, "--retry-infra", stub=stub) == 0
    lines = result_lines(repo["root"])
    assert len(agent_execs(denv)) == 4 and [l["status"] for l in lines[4:]] == ["completed"] * 4
    assert all(l["run_id"].endswith("-r2") for l in lines[4:])


ISOLATED = """
import sys
from nogg_bench import cli
status = cli.main(sys.argv[1:])
bad = [p for p in sys.path if p.rstrip('/').endswith(('/scripts', '/scripts/lib'))]
loaded = sorted(n for n, m in sys.modules.items()
                if getattr(m, '__file__', None) and '/scripts/' in m.__file__ and 'site-packages' not in m.__file__)
print('ISOLATION', status, bad, loaded)
"""


def test_the_effect_path_loads_no_nogging_module(tmp_path, repo, denv):
    env = {**os.environ, "CLAUDE_CODE_OAUTH_TOKEN": SECRET}
    done = subprocess.run(
        [sys.executable, "-I", "-c", ISOLATED, "effect", "run", "--change", RECORD, "--bench-dir", str(repo["bench"]),
         "--agent-stub", str(stub_agent(tmp_path))],
        capture_output=True, text=True, cwd=tmp_path, env=env, timeout=600,
    )
    assert done.returncode == 0, done.stderr
    assert done.stdout.splitlines()[-1] == "ISOLATION 0 [] []"
    assert len(result_lines(repo["root"])) == 4 and not denv["tmux"].exists()


# ===================================================================== large


@pytest.mark.skipif(os.environ.get("NOGG_BENCH_DOCKER") != "1", reason="needs NOGG_BENCH_DOCKER=1 and a real Docker")
def test_one_stub_pair_on_the_example_task_in_a_real_container(tmp_path):
    """The example record on the example effect task, one pair, real containers, a stub agent."""
    from effect_fixtures import STUB_AGENT

    clone = tmp_path / "nogging"
    subprocess.run(["git", "clone", "--quiet", "--shared", str(BENCH.parent), str(clone)], check=True)
    subprocess.run(["git", "-C", str(clone), "fetch", "--quiet", "--tags", str(BENCH.parent)], check=True)
    record = clone / "bench" / "effect" / "changes" / "example-stub" / "record.yaml"
    data = yaml.safe_load(record.read_text())
    data["repetitions"] = 1
    record.write_text(yaml.safe_dump(data, sort_keys=False))
    for key, value in (("user.email", "t@example.invalid"), ("user.name", "t"), ("commit.gpgsign", "false")):
        git(clone, "config", key, value)
    git(clone, "commit", "-qam", "one pair")
    stub = tmp_path / "stub-claude"
    stub.write_text(STUB_AGENT)
    stub.chmod(0o755)
    args = cli.build_parser().parse_args(["effect", "run", "--change", "example-stub", "--bench-dir",
                                          str(clone / "bench"), "--agent-stub", str(stub)])
    status = er_run.command(args, environ={**os.environ, "CLAUDE_CODE_OAUTH_TOKEN": SECRET})
    lines = result_lines(clone, "example-stub")
    assert status == 0, lines
    assert len(lines) == 2 and all(check_effect_result(line) == [] for line in lines)
    assert all(line["stub"] and line["status"] == "completed" for line in lines)
    assert SECRET not in run_tree({"bench": clone / "bench"}, "example-stub")

