"""The ceremony command family of `nogg`: `task-sizing`, `ceremony`,
`fast-lane-check`, `triage`, `quick` and `lite` (change adaptive-ceremony;
moved out of scripts/nogg by TASK-AIR-006).

`register` adds the family's subparsers at their place in `nogg`'s top-level
listing; `dispatch` runs the chosen one. `nogg`'s helpers arrive through a
small host object, as in `loop_cli`; the configuration is read through
`host.config()` on every call and never copied at import. The pure rules stay
in ceremony.py and ceremony_lite.py.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import sys
from pathlib import Path

COMMANDS = ("task-sizing", "ceremony", "fast-lane-check", "triage", "quick", "lite")
KINDS = ("bug", "refactor", "test", "config", "feature", "pipeline")
# The lite spec template ships beside scripts/: <root>/templates/lite.
LITE_TEMPLATES = Path(__file__).resolve().parents[2] / "templates/lite"


def _lane_facts(parser):
    parser.add_argument("--kind", choices=KINDS)
    parser.add_argument("--files", type=int, metavar="N", help="estimated number of production files")
    parser.add_argument("--public-interface", action="store_true", help="a public interface changes")
    parser.add_argument("--security", action="store_true", help="the task touches security")
    parser.add_argument("--unclear", action="store_true", help="the task is highly ambiguous")


def register(sub):
    """Add the family's subparsers to `sub`, in the listing order; return them by command."""
    parsers = {
        "task-sizing": sub.add_parser("task-sizing",
            help="print the configured Bead and commit line ranges (task_sizing)"),
        "ceremony": sub.add_parser("ceremony",
            help="print the ceremony mode in effect and its limits (ceremony)"),
    }
    flc = parsers["fast-lane-check"] = sub.add_parser("fast-lane-check",
        help="refuse with needs-spec when a fast-lane Bead's branch outgrew its limits",
        description="Exit 1 with the needs-spec refusal when the Bead carries ceremony:fast and the "
                    "branch changes more production files or lines than ceremony.fast_lane allows. "
                    "Used by the commit hook; silent under always-full.")
    flc.add_argument("bead_id")
    tr = parsers["triage"] = sub.add_parser("triage",
        help="pick a lane (full, lite, fast) for a description by fixed rules",
        description="Pick the rules' lane from the description and the stated facts, map it "
                    "through ceremony.mode to the effective lane, and print every rule that fired.")
    tr.add_argument("description")
    _lane_facts(tr)
    tr.add_argument("--bead", metavar="BEAD_ID", help="append the triage line to this Bead's note")
    tr.add_argument("--json", action="store_true")
    qk = parsers["quick"] = sub.add_parser("quick",
        help="create one fast-lane Bead (ceremony:fast) without an OpenSpec change",
        description="Run the triage on the title and the stated facts and, when the effective lane "
                    "is fast, create one Bead labelled ceremony:fast with the acceptance criteria and "
                    "the triage line. Refuses under ceremony.mode always-full, for another lane, and "
                    "with fewer than 3 or more than 5 criteria. Prints the Bead ID.")
    qk.add_argument("title")
    qk.add_argument("--accept", action="append", metavar="CRITERION",
                    help="one acceptance criterion; give 3 to 5")
    _lane_facts(qk)
    li = parsers["lite"] = sub.add_parser("lite",
        help="write a lite change from the shipped template (planning session only)",
        description="Write openspec/changes/<change>/ with a lite proposal.md, .openspec.yaml and "
                    "tasks.md. Refuses under ceremony.mode always-full, without the planning lock "
                    "and on an OpenSpec that cannot validate a lite change.")
    li.add_argument("change", help="the change name: lower-case words joined by hyphens")
    return parsers


def dispatch(args, host, parsers):
    """Run the family's command `args.command`; False when it is not one of them.

    A ValueError of the triage rules becomes the subcommand's usage error (exit 2)."""
    handler = {"task-sizing": lambda: task_sizing_cmd(host), "ceremony": lambda: ceremony_cmd(host),
               "fast-lane-check": lambda: fast_lane_check_cmd(args, host),
               "triage": lambda: triage_cmd(args, host), "quick": lambda: quick_cmd(args, host),
               "lite": lambda: lite_cmd(args, host)}.get(args.command)
    if handler is None:
        return False
    try:
        handler()
    except ValueError as exc:
        if args.command not in ("triage", "quick"):
            raise
        parsers[args.command].error(str(exc))
    return True


def task_sizing_cmd(host):
    sizing, configured, problems = host.task_sizing()
    for key, (low, high) in sizing.items():
        print(f"{key}: {low}-{high} ({'configured' if key in configured else 'default'})")
    for problem in problems:
        print(f"WARN  {problem}", file=sys.stderr)


def ceremony_cmd(host):
    settings, configured, problems = host.ceremony_settings()
    for key, value in settings.items():
        print(f"{key}: {value} ({'configured' if key in configured else 'default'})")
    for problem in problems:
        print(f"WARN  {problem}", file=sys.stderr)


def triage_cmd(args, host):
    """`nogg triage`: the rules' lane from the stated facts, mapped through the mode."""
    module = host.ceremony_module()
    settings, configured, _problems = host.ceremony_settings()
    description = " ".join(args.description.split())
    if not description:
        raise RuntimeError("triage needs a description")
    bead = args.bead
    if bead is not None and (not bead or bead.startswith("-") or any(c.isspace() for c in bead)):
        raise RuntimeError(f"--bead {bead!r} is not a Bead ID")
    result = module.triage(settings["mode"], description, kind=args.kind, files=args.files,
                           public_interface=args.public_interface, security=args.security,
                           unclear=args.unclear)
    result["mode_source"] = "configured" if "mode" in configured else "default"
    if bead:
        host.run(host.config()["beads_command"], "update", bead, "--append-notes", module.triage_line(result))
        result["bead"] = bead
    if args.json:
        print(json.dumps(result, indent=2))
        return
    print(f"mode: {result['mode']} ({result['mode_source']})")
    print(f"rules' lane: {result['rules_lane']}")
    print(f"effective lane: {result['effective_lane']}")
    for reason in result["reasons"]:
        print(f"fired: {reason}")
    if bead:
        print(f"recorded on {bead}")


def fast_lane_check_cmd(args, host):
    """`nogg fast-lane-check <bead>`: exit 1 with the `needs-spec` refusal when `bead`
    is a fast-lane Bead over a limit. Silent under `always-full` and for any other Bead;
    where `bd` cannot be reached it warns and exits 0 (the commit hook's rule)."""
    if host.ceremony_mode() == "always-full":
        return
    try:
        issue = host.bead_record(args.bead_id)
    except (OSError, host.SubprocessError):
        issue = None
    if issue is None:
        print(f"WARN  fast-lane check: cannot read Bead {args.bead_id} from the tracker; "
              "the fast-lane limits were not checked", file=sys.stderr)
        return
    if not host.fast_lane_bead(issue):
        return
    finding, note = host.fast_lane_finding(args.bead_id)
    if note:
        print(f"WARN  fast-lane check: {note}", file=sys.stderr)
    if finding:
        print(finding, file=sys.stderr)
        sys.exit(1)


def quick_cmd(args, host):
    """`nogg quick`: triage the title, then create one fast-lane Bead or refuse."""
    module = host.ceremony_module()
    settings, configured, _problems = host.ceremony_settings()
    title = module.one_line(args.title)
    if not title:
        raise RuntimeError("quick needs a title")
    criteria = [module.one_line(criterion) for criterion in args.accept or []]
    if any(not criterion for criterion in criteria):
        raise RuntimeError("quick: an --accept criterion is empty; no Bead was created")
    result = module.triage(settings["mode"], title, kind=args.kind, files=args.files,
                           public_interface=args.public_interface, security=args.security,
                           unclear=args.unclear)
    refusal = module.quick_refusal(result, criteria)
    if refusal:
        raise RuntimeError(f"quick: {refusal}")
    created = host.run(host.config()["beads_command"], "create", "--title", title,
                       "--type", "bug" if args.kind == "bug" else "task",
                       "--labels", module.FAST_LABEL,
                       "--acceptance", module.acceptance_text(criteria),
                       "--notes", module.triage_line(result), "--silent")
    bead = created.stdout.strip().splitlines()[-1].strip() if created.stdout.strip() else ""
    if not bead:
        raise RuntimeError("quick: bd create printed no Bead ID; check `bd list --label "
                           f"{module.FAST_LABEL}` before running quick again")
    print(bead)
    mode_source = "configured" if "mode" in configured else "default"
    print(f"quick: created fast-lane Bead {bead} ({module.FAST_LABEL}; mode {result['mode']}, "
          f"{mode_source}) with {len(criteria)} acceptance criteria", file=sys.stderr)
    print(f"quick: next: bd update {bead} --claim, then ./scripts/nogg worktree implement {bead} "
          f"<type>/{module.fast_branch_slug(bead)}", file=sys.stderr)


def lite_cmd(args, host):
    """`nogg lite <change>`: write a lite change from the shipped template.

    Only while a planning session holds the lock, only when `ceremony.mode` is
    not `always-full`, and only on an OpenSpec that can validate the result.
    """
    module = host.ceremony_lite_module()
    name = args.change
    if host.ceremony_mode() == "always-full":
        raise RuntimeError("lite: ceremony.mode is always-full, which takes full specs only; "
                           "set ceremony.mode to adaptive in .nogging/config.json to write a lite spec")
    if host.fresh_lock("planning", host.config()["planning_lock_ttl_seconds"]) is None:
        raise RuntimeError("lite: no planning session holds the lock; a lite change is written "
                           "during a planning session only (./scripts/nogg plan-begin)")
    problem = module.version_problem(host.openspec_version_text())
    if problem:
        raise RuntimeError(f"lite: {problem}")
    if not module.valid_change_name(name):
        raise RuntimeError(f"lite: {name!r} is not a change name; use lower-case words joined by hyphens")
    target = host.root / "openspec/changes" / name
    if os.path.lexists(target):
        raise RuntimeError(f"lite: openspec/changes/{name} already exists")
    try:
        texts = [(dest, module.render((LITE_TEMPLATES / source).read_text(), name, dt.date.today().isoformat()))
                 for source, dest in module.TEMPLATE_FILES]
    except OSError as exc:
        raise RuntimeError(f"lite: the lite template is unreadable ({exc}); run the installer's update") from exc
    target.mkdir(parents=True)
    for dest, text in texts:
        (target / dest).write_text(text)
        print(f"wrote openspec/changes/{name}/{dest}")
    minimum = host.ceremony_settings()[0]["lite.min_score"]
    print(f"next: replace every {module.PLACEHOLDER} line (validate needs {minimum} of the "
          f"{module.TOTAL} completeness sections), then run "
          f"openspec validate {name} --strict --no-interactive and ./scripts/nogg validate")
