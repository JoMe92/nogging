"""The identifiers every Console API module checks, in one place.

A Bead id, a change name, a session name, the change and task label prefixes, the label reader
and the shared address pattern. Each Console API module binds its own name to these objects, so
two endpoints can never disagree on what a valid Bead or session is. Not shared, because they
differ on purpose: the address patterns of console_api_chat and console_api_release, the roadmap
task pattern and the time parsers.
"""
from __future__ import annotations

import re

BEAD_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\Z")
CHANGE_NAME = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*\Z")
SESSION_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\Z")
EMAIL = re.compile(r"(?<![\w.%+\-])[\w.%+\-]+@[\w\-]+(?:\.[\w\-]+)+")

CHANGE_PREFIX = "openspec:change:"
TASK_PREFIX = "openspec:task:"


def labels(bead: dict) -> list[str]:
    """The string labels of a Bead; a missing or non-list `labels` reads as none."""
    raw = bead.get("labels")
    return [item for item in raw if isinstance(item, str)] if isinstance(raw, list) else []
