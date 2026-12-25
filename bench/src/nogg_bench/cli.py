"""The ``nogg-bench`` command line.

``validate`` lives here. The other subcommands are written by later tasks, each
in its own module, so parallel branches do not edit the same file. A module
registers itself by defining ``add_parser(subparsers)``, which must set
``parser.set_defaults(handler=<callable taking the argparse Namespace and
returning an exit code>)``. Until a module exists its subcommand answers that it
is not available yet.
"""

from __future__ import annotations

import argparse
import importlib
import sys
from pathlib import Path
from typing import Callable, Sequence

from nogg_bench import __version__
from nogg_bench.validate import find_bench_dir, validate

# subcommand -> module that defines add_parser(subparsers)
PLANNED_COMMANDS = {
    "run": "nogg_bench.run",  # BEN-002
    "review-pack": "nogg_bench.review_pack",  # BEN-004
    "report": "nogg_bench.report",  # BEN-005
    "candidates": "nogg_bench.candidates",  # BEN-008
    "verify": "nogg_bench.verify",  # BEN-008
    "select": "nogg_bench.draw",  # BEN-008 (not select.py: that name would shadow the standard library's)
}

# The `effect` group (change-effect-measurement, design Decision 1). Same rule: a module registers
# itself with add_parser(subparsers); until it exists its subcommand answers "not available yet".
EFFECT_COMMANDS = {
    "plan": "nogg_bench.effect_plan",  # CEM-001
    "run": "nogg_bench.effect_run",  # CEM-003
    "report": "nogg_bench.effect_report",  # CEM-004
    "simulate": "nogg_bench.effect_simulate",  # CEM-005
}


def _validate_command(args: argparse.Namespace) -> int:
    bench = Path(args.bench_dir).resolve() if args.bench_dir else find_bench_dir()
    problems = validate([Path(p) for p in args.paths], bench)
    for problem in problems:
        print(problem)
    if problems:
        print(f"validate: {len(problems)} problem(s)", file=sys.stderr)
        return 1
    return 0


def _not_available(name: str) -> Callable[[argparse.Namespace], int]:
    def handler(_args: argparse.Namespace) -> int:
        print(f"nogg-bench {name}: not available in this build yet", file=sys.stderr)
        return 2

    return handler


def _register(sub: argparse._SubParsersAction, name: str, module: str, prog_name: str) -> None:
    try:
        mod = importlib.import_module(module)
    except ModuleNotFoundError as exc:
        if exc.name != module:
            raise  # the module exists but one of its imports is missing
        stub = sub.add_parser(name, help="(not available in this build yet)")
        stub.add_argument("--change", help=argparse.SUPPRESS)  # the effect group's one common option
        stub.add_argument("rest", nargs="*", help=argparse.SUPPRESS)
        stub.set_defaults(handler=_not_available(prog_name))
    else:
        mod.add_parser(sub)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="nogg-bench", description="Impact benchmark for Nogging.")
    parser.add_argument("--version", action="version", version=f"nogg-bench {__version__}")
    sub = parser.add_subparsers(dest="command", metavar="<command>")
    sub.required = True

    val = sub.add_parser(
        "validate",
        help="check tasks, arms, result lines, review records and the thresholds block",
        description="Validate benchmark records by their location. With no path, check all of bench/.",
    )
    val.add_argument("paths", nargs="*", help="files or directories to check (default: all of bench/)")
    val.add_argument("--bench-dir", help="the bench directory (default: found from the working directory)")
    val.set_defaults(handler=_validate_command)

    for name, module in PLANNED_COMMANDS.items():
        _register(sub, name, module, name)

    effect = sub.add_parser(
        "effect",
        help="measure what one change to Nogging's instructions does (plan, run, report, simulate)",
        description="Compare two instruction sets of Nogging, everything else equal: write a change record, "
                    "plan it, run it and read one verdict.",
    )
    effect_sub = effect.add_subparsers(dest="effect_command", metavar="<effect command>")
    effect_sub.required = True
    for name, module in EFFECT_COMMANDS.items():
        _register(effect_sub, name, module, f"effect {name}")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    return int(args.handler(args))
