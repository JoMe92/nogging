"""Project `tier_overrides`: validation and resolution, pure and offline.

`.nogging/config.json` may carry `tier_overrides.<tier>.<agent>` (agent `claude`, `codex` or `pi`)
with `model`, `effort` or both, at least one (change console-settings-and-polish, design Decision 1;
Pi joined with pi-harness-parity Decision 5, its effort being a thinking level).
The override replaces the model or the effort of the tier entry it names after the installed table
is read; it never changes the table. scripts/nogg and the Console's settings verb share these rules.
"""
from __future__ import annotations

import re
from typing import Any, Iterable, Mapping

OVERRIDE_AGENTS = ("claude", "codex", "pi")
OVERRIDE_KEYS = ("model", "effort")
MODEL_MAX_LENGTH = 120
# A model name: a letter or digit, then letters, digits and `. _ : / @ + -`, at most 120 characters.
# No quote, backtick, backslash, `$`, `;`, space or control character can reach a Bead title, a
# description or a kickoff. console/server/actions.js MODEL_NAME holds the same pattern.
MODEL_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,119}")


def model_problem(model: Any) -> str | None:
    """Why `model` is not an acceptable model string, else None. The reason never repeats the
    rejected value, so no answer or log echoes it."""
    if not isinstance(model, str) or not model:
        return "must be a non-empty model name"
    if len(model) > MODEL_MAX_LENGTH:
        return f"must be at most {MODEL_MAX_LENGTH} characters"
    if not MODEL_NAME.fullmatch(model):
        return ("must start with a letter or digit and hold only letters, digits and the characters "
                ". _ : / @ + -")
    return None


def effort_problem(effort: Any, allowed: Iterable[str]) -> str | None:
    """Why `effort` is outside the set `allowed` for its agent, else None."""
    allowed = tuple(allowed)
    if not isinstance(effort, str) or effort not in allowed:
        return f"{effort!r} is not one of {', '.join(allowed)}"
    return None


def override_errors(block: Any, tiers: Iterable[str], efforts: Mapping[str, Iterable[str]]) -> list[str]:
    """Every reason `block` is not a valid `tier_overrides` value, each naming the key."""
    tiers = tuple(tiers)
    where = "tier_overrides"
    if not isinstance(block, dict):
        return [f"{where}: must be an object"]
    errors: list[str] = []
    for tier in sorted(block):
        if tier not in tiers:
            errors.append(f"{where}: unknown tier {tier!r}; choose one of {', '.join(tiers)}")
            continue
        agents = block[tier]
        tier_where = f"{where}.{tier}"
        if not isinstance(agents, dict):
            errors.append(f"{tier_where}: must be an object")
            continue
        for agent in sorted(agents):
            agent_where = f"{tier_where}.{agent}"
            if agent not in OVERRIDE_AGENTS:
                if agent == "antigravity":
                    errors.append(f"{agent_where}: not allowed; Antigravity carries effort in its "
                                  "model name and is not overridden here")
                else:
                    errors.append(f"{tier_where}: unknown agent {agent!r}; choose claude, codex or pi")
                continue
            value = agents[agent]
            if not isinstance(value, dict):
                errors.append(f"{agent_where}: must be an object")
                continue
            for key in sorted(set(value) - set(OVERRIDE_KEYS)):
                errors.append(f"{agent_where}: unknown key {key!r}")
            if not any(key in value for key in OVERRIDE_KEYS):
                errors.append(f"{agent_where}: empty entry; give 'model', 'effort' or both")
                continue
            if "model" in value:
                problem = model_problem(value["model"])
                if problem:
                    errors.append(f"{agent_where}.model: {problem}")
            if "effort" in value:
                problem = effort_problem(value["effort"], efforts[agent])
                if problem:
                    errors.append(f"{agent_where}.effort: {problem}")
    return errors


def override_count(block: Any) -> int:
    """The number of overridden tier and agent entries; an entry with both keys counts once."""
    if not isinstance(block, dict):
        return 0
    return sum(len(agents) for agents in block.values() if isinstance(agents, dict))


def override_for(overrides: Any, tier: str, agent: str) -> dict[str, str]:
    """The `model` and `effort` the project overrides for one tier and agent (possibly none)."""
    entry = ((overrides or {}).get(tier) or {}).get(agent) if agent in OVERRIDE_AGENTS else None
    return {key: entry[key] for key in OVERRIDE_KEYS if isinstance(entry, dict) and key in entry}


def apply_override(table_entry: Mapping[str, Any], override: Mapping[str, str]) -> dict[str, Any]:
    """The effective model and effort of one Claude, Codex or Pi tier entry with its sources
    (`table` or `project`) and the table's own values; the table entry is never changed."""
    table_model = table_entry.get("model")
    table_effort = table_entry.get("effort")
    return {
        "model": override.get("model", table_model),
        "model_source": "project" if "model" in override else "table",
        "table_model": table_model,
        "effort": override.get("effort", table_effort),
        "effort_source": "project" if "effort" in override else "table",
        "table_effort": table_effort,
    }
