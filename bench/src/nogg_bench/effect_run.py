"""``nogg-bench effect run --change <record>``: the before/after runs of one change record.

Design Decisions 3, 5, 6, 7, 8 and 15 (guard 2) of change-effect-measurement. ``run`` holds an
exclusive lock on the record's ``runs/.lock`` for the whole command, so a second ``effect run`` of
the same record is refused at once instead of paying for the same runs. Before anything starts:

1. refuses a record that is invalid (a credential directory included), not committed, or whose
   prompt, patches or task files are not committed as they are;
2. prints the estimate at list price and refuses one above ``budget.ceiling_usd``, or a model
   without a price;
3. refuses to append to results written under another record hash or inputs digest
   (``inputs_digest``: the committed prompt, patches and every file of the named tasks), or with
   other stub flags;
4. builds every task's two instruction layers on the host (:mod:`effect_layer`) and refuses equal
   digests for an ``effect`` or ``sensitivity`` record, different ones for an ``a-a`` record, and a
   digest that differs from the earlier lines of the same arm and task.

Then it follows the seeded schedule of ``plan``. One run, in a fresh container with nothing
mounted:

1. copy in the layer repository, the brief (the record's prompt with the issue) and the scripts;
   run the task's setup; install the agent CLI (or ``--agent-stub``);
2. write the run's ``agent.json`` (the agent is started: from here it may cost money), then one
   ``claude -p`` or ``codex exec --json`` call as the unprivileged agent user, under the timebox,
   web tools off, the credential only in a ``0600`` env file (``docker exec --env-file``);
3. kill what the agent left running; save the diff against the layer commit, the agent's output
   and its transcripts, redacted; then delete the transcript directories and the output inside
   the container, and check that they are gone;
4. only then copy the hidden checks in, put the hidden paths back and run the checks. Only
   docker's own failure there is a grading failure: exit 125 always, 126 or 137 only when the
   container is no longer running afterwards; a 126 or 137 inside a running container (a check
   killed for memory, say) and a timeout fail the work: no check counts as passed, whatever the
   step printed before it ended, and the line's reason says so;
5. count usage with bench's own reader (:mod:`effect_usage`), price it, append one line.

A run whose agent finished but whose grading failed leaves an ``infra_error`` line whose reason
starts with :data:`GRADING_FAILED`; its saved diff and transcripts are graded again in a fresh
container without the agent (automatically on the next ``run``, or alone with ``--regrade``).
That regrade is faithful only when the agent changed no ref, did not move or switch HEAD and
changed no ignored file (caches of Python and pytest aside), and the task's setup left a clean
tree with no merge or stash, so the runner records all of it around the agent and regrades only then
(:func:`regrade_blocked`); otherwise the line stays ``infra_error``, the reason is printed, and the
run is made again with ``--retry-infra``. No line ever records a failure from an unfaithful
regrade. Other ``infra_error`` runs are run again only with ``--retry-infra``. Before each run the recorded
cost (every started agent once, at its price or else its task's estimate, a run cut off before
its line included) plus the next run's estimate is compared with the ceiling; the run stops with "ceiling
reached after n of N pairs" when it would exceed it. No Nogging session, tmux, routing or T3 is
started, and nothing under Nogging's ``scripts/`` is imported.

Every docker call of the effect path, in a run and in a regrade, goes through
:class:`EffectDocker`, which reads output that is not UTF-8 with the undecodable bytes replaced
(Decision 18, item 6): a check's PASSED and FAILED lines are ASCII, so no grade changes.

Exit status: 0 done, 1 a run ended in ``infra_error``, 2 refused (nothing started), 3 stopped at
the ceiling.
"""

from __future__ import annotations

import argparse
import fcntl
import hashlib
import json
import os
import shlex
import shutil
import subprocess
import sys
import tempfile
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Mapping

from nogg_bench import agents, effect_layer, effect_plan, effect_usage, workspace
from nogg_bench import effect_record as er
from nogg_bench.credentials import CredentialError, Credentials, Redactor
from nogg_bench.docker import Docker, DockerError, Done, RunLog
from nogg_bench.effect_schema import check_effect_result
from nogg_bench.effect_text import show
from nogg_bench.prices import load_prices, run_cost
from nogg_bench.records import RecordError, read_jsonl
from nogg_bench.validate import find_bench_dir

RESULTS = "results.jsonl"
RUNS = "runs"
AGENT_FILE = "agent.json"  # what the agent's part of a run left, for a later regrade
GRADING_FAILED = "grading failed after the agent finished: "
# The agent's part of a run, as AGENT_FILE keeps it; a regraded line is built from these.
SAVED = ("task", "started_at", "agent_ended_at", "status", "reason", "wall_clock_seconds", "agent_cli_version",
         "image_digest", "diff_stats", "diff_path", "regrade_blocked")
# The repository's state as root sees it in /work/repo, one fact per line: HEAD, the branch HEAD
# names, every ref, whether the tree is dirty, a merge is in progress or a stash exists, and the
# ignored files with their content hashes. Read after the setup (before the agent) and after it.
REPO_STATE = (
    'echo "head $(git rev-parse HEAD)"; '
    'echo "symref $(git symbolic-ref -q HEAD || echo detached)"; '
    "git for-each-ref --format='ref %(refname) %(objectname)'; "
    'if [ -n "$(git status --porcelain --untracked-files=all)" ]; then echo dirty; fi; '
    'if [ -e "$(git rev-parse --git-path MERGE_HEAD)" ]; then echo merge; fi; '
    "if git rev-parse --quiet --verify refs/stash >/dev/null; then echo stash; fi; "
    "git -c core.quotePath=true ls-files --others --ignored --exclude-standard | while IFS= read -r f; do "
    'echo "ignored $(sha256sum < "$f" | cut -c1-64) $f"; done'
)
# Ignored files every test run makes; comparing them would block nearly every regrade.
NOISE_PARTS = ("__pycache__", ".pytest_cache")
LOCK_FILE = ".lock"  # in the record's runs/ directory, which git ignores
# Exit statuses of the hidden-check exec (Decision 18, item 7). 125 is docker's own failure: the
# checks did not judge the work, so the run is graded again rather than failed. 126 (cannot run)
# and 137 (killed) also happen inside a healthy container, a check killed for memory because of
# the agent's code: they are docker's only when the container is no longer running afterwards.
DOCKER_FAILURE = 125
KILLED = (126, 137)
AGENT_KINDS = {"claude": "claude-code", "codex": "codex"}  # agents.INSTALL's first argument
# Removed inside the container, as root, before the hidden checks arrive (Decision 15, guard 2).
# The agent's whole home: its transcripts and any other copy (``.claude.json.backup``, ``.config``).
# Written with its trailing slash: ``rm -rf`` still removes the directory itself.
TRANSCRIPT_PATHS = (f"{agents.HOME}/",
                    "../bench/agent.log")  # relative to /work/repo, the working directory of every exec
EXIT_OK, EXIT_INFRA, EXIT_REFUSED, EXIT_CEILING = 0, 1, 2, 3


class EffectDocker(Docker):
    """``docker`` as the effect path calls it: output that is not UTF-8 is read with the undecodable
    bytes replaced instead of raising (Decision 18, item 6). ``docker.py`` belongs to the impact
    runner and decodes strictly, so this repeats its ``call``, the refusals included: no credential
    value on a command line, no privileged container. The one difference is the decoding: always
    UTF-8 with replacement, where ``docker.py`` uses the locale's encoding strictly; line endings
    are made ``\n`` as its text mode makes them. What is returned and logged is text, and the run
    log redacts every line as before."""

    def call(self, args: list[str], *, timeout: float | None = None) -> Done:
        argv = [self.binary, *args]
        if self.log.redactor.contains("\0".join(argv)):
            raise DockerError("refused a docker call that would carry a credential value on its command line")
        if any(a == "--privileged" or a.startswith("--cap-add") for a in args):
            raise DockerError("refused a docker call that would start a privileged container")
        self.log.write("$ " + shlex.join(argv))
        try:
            done = subprocess.run(argv, capture_output=True, timeout=timeout, check=False)
        except FileNotFoundError as exc:
            raise DockerError(f"{self.binary} not found") from exc
        except subprocess.TimeoutExpired as exc:
            self.log.write(f"  timed out after {timeout:.0f}s")
            return Done(None, _decode(exc.stdout), _decode(exc.stderr))
        stdout, stderr = _decode(done.stdout), _decode(done.stderr)
        self.log.write(f"  exit {done.returncode}")
        if done.returncode and stderr.strip():
            self.log.write("  " + stderr.strip().splitlines()[-1])
        return Done(done.returncode, stdout, stderr)

    def running(self, name: str) -> bool:
        """Whether the container is still running; False when docker cannot say (it is gone)."""
        done = self.call(["container", "inspect", "--format", "{{.State.Running}}", name], timeout=120)
        return done.returncode == 0 and done.stdout.strip() == "true"


def _decode(value: bytes | str | None) -> str:
    if value is None:
        return ""
    text = value.decode("utf-8", "replace") if isinstance(value, bytes) else value
    return text.replace("\r\n", "\n").replace("\r", "\n")  # as text mode's universal newlines


class StepError(Exception):
    """An infrastructure step failed; the message becomes the line's reason."""


class GradingError(Exception):
    """The agent finished, but grading its work failed; the run can be graded again."""


# ------------------------------------------------------------------ the record's facts


def inputs_digest(root: Path, files: er.RecordFiles, record: dict, bench: Path) -> tuple[str, list[str]]:
    """sha256 over the committed prompt, patches and task files, and what is not committed as it is.

    ``record_hash`` covers ``record.yaml`` only; this digest makes "a record cannot change after
    its first run" true for the files it names too.
    """
    paths = [p for p in er.record_files_to_commit(files, record) if p != files.path]
    ids = [*record["tasks"]["primary"], *record["tasks"].get("overhead", [])]
    dirs = [bench / er.TASKS_DIR / t for t in ids]
    problems = er.uncommitted_problems(root, paths)
    for directory in dirs:
        rel = directory.resolve().relative_to(root).as_posix()
        status = _git(root, "status", "--porcelain", "--untracked-files=all", "--", rel)
        if status.stdout.strip():
            problems.append(f"task {directory.name} has files that are not committed as they are ({rel})")
    rels = [p.resolve().relative_to(root).as_posix() for p in [*paths, *dirs]]
    listing = _git(root, "ls-tree", "-r", "--full-tree", "HEAD", "--", *rels).stdout
    entries = sorted(line.split("\t", 1)[1] + "\0" + line.split()[2] for line in listing.splitlines() if "\t" in line)
    for directory in dirs:
        rel = directory.resolve().relative_to(root).as_posix() + "/"
        if not any(e.startswith(rel) for e in entries):
            problems.append(f"task {directory.name} is not committed")
    return hashlib.sha256("\n".join(entries).encode("utf-8")).hexdigest(), problems


def _git(root: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, check=False)


def bench_commit(bench: Path) -> str:
    """HEAD, ``-dirty`` when ``bench/`` has changes other than result lines and run directories."""
    head = _git(bench, "rev-parse", "HEAD")
    if head.returncode != 0:
        return "unknown"
    status = _git(bench, "status", "--porcelain", "--", ".", ":(exclude)results",
                  f":(glob,exclude){er.CHANGES_DIR}/*/{RESULTS}", f":(glob,exclude){er.CHANGES_DIR}/*/{RUNS}/**")
    return head.stdout.strip() + ("-dirty" if status.returncode != 0 or status.stdout.strip() else "")


def read_lines(path: Path) -> list[dict]:
    """The record's result lines; an invalid one refuses the run (``validate`` names it too)."""
    if not path.is_file():
        return []
    out = []
    try:
        for number, line in read_jsonl(path):
            problems = check_effect_result(line)
            if problems:
                raise er.RefusedError(f"{path}:{number}: {problems[0]}; fix or remove the line before appending")
            out.append(line)
    except RecordError as exc:
        raise er.RefusedError(str(exc.problem)) from exc
    return out


def history_problems(lines: list[dict], record_hash: str, digest: str, stub: bool) -> list[str]:
    """Decision 6: the results of one record are written under one record hash and inputs digest."""
    out = []
    hashes = sorted({line["record_hash"] for line in lines} - {record_hash})
    if hashes:
        out.append(f"{RESULTS} holds lines written under record hash {', '.join(hashes)}, but record.yaml is now "
                   f"{record_hash}: a record cannot change after its first run; make a new record")
    digests = sorted({line["inputs_digest"] for line in lines if "inputs_digest" in line} - {digest})
    if digests:
        out.append(f"{RESULTS} holds lines written under inputs digest {', '.join(digests)}, but the prompt, "
                   f"patches and task files now give {digest}: they cannot change after the first run either")
    flags = {bool(line["stub"]) for line in lines} - {stub}
    if flags:
        out.append(f"{RESULTS} holds {'stub' if not stub else 'real'} runs; keep stub and real runs of a record apart "
                   "(a stub run belongs in a record of its own)")
    return out


def digest_problems(lines: list[dict], layers: Mapping[str, Mapping[str, effect_layer.Layer]]) -> list[str]:
    out = []
    for line in lines:
        layer = layers.get(line["task"], {}).get(line["arm"])
        if layer is not None and line["layer_digest"] != layer.digest:
            out.append(f"the {line['arm']} layer of task {line['task']} now has digest {layer.digest}, but run "
                       f"{line['run_id']} used {line['layer_digest']}: the arm's instruction set changed after its first run")
    return list(dict.fromkeys(out))


# ------------------------------------------------------------------------ the agent


def agent_script(agent: Mapping[str, Any]) -> str:
    """``agent.sh``: one non-interactive call with the brief on stdin and web tools off (Decision 3)."""
    cli, model, effort = agent["cli"], agent["model"], agent["effort"]
    disabled = list(agent.get("disabled_tools") or [])
    if cli == "claude":
        argv = [cli, "-p", "--model", model, "--effort", effort, "--output-format", "stream-json", "--verbose"]
        if disabled:
            argv.append("--disallowedTools=" + ",".join(disabled))
        argv.append("--dangerously-skip-permissions")
    else:
        argv = [cli, "exec", "--json", "--model", model, "-c", f"model_reasoning_effort={effort}"]
        for tool in disabled:
            argv += ["-c", f"tools.{tool}=false"]
        argv += ["--dangerously-bypass-approvals-and-sandbox", "--skip-git-repo-check", "-"]
    return "set -e\n" + shlex.join(argv) + " < ../brief.md\n"


def timebox(agent: Mapping[str, Any]) -> int:
    return int(agent["timebox_minutes"]) * 60


def launch_command(agent: Mapping[str, Any]) -> str:
    return (f"exec timeout --kill-after={agents.KILL_AFTER_SECONDS} {timebox(agent)} "
            "sh ../bench/agent.sh > ../bench/agent.log 2>&1")


def brief(prompt: str, issue: str) -> str:
    """The record's prompt with the issue: at ``{issue}`` if the prompt has it, else after it."""
    if "{issue}" in prompt:
        return prompt.replace("{issue}", issue)
    return prompt.rstrip() + "\n\n" + issue


def regrade_blocked(before: str, after: str) -> str | None:
    """Why a regrade from the saved diff would not reproduce the agent's work, or None when it would.

    A regrade applies the saved diff to a fresh layer checkout and runs the setup again. That is
    faithful only when the agent did not move HEAD (its commits, which history checks grade, are
    not in a diff of the working tree) and the setup left a clean tree with no merge or stash
    (else the setup's own changes would be in the diff and made again). ``before`` and ``after``
    are :data:`REPO_STATE` outputs.
    """
    a, b = parse_state(before), parse_state(after)
    setup = [flag for flag in ("dirty", "merge", "stash") if flag in a["flags"]]
    if setup:
        return f"the task's setup left the repository not clean ({', '.join(setup)})"
    if a["head"] != b["head"]:
        return "the agent moved HEAD (it committed, merged or reset), and a diff of its working tree does not carry that"
    if a["symref"] != b["symref"]:
        return "the agent switched the branch HEAD names, and a diff of its working tree does not carry that"
    if a["refs"] != b["refs"]:
        changed = sorted(set(a["refs"].items()) ^ set(b["refs"].items()))
        return f"the agent changed refs ({', '.join(sorted({ref for ref, _ in changed}))}), which a diff does not carry"
    if a["ignored"] != b["ignored"]:
        changed = sorted(set(a["ignored"].items()) ^ set(b["ignored"].items()))
        return f"the agent changed ignored files ({', '.join(sorted({p for p, _ in changed})[:5])}), which a diff does not carry"
    return None


def parse_state(text: str) -> dict:
    """A :data:`REPO_STATE` output as ``head``, ``symref``, ``refs``, ``flags`` and ``ignored``."""
    out: dict[str, Any] = {"head": None, "symref": None, "refs": {}, "flags": set(), "ignored": {}}
    for line in text.splitlines():
        kind, _, rest = line.partition(" ")
        if kind in ("head", "symref"):
            out[kind] = rest.strip()
        elif kind == "ref":
            name, _, sha = rest.rpartition(" ")
            out["refs"][name] = sha
        elif kind == "ignored":
            digest, _, path = rest.partition(" ")
            if not (set(path.split("/")) & set(NOISE_PARTS) or path.endswith(".pyc")):
                out["ignored"][path] = digest
        elif kind in ("dirty", "merge", "stash"):
            out["flags"].add(kind)
    return out


def remove_transcripts_script() -> str:
    paths = shlex.join(TRANSCRIPT_PATHS)
    return f"rm -rf -- {paths} && for p in {paths}; do if [ -e \"$p\" ]; then exit 1; fi; done"


# --------------------------------------------------------------------------- runner


@dataclass(frozen=True)
class Slot:
    task: str
    repetition: int
    arm: str
    pair: int


@dataclass
class Runner:
    bench: Path
    files: er.RecordFiles
    record: dict
    tasks: dict[str, dict]
    prices: dict
    record_hash: str
    inputs: str
    layers: dict[str, dict[str, effect_layer.Layer]]
    skills: list[str]
    environ: Mapping[str, str]
    clock: Callable[[], datetime]
    stub: Path | None = None
    docker_binary: str = "docker"
    bench_commit: str = "unknown"
    taken: set[str] = field(default_factory=set)

    @property
    def results(self) -> Path:
        return self.files.directory / RESULTS

    @property
    def runs_dir(self) -> Path:
        return self.files.directory / RUNS

    def _task_dir(self, task_id: str) -> Path:
        return self.bench / er.TASKS_DIR / task_id

    def _run_id(self, slot: Slot) -> str:
        base = f"{self.files.name}-p{slot.pair}-{slot.arm}"
        run_id = base
        n = 2
        while run_id in self.taken or (self.runs_dir / run_id).exists():
            run_id, n = f"{base}-r{n}", n + 1
        self.taken.add(run_id)
        return run_id

    def _line(self, slot: Slot, run_id: str, **values) -> dict:
        line = {
            "schema": 1, "record": self.files.name, "record_hash": self.record_hash, "inputs_digest": self.inputs,
            "run_id": run_id, "pair": slot.pair, "task": slot.task, "arm": slot.arm, "repetition": slot.repetition,
            "status": "infra_error", "passed": False, "tests": {"fail_to_pass": {}, "pass_to_pass": {}},
            "usage": {}, "cost_usd": None, "turns": 0, "tool_calls": 0, "skills_loaded": {},
            "layer_digest": self.layers[slot.task][slot.arm].digest, "stub": self.stub is not None,
            "diff_stats": None, "diff_path": None, "bench_commit": self.bench_commit,
        }
        line.update({k: v for k, v in values.items() if v is not None or k in ("cost_usd",)})
        if line["status"] != "infra_error":
            line["passed"] = workspace.passes(line["tests"])
        return line

    # ----------------------------------------------------------------- one fresh run

    def run(self, slot: Slot) -> dict:
        run_id = self._run_id(slot)
        run_dir = self.runs_dir / run_id
        run_dir.mkdir(parents=True, exist_ok=True)
        log = RunLog(run_dir / "run.log", Redactor())
        docker = EffectDocker(log, self.docker_binary)
        name = f"nogg-bench-effect-{run_id}-{uuid.uuid4().hex[:8]}"
        scratch = Path(tempfile.mkdtemp(prefix="nogg-bench-effect-"))
        started = self.clock()
        values: dict[str, Any] = {"started_at": _stamp(started)}
        started_container = False
        try:
            with Credentials(self.record["agent"]["credentials"], self.environ) as creds:
                log.redactor = creds.redactor()
                started_container = True
                self._agent_part(slot, run_id, run_dir, docker, name, scratch, creds, values)
                try:
                    self._grade(slot, run_dir, docker, name, values)
                except (GradingError, StepError, DockerError, workspace.WorkspaceError) as exc:
                    values.update(status="infra_error", reason=GRADING_FAILED + str(exc), passed=False)
        except (StepError, CredentialError, DockerError, workspace.WorkspaceError) as exc:
            values.update(status="infra_error", reason=str(exc))
        except Exception as exc:  # every run leaves a line, whatever broke
            values.update(status="infra_error", reason=f"unexpected {type(exc).__name__}: {exc}")
        finally:
            if started_container:
                try:
                    docker.remove(name)
                except DockerError:
                    pass
            shutil.rmtree(scratch, ignore_errors=True)
        values.pop("agent_ended_at", None)  # a fresh run ends now, after its grading
        return self._finish(slot, run_id, values, log)

    def _agent_part(self, slot, run_id, run_dir, docker: EffectDocker, name, scratch, creds, values) -> None:
        task = self.tasks[slot.task]
        agent = self.record["agent"]
        layer = self.layers[slot.task][slot.arm]
        redactor = docker.log.redactor
        values["image_digest"] = docker.image_digest(task["environment"]["image"])
        issue = (self._task_dir(slot.task) / task["issue"]).read_text(encoding="utf-8")
        prompt = (self.files.directory / self.record["prompt"]).read_text(encoding="utf-8")
        (scratch / "brief.md").write_text(brief(prompt, issue), encoding="utf-8")
        tools = scratch / "bench"
        tools.mkdir()
        (tools / "agent.sh").write_text(agent_script(agent), encoding="utf-8")
        (tools / "install.sh").write_text(agents.INSTALL, encoding="utf-8")
        (tools / "tools.sh").write_text(agents.TOOLS, encoding="utf-8")

        self._prepare_container(docker, name, task, layer, tools)
        docker.copy_in(name, scratch / "brief.md", "/work/brief.md")
        self._step(docker, name, agents.USER_SETUP, f"creating the agent user {agents.AGENT_USER}")
        if self.stub is not None:
            docker.copy_in(name, self.stub, f"/usr/local/bin/{agent['cli']}")
        else:
            done = docker.exec(name, f"sh ../bench/install.sh {AGENT_KINDS[agent['cli']]} {agent['cli']} "
                                     f"{shlex.quote(agent['version'])}", timeout=1800)
            if done.returncode != 0:
                raise StepError(f"installing {agent['cli']} {agent['version']} failed (exit {done.returncode})")
        version = docker.exec(name, f"{agent['cli']} --version", timeout=120)
        if version.returncode != 0:
            raise StepError(f"agent CLI {agent['cli']} does not run in the container")
        values["agent_cli_version"] = (version.stdout.strip().splitlines() or ["unknown"])[0]
        self._step(docker, name, agents.HAND_OVER, "handing /work to the agent user")
        state_before = self._repo_state(docker, name, scratch, "before the agent")

        # Started: from here the agent may cost money, whatever happens next (Ctrl-C, a crash).
        values["task"] = slot.task
        values["regrade_blocked"] = "the run was cut off before the agent finished"
        self._save_agent(run_dir, values, redactor)
        # The agent: one call, as the unprivileged user. No hidden check is in the container.
        before = self.clock()
        done = docker.exec(name, launch_command(agent), env_file=creds.env_file, user=agents.AGENT_USER,
                           timeout=timebox(agent) + agents.KILL_AFTER_SECONDS + 60)
        elapsed = (self.clock() - before).total_seconds()
        docker.restart(name)  # nothing the agent started survives this
        blocked = regrade_blocked(state_before, self._repo_state(docker, name, scratch, "after the agent"))
        if agents.timed_out(done.returncode, elapsed, timebox(agent)):
            values["status"] = "timeout"
        elif done.returncode != 0:
            values.update(status="agent_error", reason=f"agent exited with status {done.returncode}")
        else:
            values["status"] = "completed"
        values["wall_clock_seconds"] = round(elapsed, 3)
        # The agent was paid for: say so at once, in case saving its work fails below.
        values["regrade_blocked"] = "the run failed before its diff and transcripts were saved"
        self._save_agent(run_dir, values, redactor)
        values["regrade_blocked"] = blocked

        # The diff, the agent's output and its transcripts, redacted; then they leave the container.
        self._copy_out(docker, name, "/work/bench/agent.log", scratch, run_dir / "agent.log")
        # Through a file and as bytes: a file name or content that is not UTF-8 must not end a paid run.
        diff = self._capture(docker, name, workspace.diff_script(layer.commit), scratch, "saving the diff", 600)
        (run_dir / "diff.patch").write_bytes(redactor.redact_bytes(diff))
        values["diff_stats"] = workspace.parse_patch(diff.decode("utf-8", errors="replace")).diff_stats()
        values["diff_path"] = f"{RUNS}/{run_id}/diff.patch"
        transcripts = run_dir / "transcripts"
        transcripts.mkdir(exist_ok=True)
        for cli, rel in agents.TRANSCRIPT_DIRS.items():
            self._copy_out(docker, name, f"{agents.HOME}/{rel}", scratch, transcripts / cli)
        self._step(docker, name, remove_transcripts_script(), "removing the agent's transcripts from the container")
        values["agent_ended_at"] = _stamp(self.clock())
        self._save_agent(run_dir, values, redactor)

    @staticmethod
    def _save_agent(run_dir: Path, values: dict, redactor: Redactor, **extra) -> None:
        data = {**{k: values.get(k) for k in SAVED}, **extra}
        (run_dir / AGENT_FILE).write_text(redactor.redact(json.dumps(data, sort_keys=True)) + "\n", encoding="utf-8")

    @staticmethod
    def _prepare_container(docker: Docker, name: str, task: dict, layer: effect_layer.Layer, tools: Path) -> None:
        """A fresh container with the layer repository, the scripts, the task's setup, git and timeout."""
        docker.start(name, task["environment"]["image"])
        docker.copy_in(name, layer.repo, "/work/repo")
        docker.copy_in(name, tools, "/work/bench")
        for command in task["environment"]["setup"]:
            done = docker.exec(name, command, timeout=1800)
            if done.returncode != 0:
                raise StepError(f"setup command failed (exit {done.returncode}): {command}")
        done = docker.exec(name, "sh ../bench/tools.sh", timeout=1800)
        if done.returncode != 0:
            raise StepError(f"installing git and timeout in the container failed (exit {done.returncode})")

    def _grade(self, slot: Slot, run_dir: Path, docker: EffectDocker, name: str, values: dict) -> None:
        """The hidden checks, then usage and price. The transcripts are gone from the container."""
        task = self.tasks[slot.task]
        layer = self.layers[slot.task][slot.arm]
        patch = self._task_dir(slot.task) / task["hidden_tests"]["patch"]
        hidden = workspace.parse_patch(patch.read_text(encoding="utf-8"))
        docker.copy_in(name, patch, "/work/hidden.patch")
        applied = docker.exec(name, workspace.restore_script(layer.commit, hidden), timeout=300)
        if applied.returncode != 0:
            raise GradingError(f"applying the hidden checks failed: {_last_line(applied.stderr)}")
        limit = task["environment"]["test_timeout_seconds"]
        tested = docker.exec(name, workspace.test_script(task), timeout=limit)
        code = tested.returncode
        if code == DOCKER_FAILURE:
            raise GradingError(f"the hidden checks did not run: docker exec exited {code} "
                               f"({_last_line(tested.stderr)})")
        killed = code in KILLED
        if killed and not docker.running(name):
            raise GradingError(f"the hidden checks did not run: docker exec exited {code} and the container is "
                               f"no longer running ({_last_line(tested.stderr)})")
        note = None
        if code is None:  # the checks ran out of time: a failure of the work, said so
            note = f"the hidden checks timed out after {limit} s; no check counts as passed"
        elif killed:  # inside a running container: the work's failure (a check killed for memory, say)
            note = (f"the hidden checks exited {code} inside a container that is still running; "
                    "no check counts as passed")
        if note:
            values["reason"] = f"{values['reason']}; {note}" if values.get("reason") else note
        output = tested.stdout + tested.stderr
        (run_dir / "tests.log").write_text(docker.log.redactor.redact(output), encoding="utf-8")
        tests = workspace.parse_test_output(output, task)
        if killed or code is None:  # the step did not complete: none of the outcomes it printed is trusted
            tests = {group: {ident: False for ident in outcomes} for group, outcomes in tests.items()}
        transcripts = run_dir / "transcripts"
        counted = effect_usage.read_transcripts([transcripts / "claude"], [transcripts / "codex"], self.skills)
        # A model with no tokens at all (Claude Code's "<synthetic>" error messages) costs nothing.
        counted.usage = {m: c for m, c in counted.usage.items() if any(c.values())}
        if not counted.usage:
            raise GradingError("no token usage in the saved transcripts")
        cost, missing = run_cost(counted.usage, self.prices)
        if missing:
            raise GradingError(f"model(s) {', '.join(missing)} used in the run have no price in bench/prices.yaml")
        values.update(tests=tests, usage=counted.usage, cost_usd=round(cost, 6), turns=counted.turns,
                      tool_calls=counted.tool_calls, skills_loaded=counted.skills,
                      unreadable_lines=counted.unreadable)

    # ------------------------------------------------------------------- regrade

    def regrade(self, slot: Slot, failed: dict) -> dict:
        """Grade a run whose agent finished from its saved diff and transcripts; no agent starts."""
        source = self.runs_dir / failed["run_id"]
        saved = json.loads((source / AGENT_FILE).read_text(encoding="utf-8"))
        run_id = self._run_id(slot)
        run_dir = self.runs_dir / run_id
        run_dir.mkdir(parents=True, exist_ok=True)
        if run_dir != source:
            if (source / "transcripts").is_dir():
                shutil.copytree(source / "transcripts", run_dir / "transcripts", dirs_exist_ok=True)
        log = RunLog(run_dir / "run.log", Redactor())
        log.write(f"regrade of {failed['run_id']} from its saved diff and transcripts; no agent runs")
        docker = EffectDocker(log, self.docker_binary)
        name = f"nogg-bench-effect-{run_id}-{uuid.uuid4().hex[:8]}"
        scratch = Path(tempfile.mkdtemp(prefix="nogg-bench-effect-"))
        values: dict[str, Any] = {k: saved.get(k) for k in SAVED}
        values["task"] = slot.task
        task = self.tasks[slot.task]
        try:
            values["image_digest"] = values.get("image_digest") or docker.image_digest(task["environment"]["image"])
            tools = scratch / "bench"
            tools.mkdir()
            (tools / "tools.sh").write_text(agents.TOOLS, encoding="utf-8")
            self._prepare_container(docker, name, task, self.layers[slot.task][slot.arm], tools)
            diff = source / "diff.patch"
            if diff.is_file() and diff.stat().st_size:
                docker.copy_in(name, diff, "/work/agent.patch")
                done = docker.exec(name, "git apply --whitespace=nowarn ../agent.patch", timeout=300)
                if done.returncode != 0:
                    raise GradingError(f"the saved diff does not apply to the layer: {_last_line(done.stderr)}")
            self._grade(slot, run_dir, docker, name, values)
        except (GradingError, StepError, DockerError, workspace.WorkspaceError) as exc:
            values.update(status="infra_error", reason=GRADING_FAILED + str(exc))
        except Exception as exc:  # a regrade leaves a line too, whatever broke
            values.update(status="infra_error", reason=GRADING_FAILED + f"unexpected {type(exc).__name__}: {exc}")
        finally:
            self._save_agent(run_dir, values, log.redactor, regrade_of=failed["run_id"],
                             regrade_blocked=None if values.get("status") != "infra_error"
                             else "grading it again from the saved files failed as well")
            try:
                docker.remove(name)
            except DockerError:
                pass
            shutil.rmtree(scratch, ignore_errors=True)
        return self._finish(slot, run_id, values, log)

    def _finish(self, slot: Slot, run_id: str, values: dict, log: RunLog) -> dict:
        values.pop("regrade_blocked", None)  # kept in AGENT_FILE, not in the line
        values.setdefault("status", "infra_error")
        if values["status"] == "infra_error":
            values.setdefault("reason", "the run ended before the agent finished")
        if values.get("reason") is not None:  # redact first, then shorten, so no prefix of a value survives
            values["reason"] = log.redactor.redact(values["reason"])[:300]
            if values["status"] == "infra_error":
                log.write(f"infra_error: {values['reason']}")
        # A regraded run keeps the times of its agent's run; grading it again is not part of it.
        values["ended_at"] = values.pop("agent_ended_at", None) or _stamp(self.clock())
        values.setdefault("wall_clock_seconds", 0.0)
        if values["status"] == "infra_error":
            values.update(cost_usd=None, passed=False)
        line = self._line(slot, run_id, **values)
        # Whatever reached the line went through the redactor once more.
        return json.loads(log.redactor.redact(json.dumps(line)))

    # ----------------------------------------------------------------- helpers

    @classmethod
    def _repo_state(cls, docker: Docker, name: str, scratch: Path, when: str) -> str:
        state = cls._capture(docker, name, REPO_STATE, scratch, f"reading the repository's state {when}", 300)
        text = state.decode("utf-8", errors="replace")
        if not text.startswith("head "):
            raise StepError(f"reading the repository's state {when} gave no HEAD")
        return text

    @staticmethod
    def _capture(docker: Docker, name: str, script: str, scratch: Path, what: str, timeout: float) -> bytes:
        """``script``'s standard output, run as root, as bytes: written to a file in the container and
        copied out, so output that is not UTF-8 survives. The file is made afresh after any agent
        process is gone, and a link in its place is refused."""
        target = "../capture.out"  # /work/capture.out, relative to /work/repo
        done = docker.exec(name, f"rm -f -- {target} && {{ {script} ; }} > {target}", timeout=timeout)
        if done.returncode != 0:
            raise StepError(f"{what} failed: {_last_line(done.stderr)}")
        landing = scratch / "out" / uuid.uuid4().hex
        landing.parent.mkdir(exist_ok=True)
        if not docker.copy_out(name, "/work/capture.out", landing) or landing.is_symlink() or not landing.is_file():
            raise StepError(f"{what} failed: its output could not be copied out")
        data = landing.read_bytes()
        landing.unlink()
        return data

    @staticmethod
    def _step(docker: Docker, name: str, script: str, what: str) -> None:
        done = docker.exec(name, script, timeout=300)
        if done.returncode != 0:
            raise StepError(f"{what} failed (exit {done.returncode})")

    @staticmethod
    def _copy_out(docker: Docker, name: str, source: str, scratch: Path, dest: Path) -> bool:
        """Through the scratch directory: redacted and without symlinks, into ``dest``."""
        landing = scratch / "out" / uuid.uuid4().hex
        landing.parent.mkdir(exist_ok=True)
        if not docker.copy_out(name, source, landing):
            return False
        docker.log.redactor.import_tree(landing, dest)
        return True


def _stamp(moment: datetime) -> str:
    return moment.isoformat().replace("+00:00", "Z")


def _last_line(text: str) -> str:
    return (text.strip().splitlines() or ["no message"])[-1]


def append(path: Path, line: dict) -> None:
    """Check ``line`` and append it in one locked, synced write; an existing line is never rewritten."""
    problems = check_effect_result(line)
    if problems:
        raise ValueError("effect result line is invalid: " + "; ".join(str(p) for p in problems))
    data = (json.dumps(line, sort_keys=True) + "\n").encode("utf-8")
    fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        os.write(fd, data)
        os.fsync(fd)
    finally:
        os.close(fd)


# -------------------------------------------------------------------- the schedule


@dataclass
class Progress:
    """What the record's lines say about each slot of the schedule."""

    done: set[tuple[str, int, str]] = field(default_factory=set)
    infra: dict[tuple[str, int, str], dict] = field(default_factory=dict)
    regrade: dict[tuple[str, int, str], dict] = field(default_factory=dict)

    @classmethod
    def of(cls, lines: list[dict], runs_dir: Path) -> "Progress":
        """A slot with a graded line is done; otherwise its last line decides. A regrade that
        failed again is not regradable itself, so the slot then waits for ``--retry-infra``."""
        out = cls()
        last: dict[tuple[str, int, str], dict] = {}
        for line in lines:
            key = (line["task"], line["repetition"], line["arm"])
            if line["status"] != "infra_error":
                out.done.add(key)
            last[key] = line
        for key, line in last.items():
            if key in out.done:
                continue
            if _regradable(line, runs_dir):
                out.regrade[key] = line
            else:
                out.infra[key] = line
        return out


def _regradable(line: dict, runs_dir: Path) -> bool:
    """A grading failure whose saved files reproduce the agent's work (:func:`regrade_blocked`)."""
    return regrade_refusal(line, runs_dir) is None and (line.get("reason") or "").startswith(GRADING_FAILED)


def regrade_refusal(line: dict, runs_dir: Path) -> str | None:
    """Why a grading-failed line cannot be graded again from its saved files, or None when it can."""
    saved = runs_dir / line["run_id"] / AGENT_FILE
    if not saved.is_file():
        return f"its saved files are not in {RUNS}/{line['run_id']}/"
    try:
        data = json.loads(saved.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = None
    if not isinstance(data, dict) or not isinstance(data.get("regrade_blocked", ""), (str, type(None))):
        return f"{RUNS}/{line['run_id']}/{AGENT_FILE} cannot be read"
    if "regrade_blocked" not in data:
        return f"{RUNS}/{line['run_id']}/{AGENT_FILE} does not record the repository's state around the agent"
    return data["regrade_blocked"]


def saved_agent(line: dict, runs_dir: Path) -> dict | None:
    """The line's ``agent.json``: present when an agent ran (or a regrade graded one), else None."""
    try:
        data = json.loads((runs_dir / line["run_id"] / AGENT_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def started_runs(runs_dir: Path) -> dict[str, dict]:
    """Every run directory whose agent was started (its ``agent.json`` is written just before the
    agent call), with or without a result line; regrade directories are not agent runs."""
    out: dict[str, dict] = {}
    if not runs_dir.is_dir():
        return out
    for path in sorted(runs_dir.glob(f"*/{AGENT_FILE}")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if isinstance(data, dict) and not data.get("regrade_of") and isinstance(data.get("task"), str):
            out[path.parent.name] = data
    return out


def spent(lines: list[dict], runs_dir: Path, per_run: Mapping[str, float]) -> float:
    """The record's recorded cost. Every started agent counts once, line or not: at the price of its
    own line or of a regrade of it, else at its task's estimate (an agent cut off, or one whose diff,
    transcripts or grading failed, was paid all the same). A priced line with no run directory (made
    on another machine) counts at its price."""
    started = started_runs(runs_dir)
    priced: dict[str, float] = {}
    total = 0.0
    for line in lines:
        if not isinstance(line.get("cost_usd"), (int, float)):
            continue
        source = (saved_agent(line, runs_dir) or {}).get("regrade_of") or line["run_id"]
        if source in started:
            priced[source] = line["cost_usd"]
        else:
            total += line["cost_usd"]
    for run_id, data in started.items():
        total += priced.get(run_id, per_run.get(data["task"], 0.0))
    return total


def complete_pairs(progress: Progress, pairs: list[effect_plan.Pair]) -> int:
    return sum(all((p.task, p.repetition, arm) in progress.done for arm in p.order) for p in pairs)


# ----------------------------------------------------------------------- the command


def _refuse(message: str) -> int:
    print(f"effect run: refused: {show(message)}", file=sys.stderr)
    return EXIT_REFUSED


def command(args: argparse.Namespace, *, environ: Mapping[str, str] | None = None,
            clock: Callable[[], datetime] | None = None) -> int:
    bench = Path(args.bench_dir).resolve() if args.bench_dir else find_bench_dir()
    environ = os.environ if environ is None else environ
    clock = clock or (lambda: datetime.now(timezone.utc))
    stub = Path(args.agent_stub).resolve() if args.agent_stub else None
    if stub is not None and not (stub.is_file() and os.access(stub, os.X_OK)):
        return _refuse(f"--agent-stub {args.agent_stub} is not an executable file")
    try:
        files = er.locate(bench, args.change)
    except er.RefusedError as exc:
        return _refuse(str(exc))
    # One effect run per record at a time: two would read the same lines and pay twice.
    runs_dir = files.directory / RUNS
    runs_dir.mkdir(exist_ok=True)
    lock = os.open(runs_dir / LOCK_FILE, os.O_WRONLY | os.O_CREAT, 0o644)
    try:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return _refuse(f"another effect run of record {files.name} is running (it holds "
                           f"{runs_dir / LOCK_FILE}); wait for it to end")
        return _locked(args, bench, environ, clock, stub, files)
    finally:
        os.close(lock)  # closing the descriptor releases the lock


def _locked(args: argparse.Namespace, bench: Path, environ: Mapping[str, str], clock: Callable[[], datetime],
            stub: Path | None, files: er.RecordFiles) -> int:
    try:
        record = er.load_record(files, bench)
        if "env" not in record["agent"]["credentials"]:
            return _refuse("an effect run takes its credential from an environment variable only")
        root = er.repo_root(bench)
        problems = er.uncommitted_problems(root, [files.path])
        digest, more = inputs_digest(root, files, record, bench)
        problems += more
        if problems:
            return _refuse(f"record {files.name} is not committed as it is: " + "; ".join(problems)
                           + ". Commit the record, its prompt, its patches and its tasks before the first run.")
        for note in er.check_commits(root, record, committed=True):
            print(f"effect run: note: {show(note)}")
        ids = [*record["tasks"]["primary"], *record["tasks"].get("overhead", [])]
        tasks = er.load_tasks(bench, ids)
        prices = load_prices(bench / "prices.yaml")
        est = effect_plan.estimate(record, tasks, prices, effect_plan.earlier_results(bench))
        ceiling = float(record["budget"]["ceiling_usd"])
        print(f"effect run: {files.name}: estimate USD {est.total:.2f} of ceiling USD {ceiling:.2f} "
              f"for {est.runs} runs at list price")
        if est.total > ceiling:
            return _refuse(f"the estimate USD {est.total:.2f} is above the ceiling USD {ceiling:.2f} "
                           f"(budget.ceiling_usd of {files.name})")
        variable = record["agent"]["credentials"]["env"]
        if not args.regrade and not environ.get(variable):
            return _refuse(f"credential variable {variable} is not set; set it in this shell (never in a file "
                           "in the repository), or use --regrade, which needs none")
        if shutil.which("docker", path=environ.get("PATH")) is None:
            return _refuse("docker is not on PATH")
        record_hash = er.blob_hash(root, files.path)
        results = files.directory / RESULTS
        lines = read_lines(results)
        problems = history_problems(lines, record_hash, digest, stub is not None)
        if problems:
            return _refuse("; ".join(problems))
    except er.RefusedError as exc:
        return _refuse(str(exc))
    except RecordError as exc:
        return _refuse(str(exc.problem))

    scratch = Path(tempfile.mkdtemp(prefix="nogg-bench-layers-"))
    try:
        try:
            builder = effect_layer.Builder(root, bench, scratch, environ=environ)
            layers = {t: builder.build(tasks[t], record, files.directory) for t in ids}
        except (effect_layer.LayerError, workspace.WorkspaceError) as exc:
            return _refuse(f"the instruction layers cannot be built: {exc}")
        problems = effect_layer.layer_problems(record["kind"], layers) + digest_problems(lines, layers)
        if problems:
            return _refuse("; ".join(problems))
        skills = list(record.get("exercised_skills") or [])
        if not skills:
            skills = sorted({s for t in ids for s in effect_layer.changed_skills(layers[t]["before"], layers[t]["after"])})
        for t in ids:
            print(f"effect run: task {t}: before layer {layers[t]['before'].digest[:12]}, "
                  f"after layer {layers[t]['after'].digest[:12]}")
        runner = Runner(
            bench=bench, files=files, record=record, tasks=tasks, prices=prices, record_hash=record_hash,
            inputs=digest, layers=layers, skills=skills, environ=environ, clock=clock, stub=stub,
            bench_commit=bench_commit(bench), taken={line["run_id"] for line in lines},
        )
        return _execute(runner, lines, est, ceiling, args)
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


def _execute(runner: Runner, lines: list[dict], est: effect_plan.Estimate, ceiling: float,
             args: argparse.Namespace) -> int:
    record = runner.record
    pairs = effect_plan.schedule(record)
    slots = [Slot(r.task, r.repetition, r.arm, r.pair) for r in effect_plan.runs(pairs)]
    per_run = {task: e.usd for task, e in est.per_task.items()}
    status = EXIT_OK

    def record_line(line: dict) -> None:
        nonlocal status
        append(runner.results, line)
        lines.append(line)
        cost = f", USD {line['cost_usd']:.4f}" if isinstance(line.get("cost_usd"), (int, float)) else ""
        print(f"effect run: {show(line['run_id'])}: {show(line['status'])}, passed={str(line['passed']).lower()}{cost}"
              + (f" ({show(line['reason'])})" if line.get("reason") else ""))
        if line["status"] == "infra_error":
            status = EXIT_INFRA

    progress = Progress.of(lines, runner.runs_dir)
    for key, line in progress.infra.items():
        if (line.get("reason") or "").startswith(GRADING_FAILED):
            print(f"effect run: {show(line['run_id'])} cannot be graded again from its saved files: "
                  f"{show(regrade_refusal(line, runner.runs_dir))}; it stays infra_error and runs again with --retry-infra")
    for slot in slots:
        key = (slot.task, slot.repetition, slot.arm)
        if key in progress.regrade:
            record_line(runner.regrade(slot, progress.regrade[key]))
            progress = Progress.of(lines, runner.runs_dir)
    if args.regrade:
        print(f"effect run: regrade done; {complete_pairs(progress, pairs)} of {len(pairs)} pairs complete")
        return status

    for slot in slots:
        key = (slot.task, slot.repetition, slot.arm)
        if key in progress.done or key in progress.regrade or (key in progress.infra and not args.retry_infra):
            continue
        recorded = spent(lines, runner.runs_dir, per_run)
        if recorded + per_run[slot.task] > ceiling:
            print(f"effect run: ceiling reached after {complete_pairs(progress, pairs)} of {len(pairs)} pairs "
                  f"(recorded USD {recorded:.2f}, next run about USD {per_run[slot.task]:.2f}, "
                  f"ceiling USD {ceiling:.2f})")
            return EXIT_CEILING
        record_line(runner.run(slot))
        progress = Progress.of(lines, runner.runs_dir)
    print(f"effect run: {complete_pairs(progress, pairs)} of {len(pairs)} pairs complete")
    return status


def add_parser(subparsers: Any) -> None:
    parser = subparsers.add_parser(
        "run",
        help="run a committed change record: both arms of every scheduled pair, one result line per run",
        description="Build the two instruction layers, then run the scheduled pairs in fresh containers. "
                    "Recorded runs are skipped; a run whose grading failed is graded again from its saved files. "
                    "Exit status: 0 done, 1 an infra_error run, 2 refused, 3 stopped at the ceiling.",
    )
    parser.add_argument("--change", required=True, help="the record name (bench/effect/changes/<record>/) or its path")
    parser.add_argument("--bench-dir", help="the bench directory (default: found from the working directory)")
    parser.add_argument("--agent-stub", help="copy this executable in as the agent CLI; the lines are marked stub: true")
    parser.add_argument("--regrade", action="store_true",
                        help="only grade again the runs whose agent finished but whose grading failed; start no agent")
    parser.add_argument("--retry-infra", action="store_true", help="run again the runs recorded as infra_error")
    parser.set_defaults(handler=command)
