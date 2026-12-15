#!/usr/bin/env bash
# TASK-SWK-009: the user pause (feature frozen).
# Runs the in-process unit file only (source-only; an installed consumer skips).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -f "$here/lib/session_pause_test.py" ]]; then
  python3 "$here/lib/session_pause_test.py"
else
  echo "ok   - session_pause_test.py skipped (installed consumer copy)"
fi

# Decision 3 (architecture-improvements-2) through the real CLI: in a temporary main
# checkout whose recorded host PID namespace is not this process's, `nogg pause` and
# `nogg loop add` refuse before writing, with and without a session name; `loop list` answers.
[[ -f "$here/nogg" && -f "$here/lib/test-fixture-config.sh" ]] || exit 0
source "$here/lib/test-fixture-config.sh"
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
root="$work/repo"
mkdir -p "$root/.nogging/locks" "$root/scripts"
cp "$here/nogg" "$root/scripts/"; cp -r "$here/lib" "$root/scripts/lib"
copy_host_config "$here/../.nogging/config.json" "$root/.nogging/config.json"
git init -q -b develop "$root"
git -C "$root" -c user.name=Test -c user.email=test@example.org commit -q --allow-empty -m init
marker="$root/.nogging/locks/orchestrator.lock"  # the fake host-namespace record
# a live holder (this shell) whose recorded namespace is not ours
python3 -c 'import json,os,sys; p=os.getppid(); s=open(f"/proc/{p}/stat").read().rsplit(")",1)[1].split()[19]; print(json.dumps({"pid": p, "pid_start": s, "pid_ns": "pid:[1]"}))' >"$marker"
unset NOGG_SESSION_NAME NOGG_SESSION_ROLE NOGG_SESSION_AGENT NOGG_SESSION_ROOT NOGG_OPENSPEC_FENCED
export NOGGING_ROOT="$root"
fail=0
snap() { find "$root/.nogging" -type f -newer "$marker" | sort; }
before=$(snap)
for env_name in "" "NOGG_SESSION_NAME=sf-ghost"; do
  for cmd in "pause --days 1" "loop add night --every 30m --prompt hi"; do
    # shellcheck disable=SC2086
    if env $env_name "$root/scripts/nogg" $cmd >"$work/out" 2>&1; then echo "FAIL - $cmd (${env_name:-no name}) should be refused"; fail=1
    elif grep -qE "not the host's|not a known supervised session" "$work/out"; then echo "ok   - $cmd refused (${env_name:-no session name})"
    else echo "FAIL - $cmd refusal text"; cat "$work/out"; fail=1; fi
  done
done
[[ "$(snap)" == "$before" ]] && echo "ok   - refusals wrote nothing" || { echo "FAIL - a refusal wrote state"; fail=1; }
"$root/scripts/nogg" loop list >"$work/out" 2>&1 && echo "ok   - loop list still answers" || { echo "FAIL - loop list"; cat "$work/out"; fail=1; }
exit "$fail"
