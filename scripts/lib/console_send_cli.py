"""The `chat-send` verb of `nogg ticket` and the image-copy helpers it and the stop path use (moved
out of scripts/nogg by TASK-AKJ-003, change architecture-improvement-delivery-verbs Decision 3).

`nogg`'s helpers arrive through the host object first, as in `ticket_cli`: the host looks every
name up in `nogg` when it is used, so `ORCHESTRATOR_HOME` and a test's replacement apply.
scripts/nogg keeps `console_ticket_chat_send`, `console_agent_image_copies` and
`session_stop_clear_image_copies` as one-line delegates with the same signatures.
"""
from __future__ import annotations

import io
import sys
import time
from contextlib import redirect_stdout


def console_ticket_chat_send(h, args, grant, now_fn, stdin=None):
    """`nogg ticket chat-send --grant <id>` (TASK-CVS-002): one confirmed Console message to the recorded
    Claude or Codex orchestrator, or (TASK-CAG-002) to a recorded Planner or Lead. Every field but the text
    comes from the grant; the text arrives only on standard input and must match the grant's length and
    digest (TASK-CCU-001). The target and its readiness are checked last, delivery is attempted once, and
    the receipt holds no text."""
    import console_chat_send as cs
    import console_receipts as store
    import console_ticket_grants as grants
    if grant is None:
        raise grants.GateRefused("not_allowed", "a Console message needs a Console grant; "
                                 "the operator uses `nogg session send`")
    try:
        params = grants.bind_params(grant, {})
        if "text" in params:
            raise cs.Refused("bad_grant", "a Console grant never holds the message text; nothing was sent")
        text = cs.read_text(stdin if stdin is not None else getattr(sys.stdin, "buffer", None),
                            allow_empty=bool(params.get("images")))
        fields = cs.check_fields({**params, "text": text})
        # TASK-CIM-002: each image id becomes a checked file in the Console's private image store.
        images_dir = (h.ORCHESTRATOR_HOME / ".nogging" / "state" / "console").resolve() / cs.IMAGES_DIR
        name = fields["session"]
        directory = store.private_dir(h.ORCHESTRATOR_HOME / ".nogging" / "state" / "console" / "chat-sends")
        issue = cs.receipt_issue(fields["key"])
        with store.hold(directory, issue):
            prior = cs.prior_outcome(store.read(directory, issue), fields)
            if prior is not None:
                return cs.result(fields, prior, repeat=True)

            def recheck():
                records_now = [rec for _, rec in h.session_records(h.canonical_sessions_dir())]
                rec = next((item for item in records_now if isinstance(item, dict) and item.get("name") == name), None)
                state = h.reconciled_state(rec, h.tmux_sessions()) if isinstance(rec, dict) else None
                cs.check_target(rec, fields, orchestrator_name=h.orchestrator_session_name(), state=state)
                return rec

            target_record = recheck()
            images = cs.resolve_images(images_dir, fields["images"])
            if images and (target_record.get("role") or "lead") != "orchestrator":
                images = h.console_agent_image_copies(target_record, images, cs)
            fields["image_bytes"] = sum(size for _, size in images)
            delivered = cs.with_image_lines(fields["text"], images)
            stamp = lambda: now_fn().isoformat()

            class Attempt:
                begun = False
                def begin(self, source=None):
                    recheck()
                    store.write(directory, issue, cs.receipt(fields, "pending", stamp()))
                    self.begun = True
                def retract(self):
                    if self.begun:
                        store.remove(directory, issue)
                        self.begun = False
                def finish(self, state, route=None):
                    pass

            attempt = Attempt()
            if target_record.get("control") == "happier":
                # The Happier route takes no attempt hook: mark the attempt before it can send.
                attempt.begin()
            try:
                with redirect_stdout(io.StringIO()):
                    route = h._send_serialized(name, delivered, verify=True, attempt=attempt)
            except cs.Refused:
                raise
            except Exception:
                if not attempt.begun:
                    raise cs.Refused("not_delivered", "the message was not delivered; nothing is reported as sent") from None
                store.write(directory, issue, cs.receipt(fields, "unverified", stamp()))
                return cs.result(fields, "unverified", repeat=False)
            state = cs.outcome_of(route)
            store.write(directory, issue, cs.receipt(fields, state, stamp()))
            return cs.result(fields, state, repeat=False)
    except store.StoreError as exc:
        raise grants.GateRefused("source_error", str(exc)) from None
    except cs.Refused as refused:
        raise grants.GateRefused(refused.code, refused.message) from None


def console_agent_image_copies(h, record, images, cs):
    """TASK-CAI-001: a Planner's or Lead's images as private copies in its own worktree (design
    Decision 1). The worktree must be one Git lists for this repository; any failure refuses all."""
    copier = h._lib_import("console_chat_image_copy")
    listed = h.run("git", "worktree", "list", "--porcelain", check=False)
    try:
        worktree = copier.check_worktree(record.get("working_dir"),
                                         copier.worktree_paths(listed.stdout) if listed.returncode == 0 else [])
        return copier.copy_images(worktree, images, now=time.time)
    except copier.CopyRefused as refused:
        raise cs.Refused(refused.code, refused.message) from None


def session_stop_clear_image_copies(h, rec):
    """TASK-CHF-005: a stopped Planner's or Lead's image copies leave its own worktree (Decision 5).
    Any failure is ignored; the stop never fails or waits on it."""
    if not rec.get("working_dir"):
        return
    try:
        copier = h._lib_import("console_chat_image_copy")
        listed = h.run("git", "worktree", "list", "--porcelain", check=False, timeout=5)
        if listed.returncode == 0:
            copier.clear_copies(rec.get("working_dir"), copier.worktree_paths(listed.stdout))
    except Exception:
        pass
