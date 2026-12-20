"""The orchestrator's runtime selection (dual-runtime-orchestrator, design Decision 2).

Pure decisions with the facts passed in: which agent and control a `start` or a `run`
uses, the canonical versioned state that records it with one checkpoint slot per
selection, whether the exact repository and configuration-layer trust a runtime needs is
in place, and whether a start may proceed while an orchestrator may still be live. The
only file this module touches is the state file itself; scripts/nogg collects every
other fact (configuration texts, PATH, service and lock state) and passes it in.

Nothing here logs in, trusts a folder or a hook, or writes a user-global file.
"""
from __future__ import annotations

import copy
import json
import os
import re
import tempfile
from dataclasses import dataclass
from pathlib import Path

STATE_VERSION = 1
AGENTS = ("claude", "codex")
CONTROLS = ("native", "happier")
# Claude keeps its native Remote Control; Claude through Happier is deferred (design
# Non-goals), so it is refused like any other unsupported pair.
SUPPORTED = (("claude", "native"), ("codex", "native"), ("codex", "happier"))
DEFAULT_CONTROL = {"claude": "native", "codex": "happier"}
# The selections `orchestrator run` can launch in this version: all three since the
# Happier adapter (TASK-DRO-005). Codex/happier cold-starts only; its established
# conversation is never resumed (orchestrator_recovery.EXACT_RESUME).
LAUNCHABLE = (("claude", "native"), ("codex", "native"), ("codex", "happier"))
UNIT_LIVE = ("active", "activating", "deactivating", "reloading", "refreshing")
UNIT_DOWN = ("inactive", "failed")
LOCK_FREE = ("free",)


class Refused(Exception):
    """A refusal before any change; its text names the remedy."""


@dataclass(frozen=True)
class Selection:
    agent: str
    control: str

    @property
    def slot(self) -> str:
        return f"{self.agent}/{self.control}"

    def __str__(self) -> str:
        return self.slot

    def args(self) -> str:
        return f"--agent {self.agent} --control {self.control}"


LEGACY = Selection("claude", "native")
SLOTS = tuple(Selection(*pair).slot for pair in SUPPORTED)


def _supported_text() -> str:
    return ", ".join(Selection(*pair).slot for pair in SUPPORTED)


def resolve(agent: str | None = None, control: str | None = None,
            saved: Selection | None = None) -> Selection:
    """The selection a start or run uses. An explicit agent or control overrides the
    saved selection; with neither, it is Claude/native. A control left out keeps the
    saved one only when the agent is unchanged, else it is that agent's own default, so
    a changed agent never inherits a control it does not support."""
    if agent is not None and agent not in AGENTS:
        raise Refused(f"unknown orchestrator agent {agent!r}; supported: {', '.join(AGENTS)}")
    if control is not None and control not in CONTROLS:
        raise Refused(f"unknown orchestrator control {control!r}; supported: {', '.join(CONTROLS)}")
    chosen = agent or (saved.agent if saved else LEGACY.agent)
    if control is None:
        control = saved.control if saved and saved.agent == chosen else DEFAULT_CONTROL[chosen]
    selection = Selection(chosen, control)
    if (selection.agent, selection.control) not in SUPPORTED:
        why = (" Claude keeps its native Remote Control; Claude through Happier is not supported."
               if selection.agent == "claude" else "")
        raise Refused(f"{selection} is not a supported orchestrator selection.{why} "
                      f"Supported: {_supported_text()}. Nothing was changed.")
    return selection


def launch_refusal(selection: Selection) -> str | None:
    """Why `orchestrator run` cannot launch `selection` in this version, or None."""
    if (selection.agent, selection.control) in LAUNCHABLE:
        return None
    return (f"this version cannot launch a {selection} orchestrator yet: its Happier adapter is "
            f"not installed (dual-runtime-orchestrator TASK-DRO-005). Nothing was changed; use "
            f"--agent claude or --agent codex --control native")


# --- canonical state ---------------------------------------------------------

def empty_state() -> dict:
    return {"version": STATE_VERSION, "selection": None, "checkpoints": {slot: None for slot in SLOTS}}


def validate_state(state: object) -> str | None:
    """Why `state` is not a usable version-1 state, or None."""
    if not isinstance(state, dict):
        return "is not a JSON object"
    version = state.get("version")
    if isinstance(version, bool) or not isinstance(version, int):
        return "has no integer version"
    if version != STATE_VERSION:
        return f"has unknown version {version} (this Nogging reads version {STATE_VERSION})"
    selected = state.get("selection")
    if selected is not None:
        if (not isinstance(selected, dict)
                or (selected.get("agent"), selected.get("control")) not in SUPPORTED):
            return "has an invalid selection"
        if selected.get("tier") is not None and selected.get("tier") not in TIERS:
            return "has an invalid model tier in its selection"
    checkpoints = state.get("checkpoints")
    if not isinstance(checkpoints, dict):
        return "has no checkpoints object"
    for slot, checkpoint in checkpoints.items():
        if slot not in SLOTS:
            return f"has a checkpoint for an unknown selection {slot!r}"
        if checkpoint is not None and not isinstance(checkpoint, dict):
            return f"has an invalid checkpoint for {slot}"
    return None


def read_state(path: Path) -> tuple[dict | None, str | None]:
    """`(state, None)`, `(None, None)` when there is no state yet, or `(None, problem)`
    for a state that is unreadable, corrupt or of another version."""
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None, None
    except (OSError, UnicodeDecodeError) as exc:
        return None, f"is unreadable ({getattr(exc, 'strerror', None) or exc})"
    try:
        state = json.loads(text)
    except ValueError:
        return None, "is not valid JSON"
    problem = validate_state(state)
    return (None, problem) if problem else (state, None)


def state_refusal(path: Path, problem: str) -> str:
    """The refusal for a state that cannot be used: kept as it is, never replaced by a
    Claude guess, with what the operator does about it."""
    newer = "unknown version" in problem
    return (f"the orchestrator state {path} {problem}; it was left untouched and nothing was "
            f"changed. " + (
                "It was written by another Nogging version: run that version, or after a verified "
                "`scripts/nogg orchestrator stop` keep a copy of the file, move it aside and run "
                "`scripts/nogg orchestrator start --agent ...` again."
                if newer else
                "Inspect it; after a verified `scripts/nogg orchestrator stop` move it aside "
                f"(for example `mv {path} {path}.bad`) and run "
                "`scripts/nogg orchestrator start --agent ...` to record a new selection."))


def saved_selection(state: dict | None) -> Selection | None:
    selected = (state or {}).get("selection")
    return Selection(selected["agent"], selected["control"]) if selected else None


def with_selection(state: dict | None, selection: Selection, at: str, by: str) -> dict:
    """A copy of `state` that records `selection`; every checkpoint slot is kept as it
    was, and a slot the state lacks is added empty."""
    new = copy.deepcopy(state) if state else empty_state()
    new["version"] = STATE_VERSION
    old = new.get("selection") or {}
    new["selection"] = {"agent": selection.agent, "control": selection.control,
                        "selected_at": at, "selected_by": by}
    # The model tier belongs to the agent: it is kept while the agent stays the same.
    if old.get("agent") == selection.agent and old.get("tier") in TIERS:
        new["selection"].update({key: old[key] for key in ("tier", "changed_at", "via") if key in old})
    checkpoints = new.setdefault("checkpoints", {})
    for slot in SLOTS:
        checkpoints.setdefault(slot, None)
    return new


# --- the model choice (console-chat-images-and-model-switch, design Decision 2) ---

TIERS = ("routine", "standard", "complex")
DEFAULT_CHOICE = "default"
CHOICES = (DEFAULT_CHOICE,) + TIERS
VIAS = ("operator", "console")


def saved_tier(state: dict | None) -> str | None:
    """The tier the canonical state's selection names, or None for the runtime's default."""
    tier = ((state or {}).get("selection") or {}).get("tier")
    return tier if tier in TIERS else None


def model_choices(rows: dict) -> list[dict]:
    """The allowed choices: `default`, then each tier with a resolved model, in tier order.
    `rows` maps a tier to its resolved `{model, effort, model_source, effort_source}` (or
    None for a tier without a row). Rows resolving to the same model and effort are shown
    once, under the higher tier."""
    kept = {}
    for tier in reversed(TIERS):
        row = rows.get(tier)
        if not isinstance(row, dict) or not row.get("model"):
            continue
        key = (row.get("model"), row.get("effort"))
        if any((r.get("model"), r.get("effort")) == key for r in kept.values()):
            continue
        kept[tier] = row
    choices = [{"choice": DEFAULT_CHOICE, "tier": None, "model": None, "effort": None,
                "model_source": None, "effort_source": None}]
    for tier in TIERS:
        if tier in kept:
            row = kept[tier]
            choices.append({"choice": tier, "tier": tier, "model": row.get("model"),
                            "effort": row.get("effort"), "model_source": row.get("model_source"),
                            "effort_source": row.get("effort_source")})
    return choices


def check_choice(choice: object, choices: list[dict]) -> str:
    """`choice` when it is one of the offered choices, else Refused (a model name too)."""
    offered = [item["choice"] for item in choices]
    if not isinstance(choice, str) or choice not in offered:
        raise Refused(f"{choice!r} is not an allowed orchestrator model choice; allowed: "
                      f"{', '.join(offered)}. A model outside the tier table is a tier_overrides "
                      f"change through the normal flow. Nothing was changed")
    return choice


@dataclass(frozen=True)
class SwitchFacts:
    """What a live switch depends on, observed by scripts/nogg."""
    live: bool
    control: str = "native"
    exact_resume: bool = True
    unreconciled_stop: str | None = None
    turn_active: bool = False


def switch_decision(current: str | None, choice: str, facts: SwitchFacts) -> str:
    """`already`, `record` (not live: applies at the next start) or `apply` (restart into
    the exact conversation); a refusal raises Refused before anything changes."""
    if (current or DEFAULT_CHOICE) == choice:
        return "already"
    if not facts.live:
        return "record"
    if facts.control == "happier":
        raise Refused("the orchestrator runs under Happier control, whose established conversation "
                      "is never resumed, so a switch would lose it. Nothing was changed")
    if not facts.exact_resume:
        raise Refused("exact resume is not verified for the current orchestrator conversation. "
                      "Nothing was changed")
    if facts.unreconciled_stop:
        raise Refused(f"an unreconciled orchestrator stop is on record: {facts.unreconciled_stop}")
    if facts.turn_active:
        raise Refused("the orchestrator is in the middle of a turn; try again when it is idle. "
                      "Nothing was changed")
    return "apply"


def with_tier(state: dict | None, tier: str | None, at: str, via: str) -> dict:
    """A copy of `state` whose selection names `tier` (None: the runtime's default), with
    `changed_at` and `via`. A state without a selection records the Claude/native default."""
    if via not in VIAS:
        raise ValueError(f"unknown via {via!r}")
    if tier is not None and tier not in TIERS:
        raise ValueError(f"unknown tier {tier!r}")
    new = copy.deepcopy(state) if state and state.get("selection") else with_selection(state, LEGACY, at, via)
    new["selection"].update(tier=tier, changed_at=at, via=via)
    return new


def write_state(path: Path, state: dict) -> None:
    """Write `state` atomically: a complete file or the old one, never a torn write."""
    problem = validate_state(state)
    if problem:
        raise ValueError(f"refusing to write an orchestrator state that {problem}")
    path.parent.mkdir(parents=True, exist_ok=True)
    data = (json.dumps(state, indent=2, sort_keys=True) + "\n").encode()
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise
    try:
        dir_fd = os.open(path.parent, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(dir_fd)
    except OSError:
        pass
    finally:
        os.close(dir_fd)


# --- exact trust ---------------------------------------------------------------

@dataclass(frozen=True)
class Trust:
    """What the configuration says about one runtime's trust of the repository.
    status: trusted | untrusted | ancestor-only | missing | unknown. `remedy`, when
    set, replaces the usual "prepare the trust yourself" instruction."""
    status: str
    detail: str
    remedy: str | None = None

    @property
    def ok(self) -> bool:
        return self.status == "trusted"


def _ancestors(repo: str, keys) -> list[str]:
    return sorted(key for key in keys
                  if isinstance(key, str) and key != repo
                  and (key == "/" or repo.startswith(key.rstrip("/") + "/")))


def claude_trust(claude_json: str | None, repo: str, source: str = "~/.claude.json") -> Trust:
    """The workspace-trust entry Claude Code keeps for exactly `repo`."""
    if claude_json is None:
        return Trust("missing", f"{source} does not exist")
    try:
        data = json.loads(claude_json)
    except ValueError:
        return Trust("unknown", f"{source} is not valid JSON")
    projects = data.get("projects") if isinstance(data, dict) else None
    projects = projects if isinstance(projects, dict) else {}
    entry = projects.get(repo)
    if isinstance(entry, dict):
        if entry.get("hasTrustDialogAccepted") is True:
            return Trust("trusted", f"{source} records {repo} as trusted")
        return Trust("untrusted", f"{source} records {repo} without an accepted trust dialog")
    parents = [key for key in _ancestors(repo, projects)
               if isinstance(projects[key], dict) and projects[key].get("hasTrustDialogAccepted") is True]
    if parents:
        return Trust("ancestor-only", f"{source} trusts only the parent directory {parents[-1]}, "
                                      f"not {repo} itself")
    return Trust("missing", f"{source} has no entry for {repo}")


def _parse_toml(text: str):
    try:
        import tomllib
    except ImportError:            # Python < 3.11: the trust cannot be observed
        return None, "cannot be read by this Python (tomllib needs Python 3.11 or newer)"
    try:
        return tomllib.loads(text), None
    except (tomllib.TOMLDecodeError, ValueError) as exc:
        return None, f"is not valid TOML ({exc})"


def _snake(event: str) -> str:
    return re.sub(r"(?<!^)(?=[A-Z])", "_", event).lower()


def hook_keys(hooks_path: str, hooks_json: str) -> list[str]:
    """The trust key Codex gives each hook handler of one hooks.json:
    `<path>:<event in snake case>:<group index>:<handler index>`."""
    doc = json.loads(hooks_json)
    events = doc.get("hooks") if isinstance(doc, dict) else None
    if not isinstance(events, dict):
        raise ValueError("has no `hooks` object")
    keys = []
    for event, groups in events.items():
        if not isinstance(groups, list):
            raise ValueError(f"has no list of groups for {event}")
        for group_index, group in enumerate(groups):
            handlers = group.get("hooks") if isinstance(group, dict) else None
            if not isinstance(handlers, list):
                raise ValueError(f"has no list of hooks in {event} group {group_index}")
            keys.extend(f"{hooks_path}:{_snake(event)}:{group_index}:{index}"
                        for index in range(len(handlers)))
    return keys


def codex_trust(config_toml: str | None, repo: str, hook_files=(),
                source: str = "~/.codex/config.toml") -> Trust:
    """Whether Codex's user configuration trusts exactly `repo` and every hook handler
    of the hook files Codex loads for it. `hook_files` holds `(path, text)` pairs, text
    None for a file that does not exist. A trusted parent directory does not count, and
    nothing that cannot be read counts as trust.

    Codex stores a hash with each hook's trust and compares it itself; that hash cannot
    be recomputed without running Codex, so a hook changed after it was trusted is not
    caught here (TASK-DRO-008's live run is the check)."""
    if config_toml is None:
        return Trust("missing", f"{source} does not exist")
    data, problem = _parse_toml(config_toml)
    if problem:
        return Trust("unknown", f"{source} {problem}",
                     "run scripts/nogg with Python 3.11 or newer" if "tomllib" in problem else None)
    projects = data.get("projects")
    projects = projects if isinstance(projects, dict) else {}
    entry = projects.get(repo)
    if isinstance(entry, dict):
        if entry.get("trust_level") != "trusted":
            return Trust("untrusted", f"{source} sets trust_level {entry.get('trust_level')!r} "
                                      f"for {repo}")
    else:
        parents = [key for key in _ancestors(repo, projects)
                   if isinstance(projects[key], dict) and projects[key].get("trust_level") == "trusted"]
        if parents:
            return Trust("ancestor-only", f"{source} trusts only the parent directory {parents[-1]}, "
                                          f"not {repo} itself")
        return Trust("missing", f"{source} has no projects entry for {repo}")
    states = (data.get("hooks") or {}).get("state") if isinstance(data.get("hooks"), dict) else None
    states = states if isinstance(states, dict) else {}
    untrusted = []
    for path, text in hook_files:
        if text is None:
            continue
        try:
            keys = hook_keys(path, text)
        except ValueError as exc:
            return Trust("unknown", f"{path} cannot be read ({exc})")
        for key in keys:
            state = states.get(key)
            if (not isinstance(state, dict) or not isinstance(state.get("trusted_hash"), str)
                    or not state["trusted_hash"] or state.get("enabled") is False):
                untrusted.append(key)
    if untrusted:
        shown = ", ".join(untrusted[:3]) + (f" and {len(untrusted) - 3} more" if len(untrusted) > 3 else "")
        return Trust("missing", f"{source} trusts {repo} but not {len(untrusted)} of its hook "
                                f"handler(s): {shown}")
    return Trust("trusted", f"{source} trusts {repo} and every hook handler it loads")


def trust_blocks(selection: Selection, trust: Trust) -> bool:
    """Codex, natively or through Happier, starts only on verified exact trust. Claude
    keeps its existing rule: only an exact entry without an accepted dialog refuses."""
    if selection.agent == "codex":
        return not trust.ok
    return trust.status == "untrusted"


@dataclass(frozen=True)
class Facts:
    """The prerequisites of one selection, observed without running any runtime."""
    repo: str
    on_path: dict
    trust: Trust
    codex_auth: bool = False
    happier_auth: bool = False


def prerequisite_problems(selection: Selection, facts: Facts) -> list[str]:
    """Every unmet prerequisite of `selection`, each with the operator's remedy."""
    problems = []
    if not facts.on_path.get(selection.agent):
        problems.append(f"the `{selection.agent}` CLI is not on PATH: install it and sign in yourself")
    if selection.agent == "codex" and not facts.codex_auth:
        problems.append("Codex has no file-stored sign-in (no auth.json in its CODEX_HOME; a sign-in kept "
                        "only in the OS keyring cannot be observed here): run `codex login` yourself with "
                        "the file credential store")
    if selection.control == "happier":
        if not facts.on_path.get("happier"):
            problems.append("the `happier` CLI is not on PATH: install Happier yourself, "
                            "or choose --control native")
        elif not facts.happier_auth:
            problems.append("Happier is not signed in (no access key for its active server): run "
                            "`happier auth login` yourself, or choose --control native")
    if trust_blocks(selection, facts.trust):
        if facts.trust.remedy:
            problems.append(f"{selection.agent} trust for {facts.repo} is {facts.trust.status}: "
                            f"{facts.trust.detail}; {facts.trust.remedy}")
        elif selection.agent == "codex":
            problems.append(
                f"Codex trust for {facts.repo} is {facts.trust.status}: {facts.trust.detail}. Prepare "
                f"it yourself before an unattended start: run `codex` in {facts.repo}, trust the folder "
                f"and its hooks when Codex asks, exit, and retry. Nogging never trusts a folder or a "
                f"hook for you, and Happier is not started to do it")
        else:
            problems.append(
                f"{facts.repo} is not a trusted Claude workspace ({facts.trust.detail}); an interactive "
                f"orchestrator session would hang on the trust dialog. Run `claude` once there and "
                f"accept the prompt yourself, then retry")
    return problems


# --- may another orchestrator be live? -----------------------------------------

@dataclass(frozen=True)
class Liveness:
    """unit: `systemctl --user is-active` (or `unknown`); lock: the canonical lock's
    classified state and whether it is stale; owner: None when tmux proves there is no
    singleton session, `unobservable` when tmux could not say, `unknown` for a session
    without a record, else the agent its record names."""
    unit: str
    lock: str
    lock_stale: bool
    owner: str | None


def live_reasons(live: Liveness, unit_name: str, session_name: str) -> list[str]:
    reasons = []
    if live.unit in UNIT_LIVE:
        reasons.append(f"the service {unit_name} is {live.unit}")
    elif live.unit not in UNIT_DOWN:
        reasons.append(f"the state of the service {unit_name} could not be read")
    if live.lock not in LOCK_FREE and not live.lock_stale:
        reasons.append(f"the orchestrator lock is held ({live.lock})")
    if live.owner == "unknown":
        reasons.append(f"the tmux session {session_name} exists without an orchestrator record "
                       f"(unknown ownership)")
    elif live.owner == "unobservable":
        reasons.append(f"tmux could not show whether the session {session_name} exists")
    elif live.owner:
        reasons.append(f"the tmux session {session_name} runs a {live.owner} orchestrator")
    return reasons


def start_decision(requested: Selection, current: Selection, live: Liveness,
                   unit_name: str, session_name: str) -> str:
    """`start` when nothing may be live, `already` for the same healthy selection, else
    a refusal before the selection, a checkpoint or a process changes."""
    reasons = live_reasons(live, unit_name, session_name)
    if not reasons:
        return "start"
    if (requested == current and live.unit == "active"
            and live.owner in (None, requested.agent)):
        return "already"
    raise Refused(
        f"refusing to start {requested}: an orchestrator may still be live ({'; '.join(reasons)}); "
        f"the saved selection {current} is unchanged. Stop it first with "
        f"`scripts/nogg orchestrator stop`, check that `scripts/nogg orchestrator status` shows no "
        f"live session and a free lock (reconcile an unknown session yourself), then run "
        f"`scripts/nogg orchestrator start {requested.args()}` again")
