"""The ceremony switch and the triage rules (change adaptive-ceremony).

Pure: the configuration and every fact are passed in; nothing here reads a
file, the network, the clock or a model, so the same input always gives the
same output. `scripts/nogg` holds the one accessor that hands the parsed
`.nogging/config.json` to `parse()`; every other caller asks that accessor.

    { "ceremony": { "mode": "always-full",
                    "fast_lane": { "max_files": 2, "max_lines": 200 },
                    "lite": { "min_score": 6 } } }
"""
import re

MODES = ("always-full", "adaptive", "always-fast")
DEFAULT_MODE = "always-full"
# Flat, dotted keys: the same names the WARN lines and `nogg ceremony` print.
DEFAULTS = {"mode": DEFAULT_MODE, "fast_lane.max_files": 2,
            "fast_lane.max_lines": 200, "lite.min_score": 6}
_GROUPS = {"fast_lane": ("max_files", "max_lines"), "lite": ("min_score",)}
_WHERE = "in .nogging/config.json"

FULL, LITE, FAST = "full", "lite", "fast"
KINDS = ("bug", "refactor", "test", "config", "feature", "pipeline")
FULL_KINDS = ("feature", "pipeline")
FAST_KINDS = ("bug", "refactor", "test", "config")
FAST_MAX_FILES = 2
# A description holding one of these (whole word, any case, plural allowed)
# takes the full spec whatever the stated facts say.
TRIGGER_WORDS = ("security", "credential", "token", "permission", "authentication",
                 "migration", "schema", "public API", "pipeline", "new command")
_TRIGGER_RES = tuple(
    (word, re.compile(r"\b" + r"\s+".join(map(re.escape, word.split())) + r"s?\b", re.I))
    for word in TRIGGER_WORDS)


def parse(cfg):
    """Return (settings, configured keys, problems) for the `ceremony` block.

    `settings` always holds every key of DEFAULTS; an unknown mode or a
    non-positive limit keeps its default and adds one problem naming the key.
    """
    settings, configured, problems = dict(DEFAULTS), set(), []
    raw = cfg.get("ceremony", {}) if isinstance(cfg, dict) else {}
    if not isinstance(raw, dict):
        return settings, configured, [f"ceremony {_WHERE} must be an object; using the defaults"]
    for key, value in raw.items():
        if key == "mode":
            if isinstance(value, str) and value in MODES:
                settings["mode"] = value
                configured.add("mode")
            else:
                problems.append(f"ceremony.mode {_WHERE} must be one of {', '.join(MODES)}; "
                                f"using the default {DEFAULT_MODE}")
        elif key in _GROUPS:
            if not isinstance(value, dict):
                problems.append(f"ceremony.{key} {_WHERE} must be an object; using the defaults")
                continue
            for name, limit in value.items():
                dotted = f"{key}.{name}"
                if name not in _GROUPS[key]:
                    problems.append(f"ceremony.{dotted} {_WHERE} is not a known key; ignored")
                elif isinstance(limit, int) and not isinstance(limit, bool) and limit > 0:
                    settings[dotted] = limit
                    configured.add(dotted)
                else:
                    problems.append(f"ceremony.{dotted} {_WHERE} must be a positive integer; "
                                    f"using the default {DEFAULTS[dotted]}")
        else:
            problems.append(f"ceremony.{key} {_WHERE} is not a known key; ignored")
    return settings, configured, problems


def trigger_words(description):
    """The full-spec trigger words the description holds, in list order."""
    return [word for word, pattern in _TRIGGER_RES if pattern.search(description or "")]


def rules_lane(description, kind=None, files=None, public_interface=False,
               security=False, unclear=False):
    """Apply the four rules in order; return (lane, the reasons of the rule that decided)."""
    if kind is not None and kind not in KINDS:
        raise ValueError(f"kind must be one of {', '.join(KINDS)}")
    if files is not None and (isinstance(files, bool) or not isinstance(files, int) or files < 1):
        raise ValueError("files must be a positive integer")
    reasons = []
    if kind in FULL_KINDS:
        reasons.append(f"kind is {kind}")
    if public_interface:
        reasons.append("a public interface is stated")
    if security:
        reasons.append("security is stated")
    if unclear:
        reasons.append("high ambiguity is stated")
    reasons.extend(f"the description holds the trigger word '{word}'"
                   for word in trigger_words(description))
    if reasons:
        return FULL, [f"rule 1 (full): {reason}" for reason in reasons]
    if files is not None and files > FAST_MAX_FILES:
        return LITE, [f"rule 2 (lite): {files} files, {FAST_MAX_FILES + 1} or more"]
    if kind in FAST_KINDS and files is not None:
        return FAST, [f"rule 3 (fast): kind is {kind}, {files} file{'s' if files > 1 else ''}"]
    missing = [text for text, absent in (("no kind stated", kind is None),
                                         ("no file estimate stated", files is None)) if absent]
    return LITE, [f"rule 4 (lite): {'; '.join(missing)}"]


def effective_lane(mode, lane):
    """Map the rules' lane through the mode: full by default, fast under always-fast."""
    if mode not in MODES:
        raise ValueError(f"mode must be one of {', '.join(MODES)}")
    return {"always-full": FULL, "always-fast": FAST}.get(mode, lane)


def triage(mode, description, **facts):
    """The triage result: mode, rules' lane, effective lane and every reason."""
    lane, reasons = rules_lane(description, **facts)
    return {"description": description, "mode": mode, "rules_lane": lane,
            "effective_lane": effective_lane(mode, lane), "reasons": reasons}


def triage_line(result):
    """The one line `nogg triage --bead <id>` appends to the Bead's note."""
    return (f"triage: {result['effective_lane']} (mode {result['mode']}; "
            f"rules: {result['rules_lane']}): {'; '.join(result['reasons'])}")


# --- The fast lane (design Decision 3) ---------------------------------------
FAST_LABEL = "ceremony:fast"
MIN_CRITERIA, MAX_CRITERIA = 3, 5
_NEXT_STEP = {LITE: "start a planning session (/plan) and write a lite spec",
              FULL: "start a planning session (/plan) and write a full spec"}
_BULLET_RE = re.compile(r"^(?:[-*]|\d+[.)])\s+")


def one_line(text):
    """`text` as one printable line: runs of whitespace and control characters become one space."""
    return " ".join("".join(c if c.isprintable() else " " for c in str(text or "")).split())


def is_fast_bead(issue):
    """True when the Bead record carries the fast-lane label."""
    labels = issue.get("labels") if isinstance(issue, dict) else None
    return isinstance(labels, list) and FAST_LABEL in labels


def quick_refusal(result, criteria):
    """Why `nogg quick` must refuse this triage result and these criteria, or None.

    The order is fixed: the switch, then the number of criteria, then the lane."""
    if result["mode"] == DEFAULT_MODE:
        return (f"ceremony.mode is {DEFAULT_MODE}: the fast lane is off and no Bead was created. "
                "Set ceremony.mode to adaptive in .nogging/config.json to use it, or plan the "
                "task in a planning session (/plan)")
    if not MIN_CRITERIA <= len(criteria) <= MAX_CRITERIA:
        return (f"{len(criteria)} acceptance criteria given; a fast-lane Bead takes "
                f"{MIN_CRITERIA} to {MAX_CRITERIA} (one --accept each). No Bead was created")
    if result["effective_lane"] != FAST:
        lane = result["effective_lane"]
        return (f"triage puts this task in the {lane} lane, not the fast lane "
                f"({'; '.join(result['reasons'])}). No Bead was created; {_NEXT_STEP[lane]}")
    return None


def acceptance_text(criteria):
    """The Bead's acceptance field: one `- ` line per criterion."""
    return "\n".join(f"- {one_line(criterion)}" for criterion in criteria)


def acceptance_criteria(text):
    """The criteria of an acceptance field, one per non-empty line, list markers removed."""
    lines = (_BULLET_RE.sub("", line.strip()) for line in str(text or "").splitlines())
    return [line for line in map(one_line, lines) if line]


def fast_branch_slug(bead_id):
    """The slug of a fast-lane branch `<type>/fast-<bead-id>`."""
    return "fast-" + re.sub(r"-+", "-", re.sub(r"[^a-z0-9-]", "-", str(bead_id).lower())).strip("-")


def fast_kickoff(bead_id, title, criteria, max_files, max_lines):
    """The Lead kickoff for a fast-lane Bead, as one line (it is typed into a prompt).

    It names the title, every acceptance criterion and the fast-lane rules,
    where the kickoff of a mapped Bead names its task and change."""
    listed = " ".join(f"({number}) {one_line(criterion)}"
                      for number, criterion in enumerate(criteria, 1))
    return (f"Claim Bead {bead_id} and implement it as a fast-lane Bead ({FAST_LABEL}): it has "
            f"no OpenSpec change and no tasks.md line. Title: {one_line(title)}. "
            f"Acceptance criteria: {listed or 'none recorded; read the Bead'}. "
            "Fast-lane rules: for a bug, write a test that reproduces it and fails before you "
            f"fix it; stay within {max_files} production file{'' if max_files == 1 else 's'} "
            f"and {max_lines} changed "
            "production lines over the whole branch (test files do not count); if the work "
            "outgrows a limit, stop, add the labels needs-spec and discovery with a prose note, "
            "set the Bead blocked and signal blocked \"needs-spec\". Work only this Bead, in its "
            f"dedicated implementation worktree on a branch <type>/{fast_branch_slug(bead_id)}, "
            "and follow the validation/close/task-done/commit protocol; task-done ticks nothing "
            "for it.")


# --- The escalation (design Decision 4) --------------------------------------
NEEDS_SPEC = "needs-spec"


def measure(numstat, is_test):
    """The production change of a branch from `git diff --numstat -z --no-renames`.

    Returns (production paths in diff order, changed production lines). A path
    `is_test(path)` recognises is a test file and does not count; a binary
    file (`-` counts) is a file with no lines."""
    paths, lines = [], 0
    for entry in str(numstat or "").split("\0"):
        parts = entry.split("\t", 2)
        if len(parts) != 3 or not parts[2] or is_test(parts[2]):
            continue
        paths.append(parts[2])
        lines += sum(int(count) for count in parts[:2] if count.isdigit())
    return paths, lines


def escalation(bead_id, paths, lines, max_files, max_lines):
    """The `needs-spec` refusal text for a fast-lane Bead over a limit, or None.

    It prints the counts, the limit and the Lead's steps, which are the same
    wherever the finding is raised (commit hook, test stages, task-done)."""
    over = []
    if len(paths) > max_files:
        over.append(f"{len(paths)} production files ({', '.join(paths)}), limit {max_files}")
    if lines > max_lines:
        over.append(f"{lines} changed production lines, limit {max_lines}")
    if not over:
        return None
    return (f"{NEEDS_SPEC}: fast-lane Bead {bead_id} has outgrown its limits: {'; '.join(over)} "
            "(from the merge point with develop plus what is staged; test files do not count). "
            f"Stop implementing. Add the labels {NEEDS_SPEC} and discovery to {bead_id} with a "
            "prose note saying what grew and the counts "
            f"(bd update {bead_id} --add-label {NEEDS_SPEC} --add-label discovery "
            "--append-notes \"<prose>\"), set it blocked "
            f"(bd update {bead_id} --status blocked), and signal blocked: "
            f"./scripts/nogg session signal blocked \"{NEEDS_SPEC}\". A planning session then "
            "triages the task again as lite or full.")
