#!/usr/bin/env bash
# Focused checks for scripts/hooks/session-start-cloud-bootstrap (TASK-CSB-002).
#
# Offline only: isolate remote installs from both the network and host tools.
set -euo pipefail

script="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/hooks/session-start-cloud-bootstrap"

fail=0

check_noop() {
  local desc="$1"
  shift
  local out rc=0
  out=$(env "$@" "$script" 2>&1) || rc=$?
  if [[ $rc -eq 0 && -z "$out" ]]; then
    echo "ok   - $desc"
  else
    echo "FAIL - $desc (rc=$rc, output: $out)"
    fail=1
  fi
}

check_noop "unset CLAUDE_CODE_REMOTE is a no-op" -u CLAUDE_CODE_REMOTE
check_noop "CLAUDE_CODE_REMOTE=false is a no-op" CLAUDE_CODE_REMOTE=false
check_noop "CLAUDE_CODE_REMOTE=1 (not the literal 'true') is a no-op" CLAUDE_CODE_REMOTE=1

if bash -n "$script"; then
  echo "ok   - script is syntactically valid"
else
  echo "FAIL - script is syntactically valid"
  fail=1
fi

if [[ -x "$script" ]]; then
  echo "ok   - script is executable"
else
  echo "FAIL - script is executable"
  fail=1
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export tmp
mkdir "$tmp/bin"
export TMPDIR="$tmp/downloads"
mkdir "$TMPDIR"
for cmd in bash ln mktemp rm sha256sum; do
  ln -s "$(command -v "$cmd")" "$tmp/bin/$cmd"
done
cat >"$tmp/bin/curl" <<'STUB'
#!/usr/bin/env bash
url=${!#}
echo "$url" >> "$tmp/urls"
case "$url" in
  */gastownhall/beads/*) tool=bd ;;
  */dolthub/dolt/*) tool=dolt ;;
  *) exit 1 ;;
esac
# Keep stdout as the fallback to expose streaming a partial script.
if [[ $2 == -o ]]; then exec >"$3"; fi
if [[ ${CUT:-} == "$tool" ]]; then
  echo ': > "$tmp/ran-partial"'
  exit 18
fi
echo "ln -s '$tmp/$tool' '$tmp/bin/$tool'"
if [[ ${CHANGED:-} == "$tool" ]]; then
  echo ': > "$tmp/ran-changed"'
fi
STUB
cat >"$tmp/bin/git" <<'STUB'
#!/usr/bin/env bash
echo "$*" > "$tmp/git-call"
STUB
cat >"$tmp/bd" <<'STUB'
#!/usr/bin/env bash
case "$1" in
  version)
    if [[ ${BD_VERSION_FAIL:-} == true ]]; then
      echo 'probe failed' >&2
      exit 1
    fi
    echo "bd version ${BD_FOUND:-1.2.2} (build)" ;;
  bootstrap) echo bootstrapped ;;
  *) exit 1 ;;
esac
STUB
cat >"$tmp/dolt" <<'STUB'
#!/usr/bin/env bash
[[ $1 == version ]] || exit 1
echo "dolt version ${DOLT_FOUND:-2.3.1}"
STUB
chmod +x "$tmp/bin/"{curl,git} "$tmp/"{bd,dolt}

# The hook pins the digests of the real installers. The checks below run a
# copy whose pins are the digest of the stub's complete installer, except where
# a check runs the shipped script itself to see the pinned digests refuse it.
shipped=$script
for tool in dolt; do
  pin=$(sed -n "s/^${tool}_installer_sha256=\"\([0-9a-f]\{64\}\)\"\$/\1/p" "$shipped")
  [[ -n $pin ]] || { echo "FAIL - no pinned $tool installer digest"; exit 1; }
  eval "shipped_${tool}_pin=$pin"
done
fixture_sha() {
  local sum
  sum=$(echo "ln -s '$tmp/$1' '$tmp/bin/$1'" | PATH="$tmp/bin" sha256sum)
  echo "${sum%% *}"
}
script="$tmp/hook-under-test"
sed -e "s/^dolt_installer_sha256=.*/dolt_installer_sha256=\"$(fixture_sha dolt)\"/" \
    -e "s/^bd_installer_sha256=.*/bd_installer_sha256=\"$(fixture_sha bd)\"/" \
    "$shipped" >"$script"
chmod +x "$script"

run_hook() {
  PATH="$tmp/bin" CLAUDE_CODE_REMOTE=true CLAUDE_PROJECT_DIR="$tmp" \
    "$script" >"$tmp/out" 2>"$tmp/err"
}
for tool in dolt bd; do
  if CUT="$tool" run_hook; then
    echo "FAIL - accepted a truncated $tool installer"
    exit 1
  fi
  if [[ -e $tmp/ran-partial ]]; then
    echo "FAIL - executed a truncated $tool installer"
    exit 1
  fi
  grep -Fxq "nogging: could not download the $tool installer" "$tmp/err"
  [[ ! -e $tmp/git-call && ! -s $tmp/out && -z $(ls -A "$TMPDIR") ]]
  echo "ok   - cut $tool download stops bootstrap and cleans up"
done
# A changed installer is refused: neither run nor left behind, and both
# digests are named.
for tool in dolt bd; do
  rm -f "$tmp/bin/dolt" "$tmp/bin/bd" "$tmp/urls"
  if CHANGED="$tool" run_hook; then
    echo "FAIL - accepted a changed $tool installer"
    exit 1
  fi
  [[ ! -e $tmp/ran-changed && ! -e $tmp/git-call && -z $(ls -A "$TMPDIR") ]] \
    || { echo "FAIL - a changed $tool installer ran or left files"; exit 1; }
  pinned=$(fixture_sha "$tool")
  grep -Eq "^nogging: refusing the $tool installer: SHA-256 mismatch \(pinned $pinned, downloaded [0-9a-f]{64}\); not run\$" "$tmp/err" \
    || { echo "FAIL - $tool mismatch diagnostic: $(<"$tmp/err")"; exit 1; }
  echo "ok   - changed $tool installer is refused"
done
# The shipped script pins the real installers' digests, so a stub is refused.
rm -f "$tmp/bin/dolt" "$tmp/bin/bd"
if PATH="$tmp/bin" CLAUDE_CODE_REMOTE=true CLAUDE_PROJECT_DIR="$tmp" "$shipped" >"$tmp/out" 2>"$tmp/err"; then
  echo "FAIL - shipped pins accepted a stub installer"
  exit 1
fi
grep -Fq "refusing the dolt installer: SHA-256 mismatch (pinned $shipped_dolt_pin," "$tmp/err" \
  || { echo "FAIL - shipped pin not reported: $(<"$tmp/err")"; exit 1; }
echo 'ok   - the shipped digests refuse an installer that is not the pinned one'
rm -f "$tmp/bin/dolt" "$tmp/bin/bd" "$tmp/urls" "$tmp/git-call"
# Earlier cases installed the tools; start the success case fresh.
remote() {
  run_hook
  grep -Fxq bootstrapped "$tmp/out"
}
remote
[[ -z $(ls -A "$TMPDIR") ]]
grep -Fxq 'https://raw.githubusercontent.com/gastownhall/beads/v1.2.2/scripts/install.sh' "$tmp/urls"
[[ $(wc -l < "$tmp/urls") -eq 2 ]]
grep -Fxq -- "-C $tmp config core.hooksPath $tmp/.beads/hooks" "$tmp/git-call"
echo 'ok   - remote bootstrap uses the tagged bd installer'

if grep -q 'warning:' "$tmp/err"; then
  echo 'FAIL - matching versions should not warn' >&2
  exit 1
fi
BD_FOUND=1.3.0 remote
[[ $(<"$tmp/err") == 'nogging: warning: bd 1.3.0 installed, the compatibility baseline is 1.2.2' ]]
DOLT_FOUND=2.3.10 remote
[[ $(<"$tmp/err") == 'nogging: warning: dolt 2.3.10 installed, the compatibility baseline is 2.3.1' ]]
[[ $(wc -l < "$tmp/urls") -eq 2 ]]
echo 'ok   - version drift warns once per mismatched tool and bootstrap continues'

BD_VERSION_FAIL=true remote
[[ $(<"$tmp/err") == 'nogging: warning: bd unknown installed, the compatibility baseline is 1.2.2' ]]
echo 'ok   - a failed version probe warns and bootstrap continues'

if [[ $fail -ne 0 ]]; then
  echo "session-start-cloud-bootstrap checks failed" >&2
  exit 1
fi
echo "all session-start-cloud-bootstrap checks passed"
