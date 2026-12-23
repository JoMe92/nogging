"""A change's acceptance report as Nogging reads it: its file name under `docs/acceptance/` and
whether a Product Owner signed it (t3-remove-console Decision 1).

Read only. A report is `docs/acceptance/<YYYY-MM-DD>-<change>.md`; it is signed when a
`Signed-off-by:` line carries a value. `nogg bead checks` and, until they are deleted, the Console
readers use it.
"""
from __future__ import annotations

import re
from pathlib import Path

ACCEPTANCE_NAME = re.compile(r"^(\d{4}-\d{2}-\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)\.md\Z")
SIGNED_OFF = re.compile(r"^Signed-off-by:[ \t]*(.*)$", re.M)
READ_LIMIT = 1 << 20


def report_state(text: str) -> str:
    """`signed` when a `Signed-off-by:` line has a value, else `unsigned`."""
    return "signed" if any(value.strip() for value in SIGNED_OFF.findall(text)) else "unsigned"


def newest_report(home: str | Path, change: str | None) -> tuple[str | None, bool | None]:
    """(the newest report of `change` relative to `home`, whether it is signed): (None, None) with
    no report, (path, None) when it cannot be read."""
    if not change:
        return None, None
    home = Path(home)
    reports = sorted(path for path in (home / "docs/acceptance").glob(f"*-{change}.md")
                     if (named := ACCEPTANCE_NAME.match(path.name)) and named.group(2) == change)
    if not reports:
        return None, None
    try:
        text = reports[-1].read_text(encoding="utf-8", errors="replace")[:READ_LIMIT]
    except OSError:
        return str(reports[-1].relative_to(home)), None
    return str(reports[-1].relative_to(home)), report_state(text) == "signed"
