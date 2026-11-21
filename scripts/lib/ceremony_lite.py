"""Lite specs: recognising one, scoring it, and the scaffold's text (change
adaptive-ceremony, design Decision 5).

Pure: the proposal text, the `.openspec.yaml` text, the template text and the
OpenSpec version text are passed in; nothing here reads a file, runs a command
or reads the clock. `scripts/nogg` reads the files, asks `openspec --version`
and passes the results here.

A lite change is a `proposal.md` with `## Why`, `## What` and eight
completeness sections, an `.openspec.yaml` that carries `x-nogging-ceremony:
lite` and `skip_specs: true`, and a short `tasks.md`. A section counts as one
point when it holds a line that is neither empty nor the template's
placeholder, a line that starts with `TODO(lite)`.
"""
import re

LITE_KEY = "x-nogging-ceremony"
PLACEHOLDER = "TODO(lite)"
REQUIRED = ("Why", "What")
SECTIONS = ("Goal", "Non-goals", "Acceptance criteria", "Edge cases",
            "Constraints", "Affected areas", "Validation", "Risks")
TOTAL = len(SECTIONS)
# `skip_specs` and a foreign `x-` key under `--strict` are verified on this
# OpenSpec version only; an older one cannot validate a lite change.
MIN_OPENSPEC = (1, 17, 0)
MIN_OPENSPEC_TEXT = ".".join(map(str, MIN_OPENSPEC))
TEMPLATE_FILES = (("proposal.md", "proposal.md"), ("openspec.yaml", ".openspec.yaml"),
                  ("tasks.md", "tasks.md"))

_LITE_RE = re.compile(rf"^{re.escape(LITE_KEY)}:[ \t]*([\"']?)lite\1[ \t]*(?:#.*)?$", re.M)
_HEADING_RE = re.compile(r"^(#{1,2})[ \t]+(.+?)[ \t]*#*[ \t]*$")
_FENCE_RE = re.compile(r"^[ \t]*(```|~~~)")
_LEAD_RE = re.compile(r"^(?:[-*+>]|\d+[.)])[ \t]+|^[*_`]+")
_COMMENT_RE = re.compile(r"^<!--.*-->$")
_NAME_RE = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
_VERSION_RE = re.compile(r"(?<![\w.])v?(\d+)\.(\d+)(?:\.(\d+))?")


def is_lite(openspec_yaml):
    """Whether the text of a change's `.openspec.yaml` marks the change lite."""
    return bool(_LITE_RE.search(openspec_yaml or ""))


def _key(heading):
    return " ".join(heading.lower().split())


def is_placeholder(line):
    """Whether a line is empty, an HTML comment or the template's placeholder."""
    text = line.strip()
    while True:
        stripped = _LEAD_RE.sub("", text, count=1)
        if stripped == text:
            break
        text = stripped
    return not text or text.startswith(PLACEHOLDER) or bool(_COMMENT_RE.match(text))


def sections(text):
    """The `##` sections of a proposal as {lower-case heading: its lines}.

    A `#` or `##` heading ends a section; deeper headings and fenced code
    belong to the section they stand in.
    """
    found, current, fenced = {}, None, False
    for line in (text or "").splitlines():
        if _FENCE_RE.match(line):
            fenced = not fenced
        heading = None if fenced else _HEADING_RE.match(line)
        if heading:
            current = found.setdefault(_key(heading.group(2)), []) if len(heading.group(1)) == 2 else None
        elif current is not None:
            current.append(line)
    return found


def score(text):
    """Score a lite proposal: the points, the missing sections and the unfilled
    required sections (`Why`, `What`), each in template order."""
    found = sections(text)

    def filled(name):
        return any(not is_placeholder(line) for line in found.get(_key(name), ()))

    missing = [name for name in SECTIONS if not filled(name)]
    return {"score": TOTAL - len(missing), "total": TOTAL,
            "missing": [name.lower() for name in missing],
            "unfilled": [name for name in REQUIRED if not filled(name)]}


def findings(change, text, min_score):
    """(refusals, notes) for one lite change's proposal text.

    A missing or unfilled `## Why` or `## What`, or a score under `min_score`,
    is a refusal that names what is missing; otherwise the score is one note.
    """
    result = score(text)
    refusals = [f"lite spec {change}: proposal.md needs a `## {name}` section with text of its own"
                for name in result["unfilled"]]
    line = f"lite spec {change}: {result['score']} of {TOTAL} completeness points"
    missing = f"; missing: {', '.join(result['missing'])}" if result["missing"] else ""
    if result["score"] < min_score:
        refusals.append(f"{line}, under the minimum of {min_score} (ceremony.lite.min_score)"
                        f"{missing}; fill the sections in and validate again")
        return refusals, []
    return refusals, [f"{line} (minimum {min_score}){missing}"]


def parse_version(text):
    """The first `major.minor[.patch]` in the text as a tuple, or None."""
    match = _VERSION_RE.search(text or "")
    return tuple(int(part or 0) for part in match.groups()) if match else None


def version_problem(text):
    """Why the installed OpenSpec cannot validate a lite change, or None.

    `text` is the output of `openspec --version`, or None when it is not installed.
    """
    version = parse_version(text)
    if version is None:
        found = "OpenSpec is not installed" if text is None else f"cannot read the version from {text.strip()!r}"
    elif version < MIN_OPENSPEC:
        found = f"installed: {'.'.join(map(str, version))}"
    else:
        return None
    return f"a lite change needs OpenSpec {MIN_OPENSPEC_TEXT} or newer ({found})"


def valid_change_name(name):
    """Whether the name is a kebab-case OpenSpec change name."""
    return bool(_NAME_RE.fullmatch(name or "")) and name != "archive"


def task_id(change):
    """The scaffold's one task ID, unique because the change name is."""
    return f"TASK-{change.upper()}-001"


def render(template, change, date):
    """Fill a template's `{{change}}`, `{{task_id}}` and `{{date}}` fields."""
    for field, value in (("change", change), ("task_id", task_id(change)), ("date", date)):
        template = template.replace("{{" + field + "}}", value)
    return template
