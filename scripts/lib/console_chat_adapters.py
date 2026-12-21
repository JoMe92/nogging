"""Interpret one Claude, Codex or Pi transcript row as a chat message (TASK-AJG-001).

Pure row adapters: no file I/O, no sanitization, no receipts. Every adapter gets a row's sender
from one entry point, ``adapter_message``; ``console_api_chat`` re-exports these names.
"""
from __future__ import annotations

from typing import Any

import console_chat_questions as cq
from console_chat_sender import _shown, codex_machine, paste_sender, unwrap_pastes, user_sender
from console_chat_time import source_time

MAX_IMAGES = 20
IMAGE_TYPES = frozenset({"image", "input_image"})

def _content_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if not isinstance(content, list):
        return ""
    parts = []
    for item in content:
        if (isinstance(item, dict) and item.get("type") in {"text", "input_text", "output_text"}
                and isinstance(item.get("text"), str)):
            parts.append(item["text"])
    return "\n".join(parts)


def _image_count(content: Any, extra: Any = None) -> int:
    count = 0
    if isinstance(content, list):
        count = sum(1 for item in content if isinstance(item, dict) and item.get("type") in IMAGE_TYPES)
    if isinstance(extra, list):
        count += len(extra)
    return min(count, MAX_IMAGES)


def _with_images(message: dict | None, count: int) -> dict | None:
    if message is not None and count > 0:
        message["images"] = count
    return message


def adapter_message(role: str, text: str, images: int, time: str | None, *,
                    machine_flag: bool = False, paste: bool = False) -> dict | None:
    """TASK-CCA-002 (design Decision 2): the one sender entry point of every adapter.

    Returns ``None`` for an empty row, the agent for an assistant row and the sender rule's answer
    for a user row. ``paste`` skips leading paste tags (Claude only); Codex and Pi do not."""
    if not _shown(text).strip() and not images:
        return None
    if role != "user":
        sender = "agent"
    elif paste:
        sender = paste_sender(text, machine_flag=machine_flag)
    else:
        sender = user_sender(text, machine_flag=machine_flag)
    return _with_images({"sender": sender, "text": text, "time": time}, images)


def _claude_queued(row: dict) -> dict | None:
    """TASK-CX3-001 (design Decision 1): a prompt the runtime queued during a turn is a user-role row.

    Only the prompt mode counts; a queued slash command or shell escape is not a message. The text
    passes the same sender rule as every user row, so a delivery or harness tag stays ``system``."""
    attachment = row.get("attachment")
    if not isinstance(attachment, dict) or attachment.get("type") != "queued_command":
        return None
    if attachment.get("commandMode") != "prompt":
        return None
    text = unwrap_pastes(_content_text(attachment.get("prompt")))
    result = adapter_message("user", text, 0, source_time(row.get("timestamp")), paste=True)
    if result is not None:
        result["queued"] = True
    return result




def _claude_answer(content: Any) -> dict | None:
    """The tool result that answers a question, read with this module's text and visibility rules."""
    return cq.claude_answer(content, content_text=_content_text, shown=_shown)


def claude_message(row: Any) -> dict | None:
    if not isinstance(row, dict):
        return None
    if row.get("type") == "attachment":
        return _claude_queued(row)
    if row.get("type") not in ("user", "assistant"):
        return None  # TASK-CX4-001: only conversation rows; an api-request-blob copy yields nothing.
    message = row.get("message") if isinstance(row.get("message"), dict) else {}
    role = message.get("role") or row.get("type")
    if role not in ("user", "assistant"):
        return None
    content = message.get("content", row.get("content"))
    time = source_time(row.get("timestamp"))
    if role == "assistant":
        question = cq.claude_question(content)
        if question:
            said = _content_text(content).strip()
            text = (said + "\n\n" if said else "") + question["text"]
            return {"sender": "agent", "text": text, "time": time, "kind": "question",
                    "question_id": question["question_id"]}
    elif not (row.get("isMeta") is True or row.get("isCompactSummary") is True):
        answer = _claude_answer(content)
        said = answer and adapter_message("user", answer["text"], 0, time)
        if said and said["sender"] == "owner":
            return {"sender": "owner", "text": answer["text"], "time": time, "kind": "answer",
                    "answer_to": answer["answer_to"]}
    text = _content_text(content)
    if role == "user":
        text = unwrap_pastes(text)
    flagged = row.get("isMeta") is True or row.get("isCompactSummary") is True
    result = adapter_message(role, text, _image_count(content), time, machine_flag=flagged, paste=True)
    if result is not None and role == "assistant" and row.get("isApiErrorMessage") is True:
        # TASK-CX5-002: Claude Code's own error (login expiry, usage limit) is a notice of the
        # runtime, not the agent's reply. The sender stays the agent so it is still announced.
        result["kind"] = "runtime"
    return result


def codex_message(row: Any) -> dict | None:
    if not isinstance(row, dict):
        return None
    payload = row.get("payload") if isinstance(row.get("payload"), dict) else {}
    role = content = extra = None
    if row.get("type") == "response_item" and payload.get("type") == "message":
        role, content = payload.get("role"), payload.get("content")
    elif row.get("type") == "event_msg" and payload.get("type") == "user_message":
        role, content, extra = "user", payload.get("message"), payload.get("images")
    if role not in ("user", "assistant"):
        return None
    text = _content_text(content)
    # TASK-HS6-002 (design Decision 2): a known machine tag or client_authored: false is system.
    meta = payload.get("metadata") if isinstance(payload.get("metadata"), dict) else {}
    flagged = role == "user" and (codex_machine(text) or payload.get("client_authored") is False
                                  or meta.get("client_authored") is False)
    return adapter_message(role, text, _image_count(content, extra),
                           source_time(row.get("timestamp")), machine_flag=flagged)


def pi_message(row: Any) -> dict | None:
    if not isinstance(row, dict) or row.get("type") != "message":
        return None
    message = row.get("message") if isinstance(row.get("message"), dict) else {}
    role = message.get("role")
    if role not in ("user", "assistant"):
        return None
    return adapter_message(role, _content_text(message.get("content")), _image_count(message.get("content")),
                           source_time(row.get("timestamp"), message.get("timestamp")))
