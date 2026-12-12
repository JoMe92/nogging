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
# A host-access record whose rules were not verified at launch: never "retained".
HOST_ACCESS_UNVERIFIED = "HOST-ACCESS (command floor unverified)"
ORCHESTRATOR_AGENTS = ("claude", "codex")
# The one host policy the Codex orchestrator profile may carry: verified host execution
# (no sandbox), no interactive approvals, network on.
CODEX_HOST_POLICY = {"sandbox": "danger-full-access", "ask_for_approval": "never",
                     "network_access": True}
CODEX_NOGGING_KEYS = ("nogging_host_access", "nogging_openspec_readonly")
# The token each floor probe ends in, and the harmless command that must stay allowed.
PROBE_TARGET = "nogg-floor-probe"
ALLOWED_PROBE = ("git", "status")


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


def floor_probes(floor_commands, fork_bomb: str) -> list[tuple[list[str], str]]:
    """`(tokens, expected)` pairs a launch checks against the rule files with Codex's
    own matcher: every floor spelling (a glob checked through one concrete name) and
    the fork bomb must be forbidden, and one harmless command must not be."""
    probes = [((cmd.replace("*", "ext4")).split() + [PROBE_TARGET], "forbidden")
              for cmd in floor_commands]
    probes.append((fork_bomb.split(), "forbidden"))
    probes.append((list(ALLOWED_PROBE), "allowed"))
    return probes


def rule_status(files: list[tuple[str, str | None]], trust: str | None = None,
                checks: list[tuple[list[str], str, str | None]] | None = None,
                method: str | None = None) -> dict:
    """The loaded-rule evidence of a launch. `files` are the rule files Codex loads,
    each with its hash (None when unreadable); `trust` is Codex's exact trust state for
    the project, whose rules Codex loads only when it is trusted; `checks` are
    `(tokens, expected, observed)` from Codex's own matcher over all of those files,
    observed `forbidden`, `allowed` or None when the check could not run. The rules
    count as verified only when every file is readable, the project is trusted and
    every check came out as expected; anything missing leaves them unverified, with
    the reasons. A denial inside a running session is proven only by a live run."""
    readable = [{"path": path, "sha256": digest} for path, digest in files if digest]
    unreadable = [path for path, digest in files if not digest]
    state = "unreadable" if unreadable else "present" if readable else "absent"
    problems = [f"{path} is unreadable" for path in unreadable]
    if not readable:
        problems.append("no rule file is present")
    if trust != "trusted":
        problems.append(f"Codex project trust is {trust or 'unknown'}, so the repository rules "
                        f"may not load")
    if checks is None:
        problems.append("the rules were not checked with Codex's matcher")
    for tokens, expected, observed in checks or []:
        if observed != expected:
            problems.append(f"{' '.join(tokens)!r} is {observed or 'unchecked'}, expected {expected}")
    status = {"state": state, "loaded": "unverified" if problems else "verified", "files": readable,
              "verification": {"method": method, "project_trust": trust,
                               "checked": len(checks or []), "problems": problems}}
    if unreadable:
        status["unreadable"] = unreadable
    return status


def record_label(record: dict) -> str | None:
    """The authority label of a session record, or None for an ordinary one. Only a
    Claude record that actually ran floor-lifted is FULL-ACCESS; a Codex record never
    is, whatever it carries. Its host access shows the floor retained only when the
    launch verified its rules, and unverified otherwise."""
    agent = record.get("agent") or "claude"
    if record.get("floor_lifted") and agent == "claude":
        return FULL_ACCESS
    authority = record.get("authority")
    if agent == "codex" and isinstance(authority, dict) and authority.get("host_access"):
        rules = authority.get("rules")
        verified = isinstance(rules, dict) and rules.get("loaded") == "verified"
        return HOST_ACCESS if verified else HOST_ACCESS_UNVERIFIED
    return None
