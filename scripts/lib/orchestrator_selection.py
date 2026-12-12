"""The orchestrator's runtime selection (dual-runtime-orchestrator, design Decision 2).

Pure decisions with the facts passed in: which agent and control a `start` or a `run`
uses, and the canonical versioned state that records it with one checkpoint slot per
selection. The only file this module touches is the state file itself.

Nothing here logs in, trusts a folder or a hook, or writes a user-global file.
"""
from __future__ import annotations

import copy
import json
import os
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
# The selections `orchestrator run` can launch in this version. The Codex runtimes are
# selected, preflighted and refused here until its host-access profile and supervisor
# land (TASK-DRO-003, TASK-DRO-004, TASK-DRO-005), which widen this tuple.
LAUNCHABLE = (("claude", "native"),)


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
    return (f"this version cannot launch a {selection} orchestrator yet: the Codex host-access "
            f"profile and its supervisor are not installed (dual-runtime-orchestrator "
            f"TASK-DRO-003 to TASK-DRO-005). Nothing was changed; use --agent claude")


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
    new["selection"] = {"agent": selection.agent, "control": selection.control,
                        "selected_at": at, "selected_by": by}
    checkpoints = new.setdefault("checkpoints", {})
    for slot in SLOTS:
        checkpoints.setdefault(slot, None)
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
