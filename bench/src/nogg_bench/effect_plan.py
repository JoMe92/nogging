"""``nogg-bench effect plan --change <record>`` (design Decisions 7, 8 and 9).

Prints the interleaved schedule, the estimated cost against the required ceiling and the smallest
detectable effects, and writes nothing. It refuses an uncommitted record (unless ``--draft``), a
missing ceiling, an estimate above the ceiling, a model without a price and a commit that does not
exist or, in a draft, does not match its ref.

The schedule and the estimate are plain functions so ``run`` plans exactly what ``plan`` printed.
"""

from __future__ import annotations

import argparse
import math
import random
import sys
from dataclasses import dataclass
from pathlib import Path
from statistics import NormalDist, median
from typing import Any, Mapping, Sequence

from nogg_bench import effect_record as er
from nogg_bench.effect_schema import ARMS, check_calibration
from nogg_bench.effect_text import show
from nogg_bench.prices import Price, load_prices, run_cost
from nogg_bench.records import RecordError, load_yaml, read_jsonl
from nogg_bench.validate import find_bench_dir

DEFAULT_SPREAD = 0.35  # per-run spread of log tokens until a calibration is committed (Decision 9)
POWER = 0.8
CALIBRATION_FILE = "effect/calibration.yaml"


class PlanError(er.RefusedError):
    """The plan cannot be made; the message names the record, model or number to fix."""


# ----------------------------------------------------------------------- schedule


@dataclass(frozen=True)
class Pair:
    index: int
    task: str
    repetition: int
    order: tuple[str, str]


@dataclass(frozen=True)
class Run:
    pair: int
    task: str
    repetition: int
    arm: str
    position: int  # 0 = first of its pair


def schedule(record: Mapping[str, Any]) -> list[Pair]:
    """One pair per task and repetition, the arms of a pair adjacent in a seeded random order, the
    pairs in a seeded random order. Only ``seed``, ``tasks`` and ``repetitions`` matter."""
    rng = random.Random(record["seed"])
    tasks = [*record["tasks"]["primary"], *record["tasks"].get("overhead", [])]
    drawn = []
    for task in tasks:
        for repetition in range(1, record["repetitions"] + 1):
            order = ARMS if rng.random() < 0.5 else ARMS[::-1]
            drawn.append((rng.random(), task, repetition, order))
    drawn.sort(key=lambda d: d[0])
    return [Pair(i, task, rep, order) for i, (_, task, rep, order) in enumerate(drawn)]


def runs(pairs: Sequence[Pair]) -> list[Run]:
    """The runs in execution order: both arms of a pair, then the next pair."""
    return [Run(p.index, p.task, p.repetition, arm, position) for p in pairs for position, arm in enumerate(p.order)]


# ------------------------------------------------------------------------ estimate


@dataclass(frozen=True)
class TaskEstimate:
    usd: float
    source: str
    n: int  # earlier runs behind a measured median, else 0


@dataclass(frozen=True)
class Estimate:
    total: float
    runs: int
    per_task: dict[str, TaskEstimate]


def estimate(record: Mapping[str, Any], tasks: Mapping[str, dict], prices: Mapping[str, Price],
             earlier: Sequence[Mapping[str, Any]]) -> Estimate:
    """The cost of the whole record at list price (Decision 8).

    Per run: the median measured cost of the same task and model in earlier non-stub results; without
    one, the task's own ``estimate`` token counts priced at the record's model.
    """
    model = record["agent"]["model"]
    if model not in prices:
        raise PlanError(f"model {show(model)} has no price in bench/prices.yaml: add its row before planning")
    ids = [*record["tasks"]["primary"], *record["tasks"].get("overhead", [])]
    per_task: dict[str, TaskEstimate] = {}
    for task_id in ids:
        if task_id not in tasks:
            raise PlanError(f"task {show(task_id)} is not under bench/effect/tasks/")
        costs = [
            line["cost_usd"] for line in earlier
            if line.get("task") == task_id and not line.get("stub") and line.get("status") != "infra_error"
            and isinstance(line.get("cost_usd"), (int, float)) and model in (line.get("usage") or {})
        ]
        if costs:
            per_task[task_id] = TaskEstimate(float(median(costs)), f"median of {len(costs)} earlier runs", len(costs))
        else:
            usd, _ = run_cost({model: tasks[task_id]["estimate"]}, prices)
            per_task[task_id] = TaskEstimate(float(usd), "task estimate", 0)
    runs_per_task = 2 * record["repetitions"]
    total = sum(est.usd * runs_per_task for est in per_task.values())
    return Estimate(total, runs_per_task * len(ids), per_task)


def earlier_results(bench: Path) -> list[dict]:
    """Every result line committed under ``effect/changes/*/results.jsonl`` that can be read."""
    lines: list[dict] = []
    for path in sorted((bench / er.CHANGES_DIR).glob("*/results.jsonl")):
        try:
            lines.extend(rec for _, rec in read_jsonl(path) if isinstance(rec, dict))
        except RecordError:
            continue  # `validate` reports it; an unreadable file is not a measurement
    return lines


# -------------------------------------------------------------- detectable effects


@dataclass(frozen=True)
class Effects:
    passing_points: float
    cost_percent: float


def smallest_detectable(*, primary_pairs: int, pairs: int, spread: float = DEFAULT_SPREAD, alpha: float = 0.05) -> Effects:
    """The smallest effects the planned pairs could see at 80 percent power (Decision 9).

    ``(z(1 - a'/2) + z(0.8)) * SE`` with ``a' = alpha / 2``; the passing SE is the worst case
    (p = 0.5 in both arms, ``0.707 / sqrt(n)``), the cost SE that of a pair's log ratio,
    ``sqrt(2) * spread / sqrt(n)``.
    """
    normal = NormalDist()
    factor = normal.inv_cdf(1 - alpha / 4) + normal.inv_cdf(POWER)
    passing = 100 * factor * math.sqrt(0.5 / primary_pairs)
    cost = 100 * (math.exp(factor * math.sqrt(2) * spread / math.sqrt(pairs)) - 1)
    return Effects(passing, cost)


def calibrated_spread(bench: Path) -> float | None:
    """The committed per-run spread of log tokens, None until a calibration file is committed."""
    path = bench / CALIBRATION_FILE
    if not path.is_file():
        return None
    try:
        data = load_yaml(path)
    except RecordError as exc:
        raise PlanError(str(exc.problem)) from exc
    problems = check_calibration(data)
    if problems:
        raise PlanError("\n".join(show(str(p.at(str(path)))) for p in problems))
    return float(data["log_token_spread"])


# ----------------------------------------------------------------------- the command


def _plan(bench: Path, change: str, draft: bool) -> list[str]:
    """The lines ``plan`` prints; raises :class:`PlanError` or :class:`RefusedError` to refuse."""
    files = er.locate(bench, change)
    record = er.load_record(files, bench)
    root = er.repo_root(bench)
    if not draft:
        problems = er.uncommitted_problems(root, er.record_files_to_commit(files, record))
        if problems:
            raise PlanError(f"record {files.name} is not committed as it is: " + "; ".join(problems)
                            + ". Commit it first, or use --draft to plan before committing.")
    notes = er.check_commits(root, record, committed=not draft)
    prices = load_prices(bench / "prices.yaml")
    ids = [*record["tasks"]["primary"], *record["tasks"].get("overhead", [])]
    tasks = er.load_tasks(bench, ids)
    est = estimate(record, tasks, prices, earlier_results(bench))
    ceiling = float(record["budget"]["ceiling_usd"])
    if est.total > ceiling:
        raise PlanError(f"the estimate USD {est.total:.2f} is above the ceiling USD {ceiling:.2f} "
                        f"(budget.ceiling_usd of {files.name}); lower the repetitions or tasks, or raise the ceiling in the record")
    pairs = schedule(record)
    spread = calibrated_spread(bench)
    used = DEFAULT_SPREAD if spread is None else spread
    primary_pairs = len(record["tasks"]["primary"]) * record["repetitions"]
    effects = smallest_detectable(primary_pairs=primary_pairs, pairs=len(pairs), spread=used, alpha=record["alpha"])

    agent = record["agent"]
    out = [
        f"effect plan: {files.name} ({record['kind']}, tier {record['tier']})" + (" [draft: not committed]" if draft else ""),
        f"hypothesis: {record['hypothesis']}",
        f"metric: {record['metric']['name']} should be {record['metric']['direction']}",
        f"before: {record['before']['ref']} -> {record['before']['commit']}" + _variation(record["before"]),
        f"after:  {record['after']['ref']} -> {record['after']['commit']}" + _variation(record["after"]),
        f"agent: {agent['cli']} {agent['version']}, model {agent['model']}, effort {agent['effort']}, "
        f"timebox {agent['timebox_minutes']} min, credential from ${agent['credentials']['env']}",
        *[f"note: {n}" for n in notes],
        "",
        f"schedule: {len(pairs)} pairs, {len(pairs) * 2} runs, seed {record['seed']}",
    ]
    out += [f"  {p.index + 1:>3}. {p.task} rep {p.repetition}: {', '.join(p.order)}" for p in pairs]
    out += ["", f"estimate: USD {est.total:.2f} of ceiling USD {ceiling:.2f} ({100 * est.total / ceiling:.0f} percent), "
                f"at list price for {est.runs} runs"]
    out += [f"  {task}: USD {e.usd:.2f} per run ({e.source})" for task, e in est.per_task.items()]
    out += [
        "",
        f"smallest detectable effects at {POWER * 100:.0f} percent power, alpha {record['alpha'] / 2:g} each "
        f"(spread {used:g} of log tokens per run, {'calibrated' if spread is not None else 'default'}):",
        (f"  passing: {effects.passing_points:.0f} points on {primary_pairs} primary pairs (worst case)"
         + ("; above 100, so no passing effect can be seen" if effects.passing_points > 100 else "")),
        f"  cost:    {effects.cost_percent:.0f} percent on {len(pairs)} pairs",
    ]
    if spread is None:
        out.append("instrument not yet calibrated")
    return out


def _variation(side: Mapping[str, Any]) -> str:
    bits = []
    if side.get("without_skills"):
        bits.append("without skills " + ", ".join(side["without_skills"]))
    if side.get("patch"):
        bits.append(f"patch {side['patch']}")
    return f" ({'; '.join(bits)})" if bits else ""


def _command(args: argparse.Namespace) -> int:
    bench = Path(args.bench_dir).resolve() if args.bench_dir else find_bench_dir()
    try:
        lines = _plan(bench, args.change, args.draft)
    except er.RefusedError as exc:
        print(f"effect plan: refused: {show(exc, keep_newlines=True)}", file=sys.stderr)
        return 1
    except RecordError as exc:
        print(f"effect plan: refused: {show(exc.problem, keep_newlines=True)}", file=sys.stderr)
        return 1
    # Every entry of ``lines`` is one line built from record fields: a control character in a value, a
    # newline included, is shown as an escape, never acted on or taken for a second line.
    print("\n".join(show(line) for line in lines))
    return 0


def add_parser(subparsers: Any) -> None:
    parser = subparsers.add_parser(
        "plan",
        help="print the schedule, the estimated cost and the smallest detectable effects of a change record",
        description="Plan an effect run: nothing is written and nothing is started. The record must be "
                    "committed, with a budget ceiling that the estimate stays under.",
    )
    parser.add_argument("--change", required=True, help="the record name (bench/effect/changes/<record>/) or its path")
    parser.add_argument("--bench-dir", help="the bench directory (default: found from the working directory)")
    parser.add_argument("--draft", action="store_true", help="plan a record that is not committed yet")
    parser.set_defaults(handler=_command)

