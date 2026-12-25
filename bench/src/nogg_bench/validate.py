"""``nogg-bench validate``: check every record kind by its location.

Which kind a file is follows from where it lies:

| Path (relative to the bench directory)    | Kind        |
| ----------------------------------------- | ----------- |
| ``**/task.yaml``                          | task        |
| ``arms/<arm>.yaml``                       | arm         |
| ``results/<batch>.jsonl``                 | result line |
| ``results/review/<pack>.jsonl``           | review      |
| ``PREREGISTRATION.md``                    | thresholds  |
| ``curation/exclude.yaml``                 | exclusions  |
| ``curation/selection.json``               | draw        |

| ``effect/tasks/<id>/task.yaml``           | effect task |
| ``effect/changes/<record>/record.yaml``   | effect record |
| ``effect/changes/<record>/results.jsonl`` | effect result line |
| ``effect/changes/<record>/verdict.json``  | effect verdict |
| ``effect/calibration.yaml``               | effect calibration |

``PREREGISTRATION.md`` carries two checked blocks, thresholds and selection. The effect kinds are
recognised before the impact ones, so ``effect/tasks/<id>/task.yaml`` is an effect task and not an
impact task (see ``effect_schema``); a run directory under a record is never a record.

An ``accepted`` task must be listed as drawn in the ``curation/selection.json``
next to its ``tasks/`` directory: only ``nogg-bench select`` accepts a ticket.

With no path, everything under the bench directory is checked except
``tests/`` (its fixtures include deliberately invalid records) and
``reports/``.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Iterable

from nogg_bench import effect_guard, effect_record, selection
from nogg_bench.effect_schema import (
    check_calibration,
    check_effect_result,
    check_effect_task,
    check_record,
    check_verdict,
)
from nogg_bench.records import RecordError, load_yaml, read_jsonl, selection_block, thresholds_block
from nogg_bench.schema import (
    Problem,
    check_arm,
    check_exclusions,
    check_result,
    check_review,
    check_selection,
    check_task,
    check_thresholds,
)

SKIPPED_DIRS = {"tests", "reports", "__pycache__", ".venv", ".pytest_cache"}


def find_bench_dir(start: Path | None = None) -> Path:
    """The bench directory: the nearest ancestor of ``start`` holding ``pyproject.toml``
    with the nogg-bench package, else the checkout this package was loaded from."""
    here = (start or Path.cwd()).resolve()
    for base in (here, *here.parents):
        for candidate in (base, base / "bench"):
            if (candidate / "pyproject.toml").is_file() and (candidate / "src" / "nogg_bench").is_dir():
                return candidate
    return Path(__file__).resolve().parents[2]


def kind_of(path: Path, bench: Path) -> str | None:
    """The record kind of ``path`` from its location, or None when it is not a record."""
    try:
        rel = path.resolve().relative_to(bench.resolve())
    except ValueError:
        rel = Path(path.name)
    parts = rel.parts
    effect = _effect_kind(parts)
    if effect:
        return effect
    if path.name == "task.yaml":
        return "task"
    if path.name == "PREREGISTRATION.md":
        return "thresholds"
    if rel.as_posix().endswith(selection.DRAW_FILE):
        return "draw"
    if path.suffix in (".yaml", ".yml") and len(parts) >= 2 and parts[-2] == "arms":
        return "arm"
    if path.name == "exclude.yaml" and len(parts) >= 2 and parts[-2] == "curation":
        return "exclusions"
    if path.suffix == ".jsonl":
        if len(parts) >= 2 and parts[-2] == "review":
            return "review"
        if len(parts) >= 2 and parts[-2] == "results":
            return "result"
    return None


def _effect_kind(parts: tuple[str, ...]) -> str | None:
    """The effect kind of a path relative to the bench directory, from its exact position."""
    if not parts or parts[0] != "effect":
        return None
    n = len(parts)
    if n == 2 and parts[1] == "calibration.yaml":
        return "effect-calibration"
    if n == 4 and parts[1] == "tasks" and parts[3] == "task.yaml":
        return "effect-task"
    if n == 4 and parts[1] == "changes":
        return {"record.yaml": "effect-record", "results.jsonl": "effect-result", "verdict.json": "effect-verdict"}.get(parts[3])
    return None


def discover(bench: Path) -> list[Path]:
    """Every record file under ``bench`` (see the module docstring)."""
    out: list[Path] = []
    for path in sorted(bench.rglob("*")):
        if not path.is_file():
            continue
        if SKIPPED_DIRS & set(path.relative_to(bench).parts[:-1]):
            continue
        if kind_of(path, bench):
            out.append(path)
    return out


def expand(paths: Iterable[Path], bench: Path) -> tuple[list[Path], list[Problem]]:
    """Turn the command-line paths (files or directories) into record files."""
    files: list[Path] = []
    problems: list[Problem] = []
    for given in paths:
        if given.is_dir():
            found = sorted(p for p in given.rglob("*") if p.is_file() and kind_of(p, bench))
            if not found:
                problems.append(Problem(str(given), "(path)", "contains no benchmark record"))
            files.extend(found)
        elif given.is_file():
            if kind_of(given, bench):
                files.append(given)
            else:
                problems.append(Problem(str(given), "(path)", "is not a benchmark record by its location"))
        else:
            problems.append(Problem(str(given), "(path)", "does not exist"))
    return files, problems


def validate_file(path: Path, bench: Path) -> list[Problem]:
    """All problems of one record file, each naming ``path`` (and the line for JSON Lines)."""
    kind = kind_of(path, bench)
    name = str(path)
    try:
        if kind == "task":
            return _task_problems(path, name)
        if kind and kind.startswith("effect-"):
            return _effect_problems(kind, path, name, bench)
        if kind == "arm":
            return _arm_problems(path, name)
        if kind in ("result", "review"):
            check = check_result if kind == "result" else check_review
            out: list[Problem] = []
            for number, record in read_jsonl(path):
                out += [p.at(f"{name}:{number}") for p in check(record)]
            return out
        if kind == "exclusions":
            return [p.at(name) for p in check_exclusions(load_yaml(path))]
        if kind == "thresholds":
            text = path.read_text(encoding="utf-8")
            data, errors = thresholds_block(text)
            out = [Problem(name, "thresholds", e) for e in errors] or [p.at(name) for p in check_thresholds(data)]
            return out + _selection_problems(path, name, text)
        if kind == "draw":
            try:
                return [p.at(name) for p in selection.check_draw(json.loads(path.read_text(encoding="utf-8")))]
            except ValueError as exc:
                return [Problem(name, "(file)", f"is not valid JSON: {exc}")]
    except RecordError as exc:
        return [exc.problem]
    except OSError as exc:
        return [Problem(name, "(file)", f"cannot read: {exc.strerror}")]
    return [Problem(name, "(path)", "is not a benchmark record by its location")]


def _selection_problems(path: Path, name: str, text: str) -> list[Problem]:
    """The selection block, the exclusion list it names, and a cutoff for every arm model."""
    data, errors = selection_block(text)
    if errors:
        return [Problem(name, "selection", e) for e in errors]
    problems = [p.at(name) for p in check_selection(data)]
    if problems:
        return problems
    block = data["selection"]
    listed = block["criteria"]["repositories"]["exclusion_list"]
    if not (path.parent / listed).is_file():
        problems.append(Problem(name, "selection.criteria.repositories.exclusion_list", f"file {listed} does not exist"))
    dated = {entry["model"] for entry in block["training_cutoffs"]}
    for arm_file in sorted((path.parent / "arms").glob("*.yaml")):
        try:
            arm = load_yaml(arm_file)
        except RecordError:
            continue  # reported with the arm file itself
        model = arm.get("model") if isinstance(arm, dict) else None
        if isinstance(model, str) and model not in dated:
            problems.append(Problem(name, "selection.training_cutoffs", f"no training cutoff for model {model} of arm file {arm_file.name}"))
    return problems


def _task_problems(path: Path, name: str) -> list[Problem]:
    data = load_yaml(path)
    problems = [p.at(name) for p in check_task(data, dir_name=path.parent.name)]
    if isinstance(data, dict):
        # The files the task points to must exist next to it.
        issue = data.get("issue")
        if isinstance(issue, str) and not problems_for(problems, "issue") and not (path.parent / issue).is_file():
            problems.append(Problem(name, "issue", f"file {issue} does not exist"))
        hidden = data.get("hidden_tests")
        patch = hidden.get("patch") if isinstance(hidden, dict) else None
        if isinstance(patch, str) and not problems_for(problems, "hidden_tests.patch") and not (path.parent / patch).is_file():
            problems.append(Problem(name, "hidden_tests.patch", f"file {patch} does not exist"))
        problems += [p.at(name) for p in _draw_problems(path, data)]
    return problems


def _draw_problems(path: Path, data: dict) -> list[Problem]:
    """Only the draw accepts a ticket: an ``accepted`` task is one ``selection.json`` lists as drawn."""
    curation = data.get("curation")
    if not isinstance(curation, dict) or curation.get("status") != "accepted":
        return []
    drawn = selection.drawn_tasks(path.parent.parent.parent / selection.DRAW_FILE)
    ident = data.get("id")
    if ident not in drawn:
        return [Problem("", "curation.status", f"task {ident} is accepted but {selection.DRAW_FILE} does not list "
                        "it as drawn; only `nogg-bench select` accepts a ticket")]
    if drawn[ident] != (curation.get("pilot") is True):
        return [Problem("", "curation.pilot", f"task {ident} does not agree with {selection.DRAW_FILE}, which "
                        f"{'draws' if drawn[ident] else 'does not draw'} it for the pilot")]
    return []


def _arm_problems(path: Path, name: str) -> list[Problem]:
    data = load_yaml(path)
    problems = [p.at(name) for p in check_arm(data)]
    if isinstance(data, dict):
        prompt = data.get("prompt")
        if isinstance(prompt, str) and not problems_for(problems, "prompt") and not (path.parent / prompt).is_file():
            problems.append(Problem(name, "prompt", f"file {prompt} does not exist next to the arm file"))
        arm_id = data.get("id")
        if isinstance(arm_id, str) and not problems_for(problems, "id") and path.stem != arm_id:
            problems.append(Problem(name, "id", f"must equal the file name {path.stem!r} (got {arm_id!r})"))
    return problems


def problems_for(problems: list[Problem], field: str) -> bool:
    return any(p.field == field or p.field.startswith(field + ".") for p in problems)


def validate(paths: list[Path], bench: Path) -> list[Problem]:
    """Validate ``paths`` (files or directories), or all of ``bench`` when empty."""
    if paths:
        files, problems = expand(paths, bench)
    else:
        files, problems = discover(bench), []
    for path in files:
        problems += validate_file(path, bench)
    return problems


# ------------------------------------------------------------------ effect kinds


def _effect_problems(kind: str, path: Path, name: str, bench: Path) -> list[Problem]:
    if kind == "effect-task":
        return _effect_task_problems(path, name, bench)
    if kind == "effect-record":
        data = load_yaml(path)
        problems = [p.at(name) for p in check_record(data)]
        if not problems:
            problems += effect_record.reference_problems(path, data, bench)
        return problems
    if kind == "effect-result":
        out: list[Problem] = []
        for number, record in read_jsonl(path):
            where = f"{name}:{number}"
            out += [p.at(where) for p in check_effect_result(record)]
            if isinstance(record, dict) and isinstance(record.get("record"), str) and record["record"] != path.parent.name:
                out.append(Problem(where, "record", f"must equal the record directory name {path.parent.name!r} (got {record['record']!r})"))
        return out
    if kind == "effect-verdict":
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except ValueError as exc:
            return [Problem(name, "(file)", f"is not valid JSON: {exc}")]
        out = [p.at(name) for p in check_verdict(data)]
        if isinstance(data, dict) and isinstance(data.get("record"), str) and data["record"] != path.parent.name:
            out.append(Problem(name, "record", f"must equal the record directory name {path.parent.name!r} (got {data['record']!r})"))
        return out
    return _calibration_problems(path, name, bench)


def _effect_task_problems(path: Path, name: str, bench: Path) -> list[Problem]:
    data = load_yaml(path)
    problems = [p.at(name) for p in check_effect_task(data, dir_name=path.parent.name)]
    if not isinstance(data, dict):
        return problems
    texts: dict[str, Path] = {}
    issue = data.get("issue")
    if isinstance(issue, str) and not problems_for(problems, "issue"):
        if (path.parent / issue).is_file():
            texts["issue"] = path.parent / issue
        else:
            problems.append(Problem(name, "issue", f"file {issue} does not exist"))
    hidden = data.get("hidden_tests")
    patch = hidden.get("patch") if isinstance(hidden, dict) else None
    if isinstance(patch, str) and not problems_for(problems, "hidden_tests.patch"):
        if (path.parent / patch).is_file():
            texts["hidden_tests.patch"] = path.parent / patch
        else:
            problems.append(Problem(name, "hidden_tests.patch", f"file {patch} does not exist"))
    watched = effect_guard.read_watched_paths(bench)
    if watched and texts:
        index = effect_guard.overlap_index(bench.resolve().parent, watched)
        for field, file in texts.items():
            try:
                found = effect_guard.find_overlap(file.read_text(encoding="utf-8"), index)
            except (OSError, UnicodeDecodeError):
                continue
            if found:
                problems.append(Problem(name, field, (
                    f"{file.name} repeats {effect_guard.OVERLAP_WORDS} or more consecutive words of the instruction "
                    f"file {found[0]}: \"{found[1]}\"; a task must not reward repeating the instructions")))
    return problems


def _calibration_problems(path: Path, name: str, bench: Path) -> list[Problem]:
    data = load_yaml(path)
    problems = [p.at(name) for p in check_calibration(data)]
    if problems or not isinstance(data, dict):
        return problems
    wanted = [("a_a.record", data["a_a"]["record"], "a-a"),
              ("sensitivity.bloated", data["sensitivity"]["bloated"], "sensitivity"),
              ("sensitivity.damaged", data["sensitivity"]["damaged"], "sensitivity")]
    for field, record, kind in wanted:
        record_path = bench / effect_record.CHANGES_DIR / record / "record.yaml"
        if not record_path.is_file():
            problems.append(Problem(name, field, f"no record {record} under {effect_record.CHANGES_DIR}/"))
            continue
        try:
            recorded = load_yaml(record_path)
        except RecordError:
            problems.append(Problem(name, field, f"record {record} cannot be read"))
            continue
        if not isinstance(recorded, dict) or recorded.get("kind") != kind:
            problems.append(Problem(name, field, f"record {record} must be of kind {kind}"))
    return problems
