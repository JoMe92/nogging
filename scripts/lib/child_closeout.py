"""One decision for one child. Its parent owns the handoff and the host action."""
from __future__ import annotations

from dataclasses import dataclass
import json
import os
import sys


@dataclass(frozen=True)
class Child:
    action: str
    expected: bool
    finished: bool
    held: bool


def decide(child, *, short, accepted):
    if not short:
        return "keep", "not designated one-shot at launch"
    if not child.expected:
        return "keep", "not the expected delegated helper"
    if not child.finished:
        return "keep", "successful completion not established"
    if child.held:
        return "keep", "retained, pending or linked work"
    if not accepted:
        return "keep", "record and resolve the result first"
    return child.action, "short child accepted"


def t3_child(t, parent, child):
    """Use only the thread metadata from t3_thread_read. Sparse optional flags are
    omitted by the tool when false. Provider children have no independent runs."""
    expected = (bool(parent) and parent != child and t.get("threadId") == child
                and t.get("parentThreadId") == parent and t.get("createdBy") == "agent"
                and t.get("relationshipToParent") == "subagent")
    count = t.get("runCount")
    if t.get("creationSource") == "provider":
        finished = (t.get("readOnly") is True and t.get("settled") is True
                    and t.get("status") == "idle" and count == 0)
    else:
        finished = (t.get("creationSource") == "mcp" and t.get("status") == "completed" and count == 1)
    held = (t.get("activeRunId", True) is not None or type(t.get("pendingRequestCount")) is not int
            or t["pendingRequestCount"] != 0
            or t.get("archived") is not False or t.get("snoozed") is not False
            or t.get("linkedPullRequest", True) is not None
            or any(t.get(key) for key in ("pinned", "blockedOnThreadWait", "pendingQuestionRequestIds",
                                         "pendingBackgroundTasks", "pullRequests", "pullRequestCount",
                                         "openPullRequestCount")))
    return Child("archive", expected, finished and type(count) is int, held)


def session_child(record, name, signal):
    expected = (record.get("name") == name and str(record.get("role")).startswith("specialist:"))
    return Child("cleanup", expected, record.get("state") == "stopped" and signal == "done",
                 bool(record.get("pinned")))


def run(h, args):
    if args.host == "t3":
        try:
            raw = sys.stdin.buffer.read(65537)
            if len(raw) > 65536:
                raise RuntimeError("thread metadata exceeds 64 KiB")
            snapshot = json.loads(raw)
        except ValueError as exc:
            raise RuntimeError("expected the thread object from t3_thread_read on stdin") from exc
        if not isinstance(snapshot, dict):
            raise RuntimeError("expected one T3 thread object")
        child = t3_child(snapshot, os.environ.get("T3CODE_THREAD_ID", "").strip(), args.child)
    else:
        signals = h.signals_module()
        if not signals.is_session_name(args.child):
            raise RuntimeError("expected one managed session name")
        path, record = h.load_session(args.child)
        events = signals.read_events(path.with_suffix(".events.jsonl"))
        signal = signals.current_signal(events) or {}
        event = signal.get("event") if signal.get("source") == signals.SIGNAL_SOURCE else None
        child = session_child(record, args.child, event)
    action, reason = decide(child, short=args.short, accepted=args.accepted)
    print(f"{action}: {reason}")
