"""``nogg-bench effect simulate``: the verdict code checked against pairs of known effects
(change-effect-measurement, Decision 11 item 1, requirement "The instrument is checked before it is trusted").

Synthetic pairs are drawn from known pass probabilities and log-normal token counts and go through
:func:`nogg_bench.effect_stats.analyse` unchanged, the same call ``effect report`` makes. Over seeded
draws it prints the operating characteristics:

- **no effect**: the share of verdicts worse, better, same result for less and only more expensive
  (rules 3 to 6) is at most ``alpha`` plus a Monte Carlo tolerance;
- **a cost effect** of twice the smallest cost effect that ``plan`` prints: cost ``higher`` in at
  least 80 percent of the draws;
- **a passing effect** of 40 points, up and down: ``better`` or ``worse`` in the right direction in
  at least 80 percent of the draws (a bound only from 50 primary pairs on, where Decision 11 states it);
- **a skill that never loaded**: ``not exercised`` in every draw;
- **every primary pair agrees** (both arms pass, or both fail; Decision 18, item 1): passing is
  ``same`` in no draw below the fewest agreeing pairs whose score interval fits the margin (16 at
  15 points), and in every draw from there on.

:data:`CALIBRATION_SHAPES` are the three calibration records of Decision 18 (A/A, bloated, damaged
at 5 repetitions), on which the same checks hold.

A rate that misses its bound is never loosened here: the command exits 1 and names the rule, for a
blocking discovery on the Bead. ``--change <record>`` takes the shape (tasks, repetitions), the
margins, ``alpha``, the seed and the calibrated spread from a planned record; nothing is written.

Choices stated here and in the output: a run's tokens are ``exp(N(mu, spread))``, its cost is
proportional to its tokens, so a pair's log ratio has the spread ``sqrt(2) * spread`` that ``plan``
assumes; every task has one difficulty (a logit offset, standard deviation :data:`DIFFICULTY`)
shared by both arms, so pairs of one task are not independent coins; the bootstrap and sign-flip
counts are smaller than a report's (they are settings of the analysis, injectable) so that a
simulation takes seconds, and the output says so.
"""

from __future__ import annotations

import argparse
import math
import random
import sys
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any, Sequence

from nogg_bench import effect_record as er
from nogg_bench import effect_stats as es
from nogg_bench.effect_plan import DEFAULT_SPREAD, calibrated_spread, smallest_detectable
from nogg_bench.effect_record import RecordError
from nogg_bench.validate import find_bench_dir

CLAIMS = ("worse", "better", "same result for less", "only more expensive")  # rules 3 to 6
DETECTION = 0.8
PASS_EFFECT = 0.4  # 40 points (Decision 11)
PASS_BOUND_PAIRS = 50  # the pairs on which Decision 11 states the passing bound
DIFFICULTY = 0.5
PRICE_PER_TOKEN = 1e-5
SKILL = "simulated-skill"
DEFAULT_DRAWS = 200
DEFAULT_RESAMPLES = 300
DEFAULT_FLIPS = 1000
TOLERANCE_SES = 3  # the Monte Carlo tolerance is this many standard errors


@dataclass(frozen=True)
class Shape:
    primary: int  # primary tasks
    overhead: int  # overhead tasks
    repetitions: int

    @property
    def pairs(self) -> int:
        return (self.primary + self.overhead) * self.repetitions

    @property
    def primary_pairs(self) -> int:
        return self.primary * self.repetitions


DEFAULT_SHAPE = Shape(primary=10, overhead=0, repetitions=5)  # one skill at tier 2: 50 pairs
CALIBRATION_SHAPES = {  # Decision 18: the A/A and the two sensitivity records
    "a-a": Shape(primary=24, overhead=6, repetitions=2),
    "bloated": Shape(primary=4, overhead=6, repetitions=2),
    "damaged": Shape(primary=6, overhead=0, repetitions=5),
}


@dataclass(frozen=True)
class Scenario:
    """What is true in the draws: pass probabilities per arm, the cost ratio after/before, whether the
    skill loads, and whether every pair agrees (the after run passes exactly when the before run does)."""

    name: str
    pass_before: float = 0.6
    pass_after: float = 0.6
    cost_ratio: float = 1.0
    loaded: bool = True
    agree: bool = False


@dataclass(frozen=True)
class Check:
    """One operating characteristic against its bound; ``rule`` is what a blocking discovery names."""

    rule: str
    statement: str
    hits: int
    draws: int
    bound: float
    at_most: bool  # True: the rate must be at most the bound, else at least
    enforced: bool = True
    note: str = ""

    @property
    def rate(self) -> float:
        return self.hits / self.draws if self.draws else 0.0

    @property
    def ok(self) -> bool:
        return not self.enforced or (self.rate <= self.bound + 1e-12 if self.at_most else self.rate >= self.bound - 1e-12)


def tolerance(alpha: float, draws: int) -> float:
    """The Monte Carlo tolerance: three standard errors of a rate of ``alpha`` over ``draws`` draws."""
    return TOLERANCE_SES * math.sqrt(alpha * (1 - alpha) / draws)


# ------------------------------------------------------------------------ drawing


def _logit(p: float) -> float:
    p = min(max(p, 1e-6), 1 - 1e-6)
    return math.log(p / (1 - p))


def _sigmoid(x: float) -> float:
    return 1 / (1 + math.exp(-x))


def draw_pairs(shape: Shape, scenario: Scenario, spread: float, rng: random.Random) -> list[es.PairResult]:
    """One synthetic run: every (task, repetition) pair of the shape, drawn from the scenario."""
    pairs = []
    tasks = [(f"primary-{i}", True) for i in range(shape.primary)] + [(f"overhead-{i}", False) for i in range(shape.overhead)]
    shift = math.log(scenario.cost_ratio)
    for task, primary in tasks:
        difficulty = rng.gauss(0, DIFFICULTY)
        base = rng.gauss(10, 0.5)  # a task's usual size; it cancels in a pair's ratio
        for repetition in range(1, shape.repetitions + 1):
            before_tokens = math.exp(base + rng.gauss(0, spread))
            after_tokens = math.exp(base + shift + rng.gauss(0, spread))
            before = es.RunResult(rng.random() < _sigmoid(_logit(scenario.pass_before) + difficulty),
                                  before_tokens * PRICE_PER_TOKEN, before_tokens)
            after_passed = rng.random() < _sigmoid(_logit(scenario.pass_after) + difficulty)  # drawn either way
            after = es.RunResult(before.passed if scenario.agree else after_passed,
                                 after_tokens * PRICE_PER_TOKEN, after_tokens, {SKILL: scenario.loaded})
            pairs.append(es.PairResult(task, repetition, primary, before, after))
    return pairs


def run_draws(shape: Shape, scenario: Scenario, *, settings: es.Settings, draws: int, seed: int) -> list[es.Analysis]:
    """``draws`` seeded syntheses, each analysed by the report's own code with its own seed."""
    out = []
    for i in range(draws):
        rng = random.Random(f"{seed}:{scenario.name}:{i}")
        pairs = draw_pairs(shape, scenario, settings.spread, rng)
        out.append(es.analyse(pairs, settings=replace(settings, seed=seed * 1_000_003 + i),
                              exercised_skills=[SKILL], skills_only=True))
    return out


# ------------------------------------------------------------------- the checks


def operating_characteristics(shape: Shape, *, settings: es.Settings, draws: int, seed: int) -> tuple[list[Check], dict[str, Any]]:
    """Every check of Decision 11 item 1, and the numbers the output states about the cost scenario."""
    s = settings
    spread = s.spread
    smallest = smallest_detectable(primary_pairs=shape.primary_pairs, pairs=shape.pairs, spread=spread, alpha=s.alpha)
    ratio = 1 + 2 * smallest.cost_percent / 100  # twice the printed smallest effect
    go = lambda scenario: run_draws(shape, scenario, settings=s, draws=draws, seed=seed)  # noqa: E731

    none = go(Scenario("no-effect"))
    cost = go(Scenario("cost", cost_ratio=ratio))
    better = go(Scenario("pass-up", pass_before=0.6 - PASS_EFFECT / 2, pass_after=0.6 + PASS_EFFECT / 2))
    worse = go(Scenario("pass-down", pass_before=0.6 + PASS_EFFECT / 2, pass_after=0.6 - PASS_EFFECT / 2))
    unloaded = go(Scenario("never-loaded", loaded=False))
    agreeing = go(Scenario("agreeing", agree=True))

    bound = s.alpha + tolerance(s.alpha, draws)
    enforced = shape.primary_pairs >= PASS_BOUND_PAIRS
    note = "" if enforced else f"printed only: the plan has {shape.primary_pairs} primary pairs, the bound is stated from {PASS_BOUND_PAIRS}"
    count = lambda results, test: sum(1 for a in results if test(a))  # noqa: E731
    checks = [
        Check("no effect: share of verdicts 3 to 6 at most alpha plus the Monte Carlo tolerance",
              "no effect: a verdict that claims an effect", count(none, lambda a: a.verdict in CLAIMS), draws, bound, True),
        Check("cost effect of twice the smallest: cost higher in at least 80 percent",
              f"cost ratio {ratio:.2f} (twice the smallest cost effect): cost higher",
              count(cost, lambda a: a.cost.outcome == "higher"), draws, DETECTION, False),
        Check("pass effect of 40 points: better in at least 80 percent",
              f"passing up {PASS_EFFECT * 100:.0f} points: verdict better",
              count(better, lambda a: a.verdict == "better"), draws, DETECTION, False, enforced, note),
        Check("pass effect of 40 points: worse in at least 80 percent",
              f"passing down {PASS_EFFECT * 100:.0f} points: verdict worse",
              count(worse, lambda a: a.verdict == "worse"), draws, DETECTION, False, enforced, note),
        Check("a skill never loaded: not exercised in every repetition",
              "skill never loaded: verdict not exercised",
              count(unloaded, lambda a: a.verdict == "not exercised"), draws, 1.0, False),
        _agreeing_check(shape, agreeing, s, draws),
    ]
    return checks, {"smallest_cost_percent": smallest.cost_percent, "smallest_pass_points": smallest.passing_points, "ratio": ratio}


def _agreeing_check(shape: Shape, results: Sequence[es.Analysis], s: es.Settings, draws: int) -> Check:
    """Every primary pair agrees: the bootstrap has zero width, so only the score interval decides."""
    fewest = es.fewest_agreeing_pairs(s.passed_points)
    same = sum(1 for a in results if a.passing.outcome == "same")
    if shape.primary_pairs < fewest:
        return Check(f"every primary pair agrees: passing same in no draw below {fewest} primary pairs",
                     f"every primary pair agrees, {shape.primary_pairs} primary pairs: passing same", same, draws, 0.0, True)
    return Check(f"every primary pair agrees: passing same in every draw from {fewest} primary pairs on",
                 f"every primary pair agrees, {shape.primary_pairs} primary pairs: passing same", same, draws, 1.0, False)


def render(shape: Shape, checks: Sequence[Check], facts: dict[str, Any], *, settings: es.Settings, draws: int, seed: int,
           source: str) -> list[str]:
    s = settings
    out = [
        f"effect simulate: {source}",
        f"shape: {shape.primary} primary and {shape.overhead} overhead tasks x {shape.repetitions} repetitions "
        f"= {shape.pairs} pairs ({shape.primary_pairs} primary)",
        f"settings: alpha {s.alpha:g}, margins {s.passed_points:g} points and {s.cost_ratio:g}, "
        f"spread {s.spread:g} of log tokens per run, seed {seed}",
        f"draws: {draws} per scenario, bootstrap {s.resamples} and sign-flips {s.flips} per analysis "
        f"(a report uses 10000 and 20000, so the p-values here carry a little more noise)",
        f"smallest effects that plan prints: cost {facts['smallest_cost_percent']:.0f} percent, "
        f"passing {facts['smallest_pass_points']:.0f} points (worst case)",
        f"Monte Carlo tolerance: {tolerance(s.alpha, draws) * 100:.1f} points "
        f"({TOLERANCE_SES} standard errors of a rate of {s.alpha * 100:g} percent over {draws} draws)",
        "",
    ]
    for c in checks:
        bound = f"at most {c.bound * 100:.1f} percent" if c.at_most else f"at least {c.bound * 100:.0f} percent"
        state = "ok" if c.ok else "MISSED"
        out.append(f"  {c.statement}: {c.rate * 100:.1f} percent ({c.hits} of {c.draws}); need {bound}: {state}"
                   + (f" ({c.note})" if c.note else ""))
    missed = [c for c in checks if not c.ok]
    out.append("")
    if missed:
        out.append(f"{len(missed)} rate(s) miss their bound; the instrument is not trusted until planning decides. "
                   "Do not loosen a bound: record a blocking discovery naming each rule:")
        out += [f"  rule: {c.rule}" for c in missed]
    else:
        out.append("every rate is within its bound")
    return out


# ----------------------------------------------------------------------- the command


def _command(args: argparse.Namespace) -> int:
    bench = Path(args.bench_dir).resolve() if args.bench_dir else find_bench_dir()
    if min(args.draws, args.resamples, args.flips) < 1:
        print("effect simulate: refused: --draws, --resamples and --flips must be at least 1", file=sys.stderr)
        return 1
    try:
        if args.change:
            files = er.locate(bench, args.change)
            record = er.load_record(files, bench)
            shape = Shape(len(record["tasks"]["primary"]), len(record["tasks"].get("overhead", [])), int(record["repetitions"]))
            spread = calibrated_spread(bench)
            settings = es.Settings(
                passed_points=float(record["margins"]["passed_points"]), cost_ratio=float(record["margins"]["cost_ratio"]),
                alpha=float(record["alpha"]), spread=DEFAULT_SPREAD if spread is None else spread,
                resamples=args.resamples, flips=args.flips)
            seed = int(record["seed"]) if args.seed is None else args.seed
            source = f"record {files.name} ({'calibrated' if spread is not None else 'default'} spread)"
        else:
            shape, settings = DEFAULT_SHAPE, es.Settings(resamples=args.resamples, flips=args.flips)
            seed = 0 if args.seed is None else args.seed
            source = "the default plan (one skill at tier 2), no record"
    except (er.RefusedError, RecordError) as exc:
        print(f"effect simulate: refused: {getattr(exc, 'problem', exc)}", file=sys.stderr)
        return 1
    checks, facts = operating_characteristics(shape, settings=settings, draws=args.draws, seed=seed)
    print("\n".join(render(shape, checks, facts, settings=settings, draws=args.draws, seed=seed, source=source)))
    return 0 if all(c.ok for c in checks) else 1


def add_parser(subparsers: Any) -> None:
    parser = subparsers.add_parser(
        "simulate",
        help="check the verdict against simulated pairs of known effects and print its false-alarm and detection rates",
        description="Draw seeded synthetic pairs from known pass probabilities and log-normal token counts, run them "
                    "through the report's statistics and verdict code, and print the false-alarm and detection rates. "
                    "Exit 1 when a rate misses its bound. Writes nothing; starts no agent.",
    )
    parser.add_argument("--change", help="take shape, margins, alpha, seed and calibrated spread from this planned record "
                                         "(its name under bench/effect/changes/ or its path)")
    parser.add_argument("--bench-dir", help="the bench directory (default: found from the working directory)")
    parser.add_argument("--draws", type=int, default=DEFAULT_DRAWS, help=f"seeded draws per scenario (default {DEFAULT_DRAWS})")
    parser.add_argument("--resamples", type=int, default=DEFAULT_RESAMPLES, help=f"bootstrap resamples per analysis (default {DEFAULT_RESAMPLES})")
    parser.add_argument("--flips", type=int, default=DEFAULT_FLIPS, help=f"sign-flip draws per analysis (default {DEFAULT_FLIPS})")
    parser.add_argument("--seed", type=int, help="the seed (default: the record's, else 0)")
    parser.set_defaults(handler=_command)
