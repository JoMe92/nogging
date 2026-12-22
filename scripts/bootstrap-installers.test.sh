#!/usr/bin/env bash
# Medium: exercise the installer steps under sh without network or host tools.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-env.sh"
bootstrap=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/bootstrap
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
bin=$scratch/bin
mkdir "$bin" "$scratch/tmp"
for cmd in sh bash env mktemp rm head grep; do
  ln -s "$(command -v "$cmd")" "$bin/$cmd"
done

cat > "$bin/curl" <<'STUB'
#!/bin/sh
set -eu
[ "$1" = -fsSL ] || exit 2
printf '%s\n' "$2" >> "$HOME/urls"
# Also support stdout so the regression exposes the old pipeline.
if [ "${3:-}" = -o ]; then
  exec > "$4"
fi
printf '%s\n' ': > "$HOME/ran"'
if [ "$mode" = cut ]; then exit 18; fi
printf '%s\n' 'printf "%s" "${VERSION:-}" > "$HOME/version"'
STUB
chmod +x "$bin/curl"

run_step() {
  HOME=$scratch NVM_DIR=$scratch/nvm TMPDIR=$scratch/tmp PATH=$bin \
    NOGGING_BOOTSTRAP_NO_MAIN=1 mode=$1 sh -c '. "$1"; "$2"' sh "$bootstrap" "$2" \
    > "$scratch/out" 2> "$scratch/err"
}
fail() { echo "FAIL: $*" >&2; exit 1; }
check_cleanup() {
  [[ -z $(ls -A "$scratch/tmp") ]] || fail 'installer directory leaked'
}

for tool in dolt nvm bd; do
  step=ensure_$tool
  if [[ $tool == nvm ]]; then step=ensure_node; fi
  status=0
  run_step cut "$step" || status=$?
  [[ ! -e $scratch/ran ]] || fail "$tool executed a partial download"
  (( status != 0 )) || fail "$tool reported success"
  grep -Fxq "bootstrap: could not download the $tool installer" "$scratch/err" || fail "$tool diagnostic missing"
  check_cleanup
done

run_step whole ensure_dolt
[[ -f $scratch/ran ]] || fail 'complete Dolt installer did not run'
grep -Eq '^bootstrap: dolt +installed ' "$scratch/out" || fail 'Dolt step not reported'
check_cleanup

: > "$scratch/urls"
run_step whole ensure_bd
pin=$(NOGGING_BOOTSTRAP_NO_MAIN=1 sh -c '. "$1"; echo "$BD_VERSION"' sh "$bootstrap")
[[ $(<"$scratch/version") == "$pin" ]] || fail 'bd installer did not receive VERSION'
expected="https://raw.githubusercontent.com/gastownhall/beads/v${pin}/scripts/install.sh"
[[ $(<"$scratch/urls") == "$expected" ]] || fail "unexpected bd installer URL: $(<"$scratch/urls")"
check_cleanup
echo 'PASS: bootstrap installer downloads'
