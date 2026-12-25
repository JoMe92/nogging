"""The five formats of the effect measurement (change-effect-measurement, design Decisions 6, 9, 10, 11, 15).

Every format carries ``schema: 1`` and refuses unknown keys. Each has one ``check_<kind>``
function that takes already parsed data and returns a list of :class:`Problem`, empty when the
record is valid; nothing here reads a file, so ``run`` and ``report`` can check a record they have
just built before they write it.

| Kind          | Location (relative to the bench directory)                | Checked by              |
| ------------- | --------------------------------------------------------- | ----------------------- |
| effect task   | ``effect/tasks/<id>/task.yaml``                           | :func:`check_effect_task`  |
| change record | ``effect/changes/<record>/record.yaml``                   | :func:`check_record`       |
| result line   | ``effect/changes/<record>/results.jsonl``                 | :func:`check_effect_result` |
| verdict file  | ``effect/changes/<record>/verdict.json``                  | :func:`check_verdict`      |
| calibration   | ``effect/calibration.yaml``                               | :func:`check_calibration`  |

The effect task reuses the impact task's ``environment`` and ``hidden_tests`` blocks by running
the impact task check over them, so the two cannot drift apart; the impact schema itself is not
changed.
"""

from __future__ import annotations

import copy
import re
from datetime import datetime
from typing import Any

from nogg_bench.schema import (
    RUN_STATUSES,
    SIZE_CLASSES,
    Problem,
    _Checker,
    _root,
    check_task,
)

AREAS = ("debugging", "ui", "design-review", "lead-workflow", "planning", "recovery", "neutral")
KINDS = ("effect", "a-a", "sensitivity")
METRICS = ("passed", "cost", "tokens", "turns", "tool_calls", "wall_time")
DIRECTIONS = ("higher", "lower", "same")
AGENT_CLIS = ("claude", "codex")
ARMS = ("before", "after")
TIERS = (1, 2)
PASSING_OUTCOMES = ("same", "better", "worse", "unclear")
COST_OUTCOMES = ("same", "higher", "lower", "unclear")
# Decision 10, in the order the rules apply.
VERDICTS = (
    "not exercised",
    "inconclusive (incomplete)",
    "worse",
    "better",
    "same result for less",
    "only more expensive",
    "no difference shown within the margin",
    "inconclusive",
)

DEFAULT_MARGINS = {"passed_points": 15, "cost_ratio": 0.10}
DEFAULT_ALPHA = 0.05

_SHA = re.compile(r"^[0-9a-f]{40}$")
_SHA256 = re.compile(r"^[0-9a-f]{64}$")
_ENV_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_REF = re.compile(r"^[A-Za-z0-9_./@{}~^+-]+$")
_BEAD = r"[A-Z][A-Z0-9]*-[a-z0-9]+"
_ORIGIN = re.compile(rf"^(?:{_BEAD}|discovery {_BEAD}|(?:PR |pull request )?#\d+|PR #\d+|https?://\S+|synthetic: \S.*)$")
ORIGIN_FORMS = "a Bead ID (SPEC-abc12), 'discovery <Bead ID>', a pull request (PR #12 or its URL), or 'synthetic: <reason>'"
_TOKEN_KINDS = ("input", "output", "cache_read", "cache_write")

_TASK_KEYS = (
    "schema", "id", "area", "skills", "origin", "repo", "base_commit", "reference_commit", "issue",
    "size_class", "estimate", "environment", "hidden_tests",
)
_RECORD_KEYS = (
    "schema", "kind", "hypothesis", "metric", "before", "after", "agent", "prompt", "tasks",
    "repetitions", "margins", "alpha", "budget", "seed", "exercised_skills", "tier",
)
_RESULT_KEYS = (
    "schema", "record", "record_hash", "run_id", "pair", "task", "arm", "repetition", "started_at",
    "ended_at", "wall_clock_seconds", "status", "reason", "passed", "tests", "usage", "cost_usd",
    "turns", "tool_calls", "skills_loaded", "layer_digest", "stub", "diff_stats", "diff_path",
    "agent_cli_version", "image_digest", "bench_commit", "unreadable_lines", "inputs_digest",
)
_VERDICT_KEYS = (
    "schema", "record", "record_hash", "kind", "before_commit", "after_commit", "verdict", "summary",
    "stub", "calibrated", "pairs", "passing", "cost", "tokens", "smallest_effects", "exercised_skills",
)


# --------------------------------------------------------------------- small helpers


def _inside_directory(path: str) -> bool:
    return not (path.startswith("/") or ".." in path.split("/"))


def _optional_number(c: _Checker, obj: Any, path: str, key: str, *, minimum: float = 0.0, maximum: float | None = None,
                     exclusive: bool = False) -> None:
    """A number, or null, or absent."""
    if not isinstance(obj, dict) or obj.get(key) is None:
        return
    value = c.number(obj, path, key, minimum=minimum, exclusive=exclusive)
    if value is not None and maximum is not None and value > maximum:
        c.add(f"{path}.{key}" if path else key, f"must be at most {maximum:g}")


def _interval(c: _Checker, obj: Any, path: str, key: str) -> None:
    """A two-number interval ``[low, high]``, or null, or absent."""
    if not isinstance(obj, dict) or obj.get(key) is None:
        return
    full = f"{path}.{key}"
    value = obj[key]
    if not (isinstance(value, list) and len(value) == 2
            and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in value)):
        c.add(full, "must be a list of two numbers [low, high]")
    elif value[0] > value[1]:
        c.add(full, "must be [low, high] with low at most high")


# ---------------------------------------------------------------------- effect task


def check_effect_task(data: Any, *, dir_name: str | None = None) -> list[Problem]:
    """Validate an effect ``task.yaml`` (Decision 15)."""
    c = _root(data)
    if not isinstance(data, dict):
        return c.problems
    c.unknown_keys(data, "", _TASK_KEYS)
    task_id = c.string(data, "", "id", pattern=re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$"), what="a kebab-case id")
    if task_id and dir_name is not None and task_id != dir_name:
        c.add("id", f"must equal the directory name {dir_name!r} (got {task_id!r})")
    area = c.choice(data, "", "area", AREAS)
    skills = c.string_list(data, "", "skills")
    if area == "neutral" and skills:
        c.add("skills", "a neutral task names no skill: no skill should matter for it")
    elif area is not None and area != "neutral" and skills is not None and not skills:
        c.add("skills", f"a {area} task names the skills that should matter for it")
    c.string(data, "", "origin", pattern=_ORIGIN, what=f"{ORIGIN_FORMS}")
    c.string(data, "", "repo")
    c.string(data, "", "base_commit", pattern=_SHA, what="a full 40-character commit SHA")
    c.string(data, "", "reference_commit", pattern=_SHA, what="a full 40-character commit SHA")
    issue = c.string(data, "", "issue")
    if issue and not _inside_directory(issue):
        c.add("issue", "must be a path inside the task directory")
    c.choice(data, "", "size_class", SIZE_CLASSES)
    estimate = c.mapping(data, "", "estimate")
    if estimate is not None:
        c.unknown_keys(estimate, "estimate", _TOKEN_KINDS)
        for kind in _TOKEN_KINDS:
            c.integer(estimate, "estimate", kind)
    c.problems += _impact_block_problems(data)
    return c.problems


def _impact_block_problems(data: dict) -> list[Problem]:
    """The impact task's checks of ``environment`` and ``hidden_tests``, reused without a copy.

    The two blocks are put into an otherwise valid impact task and only the problems of those two
    blocks are kept, so a rule added to the impact task applies here too.
    """
    proxy: dict[str, Any] = {
        "schema": 1, "id": "proxy", "repo": "proxy", "base_commit": "0" * 40, "language": "proxy",
        "license": "proxy", "issue": "issue.md", "issue_url": "https://proxy.invalid/", "fix_pr_url": "https://proxy.invalid/",
        "issue_closed_at": "2026-01-01", "size_class": "small", "curation": {"status": "example"},
    }
    for key in ("environment", "hidden_tests"):
        if key in data:
            proxy[key] = data[key]
    return [p for p in check_task(proxy) if p.field.split(".")[0].split("[")[0] in ("environment", "hidden_tests")]


# ------------------------------------------------------------------- change record


def check_record(data: Any) -> list[Problem]:
    """Validate a change record ``record.yaml`` (Decision 6)."""
    c = _root(data)
    if not isinstance(data, dict):
        return c.problems
    c.unknown_keys(data, "", _RECORD_KEYS)
    kind = c.choice(data, "", "kind", KINDS)
    c.string(data, "", "hypothesis")
    metric = c.mapping(data, "", "metric")
    if metric is not None:
        c.unknown_keys(metric, "metric", ("name", "direction"))
        c.choice(metric, "metric", "name", METRICS)
        c.choice(metric, "metric", "direction", DIRECTIONS)
    arms_ok = True
    for side in ("before", "after"):
        arms_ok = _check_arm_side(c, data, side) and arms_ok
    _check_agent(c, data)
    prompt = c.string(data, "", "prompt")
    if prompt and not _inside_directory(prompt):
        c.add("prompt", "must be a path inside the record directory")
    _check_tasks(c, data)
    c.integer(data, "", "repetitions", minimum=1)
    margins = c.mapping(data, "", "margins", required=False)
    if margins is not None:
        c.unknown_keys(margins, "margins", ("passed_points", "cost_ratio"))
        if "passed_points" in margins:
            value = c.number(margins, "margins", "passed_points", exclusive=True)
            if value is not None and value > 100:
                c.add("margins.passed_points", "must be at most 100 (percentage points)")
        c.number(margins, "margins", "cost_ratio", exclusive=True) if "cost_ratio" in margins else None
    if "alpha" in data:
        alpha = c.number(data, "", "alpha", exclusive=True)
        if alpha is not None and alpha >= 1:
            c.add("alpha", "must be below 1")
    budget = c.mapping(data, "", "budget")
    if budget is not None:
        c.unknown_keys(budget, "budget", ("ceiling_usd",))
        c.number(budget, "budget", "ceiling_usd", exclusive=True)
    c.integer(data, "", "seed", minimum=0)
    c.string_list(data, "", "exercised_skills", required=False)
    tier = c.integer(data, "", "tier", minimum=1)
    if tier is not None and tier not in TIERS:
        c.add("tier", "must be 1 or 2")
    if arms_ok and kind in KINDS:
        same = _arm_identity(data["before"]) == _arm_identity(data["after"])
        if kind == "a-a" and not same:
            c.add("after", "an a-a record runs the same instruction set twice: after must equal before "
                           "(same commit, without_skills and patch)")
        elif kind != "a-a" and same:
            c.add("after", "is the same instruction set as before (same commit, without_skills and patch): "
                           "an effect record compares two different ones")
    return c.problems


def _arm_identity(side: dict) -> tuple:
    return (side.get("commit"), tuple(side.get("without_skills") or ()), side.get("patch"))


def _check_arm_side(c: _Checker, data: dict, side: str) -> bool:
    """One of ``before``/``after``. True when it is usable for the identity comparison."""
    before = len(c.problems)
    block = c.mapping(data, "", side)
    if block is None:
        return False
    c.unknown_keys(block, side, ("ref", "commit", "without_skills", "patch"))
    ref = c.string(block, side, "ref")
    if ref and (not _REF.match(ref) or ref.startswith("-")):
        c.add(f"{side}.ref", "must be a git ref name")
    c.string(block, side, "commit", pattern=_SHA, what="the full 40-character commit the ref resolved to (quote it in YAML)")
    c.string_list(block, side, "without_skills", required=False)
    patch = c.string(block, side, "patch", required=False)
    if patch and not _inside_directory(patch):
        c.add(f"{side}.patch", "must be a path inside the record directory")
    return len(c.problems) == before


def _check_agent(c: _Checker, data: dict) -> None:
    agent = c.mapping(data, "", "agent")
    if agent is None:
        return
    c.unknown_keys(agent, "agent", ("cli", "version", "model", "effort", "timebox_minutes", "disabled_tools", "credentials"))
    c.choice(agent, "agent", "cli", AGENT_CLIS)
    for key in ("version", "model", "effort"):
        c.string(agent, "agent", key)
    c.integer(agent, "agent", "timebox_minutes", minimum=1)
    c.string_list(agent, "agent", "disabled_tools")
    creds = c.mapping(agent, "agent", "credentials")
    if creds is None:
        return
    c.unknown_keys(creds, "agent.credentials", ("env", "dir"))
    if "dir" in creds:
        # Decision 5: copying a login file into a container can sign the owner out; never read it.
        c.add("agent.credentials.dir", "a credential directory is refused: an effect run takes an environment "
                                       "variable only ({env: CLAUDE_CODE_OAUTH_TOKEN} or an API key variable name)")
    else:
        c.string(creds, "agent.credentials", "env", pattern=_ENV_NAME, what="an environment variable name, not a value")


def _check_tasks(c: _Checker, data: dict) -> None:
    tasks = c.mapping(data, "", "tasks")
    if tasks is None:
        return
    c.unknown_keys(tasks, "tasks", ("primary", "overhead"))
    primary = c.string_list(tasks, "tasks", "primary", non_empty=True)
    overhead = c.string_list(tasks, "tasks", "overhead", required=False)
    for field, names in (("primary", primary), ("overhead", overhead)):
        if names and len(set(names)) != len(names):
            c.add(f"tasks.{field}", "names a task twice")
    if primary and overhead and set(primary) & set(overhead):
        c.add("tasks.overhead", "names a task that is also primary: " + ", ".join(sorted(set(primary) & set(overhead))))


def with_defaults(record: dict) -> dict:
    """A copy of a (valid) record with the documented defaults filled in."""
    full = copy.deepcopy(record)
    full["margins"] = {**DEFAULT_MARGINS, **(full.get("margins") or {})}
    full.setdefault("alpha", DEFAULT_ALPHA)
    full["tasks"] = {"overhead": [], **full["tasks"]}
    for side in ("before", "after"):
        full[side].setdefault("without_skills", [])
    return full


# -------------------------------------------------------------------- result line


def check_effect_result(data: Any) -> list[Problem]:
    """Validate one effect result line (Decision 9: the metrics per run)."""
    c = _root(data)
    if not isinstance(data, dict):
        return c.problems
    c.unknown_keys(data, "", _RESULT_KEYS)
    c.string(data, "", "record")
    c.string(data, "", "record_hash", pattern=_SHA, what="the 40-character git blob hash of record.yaml")
    c.string(data, "", "run_id")
    c.integer(data, "", "pair", minimum=0)
    c.string(data, "", "task")
    c.choice(data, "", "arm", ARMS)
    c.integer(data, "", "repetition", minimum=1)
    start = c.timestamp(data, "", "started_at")
    end = c.timestamp(data, "", "ended_at")
    if isinstance(start, datetime) and isinstance(end, datetime):
        try:
            if end < start:
                c.add("ended_at", "is before started_at")
        except TypeError:
            c.add("ended_at", "started_at and ended_at must both carry a time zone or both not")
    c.number(data, "", "wall_clock_seconds")
    status = c.choice(data, "", "status", RUN_STATUSES)
    infra = status == "infra_error"
    passed = c.boolean(data, "", "passed")
    if infra:
        c.string(data, "", "reason")
        if passed:
            c.add("passed", "must be false when status is infra_error")
    elif "reason" in data:
        c.string(data, "", "reason")

    tests = c.mapping(data, "", "tests")
    if tests is not None:
        c.unknown_keys(tests, "tests", ("fail_to_pass", "pass_to_pass"))
        groups: dict[str, dict] = {}
        for group in ("fail_to_pass", "pass_to_pass"):
            mapping = c.mapping(tests, "tests", group)
            if mapping is None:
                continue
            groups[group] = mapping
            for name, outcome in mapping.items():
                if not isinstance(outcome, bool):
                    c.add(f"tests.{group}.{name}", "must be true or false")
        if not infra and passed is not None and len(groups) == 2:
            if not groups["fail_to_pass"]:
                c.add("tests.fail_to_pass", "must not be empty unless status is infra_error")
            elif passed != all(v is True for g in groups.values() for v in g.values()):
                c.add("passed", "must be true exactly when every fail_to_pass and pass_to_pass check passed")

    usage = c.mapping(data, "", "usage")
    if usage is not None:
        if not usage and not infra:
            c.add("usage", "must name at least one model unless status is infra_error")
        for model, counts in usage.items():
            where = f"usage.{model}"
            if not isinstance(counts, dict):
                c.add(where, "must be a mapping of token counts")
                continue
            c.unknown_keys(counts, where, _TOKEN_KINDS)
            for kind in _TOKEN_KINDS:
                c.integer(counts, where, kind)
    if "cost_usd" not in data:
        c.add("cost_usd", "missing required field")
    elif data["cost_usd"] is None:
        if not infra:
            c.add("cost_usd", "must be a number unless status is infra_error")
    else:
        c.number(data, "", "cost_usd")
    c.integer(data, "", "turns")
    c.integer(data, "", "tool_calls")
    skills = c.mapping(data, "", "skills_loaded")
    for name, loaded in (skills or {}).items():
        if not isinstance(loaded, bool):
            c.add(f"skills_loaded.{name}", "must be true or false")
    c.string(data, "", "layer_digest", pattern=_SHA256, what="the sha256 hex digest of the arm's instruction layer")
    c.boolean(data, "", "stub")

    if "diff_stats" in data:
        stats = data["diff_stats"]
        if stats is None:
            if not infra:
                c.add("diff_stats", "must not be null unless status is infra_error")
        elif not isinstance(stats, dict):
            c.add("diff_stats", "must be a mapping or null")
        else:
            c.unknown_keys(stats, "diff_stats", ("files_changed", "insertions", "deletions"))
            for key in ("files_changed", "insertions", "deletions"):
                c.integer(stats, "diff_stats", key)
    if "diff_path" in data:
        if data["diff_path"] is None:
            if not infra:
                c.add("diff_path", "must not be null unless status is infra_error")
        else:
            c.string(data, "", "diff_path")
    for key in ("agent_cli_version", "image_digest", "bench_commit"):
        if key in data:
            c.string(data, "", key)
    if "unreadable_lines" in data:
        c.integer(data, "", "unreadable_lines")
    if "inputs_digest" in data:  # optional: sha256 over the record's committed prompt, patches and task files
        c.string(data, "", "inputs_digest", pattern=_SHA256, what="the sha256 hex digest of the record's inputs")
    return c.problems


# ------------------------------------------------------------------- verdict file


def check_verdict(data: Any) -> list[Problem]:
    """Validate ``verdict.json`` (Decision 10): one verdict, the numbers behind it, the commits it covers."""
    c = _root(data)
    if not isinstance(data, dict):
        return c.problems
    c.unknown_keys(data, "", _VERDICT_KEYS)
    c.string(data, "", "record")
    c.string(data, "", "record_hash", pattern=_SHA, what="the 40-character git blob hash of record.yaml")
    c.choice(data, "", "kind", KINDS)
    c.string(data, "", "before_commit", pattern=_SHA, what="a full 40-character commit SHA")
    c.string(data, "", "after_commit", pattern=_SHA, what="a full 40-character commit SHA")
    c.choice(data, "", "verdict", VERDICTS)
    c.string(data, "", "summary")
    c.boolean(data, "", "stub")
    c.boolean(data, "", "calibrated")
    pairs = c.mapping(data, "", "pairs")
    if pairs is not None:
        c.unknown_keys(pairs, "pairs", ("planned", "complete"))
        planned = c.integer(pairs, "pairs", "planned")
        complete = c.integer(pairs, "pairs", "complete")
        if planned is not None and complete is not None and complete > planned:
            c.add("pairs.complete", "is more than the planned pairs")
    for name, outcomes in (("passing", PASSING_OUTCOMES), ("cost", COST_OUTCOMES)):
        block = c.mapping(data, "", name)
        if block is None:
            continue
        keys = ("outcome", "p_value", "interval90", "n_pairs")
        # score_interval90 (Decision 18) is optional, so verdict files written before it still validate.
        extra = (("difference_points", "after_only", "before_only", "score_interval90") if name == "passing"
                 else ("ratio", "interval95"))
        c.unknown_keys(block, name, (*keys, *extra))
        c.choice(block, name, "outcome", outcomes)
        _optional_number(c, block, name, "p_value", maximum=1.0)
        _interval(c, block, name, "interval90")
        if "n_pairs" in block:
            c.integer(block, name, "n_pairs")
        if name == "passing":
            _optional_number(c, block, name, "difference_points", minimum=-100.0, maximum=100.0)
            _interval(c, block, name, "score_interval90")
            for key in ("after_only", "before_only"):
                if key in block:
                    c.integer(block, name, key)
        else:
            _optional_number(c, block, name, "ratio", exclusive=True)
            _interval(c, block, name, "interval95")
    tokens = c.mapping(data, "", "tokens", required=False)
    if tokens is not None:
        c.unknown_keys(tokens, "tokens", ("ratio", "interval95"))
        _optional_number(c, tokens, "tokens", "ratio", exclusive=True)
        _interval(c, tokens, "tokens", "interval95")
    effects = c.mapping(data, "", "smallest_effects", required=False)
    if effects is not None:
        c.unknown_keys(effects, "smallest_effects", ("passing_points", "cost_ratio"))
        _optional_number(c, effects, "smallest_effects", "passing_points")
        _optional_number(c, effects, "smallest_effects", "cost_ratio")
    skills = c.mapping(data, "", "exercised_skills", required=False)
    for name, rate in (skills or {}).items():
        if isinstance(rate, bool) or not isinstance(rate, (int, float)) or not 0 <= rate <= 1:
            c.add(f"exercised_skills.{name}", "must be a load rate between 0 and 1")
    return c.problems


# -------------------------------------------------------------------- calibration


def check_calibration(data: Any) -> list[Problem]:
    """Validate ``effect/calibration.yaml`` (Decision 11): the A/A and sensitivity records and the spread."""
    c = _root(data)
    if not isinstance(data, dict):
        return c.problems
    c.unknown_keys(data, "", ("schema", "calibrated_on", "log_token_spread", "a_a", "sensitivity"))
    c.timestamp(data, "", "calibrated_on")
    c.number(data, "", "log_token_spread", exclusive=True)
    a_a = c.mapping(data, "", "a_a")
    if a_a is not None:
        c.unknown_keys(a_a, "a_a", ("record",))
        c.string(a_a, "a_a", "record")
    sensitivity = c.mapping(data, "", "sensitivity")
    if sensitivity is not None:
        c.unknown_keys(sensitivity, "sensitivity", ("bloated", "damaged"))
        c.string(sensitivity, "sensitivity", "bloated")
        c.string(sensitivity, "sensitivity", "damaged")
    return c.problems
