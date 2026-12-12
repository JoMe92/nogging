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
# With arguments the same gate checks just those paths instead: the sync test
# runs it on the execution evidence it generates. A missing path is a failure,
# never a silent pass.
if (($#)); then
  for path in "$@"; do [[ -e $path ]] || fail "no such path: $path"; done
  public_surfaces=("$@")
fi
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
