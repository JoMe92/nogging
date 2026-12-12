"""The authority one supervised launch runs under, per runtime and role
(dual-runtime-orchestrator, design Decision 3).

Pure decisions with the profile already parsed: whether the command floor is lifted,
whether the execution OpenSpec fence applies, whether the launch is the Codex
orchestrator's host access, and the one label `session list`, `orchestrator status` and
`doctor` print for a record. scripts/nogg collects the facts (the parsed profile, the
rule files on disk) and passes them in; nothing here reads or writes a file.

Claude keeps its existing exception: only `--role orchestrator` under a profile with
`nogging_floor: false` runs floor-lifted, labelled FULL-ACCESS. Codex never lifts its
floor. The explicit Codex orchestrator profile (`nogging_host_access = true`) gives host
execution, no approvals and network to `--role orchestrator` alone, keeps every loaded
execpolicy rule and is labelled HOST-ACCESS with the command floor retained. Every other
role that selects either orchestrator profile keeps its own authority, or is refused
before any side effect.
"""
from __future__ import annotations

from dataclasses import dataclass

FULL_ACCESS = "FULL-ACCESS"
HOST_ACCESS = "HOST-ACCESS (command floor retained)"
ORCHESTRATOR_AGENTS = ("claude", "codex")
# The one host policy the Codex orchestrator profile may carry: verified host execution
# (no sandbox), no interactive approvals, network on.
CODEX_HOST_POLICY = {"sandbox": "danger-full-access", "ask_for_approval": "never",
                     "network_access": True}
CODEX_NOGGING_KEYS = ("nogging_host_access", "nogging_openspec_readonly")


class Refused(Exception):
    """A launch this authority rule does not allow; raised before any side effect."""


@dataclass(frozen=True)
class Authority:
    floor_lifted: bool
    openspec_readonly: bool
    host_access: bool = False

    @property
    def label(self) -> str | None:
        if self.floor_lifted:
            return FULL_ACCESS
        return HOST_ACCESS if self.host_access else None


def codex_spec_problem(spec: dict, origin: str) -> str | None:
    """Why the Nogging keys of a Codex launch spec are malformed, or None. Codex has no
    floor-lift key: its floor is the loaded execpolicy, and no profile drops it."""
    if "nogging_floor" in spec:
        return (f"{origin}: nogging_floor is not a Codex key; a Codex launch keeps every loaded "
                f"execpolicy rule and no profile lifts its command floor")
    for key in CODEX_NOGGING_KEYS:
        if key in spec and not isinstance(spec[key], bool):
            return f"{origin}: {key} must be true or false"
    if spec.get("nogging_host_access") is True:
        wrong = [f"{key} = {spec.get(key)!r} (expected {value!r})"
                 for key, value in CODEX_HOST_POLICY.items() if spec.get(key) != value]
        if wrong:
            return (f"{origin}: a host-access profile must carry the verified host policy; "
                    + "; ".join(wrong))
    return None


def resolve(role: str, agent: str, spec: dict | None) -> Authority:
    """The authority of one launch. `role` is the normalized role (`orchestrator`,
    `lead`, `planning`, `specialist:<type>`); `spec` is the parsed profile (a Claude
    settings object, a Codex launch spec) or None for a runtime whose floor is not
    profile-driven. Raises Refused for a launch no role may make."""
    is_orchestrator = role == "orchestrator"
    if is_orchestrator and agent not in ORCHESTRATOR_AGENTS:
        raise Refused(f"--role orchestrator supports {' and '.join(ORCHESTRATOR_AGENTS)} only; "
                      f"{agent} has no orchestrator profile in this version")
    openspec_readonly = role != "planning"
    if not isinstance(spec, dict):
        return Authority(False, openspec_readonly)
    if agent == "claude":
        # The Nogging keys are honoured ONLY for --role orchestrator; every other role
        # that selects the orchestrator profile keeps the floor and its fence.
        if not is_orchestrator:
            return Authority(False, openspec_readonly)
        floor_lifted = spec.get("nogging_floor") is False
        fenced = openspec_readonly and spec.get("nogging_openspec_readonly") is not False
        return Authority(floor_lifted, fenced)
    if agent != "codex":
        return Authority(False, openspec_readonly)
    host = spec.get("nogging_host_access") is True
    if not is_orchestrator:
        if host or spec.get("sandbox") == CODEX_HOST_POLICY["sandbox"]:
            raise Refused(f"a {role} session cannot run under host access (sandbox "
                          f"{spec.get('sandbox')!r}); only --role orchestrator receives the Codex "
                          f"orchestrator profile, so select this role's own profile")
        return Authority(False, openspec_readonly)
    if spec.get("sandbox") == CODEX_HOST_POLICY["sandbox"] and not host:
        raise Refused("the Codex orchestrator gets host access only from its explicit profile "
                      "(orchestrator.codex.toml, nogging_host_access = true)")
    fenced = openspec_readonly and not (host and spec.get("nogging_openspec_readonly") is False)
    return Authority(False, fenced, host_access=host)


def rule_status(files: list[tuple[str, str | None]]) -> dict:
    """The loaded-rule evidence a launch can give without running Codex: every rule
    file Codex would load, with its hash (None when unreadable). Loading itself is
    proven only by a live run, so it is never labelled verified here."""
    readable = [{"path": path, "sha256": digest} for path, digest in files if digest]
    unreadable = [path for path, digest in files if not digest]
    state = "unreadable" if unreadable else "present" if readable else "absent"
    return {"state": state, "loaded": "unverified", "files": readable,
            **({"unreadable": unreadable} if unreadable else {})}


def record_label(record: dict) -> str | None:
    """The authority label of a session record, or None for an ordinary one. Only a
    Claude record that actually ran floor-lifted is FULL-ACCESS; a Codex record never
    is, whatever it carries, and its host access shows with the floor retained."""
    agent = record.get("agent") or "claude"
    if record.get("floor_lifted") and agent == "claude":
        return FULL_ACCESS
    authority = record.get("authority")
    if agent == "codex" and isinstance(authority, dict) and authority.get("host_access"):
        return HOST_ACCESS
    return None
