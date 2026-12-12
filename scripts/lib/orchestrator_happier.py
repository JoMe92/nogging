"""The Happier remote-control adapter of the Codex orchestrator (dual-runtime-orchestrator,
design Decision 5).

Pure decisions with the facts passed in: the child environment a Codex/happier launch
starts from, the launch's own first input, how a Happier JSON answer is read, which
remote session is provably the owned one, what readiness means, and whether a stop is
complete. scripts/nogg and scripts/session-launch observe the facts (the parent
environment, the Happier CLI's answers, /proc) and act on the verdicts.

The interfaces used are the ones the TASK-DRO-001 retest verified for Happier 0.2.16:
`happier codex --cd <dir> --happy-starting-mode remote --permission-mode yolo` with
`HAPPIER_CODEX_BACKEND_MODE=appServer` for the cold start, and `happier session
list|status|stop|send --json` for inspection, stop and delivery. No resume flag is used:
the direct `--existing-session`/`--resume` flags need an attach secret, which Nogging
never passes, extracts or copies (exact Happier resume is TASK-DRO-009).

The one side effect here is `exec_happier`, the wrapper's last step, which replaces the
calling process with Happier under the sanitized environment.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import urllib.parse
from dataclasses import dataclass, field

# --- the child environment ---------------------------------------------------------

# Process and locale basics every CLI needs; none names a parent session or a secret.
BASE_KEEP = ("PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LANGUAGE", "TERM",
             "COLORTERM", "TZ", "TMPDIR", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME",
             "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME", "SSH_AUTH_SOCK",
             "GIT_SSH_COMMAND")
KEEP_PREFIXES = ("LC_",)
# Codex finds its own file-stored sign-in under CODEX_HOME; nothing else is forwarded.
CODEX_KEEP = ("CODEX_HOME",)
# The account, home and server locators of the operator's Happier: kept on purpose so
# the launch uses the selected account and server, never a silent replacement.
HAPPIER_LOCATORS = ("HAPPIER_HOME_DIR", "HAPPIER_ACTIVE_SERVER_ID", "HAPPIER_SERVER_URL",
                    "HAPPIER_PUBLIC_SERVER_URL", "HAPPIER_LOCAL_SERVER_URL", "HAPPIER_WEBAPP_URL")
# The supervised session's own identity: set by `session launch` for this tmux session.
NOGG_KEEP = ("NOGG_SESSION_NAME", "NOGG_SESSION_ROLE", "NOGG_SESSION_AGENT", "NOGG_SESSION_ROOT")
KEEP = BASE_KEEP + CODEX_KEEP + HAPPIER_LOCATORS + NOGG_KEEP

PENDING_FIRST_INPUT = "HAPPIER_DAEMON_PENDING_FIRST_INPUT"
BACKEND_MODE = ("HAPPIER_CODEX_BACKEND_MODE", "appServer")
LIFECYCLE = ("INVOCATION_ID", "JOURNAL_STREAM", "NOTIFY_SOCKET", "SYSTEMD_EXEC_PID",
             "MANAGERPID", "LISTEN_PID", "LISTEN_FDS", "LISTEN_FDNAMES", "WATCHDOG_PID",
             "WATCHDOG_USEC", "MONITOR_EXIT_CODE", "MONITOR_EXIT_STATUS", "TMUX", "TMUX_PANE")
_SESSION_ID = re.compile(r"(?:^|_)(?:SESSION|THREAD|CONVERSATION)(?:_ID)?(?:_|$)")


def removed_class(name: str) -> str:
    """Why an inherited variable is not passed on (its value is never looked at)."""
    if name == PENDING_FIRST_INPUT:
        return "pending first input"
    if name in LIFECYCLE or name.startswith("HAPPIER_DAEMON_") or "LIFECYCLE" in name:
        return "lifecycle or service context"
    if (name.startswith(("CODEX_", "CLAUDE", "NOGG_", "PI_")) and _SESSION_ID.search(name)) \
            or name in ("CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT") or "ATTACH" in name:
        return "parent session or thread identifier"
    if name.startswith("HAPPIER_"):
        return "unknown Happier variable"
    return "not on the allowlist"


def child_environment(parent: dict, first_input: str | None = None) -> tuple[dict, dict]:
    """`(env, removed)`: the environment a Codex/happier launch starts from, built only
    from the allowlist, plus Happier's appServer backend and this launch's own first
    input; `removed` maps each dropped name to its class, never to its value."""
    env, removed = {}, {}
    for name, value in parent.items():
        if name in KEEP or name.startswith(KEEP_PREFIXES):
            env[name] = value
        else:
            removed[name] = removed_class(name)
    env[BACKEND_MODE[0]] = BACKEND_MODE[1]
    if first_input is not None:
        env[PENDING_FIRST_INPUT] = first_input
    return env, removed


def pending_first_input(text: str, nonce: str) -> str:
    """This launch's own first input in Happier's pending-first-input form: the text and
    the local ID Happier derives from a spawn nonce, so the first turn is recorded once."""
    if not text.strip() or not nonce.strip():
        raise ValueError("a first input needs text and a nonce")
    identity = hashlib.sha256(b"happier:pending-first-input:v1\0" + nonce.strip().encode()).hexdigest()
    return json.dumps({"text": text, "localId": f"spawn-first:{identity}"}, ensure_ascii=False)


# --- authority: only the verified host-access mapping -------------------------------

def permission_mode(sandbox: str, approval: str, network: str) -> str:
    """The Happier permission mode for the requested Codex authority. Only the host-access
    profile has a verified mapping (`yolo` is `danger-full-access` with approval `never`,
    read from the actual turn context in the retest); anything else is refused, never
    approximated by a Happier permission label."""
    if (sandbox, approval, network) == ("danger-full-access", "never", "on"):
        return "yolo"
    raise ValueError(f"no verified Happier mapping for sandbox={sandbox} approval={approval} "
                     f"network={network}; only the host-access orchestrator profile is supported")


def happier_argv(cwd: str, sandbox: str, approval: str, network: str,
                 model: str | None, effort: str | None) -> list[str]:
    """The cold-start invocation the retest verified; no resume flag, no rule bypass."""
    argv = ["happier", "codex", "--cd", cwd, "--happy-starting-mode", "remote",
            "--permission-mode", permission_mode(sandbox, approval, network)]
    if model:
        argv += ["--model", model]
    if effort:
        argv += ["-c", f'model_reasoning_effort="{effort}"']
    return argv


# --- reading Happier's answers -----------------------------------------------------

@dataclass(frozen=True)
class Answer:
    """One `happier ... --json` call. `outcome`: ok | error | timeout | unreadable."""
    outcome: str
    data: dict = field(default_factory=dict)
    code: str = ""

    @property
    def ok(self) -> bool:
        return self.outcome == "ok"


TRANSPORT_CODES = ("timeout", "network_error", "server_unreachable", "unavailable", "transport_error")
AUTH_CODES = ("not_authenticated", "unauthorized", "auth_required", "forbidden")


def read_answer(text: str | None, kind: str, timed_out: bool = False) -> Answer:
    """Read Happier's `{v, ok, kind, data|error}` envelope of the expected `kind`."""
    if timed_out:
        return Answer("timeout", code="timeout")
    try:
        doc = json.loads((text or "").strip().splitlines()[-1]) if (text or "").strip() else None
    except (ValueError, IndexError):
        doc = None
    if not isinstance(doc, dict) or doc.get("kind") != kind:
        return Answer("unreadable", code="unreadable")
    if doc.get("ok") is True:
        return Answer("ok", doc.get("data") if isinstance(doc.get("data"), dict) else {})
    error = doc.get("error") if isinstance(doc.get("error"), dict) else {}
    return Answer("error", code=str(error.get("code") or "error"))


def failure_class(answer: Answer) -> str:
    """transport (retry later, start nothing), auth (the operator signs in), or other."""
    if answer.outcome in ("timeout", "unreadable") or answer.code in TRANSPORT_CODES:
        return "transport"
    if answer.code in AUTH_CODES:
        return "auth"
    return "other"


def failure_text(answer: Answer, what: str) -> str:
    kind = failure_class(answer)
    if kind == "auth":
        return (f"Happier refused {what}: not signed in ({answer.code}). Run `happier auth login` "
                f"yourself; Nogging never logs in, switches account or falls back to native control")
    if kind == "transport":
        return (f"Happier could not be reached for {what} ({answer.code}); remote reachability is "
                f"unknown. No other agent was started and nothing falls back to native control")
    return f"Happier refused {what} ({answer.code})"


# --- the version this adapter is verified for --------------------------------------

VERIFIED_RANGE = ((0, 2, 16), (0, 3, 0))     # the retest's version up to the next minor


def version_problem(text: str | None) -> str | None:
    """Why the installed Happier is outside the verified range, or None."""
    match = re.search(r"(\d+)\.(\d+)\.(\d+)", text or "")
    if not match:
        return "its version cannot be read"
    found = tuple(int(part) for part in match.groups())
    low, high = VERIFIED_RANGE
    if not low <= found < high:
        shown = ".".join(map(str, found))
        return (f"version {shown} is outside the range this adapter is verified for "
                f"({'.'.join(map(str, low))} up to {'.'.join(map(str, high))}, excluded)")
    return None


# --- which remote session is the owned one ------------------------------------------

@dataclass(frozen=True)
class Remote:
    id: str
    active: bool | None
    metadata: dict
    link: str | None = None

    @property
    def host_pid(self):
        pid = self.metadata.get("hostPid")
        return pid if type(pid) is int else None

    @property
    def thread(self):
        thread = self.metadata.get("codexSessionId")
        return thread if isinstance(thread, str) and thread else None

    @property
    def daemon_started(self) -> bool:
        return self.metadata.get("startedBy") == "daemon" or self.metadata.get("startedFromDaemon") is True


def safe_link(value) -> str | None:
    """An https link without user info, query or fragment, which can carry a secret
    (an attach token, a key in a `#` fragment); anything else is no link."""
    if not isinstance(value, str):
        return None
    try:
        parts = urllib.parse.urlsplit(value.strip())
    except ValueError:
        return None
    if parts.scheme != "https" or not parts.hostname:
        return None
    host = parts.hostname + (f":{parts.port}" if parts.port else "")
    return urllib.parse.urlunsplit(("https", host, parts.path, "", ""))


def remote_of(session) -> Remote | None:
    """A session object of `session list` or `session status`, or None."""
    if not isinstance(session, dict):
        return None
    sid = session.get("id") or session.get("sessionId")
    if not isinstance(sid, str) or not sid:
        return None
    metadata = session.get("metadata") if isinstance(session.get("metadata"), dict) else {}
    active = session.get("active")
    link = next((safe_link(session[key]) for key in ("url", "link", "webUrl")
                 if safe_link(session.get(key))), None)
    return Remote(sid, active if isinstance(active, bool) else None, metadata, link)


@dataclass(frozen=True)
class Attribution:
    """status: owned (exactly one remote session is provably this launch's), pending (none
    registered yet), ambiguous (more than one claims the owned process). `others` holds
    the other remote sessions of the same directory, which stay distinct."""
    status: str
    remote: Remote | None = None
    others: tuple = ()
    reasons: tuple = ()


def attribute(remotes, owned_pids, workdir: str, host: str) -> Attribution:
    """The remote session this launch registered: the one whose own metadata names a
    process of the owned tmux session as its host process, in this directory and on this
    host, started from the terminal and not by the daemon. Never the newest session of
    the directory: recency is not evidence."""
    owned_pids = set(owned_pids)
    mine, others = [], []
    for remote in remotes:
        if (remote.host_pid in owned_pids and remote.metadata.get("path") == workdir
                and remote.metadata.get("host") in (None, host) and not remote.daemon_started):
            mine.append(remote)
        elif remote.metadata.get("path") == workdir:
            others.append(remote)
    if len(mine) > 1:
        return Attribution("ambiguous", others=tuple(others), reasons=tuple(
            f"remote session {remote.id} also names host process {remote.host_pid}" for remote in mine))
    if not mine:
        return Attribution("pending", others=tuple(others))
    return Attribution("owned", mine[0], tuple(others))


def unowned_runtimes(remotes, owned_pids, workdir: str, remote_id: str | None,
                     thread: str | None, previous_pids=()) -> list[Remote]:
    """Active remote sessions that operate the orchestrator's recorded remote session or
    Codex conversation but run outside the owned tmux session (for example started by the
    Happier daemon after a send to an inactive ID), or whose host process is one the
    orchestrator's previous launch captured although its remote ID was never learned
    (Happier was unreachable when it was looked up). They are unknown ownership: never
    adopted, never stopped by Nogging, and a new start waits until the operator reconciles
    them. A separate Happier session in the same directory is not one of them."""
    owned_pids, previous_pids = set(owned_pids), set(previous_pids) - set(owned_pids)
    found = []
    for remote in remotes:
        if remote.active is False:
            continue
        ours_by_id = remote_id is not None and remote.id == remote_id
        ours_by_thread = thread is not None and remote.thread == thread
        ours_by_process = (remote.host_pid is not None and remote.host_pid in previous_pids
                           and remote.metadata.get("path") in (None, workdir))
        if (ours_by_id or ours_by_thread or ours_by_process) and remote.host_pid not in owned_pids:
            found.append(remote)
    return found


def unowned_refusal(found, socket: str = "nogging") -> str:
    shown = "; ".join(
        f"{remote.id} (host process {remote.host_pid or 'unknown'}, started by "
        f"{remote.metadata.get('startedBy') or 'unknown'})" for remote in found)
    return (f"a Codex/happier runtime of this orchestrator runs outside the owned tmux session, "
            f"with unknown ownership: {shown}. It was neither adopted nor stopped, and nothing was "
            f"started. Reconcile it yourself: open it in Happier, and stop it there or with `happier "
            f"session stop <id>` if it is no longer wanted, then run `scripts/nogg orchestrator "
            f"status` and start again")


# --- delivery: the argv of one send ------------------------------------------------

# Happier reads these anywhere in its argv, even after `--`, so a message that is one of
# them would set the flag instead of being sent.
SEND_FLAGS = ("--json", "--wait", "--timeout", "--model", "--permission-mode", "--local-id", "--")


def send_argv(remote_id: str, message: str, local_id: str) -> list[str]:
    """`happier session send` with every option before `--` and the session and the
    message after it, so a message with a leading dash is never read as an option.
    Happier trims the message, so the trimmed text is what is sent and verified.
    Happier has no stdin or file input for a message: it stays visible in this
    process's argv to the same user."""
    text = message.strip()
    if not text:
        raise ValueError("the message is empty")
    if text in SEND_FLAGS:
        raise ValueError(f"the message {text!r} is one of Happier's own flags, which it reads "
                         f"anywhere in its argv; it would not be sent as text")
    if remote_id.startswith("-") or local_id.startswith("-"):
        raise ValueError("a session or local ID cannot start with a dash")
    return ["session", "send", "--json", "--local-id", local_id, "--", remote_id, text]


# --- readiness: three facts, reported apart ----------------------------------------

def readiness(process: str, backend: str, remote: str) -> dict:
    """process: alive | gone | unknown; backend: ready (its Codex conversation is
    recorded and stored) | starting | unknown; remote: reachable | inactive |
    unreachable | unknown | not-registered | lookup-failed (Happier could not say whether
    a remote session was registered). Ready only when all three agree; a live
    process never implies that Happier is reachable."""
    return {"process": process, "backend": backend, "remote": remote,
            "ready": process == "alive" and backend == "ready" and remote == "reachable"}


def remote_state(answer: Answer) -> str:
    """The remote reachability a `session status` answer shows."""
    if answer.ok:
        remote = remote_of(answer.data.get("session"))
        if remote is None or remote.active is None:
            return "unknown"
        return "reachable" if remote.active else "inactive"
    return "unknown" if failure_class(answer) != "other" else "unreachable"


# --- the stop verdict --------------------------------------------------------------

@dataclass(frozen=True)
class StopVerdict:
    outcome: str            # complete | partial | unknown
    reasons: tuple = ()

    @property
    def complete(self) -> bool:
        return self.outcome == "complete"


def stop_verdict(identities, remote_stop: str, remote_after: str) -> StopVerdict:
    """Whether a stop is complete, from agreeing process and remote evidence.

    `identities`: `(pid, recorded start, current start or None)` of every captured owned
    process; `remote_stop`: stopped | refused | timeout | not-registered (Happier was
    asked and the launch registered no remote session) | lookup-failed (Happier could
    not be asked, so a registered session may exist unseen); `remote_after`: the remote
    state afterwards (inactive | reachable meaning still active | unknown |
    not-registered | lookup-failed).

    Complete needs every captured identity gone and the owned remote session stopped and
    inactive. A surviving process is a partial stop. A remote that still flags itself
    active while no owned process survives is a stale flag: unverified, not a survivor.
    A closed pane alone, with no captured identity, proves nothing."""
    reasons = []
    if not identities:
        reasons.append("no owned process identity was captured, so a closed pane proves nothing")
    survivors = [(pid, start) for pid, start, now in identities if now is not None and now == start]
    unreadable = [pid for pid, start, now in identities if not start]
    if survivors:
        reasons.append("owned process(es) still run: " + ", ".join(
            f"{pid} (started {start})" for pid, start in survivors))
    if unreadable:
        reasons.append("the start time of owned process(es) " + ", ".join(map(str, unreadable))
                       + " was never captured")
    if remote_stop == "lookup-failed" or remote_after == "lookup-failed":
        remote_ok = False    # never learned: not the same as never registered
        reasons.append("Happier could not be asked whether this launch registered a remote "
                       "session, so one may still be active and reachable from a phone")
    elif remote_stop == "not-registered" and remote_after == "not-registered":
        remote_ok = True     # Happier says the launch registered no remote session
    else:
        remote_ok = remote_after == "inactive" and remote_stop in ("stopped", "refused", "not-registered")
        if remote_after == "reachable":
            reasons.append("the owned remote session still reports active"
                           + ("" if survivors else
                              " although no owned process survives: a stale flag, not a surviving "
                              "agent, but the stop is not verified"))
        elif remote_after != "inactive":
            reasons.append(f"the owned remote session's state is {remote_after} after the stop "
                           f"request ({remote_stop})")
    if survivors:
        return StopVerdict("partial", tuple(reasons))
    if reasons or not remote_ok:
        return StopVerdict("unknown", tuple(reasons) or ("the remote stop is not verified",))
    return StopVerdict("complete")


# --- the wrapper's exec ------------------------------------------------------------

def exec_happier(argv: list[str], prompt_path: str | None, nonce: str) -> None:
    """Replace this process with Happier under the sanitized environment, seeded only
    with this launch's own first input. Never returns."""
    first = None
    if prompt_path:
        with open(prompt_path, encoding="utf-8") as handle:
            first = pending_first_input(handle.read(), nonce)
    env, removed = child_environment(dict(os.environ), first)
    if removed:
        classes = sorted({cls for cls in removed.values() if cls != "not on the allowlist"})
        print(f"nogg: Happier starts from an allowlisted environment; {len(removed)} inherited "
              f"variable(s) dropped" + (f" ({', '.join(classes)})" if classes else ""), file=sys.stderr)
    os.execvpe(argv[0], argv, env)


def main(args: list[str]) -> int:
    """session-launch's last step: `exec --cwd D --sandbox S --approval A --network N
    [--model M] [--effort E] [--prompt P]`."""
    import argparse
    import uuid
    parser = argparse.ArgumentParser(prog="orchestrator_happier.py exec")
    for option in ("--cwd", "--sandbox", "--approval", "--network"):
        parser.add_argument(option, required=True)
    for option in ("--model", "--effort", "--prompt"):
        parser.add_argument(option)
    if not args or args[0] != "exec":
        parser.error("the only command is exec")
    opts = parser.parse_args(args[1:])
    try:
        argv = happier_argv(opts.cwd, opts.sandbox, opts.approval, opts.network, opts.model, opts.effort)
    except ValueError as exc:
        print(f"session-launch: refused: {exc}. The Codex/happier orchestrator starts only when its "
              f"backend authority is verified; nothing was started", file=sys.stderr)
        return 2
    nonce = f"{os.environ.get('NOGG_SESSION_NAME', 'nogg')}:{uuid.uuid4()}"
    exec_happier(argv, opts.prompt, nonce)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
