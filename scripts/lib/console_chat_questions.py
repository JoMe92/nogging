"""Format, validate and pair a runtime question dialog and its answer (TASK-AJB-001).

Only the question tool block and the tool result that answers it are read; every other tool block
and tool result stays hidden. Transcript reading, paging and sender checks stay in
``console_api_chat``, which supplies its text extraction (``content_text``) and visible-text filter
(``shown``) to this module; this module imports neither, so there is no import cycle and each rule
keeps one implementation.
"""
from __future__ import annotations

import re
from typing import Any, Callable

QUESTION_TOOL = "AskUserQuestion"
ANSWER_PREFIX = "Your questions have been answered:"
MAX_QUESTIONS = 4
MAX_CHOICES = 8
MAX_QUESTION_CHARS = 1000
MAX_LABEL_CHARS = 200
MAX_DESCRIPTION_CHARS = 500
TOOL_ID = re.compile(r"^[A-Za-z0-9_-]{1,128}$")


def short(value: Any, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    text = " ".join(value.split())
    return text if len(text) <= limit else text[: limit - 1] + "\u2026"


def question_text(block: dict) -> str:
    """The questions of one question tool block as plain Markdown: each question, then its choices."""
    data = block.get("input") if isinstance(block.get("input"), dict) else {}
    questions = data.get("questions") if isinstance(data.get("questions"), list) else []
    parts = []
    for item in questions[:MAX_QUESTIONS]:
        if not isinstance(item, dict):
            continue
        asked = short(item.get("question"), MAX_QUESTION_CHARS)
        if not asked:
            continue
        lines = [asked]
        options = item.get("options") if isinstance(item.get("options"), list) else []
        for option in options[:MAX_CHOICES]:
            if not isinstance(option, dict):
                continue
            label = short(option.get("label"), MAX_LABEL_CHARS)
            if not label:
                continue
            description = short(option.get("description"), MAX_DESCRIPTION_CHARS)
            lines.append(f"- {label}" + (f" \u2014 {description}" if description else ""))
        parts.append("\n".join(lines))
    return "\n\n".join(parts)


def claude_question(content: Any) -> dict | None:
    """A question tool block in an assistant row: its text and its tool id, or ``None``."""
    if not isinstance(content, list):
        return None
    for item in content:
        if (isinstance(item, dict) and item.get("type") == "tool_use" and item.get("name") == QUESTION_TOOL
                and isinstance(item.get("id"), str) and TOOL_ID.fullmatch(item["id"])):
            text = question_text(item)
            if text.strip():
                return {"text": text, "question_id": item["id"]}
    return None


def claude_answer(content: Any, *, content_text: Callable[[Any], str],
                  shown: Callable[[str], str]) -> dict | None:
    """The tool result that answers a question: its text and the tool id it answers, or ``None``."""
    if not isinstance(content, list):
        return None
    for item in content:
        if not isinstance(item, dict) or item.get("type") != "tool_result" or item.get("is_error") is True:
            continue
        target = item.get("tool_use_id")
        text = content_text(item.get("content"))
        if isinstance(target, str) and TOOL_ID.fullmatch(target) and shown(text).lstrip().startswith(ANSWER_PREFIX):
            return {"text": text.strip(), "answer_to": target}
    return None


def pair_questions(messages: list[dict], earlier: Callable[[str], bool] | None = None) -> list[dict]:
    """Keep an answer once, only after the question it answers; drop the tool ids from what is shown.

    ``earlier(tool_id)`` says whether that question lies before this read (a page or snapshot
    boundary between question and answer), so the owner's answer is not lost at the boundary."""
    asked: set[str] = set()
    answered: set[str] = set()
    result = []
    for message in messages:
        question, answer = message.get("question_id"), message.get("answer_to")
        if answer is not None:
            if answer in answered or (answer not in asked and not (earlier and earlier(answer))):
                continue
            answered.add(answer)
        if question is not None:
            asked.add(question)
        result.append({key: value for key, value in message.items() if key not in ("question_id", "answer_to")})
    return result
