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
# shellcheck source=scripts/lib/public-tree-gate.sh
source "$root/scripts/lib/public-tree-gate.sh"
private_paths=$(public_tree_private_paths "${public_surfaces[@]}")
test -z "$private_paths" || {
  printf '%s\n' "$private_paths" >&2
  fail "current public surface contains a maintainer-specific path"
}

printf 'public tree private-path gate: ok\n'
