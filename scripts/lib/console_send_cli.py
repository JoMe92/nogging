"""The `chat-send`, `answer` and `intervene` verbs of `nogg ticket` and the image-copy helpers
chat-send and the stop path use (moved out of scripts/nogg by TASK-AKJ-003 and TASK-AKJ-004, change
architecture-improvement-delivery-verbs Decision 3).

`nogg`'s helpers arrive through the host object first, as in `ticket_cli`: the host looks every
name up in `nogg` when it is used, so `ORCHESTRATOR_HOME` and a test's replacement apply.
scripts/nogg keeps `console_ticket_chat_send`, `console_ticket_answer`, `console_ticket_intervene`,
`console_agent_image_copies` and `session_stop_clear_image_copies` as one-line delegates with the same signatures.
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


def console_ticket_answer(h, api, args, grant, via, now_fn):
    """`nogg ticket answer` behind the gate (console-product-workspace §7): one reviewed answer to the
    current question of one live Lead. The target is checked, then checked again under the session's
    delivery lock just before the verified send; one answer per question, a repeat returns the
    recorded outcome and an unknown one is reconciled from evidence, never sent again."""
    import console_decision as cd
    import console_receipts as store
    import console_ticket_grants as grants
    import session_signals as signals
    given = {key: getattr(args, key) for key in ("session", "instance", "bead", "observation")
             if getattr(args, key, None) is not None}
    if getattr(args, "option", None) is not None:
        given.update(kind="option", option=args.option)
    if getattr(args, "text", None) is not None:
        given.update(kind="free", text=args.text)
    fields = grants.bind_params(grant, given)
    try:
        name = fields.get("session")
        if not isinstance(name, str) or not cd.SESSION_NAME.fullmatch(name):
            raise cd.Refused("bad_field", "an answer names one session")
        found = h.console_question(api, name, signals, task=False)
        if found is None:
            raise cd.Refused("unknown_session", "no managed session has that name")
        _rec, events, view = found
        cd.check_target(view, fields)
        kind, answer = cd.clean_answer(fields, view["question"]["options"])
        digest = cd.action_digest(view, kind, answer)
        message = cd.compose(view, answer)
        directory = store.private_dir(h.ORCHESTRATOR_HOME / h.CONSOLE_RESPONSES)
        h.console_sweep_receipts(directory, now_fn)
        issue = cd.issue_key(view)
        result = {"session": name, "bead": view["bead"], "observation": view["question"]["observation"],
                  "kind": kind, "digest": digest}
        with store.hold(directory, issue):
            prior = store.read(directory, issue)
            decision = cd.prior_decision(prior, digest)
            if decision == "conflict":
                raise cd.Refused("already_answered", "this question already has another answer; "
                                                     "a new question needs a new preview")
            if decision == "repeat":
                state = h._answer_reconciled(name, directory, issue, prior, events, message)
                return {**result, "result": state, "repeat": True, "route": prior.get("route")}

            def recheck():
                again = h.console_question(api, name, signals, task=False)
                if again is None:
                    raise cd.Refused("stale", "the session is gone; nothing was sent")
                cd.check_target(again[2], fields)
                if cd.action_digest(again[2], kind, answer) != digest:
                    raise cd.Refused("stale", "the question changed; nothing was sent")

            attempt = h._AnswerAttempt(directory, issue, cd.new_receipt(view, kind, digest, message, h.now()), recheck)
            pi_inbox = (view["agent"] == "pi")
            try:
                with redirect_stdout(io.StringIO()):
                    route = h._send_serialized(name, message, verify=True, attempt=attempt,
                                             hold_when_working=True, pi_inbox_required=pi_inbox,
                                             codex_queue=(kind == "option"))
            except cd.Refused:
                raise
            except Exception as exc:
                if not attempt.begun:
                    text = signals.clean_excerpt(str(exc), h.redact, limit=300) or "the session took nothing"
                    raise cd.Refused("not_delivered", f"{text}; nothing was sent") from None
                attempt.finish("unknown")
                return {**result, "result": "unknown", "repeat": False, "route": None,
                        "detail": "the transport did not confirm the answer; it is never sent again"}
            state = cd.outcome_state(route)
            attempt.finish(state, route)
            return {**result, "result": state, "repeat": False, "route": attempt.record.get("route")}
    except store.StoreError as exc:
        raise grants.GateRefused("source_error", str(exc)) from None
    except cd.Refused as refused:
        raise grants.GateRefused(refused.code, refused.message) from None


def console_ticket_intervene(h, api, args, grant, now_fn):
    """One confirmed, target-bound instruction or stop; uncertain steering is never replayed."""
    import console_intervention as ci
    import console_receipts as store
    import console_ticket_grants as grants
    import session_signals as signals
    given = {key: getattr(args, key, None) for key in
             ("action", "session", "instance", "bead", "task", "confirmed", "text", "worktree")
             if getattr(args, key, None) is not None}
    fields = grants.bind_params(grant, given)
    action = fields.pop("action", None)
    try:
        canonical, message = ci.check_fields(fields, action=action)
        name = canonical["session"]
        def snapshot():
            records_now = [rec for _, rec in h.session_records(h.canonical_sessions_dir())]
            rec, view = h.console_intervention_snapshot(api, name, records_now, signals)
            if rec is None or view is None:
                raise ci.Refused("unknown_session", "no managed session has that name")
            ci.check_target(view, canonical, action=action,
                            current_fingerprint=view.get("worktree", {}).get("fingerprint"))
            return rec, view

        rec, view = snapshot()
        digest = ci.digest(action, canonical)
        issue = ci.receipt_key(name, canonical["instance"], action, digest)
        directory = store.private_dir(h.ORCHESTRATOR_HOME / ".nogging/state/console/interventions")
        with store.hold(directory, issue):
            prior = store.read(directory, issue)
            decision = ci.prior_decision(prior, action, digest)
            if decision != "send":
                state = decision
                return {"session": name, "instance": canonical["instance"], "bead": canonical["bead"],
                        "task": canonical["task"], "action": action, "result": state, "repeat": True,
                        "message": ci.receipt_message(state)}

            def recheck():
                _current, fresh = snapshot()
                if action == "stop" and fresh["worktree"].get("fingerprint") != canonical["worktree"]:
                    raise ci.Refused("stale_worktree", "the worktree changed after preview; review its current dirty state")

            receipt = {"v": 1, "action": action, "session": name, "instance": canonical["instance"],
                       "bead": canonical["bead"], "task": canonical["task"], "digest": digest,
                       "state": "pending", "created_at": now_fn().isoformat(), "updated_at": now_fn().isoformat()}

            class Attempt:
                begun = False
                def begin(self, source=None):
                    recheck()
                    if source:
                        receipt["route"] = str(source).split(":")[0][:40]
                    receipt["state"] = "pending"
                    receipt["updated_at"] = now_fn().isoformat()
                    store.write(directory, issue, receipt)
                    self.begun = True
                def retract(self):
                    if self.begun:
                        store.remove(directory, issue)
                        self.begun = False
                def finish(self, state, route=None):
                    receipt["state"] = state if state in ("queued", "started", "unknown", "stopped") else "unknown"
                    receipt["route"] = route.split(":")[0][:40] if isinstance(route, str) else receipt.get("route")
                    receipt["updated_at"] = now_fn().isoformat()
                    store.write(directory, issue, receipt)

            if action == "stop":
                recheck()
                store.write(directory, issue, receipt)
                try:
                    with redirect_stdout(io.StringIO()):
                        h.session_stop(name, "stopped by owner in Console", expected_instance=canonical["instance"])
                except h.SessionStopRefusedBeforeEffect as exc:
                    store.remove(directory, issue)
                    raise ci.Refused("stop_refused", str(exc)) from None
                except Exception:
                    receipt.update(state=ci.stop_failure_receipt(refused_before_effect=False),
                                   updated_at=now_fn().isoformat())
                    store.write(directory, issue, receipt)
                    return {"session": name, "instance": canonical["instance"], "bead": canonical["bead"],
                            "task": canonical["task"], "action": action, "result": "unknown", "repeat": False,
                            "message": "The stop may have reached the Lead. Its worktree is preserved; inspect session state before acting again."}
                receipt.update(state="stopped", updated_at=now_fn().isoformat())
                store.write(directory, issue, receipt)
                return {"session": name, "instance": canonical["instance"], "bead": canonical["bead"],
                        "task": canonical["task"], "action": action, "result": "stopped", "repeat": False}

            attempt = Attempt()
            safe_message = (f"[nogg console guidance {digest[:12]}] For your current task {canonical['task']} on "
                            f"{canonical['bead']} only: {message}\nIf this changes the agreed scope, stop and return "
                            "the decision to the owner; do not broaden the task.")
            try:
                with redirect_stdout(io.StringIO()):
                    route = h._send_serialized(name, safe_message, verify=True, attempt=attempt, hold_when_working=True,
                                             expected_instance=canonical["instance"])
            except ci.Refused as refused:
                raise refused
            except Exception:
                if not attempt.begun:
                    raise ci.Refused("not_delivered", "the guidance was not verified; nothing is reported as sent") from None
                attempt.finish("unknown")
                return {"session": name, "instance": canonical["instance"], "bead": canonical["bead"],
                        "task": canonical["task"], "action": action, "result": "unknown", "repeat": False,
                        "message": ci.receipt_message("unknown")}
            state = "queued" if isinstance(route, str) and route.startswith("pi inbox: delivered (queued)") else "started"
            attempt.finish(state, route)
            return {"session": name, "instance": canonical["instance"], "bead": canonical["bead"],
                    "task": canonical["task"], "action": action, "result": state, "repeat": False,
                    "message": ci.receipt_message(state)}
    except store.StoreError as exc:
        raise grants.GateRefused("source_error", str(exc)) from None
    except ci.Refused as refused:
        raise grants.GateRefused(refused.code, refused.message) from None
