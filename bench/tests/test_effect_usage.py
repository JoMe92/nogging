"""Bench's own transcript reader counts usage, turns, tool calls and skill loading (design Decision 4)."""

from __future__ import annotations

import json
import subprocess
import sys

import pytest
from conftest import BENCH, FIXTURES

from nogg_bench import effect_usage, usage

REPO_ROOT = BENCH.parent
RECORDED_CLAUDE = FIXTURES / "transcripts" / "claude"
RECORDED_CODEX = FIXTURES / "transcripts" / "codex"
SKILL_CLAUDE = FIXTURES / "effect_transcripts" / "claude"
SKILL_CODEX = FIXTURES / "effect_transcripts" / "codex"

SKILLS = ("nogging-debugging", "nogging-ui", "nogging-design-review", "nogging-planning", "nogging-ops")


def write_lines(path, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("".join((r if isinstance(r, str) else json.dumps(r)) + "\n" for r in rows), encoding="utf-8")
    return path.parent


def codex_call(name, arguments, call_id="c1"):
    payload = {"type": "function_call", "name": name, "call_id": call_id, "arguments": json.dumps(arguments)}
    return {"type": "response_item", "payload": payload}


def loaded(rows, tmp_path, runtime="claude", skills=SKILLS):
    d = write_lines(tmp_path / runtime / "t.jsonl", rows)
    kwargs = {"claude_dirs": [d]} if runtime == "claude" else {"codex_dirs": [d]}
    return effect_usage.read_transcripts(skills=skills, **kwargs).skills


# --- A loaded skill is detected -------------------------------------------------------------


def test_a_loaded_skill_is_detected_by_a_skill_call_a_read_or_a_shell_cat():
    got = effect_usage.read_transcripts(claude_dirs=[SKILL_CLAUDE], skills=SKILLS)
    assert got.skills == {
        "nogging-debugging": True,  # a Skill tool call
        "nogging-ui": True,  # a Read of its SKILL.md
        "nogging-design-review": True,  # a Bash command reading it
        "nogging-planning": False,  # only named in prose
        "nogging-ops": False,  # only edited, not read
    }
    got = effect_usage.read_transcripts(codex_dirs=[SKILL_CODEX], skills=SKILLS)
    assert got.skills["nogging-debugging"] is True  # a Codex shell cat of it
    assert got.skills["nogging-ops"] is False  # apply_patch writes it, no load
    assert [s for s, hit in got.skills.items() if hit] == ["nogging-debugging"]


def test_a_skill_is_not_detected_without_a_call_or_a_read():
    for claude, codex in ((RECORDED_CLAUDE, None), (None, RECORDED_CODEX)):
        got = effect_usage.read_transcripts(
            claude_dirs=[claude] if claude else [], codex_dirs=[codex] if codex else [], skills=SKILLS
        )
        assert got.skills == dict.fromkeys(SKILLS, False)


def test_a_skill_call_names_the_skill_exactly_or_through_its_plugin(tmp_path):
    def skill_call(arg):
        return {"type": "assistant", "sessionId": "s", "message": {"id": "m", "role": "assistant", "content": [
            {"type": "tool_use", "id": "t", "name": "Skill", "input": arg}]}}
    assert loaded([skill_call({"skill": "nogging:nogging-ui"})], tmp_path)["nogging-ui"] is True
    assert loaded([skill_call({"skill": "nogging-ui-extra"})], tmp_path / "x")["nogging-ui"] is False
    assert loaded([skill_call({"skill": "other"})], tmp_path / "y")["nogging-ui"] is False


@pytest.mark.parametrize(
    ("command", "expected"),
    [
        ("cat skills/nogging-ui/SKILL.md", True),
        ("sed -n 1,40p /home/u/.codex/skills/nogging-ui/SKILL.md", True),
        ("cat skills/not-nogging-ui/SKILL.md", False),
        ("cat skills/nogging-ui/SKILL.mdx", False),
        ("cat skills/nogging-ui/README.md", False),
    ],
)
def test_a_codex_shell_read_must_name_the_skill_directory(tmp_path, command, expected):
    row = codex_call("shell", {"command": ["bash", "-lc", command]})
    assert loaded([row], tmp_path, "codex")["nogging-ui"] is expected


def test_the_codex_exec_json_command_item_is_a_tool_call_and_a_read(tmp_path):
    rows = [
        {"type": "item.started", "item": {"id": "i1", "type": "command_execution", "command": "cat skills/nogging-ui/SKILL.md"}},
        {"type": "item.completed", "item": {"id": "i1", "type": "command_execution", "command": "cat skills/nogging-ui/SKILL.md"}},
        {"type": "item.completed", "item": {"id": "i2", "type": "agent_message", "text": "done"}},
    ]
    d = write_lines(tmp_path / "t.jsonl", rows)
    got = effect_usage.read_transcripts(codex_dirs=[d], skills=["nogging-ui"])
    assert got.skills == {"nogging-ui": True}
    assert (got.tool_calls, got.turns) == (1, 1)  # a call seen at start and end counts once; no usage records


# --- turns and tool calls -------------------------------------------------------------------


def test_turns_and_tool_calls_count_a_repeated_message_once():
    got = effect_usage.read_transcripts(claude_dirs=[RECORDED_CLAUDE], codex_dirs=[RECORDED_CODEX])
    # msg_1 is written three times (one revision grows), msg_2 once; Codex has two responses.
    assert (got.turns, got.tool_calls) == (2 + 2, 1)

    got = effect_usage.read_transcripts(claude_dirs=[SKILL_CLAUDE])
    assert (got.turns, got.tool_calls) == (4, 4)  # msg_1 spans three records, one Skill call

    got = effect_usage.read_transcripts(codex_dirs=[SKILL_CODEX])
    assert (got.turns, got.tool_calls) == (2, 3)  # resp-2 and call_2 are written twice


def test_the_last_revision_of_a_message_is_kept():
    got = effect_usage.read_transcripts(claude_dirs=[SKILL_CLAUDE], codex_dirs=[SKILL_CODEX])
    assert got.usage == {
        "claude-opus-5-5": {"input": 190, "output": 145, "cache_read": 4600, "cache_write": 50},
        "gpt-6.1-sol": {"input": 3000, "output": 380, "cache_read": 7000, "cache_write": 0},
    }


def test_fresh_input_excludes_cache_reads_and_writes():
    got = effect_usage.read_transcripts(claude_dirs=[RECORDED_CLAUDE], codex_dirs=[RECORDED_CODEX])
    assert got.usage["claude-opus-5-5"] == {"input": 1400, "output": 420, "cache_read": 17000, "cache_write": 600}
    assert got.usage["gpt-6.1-sol"] == {"input": 3000, "output": 650, "cache_read": 9000, "cache_write": 0}


def test_an_incompatible_revision_is_ignored(tmp_path):
    def row(inp, out):
        return {"type": "assistant", "sessionId": "s", "message": {"id": "m", "role": "assistant", "model": "mdl",
                "content": [], "usage": {"input_tokens": inp, "output_tokens": out}}}
    d = write_lines(tmp_path / "t.jsonl", [row(10, 50), row(99, 60), row(10, 40), row(10, 70)])
    got = effect_usage.read_transcripts(claude_dirs=[d])
    assert got.usage == {"mdl": {"input": 10, "output": 70, "cache_read": 0, "cache_write": 0}}
    assert got.turns == 1


def test_no_transcripts_count_nothing(tmp_path):
    got = effect_usage.read_transcripts(claude_dirs=[tmp_path / "missing"], codex_dirs=[], skills=["nogging-ui"])
    assert (got.usage, got.turns, got.tool_calls, got.unreadable) == ({}, 0, 0, 0)
    assert got.skills == {"nogging-ui": False}


# --- unreadable lines -----------------------------------------------------------------------


def test_a_malformed_line_is_skipped_and_counted_not_fatal(tmp_path):
    good = {"type": "assistant", "sessionId": "s", "message": {"id": "m", "role": "assistant", "model": "mdl",
            "content": [{"type": "tool_use", "id": "t", "name": "Read", "input": {}}],
            "usage": {"input_tokens": 7, "output_tokens": 3}}}
    d = write_lines(tmp_path / "t.jsonl", ['{"type": "assist', good, "not json", "[1, 2]", "", good])
    got = effect_usage.read_transcripts(claude_dirs=[d])
    assert got.unreadable == 3  # the truncated object, the text line and the array line; the blank one is nothing
    assert got.usage == {"mdl": {"input": 7, "output": 3, "cache_read": 0, "cache_write": 0}}
    assert (got.turns, got.tool_calls) == (1, 1)


def test_a_final_line_without_a_newline_is_read_when_it_parses(tmp_path):
    path = tmp_path / "t.jsonl"
    rec = {"type": "assistant", "sessionId": "s", "message": {"id": "m", "role": "assistant", "model": "mdl",
           "content": [], "usage": {"input_tokens": 1, "output_tokens": 1}}}
    path.write_text(json.dumps(rec) + "\n" + json.dumps(rec)[:-5], encoding="utf-8")
    got = effect_usage.read_transcripts(claude_dirs=[tmp_path])
    assert (got.turns, got.unreadable) == (1, 1)


# --- agreement with the impact usage helper -------------------------------------------------


def test_the_reader_agrees_with_the_usage_helper_on_the_recorded_fixtures():
    helper = usage.collect(REPO_ROOT, [RECORDED_CLAUDE], [RECORDED_CODEX])
    got = effect_usage.read_transcripts(claude_dirs=[RECORDED_CLAUDE], codex_dirs=[RECORDED_CODEX])
    assert got.usage == helper.usage
    assert got.usage  # not vacuous: both vendors counted


@pytest.mark.parametrize("runtime", ["claude", "codex"])
def test_the_reader_agrees_with_the_usage_helper_per_vendor(runtime):
    claude = [RECORDED_CLAUDE] if runtime == "claude" else []
    codex = [RECORDED_CODEX] if runtime == "codex" else []
    assert effect_usage.read_transcripts(claude_dirs=claude, codex_dirs=codex).usage == \
        usage.collect(REPO_ROOT, claude, codex).usage


def test_the_reader_agrees_with_the_usage_helper_on_the_skill_fixtures():
    helper = usage.collect(REPO_ROOT, [SKILL_CLAUDE], [SKILL_CODEX])
    got = effect_usage.read_transcripts(claude_dirs=[SKILL_CLAUDE], codex_dirs=[SKILL_CODEX])
    assert got.usage == helper.usage


def test_the_reader_agrees_with_the_usage_helper_on_a_directory_of_both(tmp_path):
    for src in (RECORDED_CLAUDE, SKILL_CLAUDE):
        for f in src.rglob("*.jsonl"):
            dest = tmp_path / "claude" / f.relative_to(src)
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(f.read_bytes())
    helper = usage.collect(REPO_ROOT, [tmp_path / "claude"], [])
    assert effect_usage.read_transcripts(claude_dirs=[tmp_path / "claude"]).usage == helper.usage


# --- no Nogging module ----------------------------------------------------------------------

CLEAN = """
import sys
import nogg_bench.effect_usage as m
got = m.read_transcripts(claude_dirs=[sys.argv[1]], codex_dirs=[sys.argv[2]], skills=["nogging-ui"])
assert got.turns, got
bad = [p for p in sys.path if p.rstrip('/').endswith(('/scripts', '/scripts/lib'))]
assert not bad, bad
loaded = sorted(n for n, mod in sys.modules.items()
                if '/scripts/' in (getattr(mod, '__file__', None) or '') and 'site-packages' not in mod.__file__)
assert not loaded, loaded
assert not [n for n in sys.modules if n.startswith('token_usage') or n.startswith('session_')], 'nogging'
"""


def test_the_effect_path_loads_no_nogging_module_for_the_readers_import():
    done = subprocess.run(
        [sys.executable, "-I", "-c", CLEAN, str(RECORDED_CLAUDE), str(RECORDED_CODEX)],
        capture_output=True, text=True, cwd=BENCH,
    )
    assert done.returncode == 0, done.stderr
    source = (BENCH / "src" / "nogg_bench" / "effect_usage.py").read_text(encoding="utf-8")
    assert "scripts" not in source.replace("transcripts", "")
    assert "usage_helper" not in source
