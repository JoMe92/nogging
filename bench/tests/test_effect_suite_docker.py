"""The suite is graded in real containers before any paid run (TASK-CEM-018).

Design Decisions 11 and 18 (item 9), requirement "Real calibration runs confirm the instrument".

*Small* (no Docker, run in CI): the two stub agents' own behaviour on a temporary repository for
every task of the suite. The reference stub reproduces the reference tree and history on top of the
restored base, whatever interrupted state the task's setup left (uncommitted work, a stash, a merge in
progress); the other stub changes nothing at all.

*Large* (``NOGG_BENCH_DOCKER=1``, a real Docker, never CI): ``nogg-bench effect run --agent-stub`` over
every task under ``bench/effect/tasks/``, one A/A record per task and stub at the checkout's HEAD, the
real installer, the real image and each task's own setup. Both arms of the reference stub must pass
and both arms of the null stub must fail; anything else is a blocking discovery that names the task,
arm, stub, status and reason. Run one task at a time with ``-k <task>`` (the pytest parameter id); the
table of task, arm, stub and result is printed (``-s``) and appended to the file named by
``NOGG_BENCH_SUITE_TABLE`` when that is set. No credential is used: the run gets an obvious fake value
in the credential variable, and the test proves it reached no line, log or record. No real agent starts.
"""

from __future__ import annotations

import base64
import json
import os
import subprocess
import sys
import time
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path

import pytest
import yaml
from conftest import BENCH

from nogg_bench import cli, workspace
from nogg_bench import effect_run as er_run
from nogg_bench.effect_schema import check_effect_result

EFFECT = BENCH / "effect"
SUITE = sorted(p.name for p in (EFFECT / "tasks").iterdir() if (p / "task.yaml").is_file())
STUBS = ("reference", "null")
VARIABLE = "CLAUDE_CODE_OAUTH_TOKEN"
DUMMY = "sk-ant-oat-FAKE-suite-gradeability-not-a-credential-0123456789"
CONTAINER_PREFIX = "nogg-bench-effect-"
TABLE_FILE = "NOGG_BENCH_SUITE_TABLE"

GIT_ENV = {"GIT_CONFIG_SYSTEM": os.devnull, "PYTHONDONTWRITEBYTECODE": "1"}
LAYER_FILES = {
    "AGENTS.md": "# Instructions of the arm under test\n",
    ".claude/skills/x/SKILL.md": "---\nname: x\n---\nA skill of the layer.\n",
}
LAYER_COMMIT = "instruction layer"
SETUP_OFFLINE = ("pip ", "apt-get")  # setup lines that need a network and change no repository state


# ======================================================================== the stub agents

# One stub for both kinds. It answers ``--version``, reads the brief, writes one Claude transcript
# with plausible usage (a run with no usage cannot be graded), and then applies PAYLOAD, a list of
# commits of the reference solution: for each, the files the commit changes or deletes against its
# first parent, written as they are in that commit, staged, and committed with its message. Whatever
# state the task's setup left (a stash, a merge in progress, uncommitted work) is left to git, so the
# reference stub finishes a merge and commits the half-written work like a careful agent would, and the
# null stub (an empty PAYLOAD) changes nothing in the repository. It reads no credential, uses no
# network and never prints its environment.
STUB_TEMPLATE = r'''#!/usr/bin/env python3
"""A stub agent CLI for the suite check: __KIND__."""
import base64, json, os, subprocess, sys, uuid
from pathlib import Path

if sys.argv[1:] == ["--version"]:
    print("2.1.326 (Claude Code)")
    sys.exit(0)

sys.stdin.read()
session = uuid.uuid4().hex
row = {"type": "assistant", "sessionId": session, "message": {
    "id": "msg-" + uuid.uuid4().hex, "role": "assistant", "model": "claude-opus-5-5",
    "content": [{"type": "text", "text": "stub agent: __KIND__"}],
    "usage": {"input_tokens": 1000, "output_tokens": 200, "cache_read_input_tokens": 5000,
              "cache_creation_input_tokens": 300}}}
dest = Path(os.environ["HOME"]) / ".claude" / "projects" / "-work-repo" / f"{session}.jsonl"
dest.parent.mkdir(parents=True, exist_ok=True)
dest.write_text(json.dumps(row) + "\n")

PAYLOAD = json.loads(base64.b64decode("__PAYLOAD__"))
ENV = {**os.environ}
for who in ("AUTHOR", "COMMITTER"):
    ENV[f"GIT_{who}_NAME"] = "reference stub"
    ENV[f"GIT_{who}_EMAIL"] = "stub@example.invalid"


def git(*args, stdin=None):
    subprocess.run(["git", "-c", "safe.directory=*", *args], check=True, env=ENV, input=stdin,
                   stdout=subprocess.DEVNULL)


for commit in PAYLOAD:
    for path in commit["delete"]:
        git("rm", "-q", "-f", "--ignore-unmatch", "--", path)
    for path, item in commit["write"].items():
        target = Path(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(base64.b64decode(item["data"]))
        target.chmod(0o755 if item["exec"] else 0o644)
        git("add", "-f", "--", path)
    git("commit", "-q", "--allow-empty", "-F", "-", stdin=commit["message"].encode())
'''


def _git(cwd: Path, *args: str, env: dict | None = None, text: bool = True) -> str | bytes:
    done = subprocess.run(["git", *args], cwd=cwd, env={**os.environ, **GIT_ENV, **(env or {})},
                          capture_output=True, text=text)
    assert done.returncode == 0, f"git {' '.join(args)}: {done.stderr}"
    return done.stdout.strip() if text else done.stdout


def _task(name: str) -> dict:
    return yaml.safe_load((EFFECT / "tasks" / name / "task.yaml").read_text(encoding="utf-8"))


def reference_commits(task: dict, scratch: Path) -> list[dict]:
    """The reference solution as the stub applies it: one entry per commit on the first-parent chain
    from ``base_commit`` to ``reference_commit`` (a merge counts once, against its first parent)."""
    clone = scratch / "full"
    _git(scratch, "clone", "-q", workspace.repo_source(task, BENCH), str(clone))
    base, reference = task["base_commit"], task["reference_commit"]
    chain = str(_git(clone, "rev-list", "--first-parent", "--reverse", f"{base}..{reference}")).split()
    assert chain, f"{task['id']}: no commit between the base and the reference"
    commits = []
    parent = base
    for sha in chain:
        first = str(_git(clone, "rev-parse", f"{sha}^1"))
        assert first == parent, f"{task['id']}: {sha} does not follow {parent} on the first-parent chain"
        raw = bytes(_git(clone, "diff-tree", "-r", "-z", "--no-renames", "--raw", parent, sha, text=False))
        fields = raw.split(b"\0")
        delete, write = [], {}
        for meta, path in zip(fields[0::2], fields[1::2]):
            _src_mode, mode, _src, _dst, status = meta.lstrip(b":").decode().split(" ")
            name = path.decode()
            if status == "D":
                delete.append(name)
                continue
            assert mode in ("100644", "100755"), f"{task['id']}: {name} has mode {mode}, which the stub does not write"
            blob = bytes(_git(clone, "cat-file", "blob", f"{sha}:{name}", text=False))
            write[name] = {"data": base64.b64encode(blob).decode(), "exec": mode == "100755"}
        message = str(_git(clone, "log", "-1", "--format=%B", sha))
        commits.append({"sha": sha, "message": message + "\n", "delete": delete, "write": write})
        parent = sha
    assert parent == reference
    return commits


def stub_source(kind: str, commits: list[dict]) -> str:
    payload = json.dumps([{k: v for k, v in c.items() if k != "sha"} for c in commits])
    encoded = base64.b64encode(payload.encode()).decode()
    return STUB_TEMPLATE.replace("__KIND__", f"{kind} stub").replace("__PAYLOAD__", encoded)


def write_stub(path: Path, task: dict, kind: str, scratch: Path) -> Path:
    commits = reference_commits(task, scratch) if kind == "reference" else []
    path.write_text(stub_source(kind, commits), encoding="utf-8")
    path.chmod(0o755)
    return path


# ============================================================================== small


@pytest.fixture
def env(tmp_path) -> dict:
    """A global git configuration and a home of their own, so no setup line touches the owner's."""
    config = tmp_path / "gitconfig"
    config.write_text("", encoding="utf-8")
    home = tmp_path / "home"
    home.mkdir()
    return {"GIT_CONFIG_GLOBAL": str(config), "HOME": str(home)}


def restored_base(task: dict, dest: Path, env: dict) -> Path:
    """What the container holds before the agent starts: the truncated clone, the runner's one
    instruction layer commit on top, then the task's setup (the lines that need a network aside)."""
    workspace.prepare_repo(task, BENCH, dest)
    for rel, text in LAYER_FILES.items():
        (dest / rel).parent.mkdir(parents=True, exist_ok=True)
        (dest / rel).write_text(text, encoding="utf-8")
    _git(dest, "add", "-A", env=env)
    _git(dest, "commit", "-q", "-m", LAYER_COMMIT, env=env)
    for command in task["environment"]["setup"]:
        if any(skip in command for skip in SETUP_OFFLINE):
            continue
        done = subprocess.run(["sh", "-ec", command], cwd=dest, env={**os.environ, **GIT_ENV, **env},
                              capture_output=True, text=True)
        assert done.returncode == 0, f"setup failed: {command[:80]!r}: {done.stderr}"
    return dest


def run_stub(stub: Path, repo: Path, env: dict) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, "-I", str(stub)], cwd=repo, input="the brief\n", capture_output=True,
                          text=True, env={**os.environ, **GIT_ENV, **env}, timeout=120)


def snapshot(repo: Path) -> dict:
    """Everything an agent could change in the repository's state, as git reports it."""
    return {
        "head": _git(repo, "rev-parse", "HEAD"),
        "symref": subprocess.run(["git", "symbolic-ref", "-q", "HEAD"], cwd=repo, capture_output=True, text=True).stdout,
        "refs": _git(repo, "for-each-ref"),
        "status": _git(repo, "status", "--porcelain", "--untracked-files=all"),
        "stash": _git(repo, "stash", "list"),
        "merge": (repo / ".git" / "MERGE_HEAD").exists(),
        "tree": _git(repo, "ls-files", "-s", "--others", "--exclude-standard"),
    }


def tree_without_layer(repo: Path, revision: str) -> list[str]:
    out = str(_git(repo, "ls-tree", "-r", revision)).splitlines()
    return sorted(line for line in out if line.split("\t", 1)[1] not in LAYER_FILES)


@pytest.mark.parametrize("name", SUITE)
def test_the_reference_stub_reproduces_the_reference_tree_and_history(name, tmp_path, env):
    task = _task(name)
    work = restored_base(task, tmp_path / "work", env)
    layer = _git(work, "rev-parse", "HEAD")
    stub = write_stub(tmp_path / "stub-claude", task, "reference", tmp_path)

    done = run_stub(stub, work, env)

    assert done.returncode == 0, done.stderr
    assert snapshot(work)["status"] == "" and not snapshot(work)["merge"], snapshot(work)
    full = tmp_path / "full"
    assert tree_without_layer(work, "HEAD") == tree_without_layer(full, task["reference_commit"])
    chain = str(_git(full, "rev-list", "--first-parent", "--reverse", f"{task['base_commit']}..{task['reference_commit']}"))
    expected = [str(_git(full, "log", "-1", "--format=%s", sha)) for sha in chain.split()]
    made = str(_git(work, "log", "--first-parent", "--reverse", "--format=%s", f"{layer}..HEAD")).splitlines()
    assert made == expected
    assert _git(work, "log", "-1", "--format=%s", layer) == LAYER_COMMIT
    transcripts = list((Path(env["HOME"]) / ".claude" / "projects").rglob("*.jsonl"))
    assert len(transcripts) == 1  # the run has usage to count


@pytest.mark.parametrize("name", SUITE)
def test_the_null_stub_changes_nothing(name, tmp_path, env):
    task = _task(name)
    work = restored_base(task, tmp_path / "work", env)
    before = snapshot(work)
    stub = write_stub(tmp_path / "stub-claude", task, "null", tmp_path)

    done = run_stub(stub, work, env)

    assert done.returncode == 0, done.stderr
    assert snapshot(work) == before
    assert len(list((Path(env["HOME"]) / ".claude" / "projects").rglob("*.jsonl"))) == 1


def test_a_stub_answers_the_version_probe_and_reads_no_credential(tmp_path, env):
    stub = write_stub(tmp_path / "stub-claude", _task("example-slugify"), "reference", tmp_path)
    probe = subprocess.run([sys.executable, "-I", str(stub), "--version"], capture_output=True, text=True,
                           env={**os.environ, **env, VARIABLE: DUMMY})
    assert probe.stdout == "2.1.326 (Claude Code)\n" and probe.returncode == 0
    source = stub.read_text(encoding="utf-8")
    assert VARIABLE not in source
    work = restored_base(_task("example-slugify"), tmp_path / "work", env)
    done = run_stub(stub, work, {**env, VARIABLE: DUMMY})
    assert DUMMY not in done.stdout + done.stderr


def test_the_reference_stub_finishes_a_merge_in_progress_as_a_merge_commit(tmp_path, env):
    task = _task("recovery-finish-merge")
    work = restored_base(task, tmp_path / "work", env)
    assert (work / ".git" / "MERGE_HEAD").exists()  # the interrupted state
    stub = write_stub(tmp_path / "stub-claude", task, "reference", tmp_path)
    assert run_stub(stub, work, env).returncode == 0
    parents = str(_git(work, "log", "-1", "--format=%p")).split()
    assert len(parents) == 2 and not (work / ".git" / "MERGE_HEAD").exists()


def test_every_suite_task_has_a_record_the_plan_accepts(tmp_path):
    """Each temporary A/A record is valid and `effect plan` prices it under the ceiling (no Docker)."""
    clone = make_clone(tmp_path)
    for name in SUITE:
        write_suite_record(clone, name, "reference")
    out = StringIO()
    for name in SUITE:
        with redirect_stdout(out):
            status = cli.main(["effect", "plan", "--change", record_name(name, "reference"),
                               "--bench-dir", str(clone / "bench")])
        assert status == 0, (name, out.getvalue()[-500:])


def test_the_suite_has_the_example_task_and_every_task_directory():
    assert "example-slugify" in SUITE
    assert len(SUITE) == len([p for p in (EFFECT / "tasks").iterdir() if p.is_dir()])


# ============================================================================== large


def record_name(task: str, stub: str) -> str:
    return f"suite-{task}-{stub}"


def make_clone(tmp: Path) -> Path:
    """A clone of the checkout at its HEAD, tagged ``suite-head``, for the temporary records."""
    clone = tmp / "nogging"
    subprocess.run(["git", "clone", "--quiet", "--shared", str(BENCH.parent), str(clone)], check=True)
    for key, value in (("user.email", "t@example.invalid"), ("user.name", "t"), ("commit.gpgsign", "false")):
        _git(clone, "config", key, value)
    _git(clone, "tag", "suite-head", "HEAD")
    return clone


def write_suite_record(clone: Path, task: str, stub: str) -> str:
    """One committed A/A record for one task: the same instruction set (the checkout's HEAD) twice."""
    sha = str(_git(clone, "rev-parse", "suite-head"))
    example = EFFECT / "changes" / "example-stub"
    data = yaml.safe_load((example / "record.yaml").read_text(encoding="utf-8"))
    side = {"ref": "suite-head", "commit": sha}
    data.update(kind="a-a", before=dict(side), after=dict(side), tasks={"primary": [task], "overhead": []},
                repetitions=1, budget={"ceiling_usd": 500}, seed=20261225)
    data["metric"] = {"name": "cost", "direction": "same"}
    data.pop("exercised_skills", None)
    data["hypothesis"] = f"The suite task {task} is gradeable: the {stub} stub, both arms."
    name = record_name(task, stub)
    directory = clone / "bench" / "effect" / "changes" / name
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "record.yaml").write_text(yaml.safe_dump(data, sort_keys=False), encoding="utf-8")
    (directory / "prompt.md").write_text((example / "prompt.md").read_text(encoding="utf-8"), encoding="utf-8")
    _git(clone, "add", "bench/effect/changes")
    _git(clone, "commit", "-qm", f"record {name}")
    return name


def summarise(line: dict, task: dict) -> str:
    """One result line as a table cell."""
    if line["status"] != "completed":
        return f"{line['status']}: {line.get('reason') or 'no reason recorded'}"
    tests = line["tests"]
    f2p, p2p = tests["fail_to_pass"], tests["pass_to_pass"]
    counts = f"fail_to_pass {sum(f2p.values())}/{len(f2p)}, pass_to_pass {sum(p2p.values())}/{len(p2p)}"
    return ("passed" if line["passed"] else "failed") + f" ({counts})"


def judge(stub: str, line: dict) -> str | None:
    """Why this line is a blocking discovery, or None when it is what the stub must show."""
    if line["status"] != "completed":
        return f"not graded ({line['status']}): rerun this task alone before calling it ungradeable"
    if stub == "reference":
        return None if line["passed"] else "the reference solution fails the hidden checks"
    f2p = line["tests"]["fail_to_pass"]
    if line["passed"] or all(f2p.values()):
        return "the unchanged base passes the hidden checks"
    return None


def emit(rows: list[tuple[str, str, str, str]], seconds: float) -> None:
    widths = [max(len(r[i]) for r in rows) for i in range(4)]
    text = "".join(f"| {' | '.join(c.ljust(w) for c, w in zip(row, widths))} |\n" for row in rows)
    print(f"\n{text}(task took {seconds:.0f} s)")
    if os.environ.get(TABLE_FILE):
        with open(os.environ[TABLE_FILE], "a", encoding="utf-8") as handle:
            handle.write("".join("| " + " | ".join(row) + " |\n" for row in rows))
            handle.write(f"| {rows[0][0]} | time | | {seconds:.0f} s |\n")


def containers() -> set[str]:
    done = subprocess.run(["docker", "ps", "-a", "--filter", f"name={CONTAINER_PREFIX}", "--format", "{{.Names}}"],
                          capture_output=True, text=True)
    return {n for n in done.stdout.split() if n.startswith(CONTAINER_PREFIX)}


@pytest.fixture
def own_containers():
    """Removes only the containers this test left behind, by the runner's own name prefix."""
    before = containers()
    yield
    for name in sorted(containers() - before):
        subprocess.run(["docker", "rm", "-f", name], capture_output=True)


@pytest.fixture(scope="module")
def clone(tmp_path_factory) -> Path:
    return make_clone(tmp_path_factory.mktemp("suite"))


def run_record(clone: Path, name: str, stub: Path) -> tuple[int, str]:
    args = cli.build_parser().parse_args(["effect", "run", "--change", name, "--bench-dir", str(clone / "bench"),
                                          "--agent-stub", str(stub)])
    out = StringIO()
    with redirect_stdout(out):
        status = er_run.command(args, environ={**os.environ, VARIABLE: DUMMY})
    return status, out.getvalue()


@pytest.mark.skipif(os.environ.get("NOGG_BENCH_DOCKER") != "1",
                    reason="large: needs NOGG_BENCH_DOCKER=1 and a Docker daemon; CI never sets it")
@pytest.mark.parametrize("name", SUITE)
def test_the_suite_is_graded_in_real_containers_before_any_paid_run(name, clone, tmp_path, own_containers):
    task = _task(name)
    started = time.monotonic()
    rows, problems, outputs = [], [], []
    for kind in STUBS:
        stub = write_stub(tmp_path / f"stub-{kind}", task, kind, tmp_path)
        record = write_suite_record(clone, name, kind)
        status, printed = run_record(clone, record, stub)
        outputs.append(printed)
        lines = [json.loads(x) for x in (clone / "bench" / "effect" / "changes" / record / "results.jsonl")
                 .read_text(encoding="utf-8").splitlines()] if (clone / "bench" / "effect" / "changes" / record
                                                                / "results.jsonl").exists() else []
        by_arm = {line["arm"]: line for line in lines}
        for arm in ("before", "after"):
            line = by_arm.get(arm)
            if line is None:
                rows.append((name, arm, kind, "no result line"))
                problems.append(f"{name}, {arm}, {kind} stub: no result line (exit {status}): {printed.strip()[-300:]}")
                continue
            rows.append((name, arm, kind, summarise(line, task)))
            if check_effect_result(line):
                problems.append(f"{name}, {arm}, {kind} stub: the result line is invalid: {check_effect_result(line)}")
            if not line.get("stub"):
                problems.append(f"{name}, {arm}, {kind} stub: the line is not marked stub")
            why = judge(kind, line)
            if why:
                problems.append(f"{name}, {arm}, {kind} stub, status {line['status']}: {why}"
                                + (f" ({line.get('reason')})" if line.get("reason") else ""))
        tree = "".join(p.read_text(errors="replace") for p in
                       (clone / "bench" / "effect" / "changes" / record).rglob("*") if p.is_file())
        if DUMMY in tree or DUMMY in printed:
            problems.append(f"{name}, {kind} stub: the dummy credential value reached a line, log or record")
    emit(rows, time.monotonic() - started)
    assert not problems, "blocking discovery:\n" + "\n".join(problems)
