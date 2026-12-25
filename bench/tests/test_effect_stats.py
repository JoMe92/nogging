"""The statistics and the verdict rules of the effect report (design Decisions 9 and 10).

Small tests: hand-built pairs, no files. One test per verdict rule, the exact tests against hand
computation, the bootstrap's determinism, pass^k and pass@k, and the margin-before-significance
order at the boundary.
"""

from __future__ import annotations

import itertools
import json
import math
from collections import defaultdict
from fractions import Fraction
from math import comb
from statistics import NormalDist, stdev

import pytest
from conftest import FIXTURES

from nogg_bench import effect_stats as es
from nogg_bench.effect_schema import VERDICTS

FAST = es.Settings(resamples=2000, seed=11)


def run(passed: bool, cost: float | None = 1.0, tokens: float | None = None, loaded: bool = False) -> es.RunResult:
    return es.RunResult(passed, cost, 1000 * cost if tokens is None and cost is not None else tokens,
                        {"skill-x": loaded})


def pairs(spec, *, primary: bool = True, task_prefix: str = "t", reps: int = 2) -> list[es.PairResult]:
    """``spec``: (before passed, after passed, before cost, after cost[, after loaded]) per pair;
    pairs are spread over tasks of ``reps`` repetitions each."""
    out = []
    for i, item in enumerate(spec):
        b_pass, a_pass, b_cost, a_cost, *rest = item
        loaded = rest[0] if rest else True
        out.append(es.PairResult(f"{task_prefix}{i // reps}", i % reps + 1, primary,
                                 run(b_pass, b_cost), run(a_pass, a_cost, loaded=loaded)))
    return out


def noisy(base: float, i: int, spread: float = 0.01) -> float:
    """A deterministic small wobble around ``base``."""
    return base * math.exp(spread * math.sin(7.3 * i + 1.1))


# ------------------------------------------------------------- one test per verdict rule


def test_the_skill_never_loaded_gives_not_exercised_whatever_the_numbers():
    spec = [(False, True, 1.0, 0.5, False)] * 20  # a huge passing gain and a huge saving
    result = es.analyse(pairs(spec), settings=FAST, exercised_skills=["skill-x"], skills_only=True)
    assert result.verdict == "not exercised"
    assert result.load_rates == {"skill-x": 0.0}
    # It needs the change to touch only skills, and the record to name the skill.
    assert es.analyse(pairs(spec), settings=FAST, exercised_skills=["skill-x"], skills_only=False).verdict == "better"
    assert es.analyse(pairs(spec), settings=FAST, exercised_skills=[], skills_only=True).verdict == "better"
    # One after run that loaded it is enough.
    spec[3] = (False, True, 1.0, 0.5, True)
    assert es.analyse(pairs(spec), settings=FAST, exercised_skills=["skill-x"], skills_only=True).verdict == "better"


def test_too_few_pairs_gives_inconclusive_incomplete():
    spec = [(False, True, 1.0, 0.5)] * 20
    full = pairs(spec)
    # 18 of 20 complete is 90 percent: still complete enough.
    cut = [es.PairResult(p.task, p.repetition, p.primary, p.before, None if i < 2 else p.after) for i, p in enumerate(full)]
    assert es.analyse(cut, settings=FAST).verdict == "better"
    cut[2] = es.PairResult(cut[2].task, cut[2].repetition, True, None, cut[2].after)
    result = es.analyse(cut, settings=FAST)
    assert (result.complete, result.planned) == (17, 20)
    assert result.verdict == "inconclusive (incomplete)"
    # Planned pairs that never ran count as missing too, and a stopped run is incomplete.
    assert es.analyse(full[:17], settings=FAST, planned=20).verdict == "inconclusive (incomplete)"
    assert es.analyse(full, settings=FAST, stopped=True).verdict == "inconclusive (incomplete)"


def test_worse_when_the_after_arm_fails_significantly_more():
    spec = [(True, False, 1.0, 1.0)] * 10 + [(True, True, 1.0, 1.0)] * 10
    result = es.analyse(pairs(spec), settings=FAST)
    assert result.passing.outcome == "worse"
    assert (result.passing.after_only, result.passing.before_only) == (0, 10)
    assert result.passing.difference_points == pytest.approx(-50.0)
    assert result.verdict == "worse"


def test_better_when_the_after_arm_passes_significantly_more():
    spec = [(False, True, 1.0, 1.2)] * 10 + [(True, True, 1.0, 1.2)] * 10
    result = es.analyse(pairs(spec), settings=FAST)
    assert result.passing.outcome == "better"
    assert result.passing.p_value == pytest.approx(2 / 2**10)
    # Better passing wins over higher cost: rule 4 comes before rule 6.
    assert result.cost.outcome == "higher"
    assert result.verdict == "better"


def test_a_cheaper_result_of_equal_quality():
    spec = [(True, True, noisy(1.0, i), noisy(0.7, i + 3)) for i in range(20)]
    result = es.analyse(pairs(spec), settings=FAST)
    assert result.passing.outcome == "same"
    assert result.cost.outcome == "lower"
    assert result.cost.ratio == pytest.approx(0.7, rel=0.03)
    assert result.verdict == "same result for less"


def test_only_more_expensive_when_passing_is_unclear_and_cost_rises():
    spec = [(False, True, 1.0, 1.5), (True, False, 1.0, 1.5), (False, True, 1.0, 1.5)] + \
           [(True, True, noisy(1.0, i), noisy(1.5, i)) for i in range(9)]
    result = es.analyse(pairs(spec), settings=FAST)
    assert result.passing.outcome == "unclear"
    assert result.cost.outcome == "higher"
    assert result.verdict == "only more expensive"


def test_only_more_expensive_when_passing_is_the_same():
    spec = [(True, True, noisy(1.0, i), noisy(1.4, i + 5)) for i in range(20)]
    result = es.analyse(pairs(spec), settings=FAST)
    assert (result.passing.outcome, result.cost.outcome) == ("same", "higher")
    assert result.verdict == "only more expensive"


def test_no_difference_shown_within_the_margin_needs_both_equivalences():
    spec = [(i % 3 == 0, i % 3 == 0, noisy(1.0, i), noisy(1.0, i + 2)) for i in range(30)]
    result = es.analyse(pairs(spec), settings=FAST)
    assert (result.passing.outcome, result.cost.outcome) == ("same", "same")
    assert result.verdict == "no difference shown within the margin"


def test_no_significant_difference_is_not_reported_as_equal():
    # The spec's scenario: passing differs by 5 points, its interval runs well past the 15-point
    # margin on both sides, and cost is unchanged. Not significant is not the same as equal.
    up, down, both, neither = (False, True, 1.0, 1.0), (True, False, 1.0, 1.0), (True, True, 1.0, 1.0), (False, False, 1.0, 1.0)
    spec = [up, down] * 5 + [up, both] + [both, neither] * 4  # two repetitions per task
    result = es.analyse(pairs(spec), settings=FAST)
    assert result.passing.difference_points == pytest.approx(5.0)
    low, high = result.passing.interval90
    assert low < -15 < 15 < high
    assert result.passing.outcome == "unclear"
    assert result.cost.outcome == "same"
    assert result.verdict == "inconclusive"
    assert result.smallest.passing_points > 15


def test_every_rule_names_a_verdict_of_the_format():
    seen = set()
    for not_exercised, share, stopped in ((True, 1, False), (False, 0.5, False), (False, 1, True), (False, 1, False)):
        for passing in ("same", "better", "worse", "unclear"):
            for cost in ("same", "higher", "lower", "unclear"):
                seen.add(es.verdict_rule(not_exercised=not_exercised, complete_share=share, stopped=stopped,
                                         passing=passing, cost=cost))
    assert seen == set(VERDICTS)


@pytest.mark.parametrize(("passing", "cost", "verdict"), [
    ("worse", "lower", "worse"),
    ("better", "higher", "better"),
    ("same", "lower", "same result for less"),
    ("unclear", "lower", "inconclusive"),
    ("same", "higher", "only more expensive"),
    ("unclear", "higher", "only more expensive"),
    ("same", "same", "no difference shown within the margin"),
    ("same", "unclear", "inconclusive"),
    ("unclear", "same", "inconclusive"),
    ("unclear", "unclear", "inconclusive"),
])
def test_the_rules_apply_in_order(passing, cost, verdict):
    assert es.verdict_rule(not_exercised=False, complete_share=1.0, stopped=False, passing=passing, cost=cost) == verdict


# ---------------------------------------------------------------------- exact tests


def test_the_sign_flip_p_value_matches_a_hand_enumeration_of_six_pairs():
    values = [0.12, -0.05, 0.3, 0.08, -0.02, 0.21]
    observed = abs(sum(values))
    hits = sum(1 for signs in itertools.product((1, -1), repeat=6)
               if abs(sum(s * v for s, v in zip(signs, values))) >= observed - 1e-12)
    assert es.sign_flip_p(values) == pytest.approx(hits / 64)
    # All six of one sign and distinct: only the observed pattern and its mirror are as extreme.
    assert es.sign_flip_p([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]) == pytest.approx(2 / 64)
    assert es.sign_flip_p([]) == 1.0
    assert es.sign_flip_p([0.0, 0.0]) == 1.0


def test_the_sign_flip_draws_random_patterns_above_sixteen_pairs():
    values = [0.05 * ((i % 5) - 1.5) + 0.03 for i in range(18)]
    exact = es.sign_flip_p(values, exact_limit=18)
    drawn = es.sign_flip_p(values, seed=3)
    assert drawn == es.sign_flip_p(values, seed=3)  # seeded
    assert drawn != es.sign_flip_p(values, seed=4)
    # 20,000 draws: a binomial standard error of at most 0.0036; four of them is a safe tolerance.
    assert abs(drawn - exact) < 4 * math.sqrt(exact * (1 - exact) / 20_000) + 1e-4


def test_the_mcnemar_value_matches_a_hand_computed_binomial():
    # 8 pairs only the after arm passed, 1 only the before arm: 2 * P(X <= 1), X ~ Bin(9, 1/2).
    hand = Fraction(2 * (comb(9, 0) + comb(9, 1)), 2**9)
    assert es.mcnemar(8, 1) == pytest.approx(float(hand)) == pytest.approx(0.0390625)
    assert es.mcnemar(1, 8) == es.mcnemar(8, 1)
    assert es.mcnemar(0, 0) == 1.0
    # Seven discordant pairs, all one way, are the fewest the 0.025 test can call significant.
    assert es.fewest_discordant(0.05) == 7
    assert es.mcnemar(7, 0) < 0.025 <= es.mcnemar(6, 0)


# ------------------------------------------------------------------------- bootstrap


def test_the_bootstrap_is_deterministic_for_one_seed():
    groups = [[0.1, 0.3, -0.2], [0.5, 0.4], [0.0, 0.2, 0.1, -0.1]]
    first = es.bootstrap_means(groups, seed=7, resamples=500)
    assert first == es.bootstrap_means(groups, seed=7, resamples=500)
    assert first != es.bootstrap_means(groups, seed=8, resamples=500)
    assert first == sorted(first) and len(first) == 500
    # A whole analysis is the same for the same seed, to the last digit.
    spec = [(i % 2 == 0, i % 3 == 0, noisy(1.0, i, 0.2), noisy(1.1, i + 1, 0.2)) for i in range(12)]
    one = es.analyse(pairs(spec), settings=FAST)
    assert one == es.analyse(pairs(spec), settings=FAST)


def test_the_bootstrap_resamples_within_each_task():
    # Each task's values are constant: resampling within a task cannot change the mean.
    groups = [[1.0, 1.0, 1.0], [3.0, 3.0]]
    assert es.bootstrap_means(groups, seed=1, resamples=200) == [pytest.approx(1.8)] * 200


def test_tasks_with_one_pair_are_resampled_together():
    keyed = [("a", 1.0), ("a", 2.0), ("b", 5.0), ("c", 7.0)]
    assert es.strata(keyed) == [[1.0, 2.0], [5.0, 7.0]]
    # So single-pair tasks still have a spread: their interval is not a point.
    means = es.bootstrap_means(es.strata([("x", 0.0), ("y", 1.0), ("z", -1.0)]), seed=1, resamples=200)
    assert means[0] < means[-1]


def test_the_interval_is_percentile_based():
    ordered = [float(i) for i in range(101)]
    assert es.percentile_interval(ordered, 0.90) == pytest.approx((5.0, 95.0))
    assert es.percentile_interval(ordered, 0.95) == pytest.approx((2.5, 97.5))


# ---------------------------------------------------------------- pass^k and pass@k


def test_pass_hat_k_and_pass_at_k_on_the_fixture():
    lines = [json.loads(l) for l in
             (FIXTURES / "effect/valid/effect/changes/fixture-record/results.jsonl").read_text().splitlines()]
    per_arm: dict[str, dict[str, list[bool]]] = defaultdict(lambda: defaultdict(list))
    for line in lines:
        per_arm[line["arm"]][line["task"]].append(line["passed"])
    # before: the debugging task passed once in two, the neutral task twice.
    assert es.pass_hat_k(per_arm["before"]) == 0.5
    assert es.pass_at_k(per_arm["before"]) == 1.0
    assert es.pass_hat_k(per_arm["after"]) == 1.0
    assert es.pass_at_k(per_arm["after"]) == 1.0
    assert es.pass_hat_k({"t": [False, False]}) == 0.0 == es.pass_at_k({"t": [False, False]})
    assert es.pass_hat_k({}) is None


# ------------------------------------------------- equivalence before significance


def test_the_margin_comes_before_significance_at_the_boundary():
    # An interval that just touches the margin is within it: same, however small the p-value.
    inside = (-15.0, 15.0)
    assert es.passing_outcome((-15.0, 15.0), 0.0001, 9, 0, margin=15, alpha=0.05, score90=inside) == "same"
    assert es.passing_outcome((-15.0, 15.01), 0.0001, 9, 0, margin=15, alpha=0.05, score90=inside) == "better"
    assert es.passing_outcome((-15.01, 15.0), 0.0001, 0, 9, margin=15, alpha=0.05, score90=inside) == "worse"
    # A direction needs p below half of alpha; exactly half is not enough.
    assert es.passing_outcome((-30.0, 40.0), 0.025, 9, 0, margin=15, alpha=0.05, score90=inside) == "unclear"
    low, high = 1 / 1.1, 1.1
    assert es.cost_outcome((low, high), 0.0001, 1.05, margin=0.10, alpha=0.05) == "same"
    assert es.cost_outcome((low, high + 0.001), 0.0001, 1.05, margin=0.10, alpha=0.05) == "higher"
    assert es.cost_outcome((low - 0.001, high), 0.0001, 0.95, margin=0.10, alpha=0.05) == "lower"
    assert es.cost_outcome((0.8, 1.3), 0.025, 1.1, margin=0.10, alpha=0.05) == "unclear"


def test_a_significant_shift_inside_the_margin_is_same():
    # Every pair 3 percent dearer: significant, but too small to matter.
    spec = [(True, True, noisy(1.0, i, 0.002), noisy(1.03, i, 0.002)) for i in range(20)]
    result = es.analyse(pairs(spec), settings=FAST)
    assert result.cost.p_value < 0.025
    assert result.cost.outcome == "same"


# -------------------------------------------------- ratios with zero or missing values


def test_a_zero_value_is_floored_and_a_missing_one_leaves_the_pair_out():
    assert es.log_ratio(0.0, 0.0, 0.25) == 0.0
    assert es.log_ratio(1.0, 0.0, 0.25) == pytest.approx(math.log(4.0))
    assert es.log_ratio(None, 2.0, 0.25) is None
    spec = [(True, True, 1.0, 1.0)] * 6
    with_zero = pairs(spec)
    with_zero[0] = es.PairResult("t0", 1, True, run(True, 0.0, 0.0), run(True, 0.0, 0.0))
    with_zero[1] = es.PairResult("t0", 2, True, run(True, 1.0), run(True, None, None))
    result = es.analyse(with_zero, settings=FAST)
    assert result.cost.n_pairs == 5 and result.cost.without_value == 1 and result.cost.floored == 1
    assert result.tokens.n_pairs == 5 and result.tokens.without_value == 1
    # Zero in both arms is a ratio of 1, not a gap in the data.
    assert result.cost.ratio == pytest.approx(1.0)


def test_the_floor_follows_the_data_so_one_zero_does_not_swamp_the_ratio():
    # 19 pairs at exactly 1.0x and one pair whose after run cost nothing against 2 USD.
    spec = [(True, True, 2.0, 2.0)] * 19 + [(True, True, 2.0, 0.0)]
    result = es.analyse(pairs(spec), settings=FAST)
    assert result.cost.floor == pytest.approx(1.0)  # half the smallest positive cost
    assert result.cost.floored == 1
    assert result.cost.ratio == pytest.approx(math.exp(math.log(0.5) / 20))  # about 0.97x, not 0.61x
    assert es.zero_floor([], "cost") == es.COST_FLOOR_USD
    tiny = pairs([(True, True, 0.00001, 0.00001)])
    assert es.zero_floor(tiny, "cost") == es.COST_FLOOR_USD  # never below the fixed floor


def test_no_after_run_is_incomplete_not_unexercised():
    full = pairs([(False, True, 1.0, 0.5, False)] * 10)
    none_after = [es.PairResult(p.task, p.repetition, p.primary, p.before, None) for p in full]
    result = es.analyse(none_after, settings=FAST, exercised_skills=["skill-x"], skills_only=True)
    assert result.not_exercised is False
    assert result.verdict == "inconclusive (incomplete)"


# -------------------------------------------------------------- smallest effects


def test_the_smallest_effects_come_from_the_observed_spread():
    assert es.detectable_factor(0.05) == pytest.approx(3.08, abs=0.01)
    ratios = [0.2, -0.1, 0.3, 0.0, 0.1, -0.2, 0.25, 0.05]
    expected = math.exp(es.detectable_factor(0.05) * stdev(ratios) / math.sqrt(8)) - 1
    assert es.smallest_cost_effect(ratios, 0.05) == pytest.approx(expected)
    # Passing: never below what the exact test can show (7 discordant of n pairs).
    assert es.smallest_passing_effect([0] * 50, 0.05) == pytest.approx(100 * 7 / 50)
    diffs = [1, -1] * 25
    assert es.smallest_passing_effect(diffs, 0.05) == pytest.approx(
        100 * es.detectable_factor(0.05) * stdev(diffs) / math.sqrt(50))
    assert es.smallest_passing_effect([], 0.05) is None
    assert es.smallest_cost_effect([], 0.05) is None
    # One pair: the plan's worst case and default spread.
    assert es.smallest_cost_effect([0.1], 0.05) == pytest.approx(math.exp(3.0816 * math.sqrt(2) * 0.35) - 1, rel=1e-3)


def test_per_task_directions_are_counted():
    spec = [(False, True, 1.0, 0.8), (False, True, 1.0, 0.8), (True, False, 1.0, 1.2), (True, False, 1.0, 1.2),
            (True, True, 1.0, 1.0), (True, True, 1.0, 1.0)]
    d = es.analyse(pairs(spec), settings=FAST).directions
    assert (d.passing_up, d.passing_down, d.passing_same) == (1, 1, 1)
    assert (d.cost_lower, d.cost_higher, d.cost_same) == (1, 1, 1)


def test_passing_is_analysed_on_the_primary_tasks_and_cost_on_all():
    primary = pairs([(True, True, 1.0, 1.0)] * 4)
    overhead = pairs([(False, True, 1.0, 2.0)] * 4, primary=False, task_prefix="o")
    result = es.analyse(primary + overhead, settings=FAST)
    assert result.passing.n_pairs == 4 and result.passing.after_only == 0
    assert result.cost.n_pairs == 8
    assert result.overhead_cost.n_pairs == 4 and result.overhead_cost.ratio == pytest.approx(2.0)


# ------------------------------------------- the score interval (Decision 18, item 1)


Z2 = NormalDist().inv_cdf(0.95) ** 2


@pytest.mark.parametrize(("n", "bound"), [(8, 25.3), (16, 14.5), (18, 13.1), (20, 11.9), (48, 5.3)])
def test_the_score_interval_with_zero_discordant_pairs_matches_decision_18(n, bound):
    low, high = es.score_interval(0, 0, n)
    assert (low, high) == (pytest.approx(-bound, abs=0.05), pytest.approx(bound, abs=0.05))
    # The closed form for b = c = 0: plus or minus z squared over (n + z squared).
    assert high == pytest.approx(100 * Z2 / (n + Z2), abs=1e-6) == pytest.approx(-low, abs=1e-6)


@pytest.mark.parametrize(("n", "after_only", "before_only", "low", "high"), [
    (20, 1, 0, -7.5, 19.6),
    (20, 0, 1, -19.6, 7.5),
    (20, 1, 1, -15.7, 15.7),
    (20, 2, 2, -18.8, 18.8),
    (18, 0, 7, -58.0, -20.7),
    (48, 6, 6, -12.4, 12.4),
    (48, 10, 10, -15.5, 15.5),
])
def test_the_score_interval_matches_the_hand_values_of_decision_18(n, after_only, before_only, low, high):
    assert es.score_interval(after_only, before_only, n) == (pytest.approx(low, abs=0.05), pytest.approx(high, abs=0.05))


def test_the_restricted_estimate_matches_its_numerical_maximum():
    # Decision 18 checked the closed form against a numerical maximisation of the restricted likelihood.
    assert es.restricted_before_only(20, 3, 1, 0.05) == pytest.approx(0.069569, abs=1e-6)
    assert es.restricted_before_only(48, 10, 12, 0.02) == pytest.approx(0.219892, abs=1e-6)
    assert es.restricted_before_only(8, 0, 0, 0.1) == 0.0
    assert es.restricted_before_only(8, 0, 0, -0.1) == pytest.approx(0.1)


def test_the_fewest_agreeing_pairs_follow_the_margin():
    assert es.fewest_agreeing_pairs(15.0) == 16
    assert es.fewest_agreeing_pairs(10.0) == 25
    assert es.score_interval(0, 0, 16)[1] <= 15 < es.score_interval(0, 0, 15)[1]


def test_the_score_interval_at_its_edges():
    assert es.score_interval(0, 0, 0) is None
    for bad in ((-1, 0, 5), (0, -1, 5), (3, 3, 5)):
        with pytest.raises(ValueError, match="b \\+ c <= n"):
            es.score_interval(*bad)
    # Every pair only before passed: the interval reaches -100 points.
    low, high = es.score_interval(0, 10, 10)
    assert low == pytest.approx(-100.0) and -100 < high < 0
    low, high = es.score_interval(10, 0, 10)
    assert 0 < low < 100 and high == pytest.approx(100.0)


def test_the_score_interval_is_the_second_condition_at_the_boundary():
    # Zero-width bootstrap (every pair agrees) is not enough on its own.
    assert es.passing_outcome((0.0, 0.0), 1.0, 0, 0, margin=15, alpha=0.05, score90=(-25.3, 25.3)) == "unclear"
    assert es.passing_outcome((0.0, 0.0), 1.0, 0, 0, margin=15, alpha=0.05, score90=(-15.0, 15.0)) == "same"
    assert es.passing_outcome((0.0, 0.0), 1.0, 0, 0, margin=15, alpha=0.05, score90=(-15.0, 15.01)) == "unclear"
    assert es.passing_outcome((0.0, 0.0), 1.0, 0, 0, margin=15, alpha=0.05, score90=(-15.01, 15.0)) == "unclear"
    # A score interval within the margin does not rescue a bootstrap interval outside it.
    assert es.passing_outcome((-16.0, 10.0), 1.0, 0, 0, margin=15, alpha=0.05, score90=(-10.0, 10.0)) == "unclear"
    assert es.passing_outcome((0.0, 0.0), 1.0, 0, 0, margin=15, alpha=0.05, score90=None) == "unclear"


def _agreeing(n: int) -> list[es.PairResult]:
    return pairs([(i % 2 == 0, i % 2 == 0, noisy(1.0, i, 0.002), noisy(1.0, i + 2, 0.002)) for i in range(n)])


def test_agreeing_pairs_alone_do_not_show_the_same():
    result = es.analyse(_agreeing(8), settings=FAST)
    assert result.passing.interval90 == (0.0, 0.0)  # the bootstrap alone would say same
    assert result.passing.score_interval90 == (pytest.approx(-25.3, abs=0.05), pytest.approx(25.3, abs=0.05))
    assert (result.passing.outcome, result.cost.outcome) == ("unclear", "same")
    assert result.verdict == "inconclusive"


def test_enough_agreeing_pairs_show_the_same():
    result = es.analyse(_agreeing(20), settings=FAST)
    assert result.passing.score_interval90 == (pytest.approx(-11.9, abs=0.05), pytest.approx(11.9, abs=0.05))
    assert (result.passing.outcome, result.cost.outcome) == ("same", "same")
    assert result.verdict == "no difference shown within the margin"


def test_the_score_interval_covers_the_complete_primary_pairs_only():
    primary = _agreeing(20)
    overhead = pairs([(False, True, 1.0, 1.0)] * 6, primary=False, task_prefix="o")
    incomplete = [es.PairResult("t99", 1, True, run(True), None)]
    result = es.analyse(primary + overhead + incomplete, settings=FAST)
    assert result.passing.score_interval90 == es.score_interval(0, 0, 20)


# ------------------------------------- rule 1 looks at the arm that has the skill (item 2)


def _loaded_in(before_loaded: list[bool], after_loaded: list[bool]) -> list[es.PairResult]:
    return [es.PairResult(f"t{i // 2}", i % 2 + 1, True,
                          es.RunResult(False, 1.0, 1000.0, {"skill-x": b}), es.RunResult(True, 0.5, 500.0, {"skill-x": a}))
            for i, (b, a) in enumerate(zip(before_loaded, after_loaded))]


def test_a_removed_skill_is_looked_for_where_it_is_installed():
    some_before = _loaded_in([False] * 9 + [True] + [False] * 10, [False] * 20)
    none_before = _loaded_in([False] * 20, [False] * 20)
    kw = dict(settings=FAST, exercised_skills=["skill-x"], skills_only=True)
    result = es.analyse(some_before, skill_arms={"skill-x": "before"}, **kw)
    assert result.not_exercised is False and result.verdict == "better"
    assert result.load_rates == {"skill-x": pytest.approx(0.05)}
    result = es.analyse(none_before, skill_arms={"skill-x": "before"}, **kw)
    assert result.verdict == "not exercised"


def test_a_skill_both_arms_have_is_looked_for_in_the_after_arm():
    loaded_before_only = _loaded_in([True] * 20, [False] * 20)
    kw = dict(settings=FAST, exercised_skills=["skill-x"], skills_only=True)
    assert es.analyse(loaded_before_only, **kw).verdict == "not exercised"
    assert es.analyse(loaded_before_only, skill_arms={"skill-x": "after"}, **kw).verdict == "not exercised"
    loaded_after = _loaded_in([False] * 20, [False] * 19 + [True])
    assert es.analyse(loaded_after, **kw).verdict == "better"


def test_an_arm_without_runs_is_incomplete_not_unexercised():
    full = _loaded_in([False] * 10, [False] * 10)
    no_before = [es.PairResult(p.task, p.repetition, p.primary, None, p.after) for p in full]
    result = es.analyse(no_before, settings=FAST, exercised_skills=["skill-x"], skills_only=True,
                        skill_arms={"skill-x": "before"})
    assert result.not_exercised is False
    assert result.verdict == "inconclusive (incomplete)"


def test_an_unknown_arm_for_a_skill_is_refused():
    with pytest.raises(ValueError, match="skill-x"):
        es.analyse(_agreeing(4), settings=FAST, exercised_skills=["skill-x"], skills_only=True,
                   skill_arms={"skill-x": "middle"})
