"""The validated Beads writes of `nogg bead progress` and `nogg bead discovery`.

agent-work-context design Decision 3: a progress note and a discovery go through
one path that checks who writes, where from and what. Pure: the caller passes
the proven session record, the environment and the resolved paths, and gets
the `bd` argument list back or a `Refused` naming the rule. scripts/nogg runs
the identity proof and the one `bd` call; nothing here touches Beads, Git or a
file.

The rules, each a refusal before `bd` is called:

- the caller: inside a supervised session only the record's own Bead; a
  planning, loop, specialist or read-only session writes nothing (a planner
  writes no execution notes, a specialist reports to its Lead); outside a
  session, the operator, any Bead;
- the place: the working directory lies inside the Bead's worktree or the main
  checkout;
- the text: prose only (AGENTS.md hard rule 4), so nothing that parses as JSON
  or is a bracketed or markup structure, inside a code fence or not, no text
  whose lines (or `;` parts, or `key=value` words) are mostly `key: value` or
  `key=value` fields, and no block made only of labelled lines; at most 4 KiB;
  no control or bidirectional-override characters; a discovery of at least 40
  characters.

The note is stored as one paragraph, so the brief of `nogg bead context`
(scripts/lib/bead_context.py) shows it whole: `progress: <text>`, or
`Discovery: <prose>` / `Discovery (blocking): <prose>`.
"""
import json
import os
import re

MAX_BYTES = 4096
MIN_DISCOVERY_CHARS = 40
KINDS = ("progress", "discovery")
BEAD_ID_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")

# A `key: value` or `key=value` line: one identifier-like key (optionally quoted,
# optionally a list item), then `:` followed by a space or the line's end, or `=`,
# then a value. A URL (`https://…`) or a line whose first words hold a space has no
# key. A line counts as a field when its key is quoted, or when its value is no
# sentence (under five words and no closing `.`, `!` or `?`); a labelled sentence
# such as `Evidence: the guard test shows it.` stays prose. Lines and the parts of a
# line between `;` are counted alike, so `status: blocked; next: x` is two fields.
KV_LINE_RE = re.compile(r"""^\s*(?:[-*]\s+)?(?P<quote>["']?)[A-Za-z_][\w.\-/]{0,63}(?P=quote)\s*(?::(?:\s+|$)|=)(?P<value>.*)$""")
SENTENCE_WORDS = 5
# A labelled block: this many parts or more, each with a key and no free sentence among them.
LABELLED_BLOCK = 3
# A line that is only structure: brackets, braces, commas, or a YAML document marker.
STRUCTURE_LINE_RE = re.compile(r"^\s*(?:[\[\]{}(),]+|---|\.\.\.)\s*$")
KV_PAIR_RE = re.compile(r"^[A-Za-z_][\w.\-]*=\S*$")
FENCE_RE = re.compile(r"^\s*(?:```|~~~)[^\n]*\n(?P<body>.*?)\n\s*(?:```|~~~)\s*$", re.S)
# C0 and C1 controls (but tab and newlines), DEL, and the bidirectional overrides
# and isolates that make text read differently from what it holds.
CONTROL_RE = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]")
OWN_PREFIX = {"progress": re.compile(r"^\s*progress\s*:\s*", re.I),
              "discovery": re.compile(r"^\s*discover(?:y|ies)\s*(?:\([^)\n]{0,30}\))?\s*:\s*", re.I)}
PROSE_RULE = ("AGENTS.md hard rule 4 asks for a human-readable prose note, never serialized data; "
              "write what was found, the evidence and the next step as sentences")


class Refused(Exception):
    """A write the rules refuse; the message names the rule and what to do instead."""


def field_line(line):
    """True for a `key: value` or `key=value` part that reads as a field."""
    match = KV_LINE_RE.match(line)
    if not match:
        return False
    value = match.group("value").strip()
    return bool(match.group("quote")) or (len(value.split()) < SENTENCE_WORDS
                                          and not value.endswith((".", "!", "?")))


def serialized_reason(text):
    """Why `text` reads as serialized data rather than prose, or None. A text wrapped
    in a Markdown code fence is judged by what the fence holds."""
    stripped = text.strip()
    fenced = FENCE_RE.match(stripped)
    if fenced:
        stripped = fenced.group("body").strip()
    try:
        json.loads(stripped)
        return "it parses as JSON"
    except ValueError:
        pass
    if stripped and ((stripped[0] in "{[" and stripped[-1] in "}]")
                     or (stripped[0] == "<" and stripped[-1] == ">")):
        return "it is a bracketed or markup structure"
    parts = [part for line in stripped.splitlines() for part in line.split(";") if part.strip()]
    keyed = sum(1 for part in parts if field_line(part) or STRUCTURE_LINE_RE.match(part))
    if keyed >= 2 and keyed * 2 > len(parts):
        return f"{keyed} of its {len(parts)} lines or `;` parts are `key: value` or `key=value` fields"
    labelled = sum(1 for part in parts if KV_LINE_RE.match(part))
    if labelled >= LABELLED_BLOCK and labelled == len(parts):
        return f"all {labelled} of its lines or `;` parts are `key: value` labels, a key/value block"
    tokens = [token.strip(",;") for token in stripped.split()]
    pairs = sum(1 for token in tokens if KV_PAIR_RE.match(token))
    if pairs >= 2 and pairs * 2 > len(tokens):
        return f"{pairs} of its {len(tokens)} words are `key=value` pairs"
    return None


def check_text(kind, text):
    """The text as one paragraph, without a leading `progress:` or `Discovery…:` of its
    own, or Refused. The size limit counts the text as given, in UTF-8 bytes."""
    if kind not in KINDS:
        raise ValueError(kind)
    if not isinstance(text, str) or not text.strip():
        raise Refused(f"the {kind} text is empty; write one or more sentences")
    size = len(text.encode("utf-8"))
    if size > MAX_BYTES:
        raise Refused(f"the {kind} text is {size} bytes, over the {MAX_BYTES // 1024} KiB limit; "
                      "keep the note short and point to the file or commit that holds the detail")
    if CONTROL_RE.search(text):
        raise Refused(f"the {kind} text holds a control character; write plain text")
    # Judged without the kind's own prefix, which is no field: `progress: x; next: y`
    # is prose, and `Discovery: {"found": "x"}` is JSON all the same.
    unprefixed = OWN_PREFIX[kind].sub("", text.strip(), count=1)
    reason = serialized_reason(unprefixed) if unprefixed.strip() else None
    if reason:
        raise Refused(f"the {kind} text is not prose: {reason}. {PROSE_RULE}")
    paragraph = " ".join(line.strip() for line in unprefixed.splitlines() if line.strip())
    if not paragraph:
        raise Refused(f"the {kind} text is empty after its own `{kind}:` prefix; write one or more sentences")
    if kind == "discovery" and len(paragraph) < MIN_DISCOVERY_CHARS:
        raise Refused(f"the discovery is {len(paragraph)} characters, under the {MIN_DISCOVERY_CHARS} a "
                      "discovery needs; say what was found, the evidence and the suggested follow-up")
    return paragraph


def note_text(kind, paragraph, blocking=False):
    """The line appended to the Bead's notes, in the form the brief reads."""
    if kind == "progress":
        return f"progress: {paragraph}"
    return f"Discovery{' (blocking)' if blocking else ''}: {paragraph}"


def env_roles(env):
    return [role for role in (env.get("NOGG_SESSION_ROLE"),) if role]


def check_caller(record, env, bead):
    """'operator' or the session's name, or Refused. `record` is the session record
    process ancestry proved for this caller, None for an operator shell. The record's
    role and the environment's role both count: either one refusing refuses, so a
    Pi specialist child (whose ancestry proves its Lead's record) is still refused."""
    roles = [role for role in ((record or {}).get("role"), *env_roles(env)) if role]
    name = (record or {}).get("name") or env.get("NOGG_SESSION_NAME") or "this session"
    if env.get("NOGG_SPECIALIST_OF") or any(r == "specialist" or r.startswith("specialist:") for r in roles):
        raise Refused("a specialist writes no Beads notes; it reports to its Lead, which records the progress "
                      "or the discovery: put it in your result")
    if "planning" in roles:
        raise Refused("a planning session writes no execution notes; a planner records its findings in the "
                      "plan, and the Lead of the Bead writes its progress and discoveries")
    if "loop" in roles:
        raise Refused("a loop session writes no Beads notes; it reports through its loop run")
    if (record or {}).get("read_only") is True or env.get("NOGG_SESSION_READ_ONLY") == "1":
        raise Refused(f"{name} is read-only; report what you found in your reply instead")
    if record is None:
        return "operator"
    own = record.get("bead_id")
    if not own:
        raise Refused(f"session {name} holds no Bead, so it has no own Bead to write to; "
                      f"the Lead of {bead} writes its notes")
    if own != bead:
        raise Refused(f"session {name}'s own Bead is {own}; {bead} is not this session's Bead, "
                      f"so write to {own}, or leave {bead} to its own Lead")
    return name


def _inside(path, root):
    return path == root or path.startswith(root.rstrip(os.sep) + os.sep)


def check_directory(cwd, places, checkout=None):
    """None when `cwd` lies inside one of `places` (label, path) pairs, else Refused.
    `checkout` is the root of the Git checkout holding `cwd`, if any: a checkout nested
    inside a place (another Bead's worktree under the main checkout) is not that
    place. Paths are compared resolved, component by component."""
    here = os.path.realpath(cwd)
    top = os.path.realpath(checkout) if checkout else None
    for _label, path in places:
        if not path:
            continue
        root = os.path.realpath(path)
        if _inside(here, root) and not (top and top != root and _inside(top, root)):
            return None
    named = "; ".join(f"{label} {path}" for label, path in places if path) or "none is known"
    nested = f", in the checkout {top}," if top and any(
        path and top != os.path.realpath(path) and _inside(top, os.path.realpath(path)) for _l, path in places) else ""
    raise Refused(f"the working directory {here}{nested} is outside the Bead's worktree and the main checkout "
                  f"({named}); run the command from one of them")


def bd_arguments(kind, bead, note, blocking=False):
    """The one `bd` call, as an argument list: never a shell string."""
    if kind == "progress":
        return ["update", bead, "--append-notes", note]
    return ["update", bead, *(["--status", "blocked"] if blocking else []),
            "--add-label", "discovery", "--append-notes", note]
