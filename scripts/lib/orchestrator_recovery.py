"""How the orchestrator supervisor recovers (dual-runtime-orchestrator, design Decision 4).

Pure decisions with the facts passed in: whether a live singleton session may be
adopted, how a legacy record without an agent is read, what a selection's checkpoint
holds, and whether a launch cold-starts, resumes its own exact conversation or refuses.
scripts/nogg observes the facts (records, transcripts, rollouts, process start times)
and writes the state; nothing here starts, stops or reads a runtime.

The requested selection lives in the canonical state; what a session actually is lives
in its record. They are compared, never merged: a record never changes the selection,
and a selection never makes a record adoptable.
"""
from __future__ import annotations

import copy
import uuid
from dataclasses import dataclass, field

import orchestrator_selection as selection_mod

Selection = selection_mod.Selection

# The record key that names each runtime's own conversation.
CONVERSATION_KEY = {"claude": "claude_session_id", "codex": "codex_thread_id"}
# The selections whose exact resume by recorded ID is verified in this version.
# Codex/happier waits for TASK-DRO-009; until then its established conversation is
# never resumed (design Decision 5).
EXACT_RESUME = (("claude", "native"), ("codex", "native"))
CONVERSATION_STATES = ("present", "missing", "foreign", "corrupt")


def exact_resume_verified(selection: Selection) -> bool:
    return (selection.agent, selection.control) in EXACT_RESUME


def _valid_id(value) -> bool:
    try:
        return isinstance(value, str) and str(uuid.UUID(value)) == value
    except ValueError:
        return False


# --- checkpoints -----------------------------------------------------------------

def make_checkpoint(selection: Selection, conversation_id: str | None, established: bool,
                    session_name: str, working_dir: str, at: str,
                    previous: dict | None = None, remote_session_id: str | None = None) -> dict:
    """One selection's checkpoint: the conversation it resumes and whether that
    conversation was ever established. `established_at` survives later updates."""
    kept = previous if isinstance(previous, dict) and previous.get(
        "conversation_id") == conversation_id else {}
    return {"agent": selection.agent, "control": selection.control,
            "conversation_id": conversation_id, "established": bool(established and conversation_id),
            "established_at": kept.get("established_at") or (at if established and conversation_id else None),
            "remote_session_id": remote_session_id if remote_session_id is not None
            else kept.get("remote_session_id"),
            "session_name": session_name, "working_dir": working_dir, "recorded_at": at}


def checkpoint_problem(checkpoint: object, selection: Selection) -> str | None:
    """Why `checkpoint` cannot be used for `selection`: corrupt, or foreign (it names
    another selection), or None."""
    if not isinstance(checkpoint, dict):
        return "is corrupt (not an object)"
    if (checkpoint.get("agent"), checkpoint.get("control")) != (selection.agent, selection.control):
        return (f"is foreign: it names {checkpoint.get('agent')}/{checkpoint.get('control')}, "
                f"not {selection}")
    conversation = checkpoint.get("conversation_id")
    if conversation is not None and not _valid_id(conversation):
        return "is corrupt (its conversation ID is not a UUID)"
    if not isinstance(checkpoint.get("established"), bool):
        return "is corrupt (no established flag)"
    if checkpoint["established"] and conversation is None:
        return "is corrupt (established without a conversation ID)"
    return None


def checkpoint_of(state: dict | None, selection: Selection):
    return ((state or {}).get("checkpoints") or {}).get(selection.slot)


def with_checkpoint(state: dict | None, selection: Selection, checkpoint: dict) -> dict:
    """A copy of `state` with `selection`'s checkpoint replaced; the saved selection and
    every other checkpoint are kept as they are."""
    new = copy.deepcopy(state) if state else selection_mod.empty_state()
    checkpoints = new.setdefault("checkpoints", {})
    for slot in selection_mod.SLOTS:
        checkpoints.setdefault(slot, None)
    checkpoints[selection.slot] = checkpoint
    return new


# --- the resume decision -----------------------------------------------------------

@dataclass(frozen=True)
class Conversation:
    """What the runtime's own storage says about one recorded conversation."""
    status: str            # present | missing | foreign | corrupt
    detail: str = ""


@dataclass(frozen=True)
class Decision:
    action: str            # cold | resume | refuse
    conversation_id: str | None = None
    reason: str = ""


def _clear_remedy(selection: Selection, state_path: str) -> str:
    return (f"To start a new {selection} conversation on purpose, run `scripts/nogg orchestrator "
            f"stop`, keep a copy of {state_path}, set its `checkpoints.\"{selection.slot}\"` to null "
            f"and run `scripts/nogg orchestrator start {selection.args()}`")


def resume_decision(selection: Selection, checkpoint, verify, state_path: str) -> Decision:
    """Cold start, exact resume or refusal for `selection`, decided before any spawn.

    No checkpoint is a first launch; a launch that never established a conversation
    retries its cold start. An established conversation is resumed only by its recorded
    ID, only where the selection's exact resume is verified, and only when `verify(id)`
    (a `Conversation`) finds it present; anything else refuses and keeps the checkpoint.
    Nothing here falls back to the newest conversation of the directory."""
    if checkpoint is None:
        return Decision("cold", reason=f"first {selection} launch: a cold start with the current persona")
    problem = checkpoint_problem(checkpoint, selection)
    if problem:
        return Decision("refuse", reason=(
            f"the {selection} checkpoint in {state_path} {problem}; it was kept and nothing was "
            f"started. Inspect it. " + _clear_remedy(selection, state_path)))
    conversation = checkpoint.get("conversation_id")
    if not checkpoint["established"]:
        return Decision("cold", reason=(
            f"the last {selection} launch never established a conversation"
            + (f" ({conversation} was never written)" if conversation else "")
            + ": its cold start is retried"))
    if not exact_resume_verified(selection):
        return Decision("refuse", conversation, (
            f"exact resume is not verified for {selection}, so its established conversation "
            f"{conversation} is not resumed after a crash, restart, reboot or switch back "
            f"(TASK-DRO-009); its checkpoint is kept and nothing was started. To keep an "
            f"orchestrator running, choose a selection with a verified exact resume: `scripts/nogg "
            f"orchestrator stop`, then `scripts/nogg orchestrator start --agent claude` or "
            f"`--agent codex --control native`. " + _clear_remedy(selection, state_path)))
    found = verify(conversation)
    if found.status == "present":
        return Decision("resume", conversation, f"resuming {selection} conversation {conversation}")
    return Decision("refuse", conversation, (
        f"the recorded {selection} conversation {conversation} is {found.status}"
        + (f" ({found.detail})" if found.detail else "")
        + f"; its checkpoint is kept and nothing was started. Nogging never resumes the newest "
          f"conversation of the directory or starts fresh in place of a known one. Restore the "
          f"conversation if you can. " + _clear_remedy(selection, state_path)))


# --- records: legacy reading and adoption -------------------------------------------

def claude_identity_verified(record: dict, transcript_present: bool) -> bool:
    """A record's Claude identity is verified when its recorded Claude session ID has a
    transcript under its working directory, or its own launch argv names that ID."""
    sid = record.get("claude_session_id")
    if not _valid_id(sid):
        return False
    if transcript_present:
        return True
    argv = record.get("command") or []
    return any(argv[i] in ("--session-id", "--resume") and argv[i + 1] == sid
               for i in range(len(argv) - 1)) if isinstance(argv, list) else False


def record_selection(record: dict, claude_verified: bool) -> Selection | None:
    """The selection a record describes. A legacy record without an agent is
    Claude/native only on verified Claude identity, else unknown (None)."""
    agent = record.get("agent")
    if agent is None:
        return selection_mod.LEGACY if claude_verified else None
    control = record.get("control") or "native"
    if (agent, control) not in selection_mod.SUPPORTED:
        return None
    return Selection(agent, control)


@dataclass(frozen=True)
class Observed:
    """The facts of the live singleton: its tmux name, the main checkout, and the
    current start time of the record's process (None when it is gone or unreadable)."""
    session_name: str
    main_checkout: str
    process_start: str | None = None


@dataclass(frozen=True)
class Adoption:
    ok: bool
    reasons: list = field(default_factory=list)
    unknown: bool = False      # the singleton is not provably this orchestrator's at all


def adoption(record, selection: Selection, checkpoint, observed: Observed,
             claude_verified: bool) -> Adoption:
    """Whether the live singleton session may be adopted for `selection`: its record
    must be an orchestrator record of this name and main checkout, of the selected
    runtime and control, with the checkpoint's conversation and remote IDs, and its
    recorded process (when recorded) still the same process."""
    if not isinstance(record, dict):
        return Adoption(False, ["it has no orchestrator record"], unknown=True)
    if record.get("role") != "orchestrator":
        return Adoption(False, [f"its record has role {record.get('role')!r}, not orchestrator"], unknown=True)
    reasons = []
    if record.get("name") != observed.session_name:
        reasons.append(f"its record names {record.get('name')!r}, not {observed.session_name}")
    if record.get("working_dir") != observed.main_checkout:
        reasons.append(f"it runs in {record.get('working_dir')!r}, not the main checkout "
                       f"{observed.main_checkout}")
    found = record_selection(record, claude_verified)
    if found is None:
        reasons.append("its record has no agent and no verified Claude identity"
                       if record.get("agent") is None else
                       f"its record names an unsupported runtime {record.get('agent')}/"
                       f"{record.get('control') or 'native'}")
        return Adoption(False, reasons, unknown=True)
    if found != selection:
        reasons.append(f"it runs {found}, but the selection is {selection}")
    key = CONVERSATION_KEY[found.agent]
    recorded = record.get(key)
    if found.agent == "claude" and not _valid_id(recorded):
        reasons.append("its record carries no Claude session ID")
    if isinstance(checkpoint, dict) and not checkpoint_problem(checkpoint, found):
        expected = checkpoint.get("conversation_id")
        if expected and recorded and expected != recorded:
            reasons.append(f"it runs conversation {recorded}, but the {found} checkpoint names {expected}")
        remote = checkpoint.get("remote_session_id")
        if remote and record.get("happier_session_id") and remote != record["happier_session_id"]:
            reasons.append(f"it runs remote session {record['happier_session_id']}, but the checkpoint "
                           f"names {remote}")
    pid, start = record.get("session_pid"), record.get("session_pid_start")
    if type(pid) is int and start:
        if observed.process_start is None:
            reasons.append(f"its recorded process {pid} is gone")
        elif observed.process_start != start:
            reasons.append(f"process {pid} started at {observed.process_start}, not at the recorded "
                           f"{start} (another process reuses the ID)")
    return Adoption(not reasons, reasons)


def adoption_refusal(session_name: str, verdict: Adoption, socket: str = "nogging") -> str:
    what = "unknown ownership" if verdict.unknown else "ownership that does not match"
    return (f"the tmux session {session_name} exists with {what}: {'; '.join(verdict.reasons)}. "
            f"It was neither adopted nor terminated, and no agent was started. Reconcile it "
            f"yourself: attach (`tmux -L {socket} attach -t {session_name}`) and check what runs "
            f"there; end it if it is not this orchestrator, or stop it with `scripts/nogg "
            f"orchestrator stop` if it is, then start the orchestrator again")
