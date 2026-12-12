"""Project `tier_overrides`: validation and resolution, pure and offline.

`.nogging/config.json` may carry `tier_overrides.<tier>.<agent>` (agent `claude`, `codex` or `pi`)
with `model`, `effort` or both, at least one (change console-settings-and-polish, design Decision 1;
Pi joined with pi-harness-parity Decision 5, its effort being a thinking level).
The override replaces the model or the effort of the tier entry it names after the installed table
is read; it never changes the table. scripts/nogg and the Console's settings verb share these rules.

A Pi entry also takes `providers`, an ordered list of Pi provider IDs, and `rows`, a `{model, effort}`
row per provider ID that adds or replaces a table row (pi-harness-parity Decision 19). With two or
more providers a launch takes the first one whose credential Pi reports ready (`pi_selection`, with
the readiness check injected); one provider, or none, launches without a check.
"""
from __future__ import annotations

import re
from typing import Any, Callable, Iterable, Mapping

OVERRIDE_AGENTS = ("claude", "codex", "pi")
OVERRIDE_KEYS = ("model", "effort")
# A Pi entry's further keys: the provider order and the project's provider rows.
PI_ORDER_KEYS = ("providers", "rows")
PI_ROW_KEYS = ("model", "effort")
# A Pi provider ID as Pi names it (`zai`, `openai-codex`, `zai-coding-cn`); scripts/nogg checks the
# table's provider IDs with the same pattern.
PI_PROVIDER_ID = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")
# What `pi auth check` reports, plus `unknown` for a timeout or an unrecognised answer.
PI_PROVIDER_STATES = ("ready", "not_ready", "invalid", "unknown")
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
            keys = OVERRIDE_KEYS + (PI_ORDER_KEYS if agent == "pi" else ())
            for key in sorted(set(value) - set(keys)):
                errors.append(f"{agent_where}: unknown key {key!r}")
            if not any(key in value for key in keys):
                errors.append(f"{agent_where}: empty entry; give 'model', 'effort' or both"
                              + (", or 'providers' and 'rows'" if agent == "pi" else ""))
                continue
            if agent == "pi":
                errors.extend(_pi_order_shape_errors(value, agent_where, efforts[agent]))
            if "model" in value:
                problem = model_problem(value["model"])
                if problem:
                    errors.append(f"{agent_where}.model: {problem}")
            if "effort" in value:
                problem = effort_problem(value["effort"], efforts[agent])
                if problem:
                    errors.append(f"{agent_where}.effort: {problem}")
    return errors


def _provider_problem(provider: Any) -> str | None:
    if not isinstance(provider, str) or not PI_PROVIDER_ID.fullmatch(provider):
        return "must be a Pi provider ID (lowercase letters, digits and '-', e.g. zai)"
    return None


def _pi_order_shape_errors(value: Mapping[str, Any], where: str, levels: Iterable[str]) -> list[str]:
    """The shape of a Pi entry's `providers` and `rows`; rows a listed provider lacks are
    `pi_order_errors`' finding, because they depend on the table."""
    errors: list[str] = []
    if "providers" in value:
        order = value["providers"]
        if not isinstance(order, list) or not order:
            errors.append(f"{where}.providers: must be a non-empty list of Pi provider IDs, in order")
        else:
            for index, provider in enumerate(order):
                problem = _provider_problem(provider)
                if problem:
                    errors.append(f"{where}.providers[{index}]: {problem}")
                elif order.index(provider) != index:
                    errors.append(f"{where}.providers[{index}]: {provider!r} is listed twice")
    if "rows" in value:
        rows = value["rows"]
        if not isinstance(rows, dict) or not rows:
            errors.append(f"{where}.rows: must be an object of {{model, effort}} rows keyed by Pi "
                          "provider ID")
            return errors
        for provider in sorted(rows):
            row_where = f"{where}.rows.{provider}"
            problem = _provider_problem(provider)
            if problem:
                errors.append(f"{where}.rows: key {provider!r} {problem}")
                continue
            row = rows[provider]
            if not isinstance(row, dict):
                errors.append(f"{row_where}: must be an object with 'model' and 'effort'")
                continue
            for key in sorted(set(row) - set(PI_ROW_KEYS)):
                errors.append(f"{row_where}: unknown key {key!r}")
            for key in PI_ROW_KEYS:
                if key not in row:
                    errors.append(f"{row_where}: missing key {key!r}")
            if "model" in row:
                problem = model_problem(row["model"])
                if problem:
                    errors.append(f"{row_where}.model: {problem}")
            if "effort" in row:
                problem = effort_problem(row["effort"], levels)
                if problem:
                    errors.append(f"{row_where}.effort: {problem}")
    return errors


def pi_table_rows(table_entry: Mapping[str, Any] | None) -> dict[str, dict[str, Any]]:
    """The table's rows of one Pi tier, keyed by provider: the default row first, then the
    entry's further `providers` rows."""
    if not isinstance(table_entry, Mapping) or not isinstance(table_entry.get("provider"), str):
        return {}
    rows = {table_entry["provider"]: {"model": table_entry.get("model"),
                                      "effort": table_entry.get("effort")}}
    extra = table_entry.get("providers")
    for provider, row in (extra.items() if isinstance(extra, Mapping) else ()):
        if isinstance(row, Mapping):
            rows.setdefault(provider, {"model": row.get("model"), "effort": row.get("effort")})
    return rows


def pi_rows(table_entry: Mapping[str, Any] | None, override: Mapping[str, Any] | None
            ) -> dict[str, dict[str, Any]]:
    """Every row of one Pi tier with its source: the table's, then the project's `rows`, which add a
    provider or replace a table row whole."""
    rows = {provider: dict(row, source="table") for provider, row in pi_table_rows(table_entry).items()}
    project = (override or {}).get("rows")
    for provider, row in (project.items() if isinstance(project, Mapping) else ()):
        if isinstance(row, Mapping):
            rows[provider] = {"model": row.get("model"), "effort": row.get("effort"), "source": "project"}
    return rows


def pi_order(table_entry: Mapping[str, Any] | None, override: Mapping[str, Any] | None
             ) -> tuple[list[str], str]:
    """`(order, source)` of one Pi tier: the project's `providers` (source `project`), else the
    table's default provider alone (source `table`)."""
    order = (override or {}).get("providers")
    if isinstance(order, list) and order:
        return list(order), "project"
    default = table_entry.get("provider") if isinstance(table_entry, Mapping) else None
    return ([default] if isinstance(default, str) else []), "table"


def pi_order_errors(block: Any, table_pi: Mapping[str, Any] | None) -> list[str]:
    """Every Pi provider order the table and the project rows cannot serve: a listed provider
    without a row, and a plain `model` beside two or more providers. Malformed parts are left to
    `override_errors`. `table_pi` is the table's `agents.pi` (None for a table predating Pi)."""
    errors: list[str] = []
    for tier in sorted(block) if isinstance(block, dict) else ():
        agents = block[tier]
        entry = agents.get("pi") if isinstance(agents, dict) else None
        order = entry.get("providers") if isinstance(entry, dict) else None
        if not isinstance(order, list):
            continue
        where = f"tier_overrides.{tier}.pi"
        listed = [p for p in order if isinstance(p, str)]
        if len(listed) >= 2 and "model" in entry:
            errors.append(f"{where}.model: a plain model is refused beside two or more providers "
                          f"({', '.join(listed)}); give each provider's model in {where}.rows.<provider>")
        table_entry = table_pi.get(tier) if isinstance(table_pi, Mapping) else None
        known = pi_rows(table_entry, entry)
        for provider in listed:
            if provider not in known:
                errors.append(f"{where}.providers: {provider!r} has no row; add {where}.rows.{provider} "
                              "with its model and effort, or remove it from the order")
    return errors


class NoReadyProvider(RuntimeError):
    """No provider of a Pi tier's order is ready; `states` lists `(provider, state)` in order."""

    def __init__(self, states: list[tuple[str, str]]):
        super().__init__(", ".join(f"{provider} {state}" for provider, state in states))
        self.states = states


def pi_selection(table_entry: Mapping[str, Any], override: Mapping[str, Any] | None,
                 readiness: Callable[[str], str] | None = None,
                 fixed: tuple[str, str | None] | None = None) -> dict[str, Any]:
    """The provider, model and effort one Pi tier launch uses, with their sources.

    Without `fixed`, an order of two or more providers is walked: `readiness(provider)` answers one
    of `PI_PROVIDER_STATES`, the first `ready` provider is taken, and every provider before it is
    returned in `skipped` with its state; when none is ready `NoReadyProvider` is raised. One
    provider is taken without a check. `fixed = (source, provider)` skips the walk: the launch or a
    routing entry named the provider (a `provider/model` model), or a model from outside the rows
    keeps the profile's provider (`provider` None). The row of the provider in effect, else the
    order's first row, gives the effort; a project `effort` applies to whichever row is used, and
    a project `model` (allowed only beside one provider) replaces the row's model."""
    override = override or {}
    rows = pi_rows(table_entry, override)
    table_rows = pi_table_rows(table_entry)
    order, order_source = pi_order(table_entry, override)
    skipped: list[dict[str, str]] = []
    checked = False
    if fixed is not None:
        provider_source, provider = fixed
        row_provider = provider if provider in rows else order[0]
    elif len(order) >= 2:
        checked = True
        provider = None
        for candidate in order:
            state = readiness(candidate) if readiness is not None else "unknown"
            state = state if state in PI_PROVIDER_STATES else "unknown"
            if state == "ready":
                provider = candidate
                break
            skipped.append({"provider": candidate, "state": state})
        if provider is None:
            raise NoReadyProvider([(item["provider"], item["state"]) for item in skipped])
        row_provider, provider_source = provider, order_source
    else:
        provider = row_provider = order[0]
        provider_source = order_source
    row = rows[row_provider]
    table_row = table_rows.get(row_provider) or {}
    model_source = "project" if "model" in override or row["source"] == "project" else "table"
    effort_source = "project" if "effort" in override or row["source"] == "project" else "table"
    return {"provider": provider, "provider_source": provider_source,
            "model": override.get("model", row["model"]), "model_source": model_source,
            "table_model": table_row.get("model"),
            "effort": override.get("effort", row["effort"]), "effort_source": effort_source,
            "table_effort": table_row.get("effort"),
            "order": order, "order_source": order_source, "checked": checked, "skipped": skipped}


def pi_override_for(overrides: Any, tier: str) -> dict[str, Any]:
    """The whole Pi entry the project sets for one tier (possibly empty)."""
    entry = ((overrides or {}).get(tier) or {}).get("pi") if isinstance(overrides, dict) else None
    return dict(entry) if isinstance(entry, dict) else {}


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
