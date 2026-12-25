"""``nogg-bench effect simulate``: the verdict code against simulated pairs of known effects.

Small tests: seeded draws through the report's own ``analyse`` with few bootstrap resamples and
sign-flips (injected), so each test stays under a second. Nothing here starts an agent or a container.
"""

from __future__ import annotations

import random
import shutil

import pytest
from conftest import FIXTURES

from nogg_bench import cli
from nogg_bench import effect_simulate as sim
from nogg_bench import effect_stats as es

VALID = FIXTURES / "effect" / "valid"
FAST = es.Settings(resamples=25, flips=100)
SHAPE = sim.DEFAULT_SHAPE  # 50 pairs, all primary


def verdicts(scenario: sim.Scenario, draws: int, shape: sim.Shape = SHAPE, seed: int = 1) -> list[es.Analysis]:
    return sim.run_draws(shape, scenario, settings=FAST, draws=draws, seed=seed)


def test_no_effect_raises_few_false_alarms():
    draws = 60
    claims = sum(1 for a in verdicts(sim.Scenario("no-effect"), draws) if a.verdict in sim.CLAIMS)
    assert claims / draws <= FAST.alpha + sim.tolerance(FAST.alpha, draws)


def test_a_known_effect_is_detected():
    """A cost effect of twice the printed smallest effect, and 40 passing points on 50 pairs."""
    draws = 15
    smallest = sim.smallest_detectable(primary_pairs=50, pairs=50, spread=FAST.spread, alpha=FAST.alpha)
    ratio = 1 + 2 * smallest.cost_percent / 100
    cost = verdicts(sim.Scenario("cost", cost_ratio=ratio), draws)
    assert sum(1 for a in cost if a.cost.outcome == "higher") / draws >= 0.8


@pytest.mark.parametrize("before, after, expected", [(0.4, 0.8, "better"), (0.8, 0.4, "worse")])
def test_a_passing_effect_of_40_points_is_seen_in_the_right_direction(before, after, expected):
    draws = 15
    results = verdicts(sim.Scenario("pass", pass_before=before, pass_after=after), draws)
    assert sum(1 for a in results if a.verdict == expected) / draws >= 0.8


def test_the_skill_never_loaded_gives_not_exercised_in_every_repetition():
    results = verdicts(sim.Scenario("never", loaded=False), 10)
    assert [a.verdict for a in results] == ["not exercised"] * 10
    assert all(a.load_rates == {sim.SKILL: 0.0} for a in results)


def test_the_same_seed_draws_the_same_pairs_and_another_seed_does_not():
    a = sim.draw_pairs(SHAPE, sim.Scenario("x"), 0.35, random.Random("1:x:0"))
    assert a == sim.draw_pairs(SHAPE, sim.Scenario("x"), 0.35, random.Random("1:x:0"))
    assert a != sim.draw_pairs(SHAPE, sim.Scenario("x"), 0.35, random.Random("2:x:0"))
    assert len(a) == SHAPE.pairs


def test_the_pairs_follow_the_cost_ratio_and_the_spread():
    pairs = sim.draw_pairs(sim.Shape(20, 20, 10), sim.Scenario("c", cost_ratio=2.0), 0.35, random.Random(3))
    logs = [es.log_ratio(p.after.cost, p.before.cost, 1e-9) for p in pairs]
    mean = sum(logs) / len(logs)
    sd = (sum((v - mean) ** 2 for v in logs) / (len(logs) - 1)) ** 0.5
    assert mean == pytest.approx(0.693, abs=0.05)
    assert sd == pytest.approx(2 ** 0.5 * 0.35, abs=0.05)
    assert sum(not p.primary for p in pairs) == 200


def test_a_rate_over_its_bound_is_missed_and_names_its_rule():
    over = sim.Check("no effect: share of verdicts 3 to 6 at most alpha plus the Monte Carlo tolerance", "no effect", 20, 100, 0.1, True)
    under = sim.Check("cost effect of twice the smallest", "cost", 70, 100, 0.8, False)
    printed_only = sim.Check("pass effect", "pass", 1, 100, 0.8, False, enforced=False, note="printed only")
    assert not over.ok and not under.ok and printed_only.ok
    text = "\n".join(sim.render(SHAPE, [over, under, printed_only], {"smallest_cost_percent": 24.0, "smallest_pass_points": 31.0},
                               settings=FAST, draws=100, seed=0, source="test"))
    assert "MISSED" in text and "rule: no effect: share of verdicts 3 to 6" in text and "Do not loosen a bound" in text
    assert "Monte Carlo tolerance" in text


def test_the_command_prints_every_rate_and_the_tolerance(capsys):
    code = cli.main(["effect", "simulate", "--draws", "20", "--resamples", "40", "--flips", "100", "--seed", "4"])
    out = capsys.readouterr().out
    assert code == 0, out
    for needle in ("Monte Carlo tolerance", "no effect", "cost higher", "verdict better", "verdict worse",
                   "verdict not exercised", "every primary pair agrees, 50 primary pairs: passing same: 100.0 percent",
                   "every rate is within its bound"):
        assert needle in out


def test_the_command_for_a_record_uses_its_shape_and_prints_the_plan_effects(tmp_path, capsys):
    bench = tmp_path / "bench"
    shutil.copytree(VALID / "effect", bench / "effect")
    code = cli.main(["effect", "simulate", "--bench-dir", str(bench), "--change", "fixture-record",
                     "--draws", "20", "--resamples", "40", "--flips", "100"])
    out = capsys.readouterr().out
    assert code in (0, 1), out
    assert "record fixture-record" in out
    assert "1 primary and 1 overhead tasks x 2 repetitions = 4 pairs (2 primary)" in out
    assert "seed 7" in out and "margins 15 points and 0.1" in out
    assert "printed only: the plan has 2 primary pairs" in out


def test_an_unknown_record_is_refused(tmp_path, capsys):
    (tmp_path / "bench").mkdir()
    assert cli.main(["effect", "simulate", "--bench-dir", str(tmp_path / "bench"), "--change", "nope"]) == 1
    assert "refused" in capsys.readouterr().err


# ---------------------------------------- the agreeing-pairs case and the calibration shapes


def _agreeing_check(shape: sim.Shape, draws: int = 6) -> sim.Check:
    checks, _ = sim.operating_characteristics(shape, settings=FAST, draws=draws, seed=2)
    (check,) = [c for c in checks if c.rule.startswith("every primary pair agrees")]
    return check


def test_agreeing_pairs_are_drawn_with_equal_passing_in_every_pair():
    pairs = sim.draw_pairs(sim.Shape(10, 2, 3), sim.Scenario("agree", agree=True), 0.35, random.Random(5))
    assert all(p.before.passed == p.after.passed for p in pairs)
    assert {p.before.passed for p in pairs} == {True, False}
    # The flag leaves every other draw as it was: the same seed gives the same costs.
    plain = sim.draw_pairs(sim.Shape(10, 2, 3), sim.Scenario("agree"), 0.35, random.Random(5))
    assert [(p.before, p.after.cost) for p in pairs] == [(p.before, p.after.cost) for p in plain]


def test_at_8_agreeing_pairs_passing_is_never_same():
    check = _agreeing_check(sim.Shape(4, 0, 2))
    assert check.at_most and check.bound == 0.0 and check.hits == 0 and check.ok
    assert "16" in check.rule  # the fewest agreeing primary pairs that can show the same at 15 points


def test_at_20_agreeing_pairs_passing_can_be_same():
    check = _agreeing_check(sim.Shape(10, 0, 2))
    assert not check.at_most and check.bound == 1.0 and check.hits == check.draws and check.ok


@pytest.mark.parametrize("name", ["a-a", "bloated", "damaged"])
def test_every_check_holds_on_the_calibration_shapes(name):
    shape = sim.CALIBRATION_SHAPES[name]
    checks, _ = sim.operating_characteristics(shape, settings=FAST, draws=12, seed=3)
    assert [c.rule for c in checks if not c.ok] == []
    assert any(c.rule.startswith("every primary pair agrees") for c in checks)

