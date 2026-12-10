#!/usr/bin/env bash
set -euo pipefail

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
bootstrap="$root/scripts/bootstrap"
fail() { printf 'FAIL: %s\n' "$1" >&2; exit 1; }

# --- scripts/bootstrap platform gate (TASK-BSI-009) -------------------------
# TASK-BSI-001's gate must run first and refuse an unsupported platform
# before anything else is touched. scripts/bootstrap exposes
# NOGGING_BOOTSTRAP_OS_RELEASE / NOGGING_BOOTSTRAP_UNAME_M overrides
# precisely so this can be driven here, without a real unsupported machine
# or a throwaway VM/container.
gate_scratch=$(mktemp -d)
trap 'rm -rf "$gate_scratch"' EXIT

run_gate() {
  # run_gate <os-release-content> <uname-m> <repo-target> -> exit status;
  # stdout+stderr land in "$gate_scratch/gate.log".
  printf '%s\n' "$1" > "$gate_scratch/os-release"
  NOGGING_BOOTSTRAP_OS_RELEASE="$gate_scratch/os-release" \
    NOGGING_BOOTSTRAP_UNAME_M="$2" \
    bash "$bootstrap" --repo "$3" >"$gate_scratch/gate.log" 2>&1
}

unsupported_target="$gate_scratch/unsupported-repo"
if run_gate 'ID=fedora' riscv64 "$unsupported_target"; then
  fail "scripts/bootstrap accepted an unsupported OS/arch combination"
fi
grep -q 'Nogging bootstrap supports Debian/Ubuntu-family Linux on x86_64 or aarch64' \
  "$gate_scratch/gate.log" \
  || fail "unsupported-platform run did not print the documented supported-platform statement"
grep -q 'Nothing has been installed' "$gate_scratch/gate.log" \
  || fail "unsupported-platform run did not state that nothing was installed"
[ ! -e "$unsupported_target" ] \
  || fail "unsupported-platform run created $unsupported_target — the gate let a later step run"

unsupported_arch_target="$gate_scratch/unsupported-arch-repo"
if run_gate 'ID=debian' riscv64 "$unsupported_arch_target"; then
  fail "scripts/bootstrap accepted a supported OS on an unsupported architecture"
fi
[ ! -e "$unsupported_arch_target" ] \
  || fail "unsupported-arch run created $unsupported_arch_target — the gate let a later step run"

# A supported combination must clear the gate — checked by calling
# check_platform directly (NOGGING_BOOTSTRAP_NO_MAIN=1 sources the script
# without invoking main), never by letting the full script proceed past the
# gate: every later step performs real installs (npm, apt, nvm, network)
# that must not run against this test's own host.
printf 'ID=debian\n' > "$gate_scratch/os-release"
if ! NOGGING_BOOTSTRAP_NO_MAIN=1 \
    NOGGING_BOOTSTRAP_OS_RELEASE="$gate_scratch/os-release" \
    NOGGING_BOOTSTRAP_UNAME_M=x86_64 \
    bash -c '. "$1" && check_platform' _ "$bootstrap" >"$gate_scratch/gate.log" 2>&1
then
  fail "a supported OS/arch combination was wrongly rejected by the platform gate: $(cat "$gate_scratch/gate.log")"
fi

rm -rf "$gate_scratch"
trap - EXIT

printf 'scripts/bootstrap platform gate: ok\n'
