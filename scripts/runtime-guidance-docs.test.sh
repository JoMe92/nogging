#!/usr/bin/env bash
# The launch-prompt contracts and the security-model phrases (test-slimming Decision 7).
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

python3 - "$root" <<'PY'
import re, sys
from pathlib import Path

root = Path(sys.argv[1])
bad = []

def text(rel):
    return re.sub(r"\s+", " ", (root / rel).read_text())

def require(rel, *phrases):
    value = text(rel)
    for phrase in phrases:
        if phrase.casefold() not in value.casefold():
            bad.append(f"{rel}: missing {phrase!r}")

# The launch prompts and the security model are the contract; other guidance
# prose is not tested.
require("docs/security-model.md", "`search_web`", "`read_url_content`",
        "restricted requires approval", "sanitized reasons")

host_rule = ("shared Dolt server is host-owned", "never start, stop or restart it",
             "stop and report the exact error")
for rel in (".nogging/launch-prompts/planning.md",
            ".nogging/launch-prompts/autonomous.md",
            ".nogging/launch-prompts/no-autonomous-claim.md"):
    require(rel, *host_rule)
require(".nogging/launch-prompts/orchestrator.md", "--role planning",
        "--profile trusted", "--full-access", "Dolt server is host-owned",
        "never start, stop or restart it")

for line in bad:
    print("FAIL -", line)
if bad:
    sys.exit(1)
print("ok   - runtime guidance covers the HPS-006 authority, network and guard contracts")
PY
