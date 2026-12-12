"""`nogg api capabilities`: the version-2 capability answer of every agent, for the Console.

pi-primary-runtime design Decision 2. The module imports nothing from scripts/nogg: the CLI
hands in `derive(agent)`, the same derivation `session capabilities --json` prints for a Lead
of that agent under the configured default profile, so the CLI, the orchestrator and the
Console read one answer. Every string is cleaned here, an unexpected value is reported as
`unknown` or `none` instead of passed through, and an agent whose answer cannot be derived
(a missing or broken profile) is an entry with an error, never a failed document.
"""
from __future__ import annotations

from typing import Any, Callable, Iterable

from console_api import clean

AGENTS = ("claude", "codex", "pi", "antigravity")
CAPABILITIES = ("launch_child_sessions", "reach_dolt", "push", "open_pull_request",
                "rebase_without_operator", "in_process_specialists", "isolation")
ANSWERS = ("yes", "no", "unknown")
# What an answer names as its control; `limited_by` never names `none`.
CONTROLS = ("profile", "sandbox", "guard", "launch", "none")
SCHEMA_VERSION = 2


def _text(value: Any, redact, scrub_secrets, limit: int = 300):
    return clean(value, redact, scrub_secrets, limit=limit)


def answer_row(row: Any, redact, scrub_secrets) -> dict[str, Any]:
    """One answer: `answer`, `reason` and `enforced_by`, and `limited_by` when the CLI gave one.
    A value outside the contract reads `unknown` (answer) or `none` (control)."""
    row = row if isinstance(row, dict) else {}
    out: dict[str, Any] = {
        "answer": row.get("answer") if row.get("answer") in ANSWERS else "unknown",
        "reason": _text(row.get("reason"), redact, scrub_secrets) or "not derived",
        "enforced_by": row.get("enforced_by") if row.get("enforced_by") in CONTROLS else "none",
    }
    if isinstance(row.get("limited_by"), list):
        out["limited_by"] = [item for item in row["limited_by"] if item in CONTROLS and item != "none"]
    return out


def _authority(raw: Any, redact, scrub_secrets) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    out: dict[str, Any] = {
        "profile": _text(raw.get("profile"), redact, scrub_secrets, 80),
        "read_only": raw.get("read_only") is True,
        "command_floor": raw.get("command_floor") if raw.get("command_floor") in ("on", "lifted") else "on",
        "openspec_fence": raw.get("openspec_fence") if raw.get("openspec_fence") in ("on", "off") else "on",
    }
    if "authority" in raw:
        out["authority"] = raw["authority"] if raw["authority"] in ("restricted", "trusted") else None
    return out


def agent_entry(agent: str, derive: Callable[[str], dict], redact, scrub_secrets,
                root: str | None = None) -> dict[str, Any]:
    """The answer of one agent, or an entry naming why it could not be derived; the error names
    a file of the checkout by its path relative to `root`, never the absolute one."""
    try:
        doc = derive(agent)
    except Exception as exc:  # a missing or malformed profile is data, not a failure
        message = str(exc).replace(root.rstrip("/") + "/", "") if root else str(exc)
        return {"agent": agent, "schema_version": SCHEMA_VERSION, "profile": None, "capabilities": None,
                "effective_authority": None,
                "error": _text(message, redact, scrub_secrets) or "the capability answer could not be derived"}
    doc = doc if isinstance(doc, dict) else {}
    table = doc.get("capabilities") if isinstance(doc.get("capabilities"), dict) else {}
    entry: dict[str, Any] = {
        "agent": agent,
        "schema_version": SCHEMA_VERSION,
        "profile": _text(doc.get("profile"), redact, scrub_secrets, 80),
        "capabilities": {name: answer_row(table.get(name), redact, scrub_secrets) for name in CAPABILITIES},
        "effective_authority": _authority(doc.get("effective_authority"), redact, scrub_secrets),
        "error": None,
    }
    if isinstance(doc.get("os_isolation"), str):
        entry["os_isolation"] = _text(doc["os_isolation"], redact, scrub_secrets)
    return entry


def capabilities_data(derive: Callable[[str], dict], *, default_agent: str, redact: Callable[[str], str],
                      scrub_secrets: Callable[[str], str], agents: Iterable[str] = AGENTS,
                      root: str | None = None) -> dict[str, Any]:
    """The `data` of the capabilities document: one entry per agent, in the fixed order."""
    return {
        "default_agent": default_agent if default_agent in AGENTS else "claude",
        "agents": [agent_entry(agent, derive, redact, scrub_secrets, root) for agent in agents],
    }
