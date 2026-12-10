#!/usr/bin/env bash
set -euo pipefail

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"

fail() {
  printf 'FAIL: %s\n' "$*" >&2
  exit 1
}

test -f LICENSE || fail "root LICENSE is missing"
grep -qx 'ISC License' LICENSE || fail "LICENSE is not the canonical ISC text"
grep -q 'Copyright (c) 2026 Jonas (JoMe92)' LICENSE || fail "copyright identity is missing"

test -f THIRD_PARTY_NOTICES.md || fail "third-party notices are missing"

# Each distributed MIT component carries its upstream copyright line followed
# by the MIT permission text.
mit_permission='Permission is hereby granted, free of charge, to any person obtaining a copy'
for copyright in 'Copyright (c) 2024 OpenSpec Contributors' 'Copyright (c) 2025 Beads Contributors'; do
  grep -qxF "$copyright" THIRD_PARTY_NOTICES.md || fail "third-party notices lack the copyright line: $copyright"
  grep -A3 -xF "$copyright" THIRD_PARTY_NOTICES.md | grep -qxF "$mit_permission" \
    || fail "third-party notices lack the MIT permission text after: $copyright"
done
grep -qxF 'The above copyright notice and this permission notice shall be included in all' THIRD_PARTY_NOTICES.md \
  || fail "third-party notices lack the MIT notice condition"

printf 'licence text: ok\n'
