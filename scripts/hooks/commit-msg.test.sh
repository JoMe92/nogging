#!/usr/bin/env bash
# Focused checks for scripts/hooks/commit-msg (TASK-BOUNDARY-003).
# Covers: valid Beads ID accepted, missing ID rejected, planning exemption,
# sync exemption, dependabot exemption, and that Conventional Commit validation still applies.
set -euo pipefail

hook="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/commit-msg"
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT

fail=0

# run <expect: pass|fail> <description> <env-assignment-or-> <subject>
run() {
  local expect="$1" desc="$2" env_kv="$3" subject="$4"
  printf '%s\n' "$subject" >"$tmp"
  local rc=0
  if [[ "$env_kv" == "-" ]]; then
    "$hook" "$tmp" >/dev/null 2>&1 || rc=$?
  else
    env "$env_kv" "$hook" "$tmp" >/dev/null 2>&1 || rc=$?
  fi
  local got="pass"; [[ $rc -ne 0 ]] && got="fail"
  if [[ "$got" == "$expect" ]]; then
    echo "ok   - $desc"
  else
    echo "FAIL - $desc (expected $expect, got $got, rc=$rc)"
    fail=1
  fi
}

run pass "valid Beads ID accepted"            -                        "feat: harden commit-msg hook [SPEC-gjw]"
run fail "missing Beads ID rejected"           -                        "feat: harden commit-msg hook"
run fail "placeholder [BEAD-XXX] rejected"     -                        "feat: harden commit-msg hook [BEAD-XXX]"
run pass "lower-case prefix [myproject-5nql] accepted" -                 "fix(x): y [myproject-5nql]"
run fail "placeholder [bead-XXX] rejected"     -                        "feat: harden commit-msg hook [bead-XXX]"
run fail "empty [] rejected"                   -                        "feat: harden commit-msg hook []"
run pass "planning exemption accepted"         NOGGING_WRITER=planning "docs: revise openspec change"
run pass "sync exemption accepted"             NOGGING_WRITER=sync     "chore(sync): mirror Beads execution evidence"
run pass "install exemption accepted"          NOGGING_WRITER=install  "chore(install): scaffold openspec"
run fail "install writer still needs Conventional Commit" NOGGING_WRITER=install "scaffold openspec"
run fail "a bogus writer is no exemption"      NOGGING_WRITER=bogus    "chore(install): scaffold openspec"
run fail "non-conventional subject rejected"   -                        "harden commit-msg hook [SPEC-gjw]"
run fail "planning writer still needs Conventional Commit" NOGGING_WRITER=planning "revise openspec change"

# run_msg <expect: pass|fail> <description> <full-message>
# For multi-line messages that carry a Nogging-Writer trailer in the body.
run_msg() {
  local expect="$1" desc="$2" msg="$3"
  printf '%s\n' "$msg" >"$tmp"
  local rc=0
  "$hook" "$tmp" >/dev/null 2>&1 || rc=$?
  local got="pass"; [[ $rc -ne 0 ]] && got="fail"
  if [[ "$got" == "$expect" ]]; then
    echo "ok   - $desc"
  else
    echo "FAIL - $desc (expected $expect, got $got, rc=$rc)"
    fail=1
  fi
}

run_msg pass "Nogging-Writer: planning trailer exempts a no-ID subject" \
  $'docs(openspec): revise the change\n\nNogging-Writer: planning'
run_msg fail "trailer still requires a Conventional subject" \
  $'revise the change\n\nNogging-Writer: planning'
run_msg fail "Nogging-Writer: bogus does not exempt" \
  $'docs(openspec): revise the change\n\nNogging-Writer: bogus'
run_msg pass "Nogging-Writer: sync trailer exempts the mirror commit" \
  $'chore(sync): mirror Beads execution evidence\n\nNogging-Writer: sync'
run_msg pass "legacy SpecForge-Writer: planning trailer still exempts pre-rename history" \
  $'docs(openspec): revise the change\n\nSpecForge-Writer: planning'
run_msg pass "legacy SpecForge-Writer: sync trailer still exempts pre-rename history" \
  $'chore(sync): mirror Beads execution evidence\n\nSpecForge-Writer: sync'
run_msg fail "legacy SpecForge-Writer: bogus does not exempt" \
  $'docs(openspec): revise the change\n\nSpecForge-Writer: bogus'
run pass "legacy SPECFORGE_WRITER exemption still accepted" \
  SPECFORGE_WRITER=planning "docs: revise openspec change"

# Historic commit 4f10ca8: exact-subject exemption only.
historic='plan(launch-hook-fixes): fix blocking-edge check, agent-binary preflight, absolute Stop hook'
run pass "historic 4f10ca8 subject exempt"                      - "$historic"
run fail "one-character variant of historic subject rejected"   - "${historic%k}K"
# Historic commit 4de5a99: exact-subject exemption only.
historic2='plan(session-wake): add user pause mode, keep-warm rule and quiet hours'
run pass "historic 4de5a99 subject exempt"                      - "$historic2"
run fail "one-character variant of 4de5a99 subject rejected"    - "${historic2%s}S"
run fail "ordinary non-Conventional subject still rejected"     - "plan(other): do a thing"

# Dependabot exemption: chore(deps*) subject AND Dependabot's Signed-off-by trailer.
dep_trailer=$'\n\nBumps x.\n\nSigned-off-by: dependabot[bot] <support@github.com>'
run_msg pass "dependabot chore(deps) commit exempt" \
  "chore(deps): bump actions/foo from 1 to 2${dep_trailer}"
run_msg pass "dependabot chore(deps-dev) commit exempt" \
  "chore(deps-dev): bump foo from 1 to 2${dep_trailer}"
run_msg fail "chore(deps) without the dependabot trailer still needs a Bead" \
  "chore(deps): bump foo from 1 to 2"
run_msg fail "dependabot trailer on a non-deps subject still needs a Bead" \
  "feat: sneak in a feature${dep_trailer}"
run_msg fail "dependabot trailer on a non-Conventional subject rejected" \
  "bump foo from 1 to 2${dep_trailer}"
run_msg fail "look-alike Signed-off-by does not exempt" \
  $'chore(deps): bump foo\n\nSigned-off-by: dependabot[bot] <evil@example.com>'

if [[ $fail -ne 0 ]]; then
  echo "commit-msg checks failed" >&2
  exit 1
fi
echo "all commit-msg checks passed"
