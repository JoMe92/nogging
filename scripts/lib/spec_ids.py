"""OpenSpec identifiers shared by CLI, planning, release and Console readers.

Use strict end anchors even for callers using match rather than fullmatch.
Commit widths are reader contracts, not interchangeable validation levels.
"""
import re

KEBAB_NAME = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*\Z")
TASK_ID = re.compile(r"^TASK-[A-Z0-9]+-\d+\Z")

# Grants can refer to an abbreviated revision.
COMMIT_ABBREV = re.compile(r"^[0-9a-f]{7,64}\Z")
# Release scope and automation also take intermediate lengths (41..63).
COMMIT_RANGE = re.compile(r"^[0-9a-f]{40,64}\Z")
# Integration requires a complete SHA-1 or SHA-256 object name.
COMMIT_FULL = re.compile(r"^(?:[0-9a-f]{40}|[0-9a-f]{64})\Z")
