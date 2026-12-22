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
for cmd in bash ln mktemp rm; do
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
# The second failure case installed dolt; start the success case fresh.
rm "$tmp/bin/dolt" "$tmp/urls"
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
