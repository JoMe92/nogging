#!/usr/bin/env bash
# Runtime guidance stays aligned across public docs and installed prompts (TASK-HPS-006).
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

# Commands, flags, config keys and record fields only: explanatory prose may be
# reworded freely. The security model and the launch prompts are contracts.
require("docs/using-with-codex.md", "--profile trusted", "--profile restricted",
        "--full-access", "profile=", "prompt=", "CODEX_REASONING_EFFORTS", "loopback")
require("docs/using-with-antigravity.md", "`search_web`", "`--profile <name>`",
        "`--full-access`", "profile=", "prompt=")
for rel in ("docs/running-work-in-sessions.md", "docs/operating-model.md"):
    require(rel, "`--profile`", "`--full-access`", "profile=", "prompt=")
require("docs/security-model.md", "`search_web`", "`read_url_content`",
        "restricted requires approval", "sanitized reasons")

require("docs/running-work-in-sessions.md", "worktree rebase", "--allow-live-session",
        "rebase-backup", "--force-with-lease")
require("docs/failure-recovery.md", "worktree repair", "repair-backup",
        "core.hooksPath", "pre-rebase", "reset --hard")
require("docs/operating-model.md", "worktree rebase", "worktree repair")
require("docs/architecture.md", "rebase-broker", "pre-rebase")
require("CHANGELOG.md", "worktree rebase", "worktree repair", "pre-rebase")

require("docs/model-selection.md", "tier_overrides", ".nogging/config.json", "--effort",
        "selection_tier_effort_source", "reasoning_effort_source", "effort_source",
        "table_effort", "models check")
require("docs/running-work-in-sessions.md", "tier_overrides", "scripts/nogg models check")
require("docs/architecture.md", "tier_overrides", "selection_tier_effort_source")
require("CHANGELOG.md", "tier_overrides")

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

if ! command -v node >/dev/null 2>&1; then
  echo "SKIP - installed prompts: node not on PATH"
  exit 0
fi
target=$(mktemp -d "${TMPDIR:-/tmp}/nogg-runtime-guidance.XXXXXX")
trap 'chmod -R u+w "$target" 2>/dev/null; find "$target" -mindepth 1 -delete 2>/dev/null; rmdir "$target" 2>/dev/null || true' EXIT
git init -q "$target"
( cd "$target" && node "$root/bin/cli.js" init --no-beads --no-systemd --no-hooks >/dev/null )
python3 - "$root" "$target" <<'PY'
import sys
from pathlib import Path

root, target = map(Path, sys.argv[1:])
bad = []
for rel in (".nogging/launch-prompts/planning.md",
            ".nogging/launch-prompts/autonomous.md",
            ".nogging/launch-prompts/no-autonomous-claim.md",
            ".nogging/launch-prompts/orchestrator.md"):
    if (target / rel).read_bytes() != (root / rel).read_bytes():
        bad.append(f"installed {rel} differs from the source")
for line in bad:
    print("FAIL -", line)
if bad:
    sys.exit(1)
print("ok   - fresh installs carry the updated runtime launch prompts verbatim")
PY
