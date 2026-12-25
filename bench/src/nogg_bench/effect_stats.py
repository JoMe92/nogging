"""The statistics and the verdict of an effect report (change-effect-measurement, Decisions 9 and 10).

Nothing here reads a file: :func:`analyse` takes paired runs and returns every number the report
prints and the one verdict, so ``effect simulate`` (TASK-CEM-005) can drive exactly this code with
synthetic pairs. ``stats.py`` stays unchanged; its exact binomial test is the McNemar test here.

The unit is one pair: one run per arm of the same task and repetition. Passing is analysed on the
primary tasks, cost and tokens on all tasks.

- **Passing**: exact McNemar on the discordant pairs (``binomial_two_sided``); the difference is
  the after pass rate minus the before pass rate, in percentage points.
- **Cost and tokens**: per pair the log ratio after/before and an exact sign-flip test on the log
  ratios: every sign pattern up to 16 pairs, else 20,000 seeded random flips. The ratio shown is
  the geometric mean ratio, ``exp(mean log ratio)``.
- **Intervals**: a stratified bootstrap (repetitions resampled within each task), 10,000 seeded
  resamples, percentile intervals: 95 percent for display, 90 percent for equivalence (two
  one-sided tests at 5 percent each).
- **Passing equivalence needs a second interval** (Decision 18, item 1): the 90 percent score
  interval for a paired difference of proportions (Tango 1998) over the complete primary pairs,
  found by bisection. With every pair agreeing the bootstrap has zero width; the score interval
  does not (about ±25 points at 8 pairs, ±12 at 20), so passing is ``same`` only when both lie
  within the margin.
- **Rule 1 looks at the arm that has the skill** (Decision 18, item 2): the caller says per skill
  which arm offered it (``skill_arms``), the after arm unless told otherwise.
- **Smallest detectable effects** at 80 percent power, ``(z(1 - a'/2) + z(0.8)) * SE`` with
  ``a' = alpha / 2``, from the observed spread of the pairs.

Choices the design leaves open, stated once here and in the report:

- A value of zero is floored before its log is taken, at half the smallest positive value of the
  same metric among the complete pairs (at least :data:`COST_FLOOR_USD` or :data:`TOKEN_FLOOR`), so
  a pair with a zero has a finite ratio of the size the data suggest instead of an infinite one; a
  pair with a zero in both arms has a ratio of 1. The result counts such pairs in ``floored``. A
  missing value (None) leaves the pair out of that one metric; the result counts it in
  ``without_value``.
- A task with only one complete pair has nothing to resample within it; such tasks are resampled
  together as one stratum, so their spread is not hidden.
- The observed smallest passing effect is never below what the exact test can ever show: with n
  pairs at least ``k`` discordant pairs all in one direction are needed (7 at 0.025), so it is at
  least ``100 * k / n`` points.
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass, field
from statistics import NormalDist, mean, stdev
from typing import Mapping, Sequence

from nogg_bench.stats import binomial_two_sided

POWER = 0.8
DEFAULT_SPREAD = 0.35  # per-run spread of log tokens until calibrated (Decision 9), for n < 2 only
COST_FLOOR_USD = 0.0001
TOKEN_FLOOR = 1.0
COMPLETE_SHARE = 0.9  # rule 2: fewer than this share of planned pairs complete
_EPS = 1e-9


# ------------------------------------------------------------------------ inputs


@dataclass(frozen=True)
class RunResult:
    """One run that is not an infrastructure error. A timeout or agent error is a run that did not pass."""

    passed: bool
    cost: float | None
    tokens: float | None
    skills_loaded: Mapping[str, bool] = field(default_factory=dict)


@dataclass(frozen=True)
class PairResult:
    """One planned pair; an arm is None when it has no usable run (never run, or an infra error)."""

    task: str
    repetition: int
    primary: bool
    before: RunResult | None
    after: RunResult | None

    @property
    def complete(self) -> bool:
        return self.before is not None and self.after is not None


@dataclass(frozen=True)
class Settings:
    passed_points: float = 15.0
    cost_ratio: float = 0.10
    alpha: float = 0.05
    seed: int = 0
    resamples: int = 10_000
    flips: int = 20_000
    exact_limit: int = 16
    spread: float = DEFAULT_SPREAD


# ----------------------------------------------------------------------- results


Interval = tuple[float, float]


@dataclass(frozen=True)
class PassingResult:
    outcome: str
    n_pairs: int
    after_only: int
    before_only: int
    difference_points: float | None
    interval90: Interval | None
    interval95: Interval | None
    p_value: float
    score_interval90: Interval | None = None  # Tango's score interval, points (Decision 18)


@dataclass(frozen=True)
class RatioResult:
    outcome: str
    n_pairs: int
    without_value: int
    floored: int
    floor: float
    ratio: float | None
    interval90: Interval | None
    interval95: Interval | None
    p_value: float


@dataclass(frozen=True)
class Effects:
    passing_points: float | None
    cost_ratio: float | None  # 0.24 = a 24 percent change


@dataclass(frozen=True)
class Directions:
    """How many tasks moved each way: passing on the primary tasks, cost on all tasks."""

    passing_up: int
    passing_down: int
    passing_same: int
    cost_lower: int
    cost_higher: int
    cost_same: int


@dataclass(frozen=True)
class Analysis:
    verdict: str
    planned: int
    complete: int
    stopped: bool
    tasks: int
    passing: PassingResult
    cost: RatioResult
    tokens: RatioResult
    overhead_cost: RatioResult
    smallest: Effects
    load_rates: dict[str, float]
    not_exercised: bool
    directions: Directions
    settings: Settings


# ------------------------------------------------------------------ exact tests


def mcnemar(after_only: int, before_only: int) -> float:
    """Exact two-sided McNemar p-value on the discordant pairs, through the existing binomial test."""
    return binomial_two_sided(after_only, after_only + before_only)


def sign_flip_p(values: Sequence[float], *, seed: int | str = 0, exact_limit: int = 16, flips: int = 20_000) -> float:
    """Two-sided sign-flip permutation p-value for a mean of zero.

    Under no effect a pair's log ratio is as likely to be positive as negative, so every pattern of
    signs is equally likely. The p-value is the share of patterns whose absolute sum is at least the
    observed one: all ``2**n`` of them up to ``exact_limit`` pairs, else ``flips`` seeded random
    patterns, counted as ``(hits + 1) / (flips + 1)`` so it is never zero.
    """
    values = [float(v) for v in values]
    if not values:
        return 1.0
    observed = abs(sum(values))
    tolerance = _EPS * max(1.0, sum(abs(v) for v in values))
    if len(values) <= exact_limit:
        sums = [0.0]
        for v in values:
            sums = [s + v for s in sums] + [s - v for s in sums]
        return sum(1 for s in sums if abs(s) >= observed - tolerance) / len(sums)
    rng = random.Random(f"{seed}:sign-flip")
    hits = 0
    for _ in range(flips):
        total = sum(v if rng.random() < 0.5 else -v for v in values)
        if abs(total) >= observed - tolerance:
            hits += 1
    return (hits + 1) / (flips + 1)


# ------------------------------------------------------------------ bootstrap


def strata(keyed: Sequence[tuple[str, float]]) -> list[list[float]]:
    """Group values by task; tasks with a single value are pooled into one stratum."""
    groups: dict[str, list[float]] = {}
    for key, value in keyed:
        groups.setdefault(key, []).append(value)
    out = [g for g in groups.values() if len(g) > 1]
    singles = [g[0] for g in groups.values() if len(g) == 1]
    if singles:
        out.append(singles)
    return out


def bootstrap_means(groups: Sequence[Sequence[float]], *, seed: int | str, resamples: int) -> list[float]:
    """Sorted means of ``resamples`` stratified resamples: each group resampled with replacement within itself."""
    groups = [list(g) for g in groups if g]
    n = sum(len(g) for g in groups)
    if n == 0:
        return []
    rng = random.Random(f"{seed}:bootstrap")
    means = []
    for _ in range(resamples):
        total = 0.0
        for g in groups:
            total += sum(rng.choices(g, k=len(g)))
        means.append(total / n)
    means.sort()
    return means


def quantile(ordered: Sequence[float], q: float) -> float:
    """Linear-interpolation quantile of an already sorted sequence."""
    if not ordered:
        raise ValueError("no values")
    pos = q * (len(ordered) - 1)
    low = math.floor(pos)
    high = min(low + 1, len(ordered) - 1)
    return ordered[low] + (ordered[high] - ordered[low]) * (pos - low)


def percentile_interval(ordered: Sequence[float], level: float) -> Interval:
    tail = (1 - level) / 2
    return quantile(ordered, tail), quantile(ordered, 1 - tail)


# ------------------------------------------------------------- score interval


def restricted_before_only(n: int, after_only: int, before_only: int, d: float) -> float:
    """Maximum-likelihood estimate of the before-only probability with the difference held at ``d``.

    Decision 18: ``q = (sqrt(B^2 - 4AC) - B) / (2A)`` with ``A = 2n``,
    ``B = -b - c + (2n - b + c) d`` and ``C = -c d (1 - d)``.
    """
    b, c = after_only, before_only
    a_ = 2 * n
    b_ = -b - c + (2 * n - b + c) * d
    c_ = -c * d * (1 - d)
    return (math.sqrt(max(b_ * b_ - 4 * a_ * c_, 0.0)) - b_) / (2 * a_)


def score_statistic(n: int, after_only: int, before_only: int, d: float) -> float:
    """Tango's ``T(d) = (b - c - n d) / sqrt(n (2q + d (1 - d)))``; infinite where the variance vanishes."""
    numerator = after_only - before_only - n * d
    variance = n * (2 * restricted_before_only(n, after_only, before_only, d) + d * (1 - d))
    if variance <= _EPS * n:
        return 0.0 if abs(numerator) <= _EPS * n else math.copysign(math.inf, numerator)
    return numerator / math.sqrt(variance)


def score_interval(after_only: int, before_only: int, n: int, level: float = 0.90) -> Interval | None:
    """The score interval for a paired difference after minus before (Tango 1998), in points.

    Every ``d`` in [-1, 1] with ``|T(d)| <= z``; ``T`` falls as ``d`` rises, so each bound is found by
    bisection on its side of ``(b - c) / n``. None without pairs.
    """
    if after_only < 0 or before_only < 0 or after_only + before_only > n:
        raise ValueError(f"score_interval needs 0 <= b, c and b + c <= n, got b={after_only}, c={before_only}, n={n}")
    if n <= 0:
        return None
    z = NormalDist().inv_cdf(1 - (1 - level) / 2)
    t = lambda d: score_statistic(n, after_only, before_only, d)  # noqa: E731
    centre = (after_only - before_only) / n

    def root(inside: float, outside: float, beyond) -> float:
        if not beyond(t(outside)):
            return outside  # the interval reaches -1 or +1
        for _ in range(200):
            middle = (inside + outside) / 2
            if beyond(t(middle)):
                outside = middle
            else:
                inside = middle
            if abs(outside - inside) < 1e-12:
                break
        return (inside + outside) / 2

    low = root(centre, -1.0, lambda value: value > z)
    high = root(centre, 1.0, lambda value: value < -z)
    return 100 * low, 100 * high


def fewest_agreeing_pairs(margin_points: float, level: float = 0.90) -> int:
    """The fewest primary pairs, all agreeing, whose score interval ``±z^2 / (n + z^2)`` lies within the margin."""
    z2 = NormalDist().inv_cdf(1 - (1 - level) / 2) ** 2
    if margin_points >= 100:
        return 1
    return max(1, math.ceil(z2 * (100 / margin_points - 1) - _EPS))


# ------------------------------------------------------- smallest detectable effects


def detectable_factor(alpha: float) -> float:
    """``z(1 - a'/2) + z(0.8)`` with ``a' = alpha / 2``: 3.08 at alpha 0.05."""
    normal = NormalDist()
    return normal.inv_cdf(1 - alpha / 4) + normal.inv_cdf(POWER)


def fewest_discordant(alpha: float) -> int:
    """The fewest discordant pairs, all in one direction, that the exact test can call significant."""
    k = 1
    while binomial_two_sided(k, k) >= alpha / 2:
        k += 1
    return k


def smallest_passing_effect(differences: Sequence[int], alpha: float) -> float | None:
    """In points, from the observed spread of the pair differences (-1, 0 or +1)."""
    n = len(differences)
    if n == 0:
        return None
    factor = detectable_factor(alpha)
    se = stdev(differences) / math.sqrt(n) if n >= 2 else math.sqrt(0.5 / n)
    return max(100 * factor * se, 100 * fewest_discordant(alpha) / n)


def smallest_cost_effect(log_ratios: Sequence[float], alpha: float, spread: float = DEFAULT_SPREAD) -> float | None:
    """As a fraction (0.24 = 24 percent), from the observed spread of the pair log ratios."""
    n = len(log_ratios)
    if n == 0:
        return None
    sd = stdev(log_ratios) if n >= 2 else math.sqrt(2) * spread
    return math.exp(detectable_factor(alpha) * sd / math.sqrt(n)) - 1


# ----------------------------------------------------------------- outcomes


def _within(interval: Interval | None, margin: float) -> bool:
    return interval is not None and interval[0] >= -margin - _EPS and interval[1] <= margin + _EPS


def passing_outcome(interval90: Interval | None, p_value: float, after_only: int, before_only: int, *,
                    margin: float, alpha: float, score90: Interval | None) -> str:
    """Decisions 10 and 18: ``same`` when the 90 percent bootstrap interval and the 90 percent score
    interval both lie within the margin, before any test."""
    if _within(interval90, margin) and _within(score90, margin):
        return "same"
    if p_value < alpha / 2 and after_only != before_only:
        return "better" if after_only > before_only else "worse"
    return "unclear"


def cost_outcome(interval90: Interval | None, p_value: float, ratio: float | None, *, margin: float, alpha: float) -> str:
    """Decision 10: ``same`` when the 90 percent interval lies within [1/(1+m), 1+m], before any test."""
    if interval90 is not None and interval90[0] >= 1 / (1 + margin) - _EPS and interval90[1] <= 1 + margin + _EPS:
        return "same"
    if ratio is not None and p_value < alpha / 2 and ratio != 1:
        return "higher" if ratio > 1 else "lower"
    return "unclear"


def verdict_rule(*, not_exercised: bool, complete_share: float, stopped: bool, passing: str, cost: str) -> str:
    """The first of the eight rules of Decision 10 that applies."""
    if not_exercised:
        return "not exercised"
    if complete_share < COMPLETE_SHARE or stopped:
        return "inconclusive (incomplete)"
    if passing == "worse":
        return "worse"
    if passing == "better":
        return "better"
    if passing == "same" and cost == "lower":
        return "same result for less"
    if passing in ("same", "unclear") and cost == "higher":
        return "only more expensive"
    if passing == "same" and cost == "same":
        return "no difference shown within the margin"
    return "inconclusive"


# ----------------------------------------------------------------- the analysis


def zero_floor(pairs: Sequence[PairResult], what: str) -> float:
    """What a zero ``cost`` or ``tokens`` counts as: half the smallest positive value seen, at least the fixed floor."""
    fixed = COST_FLOOR_USD if what == "cost" else TOKEN_FLOOR
    seen = [v for p in pairs for r in (p.before, p.after) if r is not None
            and (v := getattr(r, what)) is not None and v > 0]
    return max(fixed, min(seen) / 2) if seen else fixed


def log_ratio(after: float | None, before: float | None, floor: float) -> float | None:
    """``log(after / before)`` with zeros floored; None when either value is missing."""
    if after is None or before is None:
        return None
    return math.log(max(after, floor) / max(before, floor))


def pass_hat_k(per_task: Mapping[str, Sequence[bool]]) -> float | None:
    """pass^k: the share of tasks where every repetition passed."""
    tasks = [runs for runs in per_task.values() if runs]
    return sum(1 for runs in tasks if all(runs)) / len(tasks) if tasks else None


def pass_at_k(per_task: Mapping[str, Sequence[bool]]) -> float | None:
    """pass@k: the share of tasks where at least one repetition passed."""
    tasks = [runs for runs in per_task.values() if runs]
    return sum(1 for runs in tasks if any(runs)) / len(tasks) if tasks else None


def _passing(pairs: Sequence[PairResult], s: Settings) -> PassingResult:
    primary = [p for p in pairs if p.primary]
    diffs = [int(p.after.passed) - int(p.before.passed) for p in primary]  # type: ignore[union-attr]
    after_only = sum(1 for d in diffs if d > 0)
    before_only = sum(1 for d in diffs if d < 0)
    p_value = mcnemar(after_only, before_only)
    if not diffs:
        return PassingResult("unclear", 0, 0, 0, None, None, None, p_value)
    means = bootstrap_means(strata([(p.task, d) for p, d in zip(primary, diffs)]),
                            seed=f"{s.seed}:passing", resamples=s.resamples)
    i90 = _scale(percentile_interval(means, 0.90), 100)
    i95 = _scale(percentile_interval(means, 0.95), 100)
    score = score_interval(after_only, before_only, len(diffs))
    outcome = passing_outcome(i90, p_value, after_only, before_only, margin=s.passed_points, alpha=s.alpha, score90=score)
    return PassingResult(outcome, len(diffs), after_only, before_only, 100 * mean(diffs), i90, i95, p_value, score)


def _ratio(pairs: Sequence[PairResult], s: Settings, what: str, label: str, floor: float) -> tuple[RatioResult, list[float]]:
    keyed = []
    missing = floored = 0
    for p in pairs:
        after, before = getattr(p.after, what), getattr(p.before, what)
        value = log_ratio(after, before, floor)
        if value is None:
            missing += 1
        else:
            keyed.append((p.task, value))
            floored += (after < floor or before < floor)
    values = [v for _, v in keyed]
    p_value = sign_flip_p(values, seed=f"{s.seed}:{label}", exact_limit=s.exact_limit, flips=s.flips)
    if not values:
        return RatioResult("unclear", 0, missing, floored, floor, None, None, None, p_value), values
    means = bootstrap_means(strata(keyed), seed=f"{s.seed}:{label}", resamples=s.resamples)
    i90 = _exp(percentile_interval(means, 0.90))
    i95 = _exp(percentile_interval(means, 0.95))
    ratio = math.exp(mean(values))
    outcome = cost_outcome(i90, p_value, ratio, margin=s.cost_ratio, alpha=s.alpha)
    return RatioResult(outcome, len(values), missing, floored, floor, ratio, i90, i95, p_value), values


def _directions(pairs: Sequence[PairResult], floor: float) -> Directions:
    by_task: dict[str, list[PairResult]] = {}
    for p in pairs:
        by_task.setdefault(p.task, []).append(p)
    up = down = same = lower = higher = flat = 0
    for task_pairs in by_task.values():
        if task_pairs[0].primary:
            delta = sum(int(p.after.passed) - int(p.before.passed) for p in task_pairs)  # type: ignore[union-attr]
            up, down, same = up + (delta > 0), down + (delta < 0), same + (delta == 0)
        ratios = [r for p in task_pairs if (r := log_ratio(p.after.cost, p.before.cost, floor)) is not None]  # type: ignore[union-attr]
        if ratios:
            total = sum(ratios)
            lower, higher, flat = lower + (total < -_EPS), higher + (total > _EPS), flat + (abs(total) <= _EPS)
    return Directions(up, down, same, lower, higher, flat)


def analyse(pairs: Sequence[PairResult], *, settings: Settings, planned: int | None = None, stopped: bool = False,
            exercised_skills: Sequence[str] = (), skills_only: bool = False,
            skill_arms: Mapping[str, str] | None = None) -> Analysis:
    """Every number of the report and the one verdict, from the planned pairs.

    ``planned`` defaults to ``len(pairs)``; ``stopped`` says the run ended before every pair ran
    (the ceiling, or not finished); ``skills_only`` says the change touches only skills, which
    together with ``exercised_skills`` decides rule 1. ``skill_arms`` names, per skill, the arm
    whose layer has it (``before`` or ``after``; the after arm when not named): rule 1 and the
    load rate look at that arm's runs.
    """
    s = settings
    planned = len(pairs) if planned is None else planned
    complete = [p for p in pairs if p.complete]
    passing = _passing(complete, s)
    cost_floor = zero_floor(complete, "cost")
    cost, cost_values = _ratio(complete, s, "cost", "cost", cost_floor)
    tokens, _ = _ratio(complete, s, "tokens", "tokens", zero_floor(complete, "tokens"))
    overhead_cost, _ = _ratio([p for p in complete if not p.primary], s, "cost", "overhead-cost", cost_floor)
    primary_diffs = [int(p.after.passed) - int(p.before.passed) for p in complete if p.primary]  # type: ignore[union-attr]
    smallest = Effects(smallest_passing_effect(primary_diffs, s.alpha), smallest_cost_effect(cost_values, s.alpha, s.spread))

    runs = {arm: [r for p in pairs if (r := getattr(p, arm)) is not None] for arm in ("before", "after")}
    arms = {skill: (skill_arms or {}).get(skill, "after") for skill in exercised_skills}
    unknown = {skill: arm for skill, arm in arms.items() if arm not in runs}
    if unknown:
        raise ValueError(f"skill_arms must name before or after: {unknown}")
    load_rates = {
        skill: (sum(1 for r in runs[arm] if r.skills_loaded.get(skill)) / len(runs[arm]) if runs[arm] else 0.0)
        for skill, arm in arms.items()
    }
    # Rule 1 needs runs of each arm it looks at: with none, the run is incomplete, not unexercised.
    not_exercised = bool(exercised_skills) and skills_only and all(runs[arm] for arm in arms.values()) and not any(
        r.skills_loaded.get(skill) for skill, arm in arms.items() for r in runs[arm])
    share = len(complete) / planned if planned else 0.0
    verdict = verdict_rule(not_exercised=not_exercised, complete_share=share, stopped=stopped,
                           passing=passing.outcome, cost=cost.outcome)
    return Analysis(
        verdict=verdict, planned=planned, complete=len(complete), stopped=stopped,
        tasks=len({p.task for p in complete}), passing=passing, cost=cost, tokens=tokens,
        overhead_cost=overhead_cost, smallest=smallest, load_rates=load_rates, not_exercised=not_exercised,
        directions=_directions(complete, cost_floor), settings=s,
    )


def _scale(interval: Interval, factor: float) -> Interval:
    return interval[0] * factor, interval[1] * factor


def _exp(interval: Interval) -> Interval:
    return math.exp(interval[0]), math.exp(interval[1])
