"""Bench's own transcript reader for effect runs (change-effect-measurement, design Decision 4).

It reads the transcript directories the runner copies out of a container (Claude Code
``~/.claude/projects/**/*.jsonl``, Codex ``~/.codex/sessions/**/*.jsonl``) and returns, per model,
fresh input, cache read, cache write and output tokens, plus the turns, the tool calls and, for each
named skill, whether it was loaded. It imports nothing from Nogging.

Counting follows the impact usage helper so that the two agree on the recorded fixtures:

* a Claude message is keyed by its session and message id; a Codex response by its session and
  response id; the last valid revision of each is kept (the model, the uncached input and, for
  Claude, the cache read must not change, and the output must not shrink); Codex's ``event_msg``
  token summaries overlap the per-response records and are ignored;
* fresh input excludes cache reads and writes. Claude reports ``input_tokens`` apart from its cache
  counts, so that figure is already the fresh input; only Codex reports input inclusive of cached
  tokens, so its fresh input is that figure minus the cache read and cache write counts, never
  below zero.

A *turn* is one assistant message (Claude) or one model response (Codex: a response with a usage
record; a transcript with no usage record counts its assistant message items instead). A *tool call*
is a ``tool_use`` block (Claude) or a function, shell or custom tool call or a command item (Codex),
counted once however often a streaming revision repeats it.

A skill is *loaded* when a ``Skill`` tool call names it, or when any tool call other than a file
write names ``<skill>/SKILL.md``. Prose that merely mentions the file does not count.

A line that is not a JSON object is skipped and counted in ``unreadable``; it never stops the read.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field
from pathlib import Path

READER_VERSION = "bench-1"

# Tools that write a file: naming ``SKILL.md`` in them is an edit, not a load.
WRITE_TOOLS = frozenset({"Write", "Edit", "MultiEdit", "NotebookEdit", "apply_patch"})
CODEX_CALL_TYPES = frozenset({"function_call", "local_shell_call", "custom_tool_call"})
CODEX_ITEM_CALLS = frozenset({"command_execution", "mcp_tool_call"})


@dataclass
class TranscriptUsage:
    usage: dict[str, dict[str, int]] = field(default_factory=dict)
    turns: int = 0
    tool_calls: int = 0
    skills: dict[str, bool] = field(default_factory=dict)
    unreadable: int = 0
    files: int = 0

    def as_dict(self) -> dict:
        return {
            "reader_version": READER_VERSION,
            "usage": self.usage,
            "turns": self.turns,
            "tool_calls": self.tool_calls,
            "skills": self.skills,
            "unreadable": self.unreadable,
        }


def transcripts(dirs: Iterable[Path | str]) -> list[Path]:
    """Every ``*.jsonl`` file under the given directories (or the given files), in a stable order."""
    out: list[Path] = []
    for d in dirs:
        d = Path(d)
        if d.is_file():
            out.append(d)
        elif d.is_dir():
            out.extend(sorted(p for p in d.rglob("*.jsonl") if p.is_file()))
    return out


def _records(path: Path, counts: TranscriptUsage) -> Iterator[dict]:
    counts.files += 1
    with path.open("rb") as handle:
        for raw in handle:
            line = raw.decode("utf-8", errors="replace").strip()
            if not line:
                continue
            try:
                row = json.loads(line)
            except ValueError:
                counts.unreadable += 1
                continue
            if isinstance(row, dict):
                yield row
            else:
                counts.unreadable += 1


def _strings(value) -> Iterator[str]:
    """Every string inside a JSON value; a string that is itself a JSON object or array is opened."""
    if isinstance(value, str):
        yield value
        if value[:1] in "{[":
            try:
                inner = json.loads(value)
            except ValueError:
                return
            yield from _strings(inner)
    elif isinstance(value, dict):
        for item in value.values():
            yield from _strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from _strings(item)


class _Skills:
    """Which of the named skills a transcript loaded."""

    def __init__(self, names: Iterable[str]) -> None:
        self.names = list(dict.fromkeys(names))
        self.paths = {n: re.compile(r"(?<![\w.-])" + re.escape(n) + r"/SKILL\.md(?![\w.-])") for n in self.names}
        self.hit: set[str] = set()

    def call(self, tool: str | None, args) -> None:
        if not self.names:
            return
        if tool == "Skill":
            self._named(args)
        elif tool not in WRITE_TOOLS:
            text = "\n".join(_strings(args))
            self.hit.update(n for n, rx in self.paths.items() if rx.search(text))

    def _named(self, args) -> None:
        values = [args] if isinstance(args, str) else list(args.values()) if isinstance(args, dict) else []
        for value in values:
            if not isinstance(value, str):
                continue
            name = value.strip().lstrip("/").rsplit(":", 1)[-1]
            if name in self.paths:
                self.hit.add(name)

    def result(self) -> dict[str, bool]:
        return {n: n in self.hit for n in self.names}


def _count(value) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else 0


class _Tally:
    """Last valid usage per message or response, and the turn and tool-call sets, across all files."""

    def __init__(self, skills: Iterable[str]) -> None:
        self.skills = _Skills(skills)
        self.last: dict[tuple[str, str], tuple] = {}
        self.turn_ids: set[tuple] = set()
        self.tool_ids: set = set()
        self.extra_turns = 0
        self.anonymous = 0

    def tool(self, key, tool: str | None, args) -> None:
        if key in self.tool_ids:
            return
        self.tool_ids.add(key)
        self.skills.call(tool, args)

    def usage(self, seen: dict, key: tuple[str, str], state: dict, row: tuple, *, same: tuple[str, ...]) -> None:
        """Keep ``row`` as the last revision of ``key`` unless it repeats or contradicts the prior one."""
        prior = seen.get(key)
        if prior is not None:
            if prior == state:
                return
            if any(state[k] != prior[k] for k in same) or _count(state["output"]) < _count(prior["output"]):
                return
        seen[key] = state
        self.last[key] = row

    def totals(self) -> dict[str, dict[str, int]]:
        out: dict[str, dict[str, int]] = {}
        for model, fresh, output, cache_read, cache_write in self.last.values():
            row = out.setdefault(model or "unknown", {"input": 0, "output": 0, "cache_read": 0, "cache_write": 0})
            row["input"] += fresh
            row["output"] += output
            row["cache_read"] += cache_read
            row["cache_write"] += cache_write
        return dict(sorted(out.items()))


class _Claude:
    def __init__(self, tally: _Tally) -> None:
        self.tally = tally
        self.seen: dict = {}  # one per read: a message repeated across files counts once

    def feed(self, row: dict) -> None:
        message = row.get("message")
        if not isinstance(message, dict):
            return
        if row.get("type") != "assistant" and message.get("role") != "assistant":
            return
        session = row.get("sessionId") or row.get("session_id")
        message_id = message.get("id") or row.get("requestId") or row.get("uuid")
        if message_id:
            turn = ("claude", str(session or ""), str(message_id))
        else:
            self.tally.anonymous += 1
            turn = ("claude", "", f"anonymous-{self.tally.anonymous}")
        self.tally.turn_ids.add(turn)
        content = message.get("content")
        for block in content if isinstance(content, list) else []:
            if isinstance(block, dict) and block.get("type") in ("tool_use", "server_tool_use"):
                key = ("claude", block["id"]) if block.get("id") else (turn, json.dumps(block, sort_keys=True))
                self.tally.tool(key, block.get("name"), block.get("input"))
        usage = message.get("usage")
        if isinstance(usage, dict) and session and message_id:
            raw_in = usage.get("input_tokens")
            cache_read = usage.get("cache_read_input_tokens")
            cache_write = usage.get("cache_creation_input_tokens")
            output = usage.get("output_tokens")
            model = message.get("model") or row.get("advisorModel")
            state = {"model": model, "input": raw_in, "cache_read": cache_read,
                     "cache_write": cache_write, "output": output}
            # Claude reports the uncached input apart from the cache counts: that is the fresh input.
            self.tally.usage(
                self.seen, (f"claude:{session}", str(message_id)), state,
                (model, _count(raw_in), _count(output), _count(cache_read), _count(cache_write)),
                same=("model", "input", "cache_read"),
            )


class _Codex:
    """One Codex rollout: it carries the model and session from its context records."""

    def __init__(self, tally: _Tally, serial: int) -> None:
        self.tally = tally
        self.serial = serial  # call ids repeat between rollouts
        self.model: str | None = None
        self.session: str | None = None
        self.seen: dict = {}
        self.responses = 0
        self.messages: set = set()

    def feed(self, row: dict) -> None:
        kind = row.get("type")
        payload = row.get("payload")
        payload = payload if isinstance(payload, dict) else {}
        if kind == "session_meta":
            self.session = payload.get("session_id") or self.session
        elif kind == "turn_context":
            self.model = payload.get("model") or self.model
        elif kind == "response_item":
            self._item(payload, payload.get("call_id") or payload.get("id"))
        elif kind in ("item.started", "item.completed", "item.updated"):
            item = row.get("item")
            if isinstance(item, dict):
                self._item(item, item.get("id"))
        elif kind == "token_usage_record":
            self._usage(row, payload)

    def _item(self, item: dict, ident) -> None:
        kind = item.get("type")
        if kind in CODEX_CALL_TYPES or kind in CODEX_ITEM_CALLS:
            key = (("codex", self.serial, str(ident)) if ident
                   else ("codex", self.serial, json.dumps(item, sort_keys=True)))
            self.tally.tool(key, item.get("name") or kind, item)
        elif kind == "agent_message" or (kind == "message" and item.get("role") == "assistant"):
            self.messages.add(str(ident or json.dumps(item, sort_keys=True)))

    def _usage(self, row: dict, payload: dict) -> None:
        response = payload.get("response_id")
        session = payload.get("session_id") or payload.get("thread_id") or self.session
        usage = payload.get("usage")
        if not response or not session or not isinstance(usage, dict):
            return
        raw_in = usage.get("input_tokens")
        cache_read = usage.get("cached_input_tokens")
        cache_write = usage.get("cache_write_input_tokens")
        output = usage.get("output_tokens")
        model = self.model or payload.get("model")
        state = {"model": model, "input": raw_in, "cache_read": cache_read,
                 "cache_write": cache_write, "output": output}
        # Codex reports input inclusive of the cache counts.
        fresh = max(_count(raw_in) - _count(cache_read) - _count(cache_write), 0)
        self.responses += 1
        self.tally.turn_ids.add(("codex", f"codex:{session}", str(response)))
        self.tally.usage(
            self.seen, (f"codex:{session}", str(response)), state,
            (model, fresh, _count(output), _count(cache_read), _count(cache_write)),
            same=("model", "input"),
        )

    def finish(self) -> None:
        if not self.responses:  # no usage records: count the assistant messages instead
            self.tally.extra_turns += len(self.messages)


def read_transcripts(
    claude_dirs: Iterable[Path | str] = (),
    codex_dirs: Iterable[Path | str] = (),
    skills: Iterable[str] = (),
) -> TranscriptUsage:
    """Read the copied-out transcript directories; ``skills`` are the names to report loaded or not."""
    counts = TranscriptUsage()
    tally = _Tally(skills)
    claude = _Claude(tally)
    for path in transcripts(claude_dirs):
        for row in _records(path, counts):
            claude.feed(row)
    for serial, path in enumerate(transcripts(codex_dirs)):
        rollout = _Codex(tally, serial)
        for row in _records(path, counts):
            rollout.feed(row)
        rollout.finish()
    counts.usage = tally.totals()
    counts.turns = len(tally.turn_ids) + tally.extra_turns
    counts.tool_calls = len(tally.tool_ids)
    counts.skills = tally.skills.result()
    return counts
