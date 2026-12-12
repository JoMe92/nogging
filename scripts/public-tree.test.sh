#!/usr/bin/env bash
set -euo pipefail

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"

fail() {
  printf 'FAIL: %s\n' "$*" >&2
  exit 1
}

# Product/user surfaces must not expose a maintainer checkout. OpenSpec history
# is immutable execution evidence and is reviewed separately by the release
# audit rather than silently rewritten by an execution task.
public_surfaces=(README.md AGENTS.md CLAUDE.md package.json bin scripts templates docs)
private_paths=$(
  grep -RInE --exclude='public-tree.test.sh' --exclude-dir=source --exclude-dir=acceptance \
    '/home/jome(/|$)|/Users/[^ /]+/' "${public_surfaces[@]}" 2>/dev/null \
    || true
)
test -z "$private_paths" || {
  printf '%s\n' "$private_paths" >&2
  fail "current public surface contains a maintainer-specific path"
}

printf 'public tree private-path gate: ok\n'

# New execution evidence must pass the same gate: `sync` mirrors a Bead note
# into a tracked execution-log.md only through `filter_note` (TASK-CCW-001),
# which rewrites the home paths this gate looks for. Earlier evidence is not
# rewritten; see docs/security-model.md "Bead notes in tracked evidence".
filtered=$(python3 - "$root/scripts/nogg" <<'PY'
import importlib.machinery, importlib.util, sys
loader = importlib.machinery.SourceFileLoader("nogg", sys.argv[1])
spec = importlib.util.spec_from_loader("nogg", loader)
nogg = importlib.util.module_from_spec(spec); sys.modules["nogg"] = nogg
loader.exec_module(nogg)
user = "j" + "ome"
print(nogg.filter_note(f"built in /home/{user}/src/x and /Users/{user}/src/y, /home/{user}"))
PY
)
! grep -qE '/home/jome(/|$)|/Users/[^ /]+/' <<<"$filtered" \
  || fail "the sync note filter leaves a maintainer-specific path: $filtered"
printf 'public tree sync-note filter gate: ok\n'
