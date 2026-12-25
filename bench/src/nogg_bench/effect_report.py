"""``nogg-bench effect report --change <record>`` (change-effect-measurement, Decisions 9 and 10).

Reads a committed record and its ``results.jsonl``, pairs the runs per task and repetition, shows
every agreed metric per arm, and writes exactly one verdict in plain words to ``report.md`` and
``verdict.json`` in the record directory. The statistics and the verdict rules are in
:mod:`nogg_bench.effect_stats`; this module reads, checks, pairs and writes.

It refuses, and writes nothing, when:

- the record is not committed as it is on disk, or its commits are not in the repository;
- a result line is invalid, names another record, or names a task or repetition the record does
  not plan;
- the lines carry more than one record hash, or a hash other than the committed record's (the
  record was edited after its runs);
- the lines carry more than one ``inputs_digest`` (where present), or one arm's lines more than one
  ``layer_digest``.

Which lines count: for each task, repetition and arm the last line in the file (a resumed,
retried or regraded run appends a newer one). Stub lines are analysed only when the record has no
other lines, and then the report is labelled "stub run, not evidence"; otherwise they are listed
apart. An ``infra_error`` run leaves its pair incomplete and is listed apart; a timeout or an agent
error is a run that did not pass. A planned run without any line means the run stopped (the ceiling)
or is not finished: the verdict is then "inconclusive (incomplete)". Lines that started before the
record's first commit are listed.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from statistics import median
from typing import Any, Mapping, Sequence

from nogg_bench import effect_guard
from nogg_bench import effect_record as er
from nogg_bench import effect_stats as es
from nogg_bench.effect_schema import ARMS, check_effect_result, check_verdict
from nogg_bench.effect_text import show
from nogg_bench.records import RecordError, load_yaml, read_jsonl
from nogg_bench.validate import find_bench_dir, validate_file

RESULTS_FILE = "results.jsonl"
REPORT_FILE = "report.md"
VERDICT_FILE = "verdict.json"
CALIBRATION_FILE = "effect/calibration.yaml"
TOKEN_KINDS = ("input", "cache_read", "cache_write", "output")
STUB_LABEL = "stub run, not evidence"
UNCALIBRATED = "instrument not yet calibrated"


class ReportError(er.RefusedError):
    """The report cannot be written; the message names the line, field or file to fix."""


# ------------------------------------------------------------------------- reading


@dataclass(frozen=True)
class Line:
    number: int
    data: dict

    def __getitem__(self, key: str) -> Any:
        return self.data[key]

    def get(self, key: str, default: Any = None) -> Any:
        return self.data.get(key, default)

    @property
    def key(self) -> tuple[str, int, str]:
        return self.data["task"], self.data["repetition"], self.data["arm"]


def read_lines(path: Path, record_name: str) -> list[Line]:
    """Every line of ``results.jsonl``, each checked; raises :class:`ReportError` listing the problems."""
    if not path.is_file():
        raise ReportError(f"no results yet: {path} does not exist; run `nogg-bench effect run --change {record_name}` first")
    try:
        parsed = list(read_jsonl(path))
    except RecordError as exc:
        raise ReportError(str(exc.problem)) from exc
    problems: list[str] = []
    lines: list[Line] = []
    for number, data in parsed:
        where = f"{path}:{number}"
        found = [str(p.at(where)) for p in check_effect_result(data)]
        if not found and data["record"] != record_name:
            found.append(f"{where}: record: names record {data['record']!r}, not {record_name!r}")
        problems += found
        if not found:
            lines.append(Line(number, data))
    if problems:
        shown = problems[:10] + ([f"... and {len(problems) - 10} more"] if len(problems) > 10 else [])
        raise ReportError("invalid result lines:\n" + "\n".join(show(p) for p in shown))
    if not lines:
        raise ReportError(f"no results yet: {path} holds no result line")
    return lines


def check_consistency(lines: Sequence[Line], record_hash: str, record: Mapping[str, Any]) -> None:
    """Refuse lines that do not all come from this record, these inputs and one layer per arm."""
    hashes = _group(lines, "record_hash")
    if len(hashes) > 1:
        raise ReportError("the result lines mix record hashes, so the record changed between runs: "
                          + "; ".join(f"{show(h)} on lines {_numbers(ls)}" for h, ls in hashes.items())
                          + ". Results of different records are never mixed; start a new record")
    (only,) = hashes
    if only != record_hash:
        raise ReportError(f"the result lines carry record hash {show(only)}, but the committed record.yaml has {record_hash}: "
                          "the record was edited after its runs. Restore it, or start a new record")
    for stub in (False, True):  # a stub agent may give stub lines inputs of their own; they are kept apart anyway
        digests = _group([l for l in lines if l.get("inputs_digest") is not None and l["stub"] is stub], "inputs_digest")
        if len(digests) > 1:
            raise ReportError(f"the {'stub' if stub else 'result'} lines mix inputs digests (tasks, prompt or agent "
                              "changed between runs): " + "; ".join(f"{show(d)} on lines {_numbers(ls)}" for d, ls in digests.items()))
    for arm in ARMS:
        layers = _group([line for line in lines if line["arm"] == arm], "layer_digest")
        if len(layers) > 1:
            raise ReportError(f"the {arm} arm's lines mix layer digests (its instruction set changed between runs): "
                              + "; ".join(f"{show(d)} on lines {_numbers(ls)}" for d, ls in layers.items()))
    tasks = set(_task_ids(record))
    for line in lines:
        if line["task"] not in tasks or line["repetition"] > record["repetitions"]:
            raise ReportError(f"line {line.number} ({show(line['run_id'])}) names task {show(line['task'])} repetition "
                              f"{line['repetition']}, which the record does not plan")


def _group(lines: Sequence[Line], key: str) -> dict[str, list[Line]]:
    out: dict[str, list[Line]] = {}
    for line in lines:
        out.setdefault(line[key], []).append(line)
    return out


def _numbers(lines: Sequence[Line]) -> str:
    numbers = [str(line.number) for line in lines]
    return ", ".join(numbers[:8]) + (f" and {len(numbers) - 8} more" if len(numbers) > 8 else "")


def _task_ids(record: Mapping[str, Any]) -> list[str]:
    return [*record["tasks"]["primary"], *record["tasks"]["overhead"]]


# ------------------------------------------------------------------------- pairing


@dataclass
class Selection:
    analysed: list[Line]  # the last line per task, repetition and arm, of the analysed kind
    stub: bool  # the analysed lines are stub lines (no real line exists)
    stub_apart: list[Line] = field(default_factory=list)
    superseded: list[Line] = field(default_factory=list)


def select(lines: Sequence[Line]) -> Selection:
    real = [line for line in lines if not line["stub"]]
    stub = not real
    chosen = list(lines) if stub else real
    latest: dict[tuple, Line] = {}
    for line in chosen:
        latest[line.key] = line  # file order: a later line replaces an earlier one
    kept = set(id(line) for line in latest.values())
    return Selection(
        analysed=sorted(latest.values(), key=lambda l: l.number),
        stub=stub,
        stub_apart=[] if stub else [line for line in lines if line["stub"]],
        superseded=[line for line in chosen if id(line) not in kept],
    )


def total_tokens(line: Line) -> int:
    return sum(counts.get(kind, 0) for counts in (line.get("usage") or {}).values() for kind in TOKEN_KINDS)


def passed(line: Line) -> bool:
    """Passed: completed with every hidden check passing. A timeout or agent error never passes
    (Decision 7), even when the checks of what it left behind pass."""
    return line["status"] == "completed" and bool(line["passed"])


def run_result(line: Line | None) -> es.RunResult | None:
    """A usable run, or None for a missing run or an infrastructure error."""
    if line is None or line["status"] == "infra_error":
        return None
    return es.RunResult(passed(line), line.get("cost_usd"), float(total_tokens(line)),
                        dict(line.get("skills_loaded") or {}))


def build_pairs(record: Mapping[str, Any], analysed: Sequence[Line]) -> tuple[list[es.PairResult], list[tuple[str, int, str]]]:
    """Every planned pair, and the planned runs that have no line at all."""
    by_key = {line.key: line for line in analysed}
    primary = set(record["tasks"]["primary"])
    pairs: list[es.PairResult] = []
    missing: list[tuple[str, int, str]] = []
    for task in _task_ids(record):
        for rep in range(1, record["repetitions"] + 1):
            arms = {}
            for arm in ARMS:
                line = by_key.get((task, rep, arm))
                if line is None:
                    missing.append((task, rep, arm))
                arms[arm] = run_result(line)
            pairs.append(es.PairResult(task, rep, task in primary, arms["before"], arms["after"]))
    return pairs, missing


# --------------------------------------------------------------------- per-arm metrics


def arm_metrics(lines: Sequence[Line], tasks: Sequence[str], skills: Sequence[str]) -> dict[str, dict[str, Any]]:
    """Per arm, over its runs on ``tasks`` that are not infrastructure errors (Decision 9)."""
    out: dict[str, dict[str, Any]] = {}
    wanted = set(tasks)
    for arm in ARMS:
        runs = [l for l in lines if l["arm"] == arm and l["task"] in wanted and l["status"] != "infra_error"]
        per_task: dict[str, list[bool]] = {}
        for l in runs:
            per_task.setdefault(l["task"], []).append(passed(l))
        solved = sum(1 for l in runs if passed(l))
        cost = sum(l["cost_usd"] or 0.0 for l in runs)
        tokens = {kind: [sum(c.get(kind, 0) for c in (l.get("usage") or {}).values()) for l in runs] for kind in TOKEN_KINDS}
        out[arm] = {
            "runs": len(runs),
            "pass_rate": solved / len(runs) if runs else None,
            "pass_hat_k": es.pass_hat_k(per_task),
            "pass_at_k": es.pass_at_k(per_task),
            "tokens_median": {k: _median(v) for k, v in tokens.items()},
            "tokens_total": {k: sum(v) for k, v in tokens.items()},
            "cost_total": cost,
            "cost_per_solved": cost / solved if solved else None,
            "turns_median": _median([l["turns"] for l in runs]),
            "tool_calls_median": _median([l["tool_calls"] for l in runs]),
            "wall_time_median": _median([l["wall_clock_seconds"] for l in runs]),
            "load_rates": {s: (sum(1 for l in runs if (l.get("skills_loaded") or {}).get(s)) / len(runs) if runs else None)
                           for s in skills},
            "timeouts": sum(1 for l in runs if l["status"] == "timeout"),
            "agent_errors": sum(1 for l in runs if l["status"] == "agent_error"),
        }
    return out


def _median(values: Sequence[float]) -> float | None:
    return float(median(values)) if values else None


# ------------------------------------------------------------------------ git facts


def first_commit_time(root: Path, path: Path) -> datetime | None:
    rel = path.resolve().relative_to(root).as_posix()
    # The author date: a rebase keeps it, so rebasing the record does not make its runs look older.
    done = er._git(root, "log", "--format=%aI", "--reverse", "--", rel)
    first = done.stdout.split("\n", 1)[0].strip() if done.returncode == 0 else ""
    return datetime.fromisoformat(first) if first else None


def older_than(lines: Sequence[Line], first: datetime | None) -> list[Line]:
    """Lines whose run started before the record was first committed."""
    if first is None:
        return []
    out = []
    for line in lines:
        started = datetime.fromisoformat(str(line["started_at"]))
        if started.tzinfo is None:
            started = started.replace(tzinfo=timezone.utc)
        if started < first:
            out.append(line)
    return out


def changed_instruction_paths(root: Path, bench: Path, record: Mapping[str, Any], directory: Path) -> set[str]:
    """The instruction paths in which the two arms differ: watched paths between the commits, the
    skills one arm removes, and the paths the arms' patches touch."""
    before, after = record["before"], record["after"]
    paths: set[str] = set()
    if before["commit"] != after["commit"]:
        done = er._git(root, "diff", "--name-only", before["commit"], after["commit"])
        if done.returncode != 0:
            raise ReportError(f"git cannot compare {before['commit']} and {after['commit']}: {done.stderr.strip()}")
        watched = effect_guard.read_watched_paths(bench)
        paths |= {p for p in done.stdout.splitlines() if p and _is_watched(p, watched)}
    for skill in set(before["without_skills"]) ^ set(after["without_skills"]):
        paths.add(f"skills/{skill}")
    for side in (before, after):
        if side.get("patch"):
            paths |= _patch_paths(directory / side["patch"])
    return paths


def _is_watched(path: str, watched: Sequence[str]) -> bool:
    return any(path == w or (w.endswith("/") and path.startswith(w)) for w in watched)


def _patch_paths(patch: Path) -> set[str]:
    out: set[str] = set()
    for line in patch.read_text(encoding="utf-8", errors="replace").splitlines():
        if line.startswith(("+++ ", "--- ")):
            name = line[4:].split("\t", 1)[0].strip()
            if name != "/dev/null":
                out.add(name[2:] if name.startswith(("a/", "b/")) else name)
    return out


def _deleted_skills(patch: Path) -> set[str]:
    """The skills whose ``SKILL.md`` the patch deletes (its ``+++`` side is ``/dev/null``)."""
    out: set[str] = set()
    old = None
    for line in patch.read_text(encoding="utf-8", errors="replace").splitlines():
        if line.startswith("--- "):
            old = line[4:].split("\t", 1)[0].strip()
        elif line.startswith("+++ ") and old and line[4:].split("\t", 1)[0].strip() == "/dev/null":
            name = old[2:] if old.startswith("a/") else old
            if PurePosixPath(name).name == "SKILL.md":
                out |= set(skills_in({name}))
    return out


def touches_only_skills(paths: set[str]) -> bool:
    return bool(paths) and all("skills" in PurePosixPath(p).parts for p in paths)


def skills_in(paths: set[str]) -> list[str]:
    """The skill names in instruction paths: the directory right below a ``skills`` directory."""
    names = set()
    for path in paths:
        parts = PurePosixPath(path).parts
        for i, part in enumerate(parts[:-1]):
            if part == "skills":
                names.add(parts[i + 1])
                break
    return sorted(names)


def skills_at(root: Path, bench: Path, commit: str) -> set[str]:
    """The skills a commit holds under the watched instruction paths."""
    watched = effect_guard.read_watched_paths(bench)
    done = er._git(root, "ls-tree", "-r", "--name-only", commit, "--", *watched)
    if done.returncode != 0:
        raise ReportError(f"git cannot list the instruction files of {commit}: {done.stderr.strip()}")
    return set(skills_in({p for p in done.stdout.splitlines() if p and _is_watched(p, watched)}))


def skill_arms(root: Path, bench: Path, record: Mapping[str, Any], directory: Path, skills: Sequence[str]) -> dict[str, str]:
    """Rule 1 (Decision 18, item 2): per skill, the arm whose layer has it.

    An arm has a skill when its commit holds it, its ``without_skills`` does not remove it, and its
    patch does not delete the skill's ``SKILL.md`` (without it the skill cannot load). A patch never
    adds a skill: the layer refuses a patch path it does not install. A skill only the before arm
    has is looked for in the before arm; every other skill (both arms have it, only the after arm
    has it, or neither) in the after arm.
    """
    has = {}
    commits = {arm: record[arm]["commit"] for arm in ARMS}
    held_at = {commit: skills_at(root, bench, commit) for commit in set(commits.values())}
    for arm in ARMS:
        side = record[arm]
        removed = set(side.get("without_skills") or [])
        if side.get("patch"):
            removed |= _deleted_skills(directory / side["patch"])
        has[arm] = held_at[commits[arm]] - removed
    return {s: "before" if s in has["before"] and s not in has["after"] else "after" for s in skills}


def calibration_state(bench: Path, root: Path) -> tuple[bool, float | None, str]:
    """``(calibrated, spread, why not)``: calibrated when ``effect/calibration.yaml`` is valid and the
    A/A and sensitivity records it names are committed."""
    path = bench / CALIBRATION_FILE
    if not path.is_file():
        return False, None, f"no {CALIBRATION_FILE}"
    problems = validate_file(path, bench)
    if problems:
        return False, None, f"{CALIBRATION_FILE} is not valid: {problems[0]}"
    data = load_yaml(path)
    names = [data["a_a"]["record"], data["sensitivity"]["bloated"], data["sensitivity"]["damaged"]]
    files = [bench / er.CHANGES_DIR / n / "record.yaml" for n in names]
    uncommitted = er.uncommitted_problems(root, files)
    if uncommitted:
        return False, None, "; ".join(uncommitted)
    return True, float(data["log_token_spread"]), ""


# ------------------------------------------------------------------------- the report


@dataclass
class Report:
    name: str
    directory: Path
    record: dict
    record_hash: str
    analysis: es.Analysis
    selection: Selection
    lines: list[Line]
    missing: list[tuple[str, int, str]]
    older: list[Line]
    first_commit: datetime | None
    calibrated: bool
    calibration_note: str
    skills: list[str]  # shown with load rates
    exercised: list[str]  # rule 1: named by the record, else those whose files differ between the arms
    skill_arms: dict[str, str]  # rule 1: per exercised skill, the arm whose layer has it
    changed_paths: set[str]
    notes: list[str]
    metrics: dict[str, dict[str, dict[str, Any]]]
    summary: str = ""
    verdict: dict = field(default_factory=dict)


def build(bench: Path, change: str, *, settings: Mapping[str, Any] | None = None) -> Report:
    """Read, check and analyse; raises :class:`er.RefusedError` to refuse. Writes nothing."""
    files = er.locate(bench, change)
    record = er.load_record(files, bench)
    root = er.repo_root(bench)
    problems = er.uncommitted_problems(root, er.record_files_to_commit(files, record))
    if problems:
        raise ReportError(f"record {files.name} is not committed as it is: " + "; ".join(problems)
                          + ". A report covers the committed record only")
    record_hash = er.blob_hash(root, files.path)
    notes = er.check_commits(root, record, committed=True)
    lines = read_lines(files.directory / RESULTS_FILE, files.name)
    check_consistency(lines, record_hash, record)

    selection = select(lines)
    pairs, missing = build_pairs(record, selection.analysed)
    calibrated, spread, calibration_note = calibration_state(bench, root)
    changed = changed_instruction_paths(root, bench, record, files.directory)
    # Decision 3: the skills whose files differ between the arms, unless the record names them.
    named = list(record.get("exercised_skills") or []) or skills_in(changed)
    skills = named or sorted({s for l in lines for s in (l.get("skills_loaded") or {})})
    chosen = {
        "passed_points": float(record["margins"]["passed_points"]), "cost_ratio": float(record["margins"]["cost_ratio"]),
        "alpha": float(record["alpha"]), "seed": int(record["seed"]), "spread": spread or es.DEFAULT_SPREAD,
        **(settings or {}),
    }
    s = es.Settings(**chosen)
    arms = skill_arms(root, bench, record, files.directory, named)
    analysis = es.analyse(pairs, settings=s, stopped=bool(missing), exercised_skills=named,
                          skills_only=touches_only_skills(changed), skill_arms=arms)
    first = first_commit_time(root, files.path)
    groups = {"all tasks": _task_ids(record), "primary tasks": record["tasks"]["primary"],
              "overhead tasks": record["tasks"]["overhead"]}
    metrics = {g: arm_metrics(selection.analysed, t, skills) for g, t in groups.items() if t}
    report = Report(files.name, files.directory, record, record_hash, analysis, selection, lines, missing,
                    older_than(lines, first), first, calibrated, calibration_note, skills, named, arms, changed, notes,
                    metrics)
    report.summary = summary(report)
    report.verdict = verdict_data(report)
    problems = check_verdict(report.verdict)
    if problems:  # a bug here, never the maintainer's record: refuse rather than write a bad file
        raise ReportError("the verdict does not match its format: " + "; ".join(show(str(p)) for p in problems))
    return report


# ----------------------------------------------------------------------- plain words


def summary(report: Report) -> str:
    """The verdict's one sentence why, in plain words, naming the tasks it holds for."""
    a = report.analysis
    m = report.record["margins"]
    on = f"on these {_plural(a.tasks, 'task')}"
    could = _could_have_seen(a)
    p, c = a.passing, a.cost
    if a.verdict == "not exercised":
        looked = set(report.skill_arms.values())
        where = f"any {looked.pop()} run" if len(looked) == 1 else "any run of the arm that has it"
        text = (f"None of the exercised skills ({_names(report.exercised)}) loaded in {where}, "
                f"so this run says nothing about the change {on}.")
    elif a.verdict == "inconclusive (incomplete)":
        why = (f"only {a.complete} of {a.planned} planned pairs are complete, below 90 percent"
               if a.complete < es.COMPLETE_SHARE * a.planned else f"{len(report.missing)} planned runs never ran "
               "(the budget ceiling stopped the run, or it is not finished)")
        text = f"The run is incomplete {on}: {why}."
    elif a.verdict in ("worse", "better"):
        word = "fewer" if a.verdict == "worse" else "more"
        text = (f"The after arm passed {word} primary runs {on}: {_signed(p.difference_points)} points "
                f"(95 percent interval {_points(p.interval95)}), exact test p = {_p(p.p_value)}.")
    elif a.verdict == "same result for less":
        text = (f"Passing stayed within ±{m['passed_points']:g} points and cost fell to {_x(c.ratio)} of before "
                f"(95 percent interval {_ratios(c.interval95)}) {on}.")
    elif a.verdict == "only more expensive":
        quality = (f"passing stayed within ±{m['passed_points']:g} points" if p.outcome == "same" else
                   ("no gain shown; this run could not have seen any passing gain"
                    if (a.smallest.passing_points or 0) > 100 else
                    f"no gain shown; this run could have seen a gain of {_round(a.smallest.passing_points)} points"))
        text = (f"Cost rose to {_x(c.ratio)} of before (95 percent interval {_ratios(c.interval95)}) {on}; {quality}.")
    elif a.verdict == "no difference shown within the margin":
        text = (f"Passing stayed within ±{m['passed_points']:g} points and cost within "
                f"{100 * m['cost_ratio']:g} percent {on}.")
    else:
        text = f"No difference could be shown {on}; {could}."
    return f"{STUB_LABEL}: {text}" if report.selection.stub else text


def _names(names: Sequence[str]) -> str:
    """Skill or path names for the terminal and ``report.md``: text from a run is shown through the one filter."""
    return ", ".join(show(n) for n in names)


def _could_have_seen(a: es.Analysis) -> str:
    bits = []
    if a.smallest.passing_points is not None:
        bits.append(_pass_effect(a.smallest.passing_points))
    if a.smallest.cost_ratio is not None:
        bits.append(f"a cost effect of {_round(100 * a.smallest.cost_ratio)} percent")
    return "this run could have seen " + (" and ".join(bits) if bits else "no effect at all")


def _pass_effect(points: float) -> str:
    if points > 100:
        return f"no pass effect at all (the smallest it could see is {points:.0f} points, above 100)"
    return f"a pass effect of {points:.0f} points"


def _plural(n: int, word: str) -> str:
    return f"{n} {word}{'' if n == 1 else 's'}"


def _round(value: float | None) -> str:
    return "n/a" if value is None else f"{value:.0f}"


def _signed(value: float | None) -> str:
    return "n/a" if value is None else f"{value:+.0f}"


def _p(value: float | None) -> str:
    return "n/a" if value is None else (f"{value:.3g}" if value >= 0.001 else f"{value:.1e}")


def _x(value: float | None) -> str:
    return "n/a" if value is None else f"{value:.2f}x"


def _points(interval: es.Interval | None) -> str:
    return "n/a" if interval is None else f"{interval[0]:+.0f} to {interval[1]:+.0f}"


def _points1(interval: es.Interval | None) -> str:
    """One decimal, rounded outward, so a shown bound inside the margin is inside it."""
    if interval is None:
        return "n/a"
    return f"{math.floor(interval[0] * 10 + 1e-9) / 10:+.1f} to {math.ceil(interval[1] * 10 - 1e-9) / 10:+.1f}"


def _ratios(interval: es.Interval | None) -> str:
    return "n/a" if interval is None else f"{interval[0]:.2f}x to {interval[1]:.2f}x"


def _pct(value: float | None) -> str:
    return "n/a" if value is None else f"{100 * value:.0f}%"


def _num(value: float | None, digits: int = 0) -> str:
    return "n/a" if value is None else f"{value:,.{digits}f}"


def _usd(value: float | None) -> str:
    return "n/a" if value is None else f"USD {value:,.2f}"


# ---------------------------------------------------------------------- verdict.json


def _r(value: float | None) -> float | None:
    """Six significant digits: a tiny ratio stays above zero, as the format requires."""
    return None if value is None else float(f"{float(value):.6g}")


def _ri(interval: es.Interval | None) -> list[float] | None:
    return None if interval is None else [_r(interval[0]), _r(interval[1])]


def verdict_data(report: Report) -> dict[str, Any]:
    a = report.analysis
    rates = {}
    for skill in report.skills:  # the load rate in the arm rule 1 looks at (Decision 18, item 2)
        arm = report.skill_arms.get(skill, "after")
        runs = [l for l in report.selection.analysed if l["arm"] == arm and l["status"] != "infra_error"]
        rates[skill] = _r(sum(1 for l in runs if (l.get("skills_loaded") or {}).get(skill)) / len(runs)) if runs else 0.0
    return {
        "schema": 1,
        "record": report.name,
        "record_hash": report.record_hash,
        "kind": report.record["kind"],
        "before_commit": report.record["before"]["commit"],
        "after_commit": report.record["after"]["commit"],
        "verdict": a.verdict,
        "summary": report.summary,
        "stub": report.selection.stub,
        "calibrated": report.calibrated,
        "pairs": {"planned": a.planned, "complete": a.complete},
        "passing": {
            "outcome": a.passing.outcome, "difference_points": _r(a.passing.difference_points),
            "interval90": _ri(a.passing.interval90), "score_interval90": _ri(a.passing.score_interval90),
            "p_value": _r(a.passing.p_value),
            "after_only": a.passing.after_only, "before_only": a.passing.before_only, "n_pairs": a.passing.n_pairs,
        },
        "cost": {
            "outcome": a.cost.outcome, "ratio": _r(a.cost.ratio), "interval90": _ri(a.cost.interval90),
            "interval95": _ri(a.cost.interval95), "p_value": _r(a.cost.p_value), "n_pairs": a.cost.n_pairs,
        },
        "tokens": {"ratio": _r(a.tokens.ratio), "interval95": _ri(a.tokens.interval95)},
        "smallest_effects": {"passing_points": _r(a.smallest.passing_points), "cost_ratio": _r(a.smallest.cost_ratio)},
        "exercised_skills": rates,
    }


# ------------------------------------------------------------------------- report.md


def render(report: Report) -> str:
    a, r = report.analysis, report.record
    s = a.settings
    out = [f"# Effect report: {report.name}", "", f"**Verdict: {a.verdict}.** {report.summary}", ""]
    if report.selection.stub:
        out += [f"**{STUB_LABEL}.** Every analysed line comes from a stub agent.", ""]
    if not report.calibrated:
        out += [f"**{UNCALIBRATED}** ({show(report.calibration_note)}).", ""]
    out += [f"The result holds for the work these {_plural(a.tasks, 'task')} represent, not for all software tasks. "
            f"Passing is analysed on the {_plural(len(r['tasks']['primary']), 'primary task')}, cost and tokens on "
            f"all {_plural(len(_task_ids(r)), 'task')}.", ""]
    out += [f"- {show(n)}" for n in report.notes]
    out += [
        "## Record", "",
        f"- kind {show(r['kind'])}, tier {show(r['tier'])}; hypothesis: {show(r['hypothesis'])}",
        f"- metric: {show(r['metric']['name'])} should be {show(r['metric']['direction'])}",
        f"- before: {show(r['before']['ref'])} -> {show(r['before']['commit'])}{_variation(r['before'])}",
        f"- after: {show(r['after']['ref'])} -> {show(r['after']['commit'])}{_variation(r['after'])}",
        f"- agent: {show(r['agent']['cli'])} {show(r['agent']['version'])}, model {show(r['agent']['model'])}, "
        f"effort {show(r['agent']['effort'])}",
        f"- {r['repetitions']} repetitions per task and arm; margins ±{s.passed_points:g} points and "
        f"{100 * s.cost_ratio:g} percent cost; alpha {s.alpha:g} ({s.alpha / 2:g} for passing, {s.alpha / 2:g} for cost); seed {s.seed}",
        f"- record hash {report.record_hash}; first committed {report.first_commit.isoformat() if report.first_commit else 'n/a'} (author date)",
        "",
        "## Passing (primary tasks)", "",
        "| pairs | only after passed | only before passed | difference | 95% interval | 90% interval | 90% score interval "
        "| exact McNemar p | outcome |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        f"| {a.passing.n_pairs} | {a.passing.after_only} | {a.passing.before_only} | {_signed(a.passing.difference_points)} points "
        f"| {_points(a.passing.interval95)} | {_points(a.passing.interval90)} | {_points1(a.passing.score_interval90)} "
        f"| {_p(a.passing.p_value)} | {a.passing.outcome} |",
        "",
        f"Passing is `same` only when the 90 percent bootstrap interval and the 90 percent score interval both lie "
        f"within ±{s.passed_points:g} points. With every pair agreeing the bootstrap interval has no width; the score "
        f"interval does, so that takes at least {es.fewest_agreeing_pairs(s.passed_points)} agreeing primary pairs.",
        "",
        "## Cost and tokens, after / before", "",
        "| measure | pairs | ratio | 95% interval | 90% interval | sign-flip p | outcome |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for label, res, outcome in (("cost, all tasks", a.cost, a.cost.outcome), ("tokens, all tasks", a.tokens, "-"),
                                ("cost, overhead tasks", a.overhead_cost, "-")):
        if label.endswith("overhead tasks") and not r["tasks"]["overhead"]:
            continue
        out.append(f"| {label} | {res.n_pairs} | {_x(res.ratio)} | {_ratios(res.interval95)} | {_ratios(res.interval90)} "
                   f"| {_p(res.p_value)} | {outcome} |")
    out += ["", "Ratios are geometric means of the pair ratios; tokens are all four kinds summed. A cost rise on the "
                "overhead tasks is pure overhead: no skill should matter there."]
    if a.cost.without_value:
        out.append(f"{a.cost.without_value} complete pairs have no cost and are left out of the cost analysis.")
    if a.cost.floored or a.tokens.floored:
        out.append(f"Pairs with a zero, counted at the floor (see Method): {a.cost.floored} for cost, "
                   f"{a.tokens.floored} for tokens.")
    d = a.directions
    out += [
        "", "## Smallest detectable effects (80 percent power, observed spread)", "",
        f"- passing: {_round(a.smallest.passing_points)} points on {a.passing.n_pairs} primary pairs"
        + ("; above 100, so no passing effect can be seen" if (a.smallest.passing_points or 0) > 100 else ""),
        f"- cost: {_round(None if a.smallest.cost_ratio is None else 100 * a.smallest.cost_ratio)} percent on {a.cost.n_pairs} pairs",
        "", "## Per task", "",
        f"- passing (primary tasks): better in {d.passing_up}, worse in {d.passing_down}, unchanged in {d.passing_same}",
        f"- cost (all tasks): lower in {d.cost_lower}, higher in {d.cost_higher}, unchanged in {d.cost_same}",
    ]
    if report.skills:
        out += ["", "## Exercised skills, load rate", ""]
        if r.get("exercised_skills"):
            out.append(f"Named by the record: {_names(report.skills)}.")
        elif report.exercised:
            out.append(f"Not named by the record; their files differ between the arms: {_names(report.skills)}.")
        else:
            out.append(f"Not named by the record and no skill file differs; seen in the lines: {_names(report.skills)}.")
        out.append(f"The arms differ in: {_names(sorted(report.changed_paths)) or 'no instruction path'}.")
        if report.exercised and touches_only_skills(report.changed_paths):
            out.append("Rule 1 looks for each skill in the arm that has it: "
                       + ", ".join(f"{show(skill)} looked for in the {arm} arm" for skill, arm in report.skill_arms.items()) + ".")
    for group, metrics in report.metrics.items():
        out += ["", f"## Per arm, {group}", "", "| metric | before | after |", "| --- | --- | --- |"]
        out += [f"| {name} | {fmt(metrics['before'])} | {fmt(metrics['after'])} |" for name, fmt in _metric_rows(report.skills)]
    out += _runs_section(report)
    out += [
        "", "## Method", "",
        f"Pairs are one run per arm of the same task and repetition. Passing: exact McNemar on the discordant pairs. "
        f"Cost and tokens: an exact sign-flip test on the pair log ratios (every sign pattern up to {s.exact_limit} pairs, "
        f"else {s.flips:,} seeded flips). Intervals: stratified bootstrap, repetitions resampled within each task "
        f"(tasks with one complete pair resampled together), {s.resamples:,} resamples with seed {s.seed}. "
        "Passing also has a 90 percent score interval for a paired difference of proportions (Tango 1998) over the "
        "complete primary pairs, found by bisection. "
        "An outcome is `same` when its 90 percent interval lies within the margin (for passing, the bootstrap and the "
        "score interval both), before any test; a direction needs "
        f"p below {s.alpha / 2:g}. A zero counts as half the smallest positive value of its metric (here cost USD "
        f"{a.cost.floor:.4g}, tokens {a.tokens.floor:,.0f}); a timeout or agent error never passes.",
        "",
    ]
    return "\n".join(out)


def _metric_rows(skills: Sequence[str]) -> list[tuple[str, Any]]:
    rows: list[tuple[str, Any]] = [
        ("runs", lambda m: str(m["runs"])),
        ("pass rate", lambda m: _pct(m["pass_rate"])),
        ("pass^k (all repetitions passed)", lambda m: _pct(m["pass_hat_k"])),
        ("pass@k (some repetition passed)", lambda m: _pct(m["pass_at_k"])),
    ]
    for kind in TOKEN_KINDS:
        label = kind.replace("_", " ") if kind != "input" else "fresh input"
        rows.append((f"{label} tokens, median / total",
                     lambda m, k=kind: f"{_num(m['tokens_median'][k])} / {_num(m['tokens_total'][k])}"))
    rows += [
        ("cost, total", lambda m: _usd(m["cost_total"])),
        ("cost per solved run", lambda m: _usd(m["cost_per_solved"])),
        ("turns, median", lambda m: _num(m["turns_median"], 1)),
        ("tool calls, median", lambda m: _num(m["tool_calls_median"], 1)),
        ("wall time, median seconds", lambda m: _num(m["wall_time_median"], 1)),
        ("timeouts / agent errors (not passed)", lambda m: f"{m['timeouts']} / {m['agent_errors']}"),
    ]
    rows += [(f"loaded {show(skill)}", lambda m, s=skill: _pct(m["load_rates"][s])) for skill in skills]
    return rows


def _runs_section(report: Report) -> list[str]:
    a = report.analysis
    sel = report.selection
    out = ["", "## Runs", "", f"- {a.complete} of {a.planned} planned pairs are complete."]
    infra = [l for l in sel.analysed if l["status"] == "infra_error"]
    failed = [l for l in sel.analysed if l["status"] in ("timeout", "agent_error")]
    per_arm = {arm: sum(1 for l in infra if l["arm"] == arm) for arm in ARMS}
    out.append(f"- Infrastructure errors per arm: before {per_arm['before']}, after {per_arm['after']}.")
    if per_arm["before"] != per_arm["after"]:
        out.append("  The arms lost different numbers of runs to infrastructure errors, so the complete pairs may not "
                   "be a fair sample of both arms: read the reasons below before the verdict.")
    if infra:
        out.append(f"- Infrastructure errors, their pairs left out ({len(infra)}):")
        out += [f"  - {show(l['run_id'])} ({show(l['task'])} rep {l['repetition']}, {show(l['arm'])}): {show(l.get('reason', ''))}"
                for l in infra]
    if failed:
        out.append(f"- Agent failures, counted as not passed ({len(failed)}):")
        out += [f"  - {show(l['run_id'])} ({show(l['task'])} rep {l['repetition']}, {show(l['arm'])}): {l['status']}"
                for l in failed]
    if report.missing:
        out.append(f"- Planned runs with no line ({len(report.missing)}): the ceiling stopped the run, or it is not finished:")
        out += [f"  - {show(task)} rep {rep}, {show(arm)}" for task, rep, arm in report.missing]
    if sel.superseded:
        out.append(f"- Lines replaced by a later line for the same run ({len(sel.superseded)}): "
                   + ", ".join(f"line {l.number}" for l in sel.superseded))
    if sel.stub_apart:
        out.append(f"- Stub lines kept apart, not analysed ({len(sel.stub_apart)}): "
                   + ", ".join(show(l["run_id"]) for l in sel.stub_apart))
    if report.older:
        out.append(f"- Lines that started before the record's first commit ({len(report.older)}):")
        out += [f"  - line {l.number}: {show(l['run_id'])} started {show(l['started_at'])}" for l in report.older]
    return out


def _variation(side: Mapping[str, Any]) -> str:
    bits = []
    if side.get("without_skills"):
        bits.append("without skills " + _names(side["without_skills"]))
    if side.get("patch"):
        bits.append(f"patch {show(side['patch'])}")
    return f" ({'; '.join(bits)})" if bits else ""


# ------------------------------------------------------------------------ the command


def write(report: Report) -> tuple[Path, Path]:
    md = report.directory / REPORT_FILE
    js = report.directory / VERDICT_FILE
    md.write_text(render(report), encoding="utf-8")
    js.write_text(json.dumps(report.verdict, indent=2) + "\n", encoding="utf-8")
    return md, js


def _command(args: argparse.Namespace) -> int:
    bench = Path(args.bench_dir).resolve() if args.bench_dir else find_bench_dir()
    try:
        report = build(bench, args.change)
    except er.RefusedError as exc:
        print(f"effect report: refused: {show(exc, keep_newlines=True)}", file=sys.stderr)
        return 1
    except RecordError as exc:
        print(f"effect report: refused: {show(exc.problem, keep_newlines=True)}", file=sys.stderr)
        return 1
    md, js = write(report)
    print(f"verdict: {report.analysis.verdict}")
    print(show(report.summary))
    if not report.calibrated:
        print(UNCALIBRATED)
    print(f"wrote {show(md)} and {show(js)}")
    return 0


def add_parser(subparsers: Any) -> None:
    parser = subparsers.add_parser(
        "report",
        help="pair the runs of a change record and write its one verdict to report.md and verdict.json",
        description="Report an effect run: pair the runs per task and repetition, compute the exact tests, the "
                    "bootstrap intervals and the smallest detectable effects, and write one verdict in plain words.",
    )
    parser.add_argument("--change", required=True, help="the record name (bench/effect/changes/<record>/) or its path")
    parser.add_argument("--bench-dir", help="the bench directory (default: found from the working directory)")
    parser.set_defaults(handler=_command)
