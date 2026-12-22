#!/usr/bin/env bash
# Medium: exercise the installer steps under sh without network or host tools.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-env.sh"
bootstrap=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/bootstrap
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
bin=$scratch/bin
mkdir "$bin" "$scratch/tmp"
for cmd in sh bash env mktemp rm head grep sha256sum; do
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
if [ "$mode" = changed ]; then printf '%s\n' '# tampered'; fi
printf '%s\n' 'printf "%s" "${VERSION:-}" > "$HOME/version"'
STUB
chmod +x "$bin/curl"

# The digest the stub's complete installer hashes to; the script's real pins
# belong to the real installers, so the steps are pointed at this one.
fixture_sha=$(mode=whole HOME=$scratch "$bin/curl" -fsSL url -o "$scratch/fixture" \
  && PATH=$bin sha256sum "$scratch/fixture")
fixture_sha=${fixture_sha%% *}
rm -f "$scratch/fixture" "$scratch/urls"

run_step() {
  HOME=$scratch NVM_DIR=$scratch/nvm TMPDIR=$scratch/tmp PATH=$bin \
    NOGGING_BOOTSTRAP_NO_MAIN=1 mode=$1 FIXTURE_SHA=$fixture_sha sh -c '. "$1"
      NVM_INSTALLER_SHA256=$FIXTURE_SHA DOLT_INSTALLER_SHA256=$FIXTURE_SHA BD_INSTALLER_SHA256=$FIXTURE_SHA
      "$2"' sh "$bootstrap" "$2" \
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

# A downloaded installer whose SHA-256 differs from the pin is never run.
for tool in dolt nvm bd; do
  step=ensure_$tool
  if [[ $tool == nvm ]]; then step=ensure_node; fi
  status=0
  run_step changed "$step" || status=$?
  [[ ! -e $scratch/ran ]] || fail "$tool executed a changed installer"
  (( status != 0 )) || fail "$tool accepted a changed installer"
  grep -Fq "bootstrap: refusing the $tool installer: SHA-256 mismatch (pinned $fixture_sha, downloaded " "$scratch/err" \
    || fail "$tool mismatch diagnostic missing: $(<"$scratch/err")"
  check_cleanup
done

# The shipped pins are well-formed digests, one per tool.
for var in NVM DOLT BD; do
  pinned=$(NOGGING_BOOTSTRAP_NO_MAIN=1 sh -c '. "$1"; eval "echo \$$2_INSTALLER_SHA256"' sh "$bootstrap" "$var")
  [[ $pinned =~ ^[0-9a-f]{64}$ ]] || fail "$var installer digest is not a SHA-256"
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

: > "$scratch/urls"
rm -f "$scratch/ran"
run_step whole ensure_node || true  # the stub installs no nvm.sh, so the step fails after the installer ran
[[ -f $scratch/ran ]] || fail 'matching nvm installer did not run'
echo 'PASS: bootstrap installer downloads'
