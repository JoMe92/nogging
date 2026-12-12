#!/usr/bin/env bash
# The public-tree private-path gate, sourced by scripts/public-tree.test.sh
# (the public surfaces) and scripts/sync-note-privacy.test.sh (the execution
# evidence `sync` generates), so the rule is stated once and one test file
# never runs another (scripts/suite-shape.test.sh).
#
# public_tree_private_paths <path>...
#   Prints every line under the paths that names a maintainer-specific path,
#   and nothing when there is none. A missing path returns 2: never a silent pass.
public_tree_private_paths() {
  local path
  for path in "$@"; do
    [[ -e $path ]] || { printf 'public tree gate: no such path: %s\n' "$path" >&2; return 2; }
  done
  grep -RInE --exclude='public-tree.test.sh' --exclude='public-tree-gate.sh' \
    --exclude-dir=source --exclude-dir=acceptance \
    '/home/jome(/|$)|/Users/[^ /]+/' "$@" 2>/dev/null || true
}
