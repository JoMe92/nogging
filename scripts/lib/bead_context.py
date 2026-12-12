"""The task brief of `nogg bead context` (agent-work-context, design Decision 2).

One generator for every runtime: ten sections in a fixed order, each naming its
source (a Bead ID, a file with line numbers, or a command). It is read-only: the
caller (scripts/nogg) runs `bd show` and hands in the record or the tracker's
error, the mapping, the session records and the `nogg test` run records; this
module reads the checkout's files and runs read-only Git calls. Nothing here
writes a file, a Beads field or a Git ref.

What the brief cannot know it says, never silently: a missing task mapping, a
plan changed after the Bead was created, and an unreachable Beads database.
"""
from __future__ import annotations

import datetime as dt
import json
import re
import subprocess
from dataclasses import dataclass, field
from pathlib import Path

SCHEMA_VERSION = 1
CAP_BYTES = 16 * 1024
EXCERPT_LINES = 40
LINE_BYTES = 1000
EXIT_UNREACHABLE = 3
GIT_TIMEOUT_SECONDS = 5
PLAN_COMMITS_EXAMINED = 30
SECTIONS = (("bead", "Bead"), ("task", "Task"), ("requirements", "Requirements"),
            ("non-goals", "Non-goals"), ("dependencies", "Dependencies"),
            ("discoveries", "Discoveries"), ("rules", "Rules"), ("progress", "Progress"),
            ("checks", "Checks"), ("next-step", "Next step"))
SECTION_NAMES = tuple(name for name, _ in SECTIONS)
ACTIVE_STATES = frozenset({"starting", "running", "idle"})
STAGES = ("changed", "commit", "bead", "full")

TASK_LINE_RE = re.compile(r"^- \[[ x]\] (TASK-[A-Z0-9-]+)\b")
DECISION_HEAD_RE = re.compile(r"^### Decision (\d+)\s*:\s*(.*)$")
REQUIREMENT_HEAD_RE = re.compile(r"^### Requirement:\s*(.+?)\s*$")
SCENARIO_HEAD_RE = re.compile(r"^#### Scenario:\s*(.+?)\s*$")
CITED_DECISIONS_RE = re.compile(
    r"(?:`([\w.-]+)`\s+)?(?:design\s+)?Decisions?\s+(\d+(?:\s*(?:,|and|to|or|&)\s*\d+)*)")
DESCRIBED_REQUIREMENTS_RE = re.compile(r"`([\w.-]+)`\s+requirements?\s+on\s+([^.;]+)")
QUOTED_RE = re.compile(r"\"([^\"\n]{3,160})\"")
PATH_TOKEN_RE = re.compile(r"(?<![\w/.-])(\.?[\w*-]+(?:/[\w.*-]*)+|[\w*-]+\.(?:md|py|sh|ts|js|mjs|json|ya?ml|toml))")
BRANCH_FIELD_RE = re.compile(r"\bBranch\s+([\w./-]+?)\.?(?:\s|$)")
HARD_RULE_RE = re.compile(r"^(\d+)\.\s+(.*)$")
DISCOVERY_LINE_RE = re.compile(r"\bdiscover(?:y|ies)\b[^:\n]{0,40}:", re.I)
PROGRESS_RE = re.compile(r"\bprogress:\s*(.+)$", re.I)
HANDOFF_RE = re.compile(r"^\s*handoff:\s*(.*)$", re.I)
NEXT_RE = re.compile(r"\bnext(?:\s+step)?\s*:\s*(.+)$", re.I)
TICK_RE = re.compile(r"^- \[x\] ")


def git_runner(root, timeout=GIT_TIMEOUT_SECONDS):
    """A read-only Git call in `root`: its stdout, or None on any failure."""
    def git(args):
        try:
            result = subprocess.run(["git", "-C", str(root), *args], capture_output=True,
                                    text=True, timeout=timeout)
        except (OSError, subprocess.TimeoutExpired):
            return None
        return result.stdout if result.returncode == 0 else None
    return git


@dataclass
class Facts:
    """Everything the brief is built from. `issue` is the `bd show` record, or
    None with `bd_error` set when Beads cannot be reached."""
    bead_id: str
    root: Path
    issue: dict | None = None
    bd_error: str | None = None
    change: str | None = None
    task: str | None = None
    mapping_problem: str | None = None
    acceptance: list | None = None
    branches: list = field(default_factory=list)
    sessions: list = field(default_factory=list)   # [(source path text, record)]
    runs: list = field(default_factory=list)       # validated `nogg test` run records
    runs_source: str = ".nogging/state/testing/runs.jsonl"
    develop_ref: str | None = None
    git: object = None

    def __post_init__(self):
        self.root = Path(self.root)
        if self.git is None:
            self.git = git_runner(self.root)


@dataclass
class Section:
    name: str
    title: str
    source: str
    lines: list
    cut: int = 0

    @property
    def number(self):
        return SECTION_NAMES.index(self.name) + 1


@dataclass
class Brief:
    bead_id: str
    gaps: list
    sections: list
    exit_code: int = 0


# ---- OpenSpec side: pure parsers over file text ---------------------------------

def rel(root, path):
    """`path` relative to `root` with `/` separators, else as given."""
    try:
        return Path(path).resolve().relative_to(Path(root).resolve()).as_posix()
    except ValueError:
        return str(path)


def read(path):
    try:
        return Path(path).read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None


def one_line(text):
    return " ".join(str(text or "").split())


def span(start, count):
    """A line range `a-b`, or `a` for one line."""
    end = start + max(count, 1) - 1
    return f"{start}-{end}" if end > start else str(start)


def task_block(text, task_id):
    """(first line number, lines) of a task's `- [ ] TASK-…` line and its indented
    continuation lines (`Per…`, `Tests:`, `Check:`), or None."""
    lines = text.splitlines()
    for index, line in enumerate(lines):
        match = TASK_LINE_RE.match(line)
        if match and match.group(1) == task_id:
            end = index + 1
            while end < len(lines) and lines[end].strip() and lines[end][:1].isspace():
                end += 1
            return index + 1, lines[index:end]
    return None


def headed_blocks(text, head_re, stop=("## ", "### ")):
    """[(match, first line number, lines)] for each heading `head_re` matches; a
    block runs to the next heading that starts with one of `stop`."""
    lines, out, current = text.splitlines(), [], None
    for index, line in enumerate(lines):
        match = head_re.match(line)
        if match or (current and line.startswith(stop)):
            if current:
                out.append(current)
            current = (match, index + 1, [line]) if match else None
        elif current:
            current[2].append(line)
    if current:
        out.append(current)
    return [(m, start, trim_blank(body)) for m, start, body in out]


def trim_blank(lines):
    while lines and not lines[-1].strip():
        lines = lines[:-1]
    return lines


def decisions(design_text):
    """{number: (title, first line, lines)} of a design's `### Decision N:` blocks."""
    return {int(m.group(1)): (m.group(2).strip(), start, body)
            for m, start, body in headed_blocks(design_text, DECISION_HEAD_RE)}


def requirements(spec_text):
    """[(name, first line, lines, [scenario names])] of a spec's requirements."""
    out = []
    for m, start, body in headed_blocks(spec_text, REQUIREMENT_HEAD_RE, stop=("## ", "### ")):
        scenarios = [s.group(1) for s in map(SCENARIO_HEAD_RE.match, body) if s]
        out.append((m.group(1), start, body, scenarios))
    return out


def expand_numbers(text):
    """`2`, `3 and 4`, `13 to 18`, `1, 2 or 5` as a list of numbers in order."""
    numbers, previous, ranged = [], None, False
    for token in re.findall(r"\d+|to", text):
        if token == "to":
            ranged = True
            continue
        number = int(token)
        if ranged and previous is not None and number > previous:
            numbers.extend(range(previous + 1, number + 1))
        else:
            numbers.append(number)
        previous, ranged = number, False
    return numbers


def cited_decisions(block_text):
    """[(change or None, number)] in citation order; a backticked change name
    before `Decision` points at that change's design."""
    out = []
    for match in CITED_DECISIONS_RE.finditer(block_text):
        for number in expand_numbers(match.group(2)):
            key = (match.group(1), number)
            if key not in out:
                out.append(key)
    return out


def normal(text):
    return " ".join(str(text).lower().split())


def matches_name(quoted, name):
    """A quoted name cites `name` when equal, or when it is a whole-word prefix."""
    q, n = normal(quoted), normal(name)
    return q == n or (len(q) >= 12 and n.startswith(q + " "))


def named_paths(block_text):
    """The file and directory paths a task block names (backticks ignored), in order;
    the branch of its `Branch` field is not a path."""
    text = block_text.replace("`", " ")
    branches = set(BRANCH_FIELD_RE.findall(text))
    out = []
    for token in PATH_TOKEN_RE.findall(text):
        token = token.rstrip(".,:;)")
        if token and token not in branches and "://" not in token and token not in out:
            out.append(token)
    return out


def task_branch(block_lines):
    """The branch a task block's `Branch <name>.` field names, or None."""
    match = BRANCH_FIELD_RE.search(" ".join(block_lines))
    return match.group(1) if match else None


def glob_source(glob):
    """A `paths:` glob as a regular expression source, as the Pi context extension
    reads it: `**/` any directories, `*` within one segment, `{a,b}`, `[…]`."""
    out, i = "", 0
    while i < len(glob):
        c = glob[i]
        if c == "*":
            if glob[i + 1:i + 2] == "*":
                segment_start = i == 0 or glob[i - 1] == "/"
                i += 1
                if segment_start and glob[i + 1:i + 2] == "/":
                    out += "(?:.*/)?"
                    i += 1
                else:
                    out += ".*"
            else:
                out += "[^/]*"
        elif c == "?":
            out += "[^/]"
        elif c == "{":
            end = glob.find("}", i)
            if end < 0:
                out += r"\{"
            else:
                out += "(?:" + "|".join(glob_source(part) for part in glob[i + 1:end].split(",")) + ")"
                i = end
        elif c == "[":
            end = glob.find("]", i + 2)
            if end < 0:
                out += r"\["
            else:
                body = glob[i + 1:end]
                out += "[" + ("^" + body[1:] if body.startswith("!") else body) + "]"
                i = end
        else:
            out += re.escape(c)
        i += 1
    return out


def glob_match(glob, path):
    glob = glob.strip().removeprefix("./").lstrip("/")
    return re.fullmatch(glob_source(glob), path.removeprefix("./")) is not None


def rule_globs(text):
    """The `paths:` globs of a rule file's front matter; an empty list applies everywhere."""
    lines = text.lstrip("﻿").splitlines()
    if not lines or lines[0].strip() != "---":
        return []
    globs, in_paths = [], False
    for line in lines[1:]:
        if line.strip() == "---":
            break
        key = re.match(r"^([A-Za-z_][\w-]*)\s*:\s*(.*)$", line)
        if key:
            in_paths = key.group(1) == "paths"
            inline = key.group(2).strip().removeprefix("[").removesuffix("]")
            if in_paths and inline:
                globs.extend(part.strip().strip("'\"") for part in inline.split(","))
            continue
        item = re.match(r"^\s*-\s*(.+)$", line)
        if in_paths and item:
            globs.append(item.group(1).strip().strip("'\""))
    return [glob for glob in globs if glob]


def hard_rules(agents_text):
    """[(number, first sentence, line number)] of AGENTS.md's `## Hard rules` list."""
    lines, out, inside, current = agents_text.splitlines(), [], False, None
    for index, line in enumerate(lines):
        if line.startswith("## "):
            if inside:
                break
            inside = line.strip() == "## Hard rules"
            continue
        if not inside:
            continue
        match = HARD_RULE_RE.match(line)
        if match:
            if current:
                out.append(current)
            current = [int(match.group(1)), [match.group(2)], index + 1]
        elif current and line[:1].isspace() and line.strip():
            current[1].append(line.strip())
        elif current and not line.strip():
            out.append(current)
            current = None
    if current:
        out.append(current)
    return [(number, first_sentence(" ".join(parts)), at) for number, parts, at in out]


def first_sentence(text):
    match = re.search(r"(?<=[.!?])\s+(?=[A-Z`(])", text)
    return text[:match.start()] if match else text


def non_goals(design_text):
    """(first line number, list lines) of a design's `**Non-Goals:**` list, or None."""
    lines = design_text.splitlines()
    for index, line in enumerate(lines):
        if line.strip().lower().startswith("**non-goals"):
            body, end = [], index + 1
            while end < len(lines) and not lines[end].startswith("#") and not (
                    lines[end].startswith("**") and lines[end].rstrip().endswith(":**")):
                body.append(lines[end])
                end += 1
            body = trim_blank(body)
            while body and not body[0].strip():
                body, index = body[1:], index + 1
            return index + 2, body
    return None


# ---- Beads side: pure parsers over the Bead's notes --------------------------------

def note_lines(issue):
    return [line.rstrip() for line in str((issue or {}).get("notes") or "").splitlines()]


def discovery_lines(issue):
    """The note lines that record a discovery, newest first."""
    return [line.strip() for line in reversed(note_lines(issue))
            if line.strip() and DISCOVERY_LINE_RE.search(line)]


def newest_progress(issue):
    """The text after the newest `progress:` in the notes, or None."""
    for line in reversed(note_lines(issue)):
        if HANDOFF_RE.match(line):
            continue
        match = PROGRESS_RE.search(line)
        if match:
            return match.group(1).strip()
    return None


def newest_handoff(issue, limit=20):
    """The lines of the newest note headed `handoff:` (to the next blank line), or None."""
    lines = note_lines(issue)
    for index in range(len(lines) - 1, -1, -1):
        if HANDOFF_RE.match(lines[index]):
            block = [lines[index].strip()]
            for line in lines[index + 1:]:
                if not line.strip() or HANDOFF_RE.match(line) or PROGRESS_RE.match(line.strip()):
                    break
                block.append(line.strip())
            return block[:limit]
    return None


def next_from(lines):
    for line in lines or ():
        match = NEXT_RE.search(line)
        if match:
            return match.group(1).strip()
    return None


def parse_time(value):
    try:
        moment = dt.datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=dt.timezone.utc)


def tick_only(diff_text):
    """True when a `git show -U0` diff only flips `- [ ]` task lines to `- [x]` in
    `tasks.md` files: `task-done` and `sync` tick, they do not plan."""
    removed, added, files = [], [], []
    for line in diff_text.splitlines():
        if line.startswith("+++ ") or line.startswith("--- "):
            if line.startswith("+++ ") and line != "+++ /dev/null":
                files.append(line[6:] if line.startswith("+++ b/") else line[4:])
            continue
        if line.startswith("-"):
            removed.append(line[1:])
        elif line.startswith("+"):
            added.append(TICK_RE.sub("- [ ] ", line[1:]))
    return (bool(files) and all(name.endswith("/tasks.md") for name in files)
            and sorted(removed) == sorted(added) and bool(removed))


