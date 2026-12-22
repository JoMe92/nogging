#!/usr/bin/env bash
# Proves end to end that inherited session context does not reach fixtures:
# - one `nogg.test.sh --boundary-only` run under a combined poisoned context
# - the listening broker sentinel receives zero connections (task-done fixtures)
# - a fixture-supplied execution role still gets the OpenSpec write refusal,
#   and a planning role is allowed
# The helper itself is checked in test-environment.test.sh.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Source generic test environment bootstrap
# shellcheck source=scripts/lib/test-env.sh
source "$root/scripts/lib/test-env.sh"

fail=0
ok()  { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }

work=$(mktemp -d)
cleanup() {
  if [[ -n "${broker_pid:-}" ]]; then
    kill "$broker_pid" 2>/dev/null || true
    wait "$broker_pid" 2>/dev/null || true
  fi
  python3 -c 'import shutil, sys; [shutil.rmtree(p, ignore_errors=True) for p in sys.argv[1:]]' \
    "$work" "${sentinel_dir:-}" "${usage_home:-}"
}
trap cleanup EXIT

# 1. Isolated temporary quota source and npm cache
usage_home=$(mktemp -d)
mkdir -p "$usage_home/codex" "$usage_home/cache" "$usage_home/npm"
export CODEX_HOME="$usage_home/codex"
export XDG_CACHE_HOME="$usage_home/cache"
export NPM_CONFIG_CACHE="$usage_home/npm"
export AGY_NOGG_USAGE_PROBE=0

# 2. Broker Sentinel: listening Unix socket < 108 bytes
sentinel_dir=$(mktemp -d /tmp/nogg.XXXXXX)
sentinel_sock="$sentinel_dir/b.sock"
sentinel_log="$sentinel_dir/broker.log"
sentinel_ready="$sentinel_dir/broker.ready"
: >"$sentinel_log"

if [[ ${#sentinel_sock} -ge 108 ]]; then
  bad "sentinel socket path exceeds 108 bytes (${#sentinel_sock}): $sentinel_sock"
  exit 1
fi

python3 -c '
import os, socket, sys

sock_path = sys.argv[1]
log_path = sys.argv[2]
ready_path = sys.argv[3]

if os.path.exists(sock_path):
    os.remove(sock_path)

s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.bind(sock_path)
s.listen(10)

with open(ready_path, "w") as f:
    f.write("ready\n")

while True:
    try:
        conn, _ = s.accept()
        with open(log_path, "a") as f:
            f.write("hit\n")
        conn.close()
    except Exception:
        break
' "$sentinel_sock" "$sentinel_log" "$sentinel_ready" &
broker_pid=$!

for _ in {1..50}; do
  if [[ -f "$sentinel_ready" ]]; then break; fi
  sleep 0.05
done
if [[ ! -f "$sentinel_ready" ]]; then
  bad "broker sentinel failed to become ready"
  exit 1
fi
ok "broker sentinel listening on short socket (${#sentinel_sock} bytes)"

# 3. The boundary sections under a combined poisoned context
# (role, name, authority, agent, invalid roots, fence markers, arbitrary future NOGG_*, broker sentinel)
export PARENT_TEST_MARKER="keep_parent"
child_out="$work/combined_nogg.out"
if env \
  NOGG_SESSION_ROLE="restricted" \
  NOGG_SESSION_NAME="poisoned-lead-session" \
  NOGG_SESSION_AUTHORITY="restricted" \
  NOGG_SESSION_AGENT="codex" \
  NOGGING_ROOT="/invalid/bad/root/that/does/not/exist" \
  NOGG_SESSION_ROOT="/invalid/session/root" \
  NOGG_OPENSPEC_FENCED="1" \
  NOGG_OPENSPEC_FENCE="strict" \
  NOGG_FUTURE_FEATURE_XYZ="enabled" \
  NOGG_CUSTOM_VAR_999="custom_value" \
  NOGG_TASK_DONE_SOCKET="$sentinel_sock" \
  bash "$root/scripts/nogg.test.sh" --boundary-only >"$child_out" 2>&1; then
  ok "boundary sections pass under a combined poisoned context"
else
  bad "boundary sections failed under a combined poisoned context"
  cat "$child_out"
fi
[[ "${PARENT_TEST_MARKER:-}" == "keep_parent" ]] || bad "parent marker lost after the poisoned run"

# 4. Verify broker sentinel received zero connections
if [[ -s "$sentinel_log" ]]; then
  bad "broker sentinel received connections during test execution"
  cat "$sentinel_log"
else
  ok "zero broker contacts made to listening sentinel (task-done fixtures isolated)"
fi

# 5. Deliberate execution denial fixture
fixture_root="$work/denial_fixture"
mkdir -p "$fixture_root/openspec/changes/demo" "$fixture_root/.nogging/locks"
git -C "$fixture_root" init -q
printf '{"planning_lock_ttl_seconds":7200}\n' >"$fixture_root/.nogging/config.json"
# A terminal owner's lock (t3-foundation Decision 1): a lock without an owner admits nobody.
python3 -c 'import json, socket, sys, datetime as d; print(json.dumps({"pid": 1, "host": socket.gethostname(),
    "created_at": d.datetime.now(d.timezone.utc).isoformat(), "owner_kind": "terminal", "owner_id": "fixture",
    "checkout": sys.argv[1]}))' "$(cd "$fixture_root" && pwd -P)" >"$fixture_root/.nogging/locks/planning.lock"

denial_rc=0
denial_out=$(
  env -i PATH="$PATH" HOME="$HOME" XDG_CACHE_HOME="$XDG_CACHE_HOME" ${NOGGING_BYTECODE_DIR:+NOGGING_BYTECODE_DIR="$NOGGING_BYTECODE_DIR"} \
    NOGG_INITIAL_POISON="poisoned" \
    bash -c '
      source "$1"
      export NOGG_SESSION_ROLE="execution"
      guard="$2"
      target_root="$3"
      printf "{\"tool_input\":{\"file_path\":\"openspec/changes/demo/spec.md\"}}" \
        | CLAUDE_PROJECT_DIR="$target_root" "$guard"
    ' -- "$root/scripts/lib/test-env.sh" "$root/scripts/hooks/pre-tool-use-openspec-guard" "$fixture_root" 2>&1
) || denial_rc=$?

[[ "$denial_rc" -eq 2 ]] \
  && ok "fixture deliberately supplying execution role triggers guard write refusal (exit 2)" \
  || bad "guard did not refuse write for fixture-supplied execution role (rc=$denial_rc): $denial_out"

plan_rc=0
plan_out=$(
  env -i PATH="$PATH" HOME="$HOME" XDG_CACHE_HOME="$XDG_CACHE_HOME" ${NOGGING_BYTECODE_DIR:+NOGGING_BYTECODE_DIR="$NOGGING_BYTECODE_DIR"} \
    bash -c '
      source "$1"
      export NOGG_SESSION_ROLE="planning"
      guard="$2"
      target_root="$3"
      printf "{\"tool_input\":{\"file_path\":\"openspec/changes/demo/spec.md\"}}" \
        | CLAUDE_PROJECT_DIR="$target_root" "$guard"
    ' -- "$root/scripts/lib/test-env.sh" "$root/scripts/hooks/pre-tool-use-openspec-guard" "$fixture_root" 2>&1
) || plan_rc=$?

[[ "$plan_rc" -eq 0 ]] \
  && ok "fixture supplying planning role allows write (exit 0)" \
  || bad "guard blocked write for planning role (rc=$plan_rc): $plan_out"

if [[ $fail -ne 0 ]]; then
  echo "direct-planning-isolation checks failed" >&2
  exit 1
fi
echo "all direct-planning-isolation checks passed"
