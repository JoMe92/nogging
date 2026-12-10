#!/usr/bin/env bash
# Test suite for the stateful fake herdr CLI and socket server (TASK-HDR-014).
#
# Verifies Decision 14, cut to its keep list (test-slimming TASK-TSL-010):
#   - Real CLI parity: synthetic forms fail with usage, exit 2
#   - The real local 0600 Unix socket server
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
spike_dir="$repo_root/scripts/fixtures/herdr/spike"
herdr_bin="$repo_root/scripts/fixtures/herdr/bin/herdr"
control_bin="$repo_root/scripts/fixtures/herdr/bin/herdr-stub-control"

work=$(mktemp -d)
out=$(mktemp)
err=$(mktemp)
trap 'rm -f "$out" "$err"; rm -rf "$work"' EXIT

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; cat "$out" 2>/dev/null || true; cat "$err" 2>/dev/null || true; fail=1; }

export PATH="$repo_root/scripts/fixtures/herdr/bin:$PATH"
export HERDR_STUB_DIR="$work/herdr-stub"
mkdir -p "$HERDR_STUB_DIR"

# Python shape verifier helper
verify_shape() {
  local fixture_file="$1"
  local actual_file="$2"
  local label="$3"

  python3 - "$fixture_file" "$actual_file" "$label" <<'PY'
import json
import sys

fixture_path, actual_path, label = sys.argv[1], sys.argv[2], sys.argv[3]

with open(fixture_path, "r", encoding="utf-8") as f:
    expected = json.load(f)

with open(actual_path, "r", encoding="utf-8") as f:
    actual = json.load(f)

def check(exp, act, path=""):
    if isinstance(exp, dict):
        if not isinstance(act, dict):
            raise AssertionError(f"{label} {path}: expected dict, got {type(act)}")
        for k, v in exp.items():
            if k not in act:
                raise AssertionError(f"{label} {path}: missing key '{k}' in {list(act.keys())}")
            check(v, act[k], f"{path}.{k}")
    elif isinstance(exp, list):
        if not isinstance(act, list):
            raise AssertionError(f"{label} {path}: expected list, got {type(act)}")
        for i, item in enumerate(act):
            if i < len(exp):
                check(exp[i], item, f"{path}[{i}]")
            elif exp:
                check(exp[-1], item, f"{path}[{i}]")
    elif exp is None:
        pass
    else:
        if isinstance(exp, bool):
            if not isinstance(act, bool):
                raise AssertionError(f"{label} {path}: expected bool, got {type(act)}")
        elif isinstance(exp, (int, float)):
            if not isinstance(act, (int, float)):
                raise AssertionError(f"{label} {path}: expected number, got {type(act)}")
        elif isinstance(exp, str):
            if not isinstance(act, str):
                raise AssertionError(f"{label} {path}: expected str, got {type(act)}")

check(expected, actual)
PY
}

# Helper to send a socket request line and write response to stdout
send_socket_request() {
  local socket_path="$1"
  local req_json="$2"

  python3 - "$socket_path" "$req_json" <<'PY'
import json
import socket
import sys

sock_path, payload = sys.argv[1], sys.argv[2]
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.settimeout(5.0)
s.connect(sock_path)
s.sendall((payload.strip() + "\n").encode("utf-8"))
f = s.makefile("r", encoding="utf-8")
resp = f.readline()
s.close()
if resp:
    sys.stdout.write(resp)
PY
}

# --- 3. CLI parity: synthetic forms fail with usage, exit 2 ---
assert_synthetic_exit2() {
  local desc="$1"
  shift
  set +e
  "$herdr_bin" "$@" >"$out" 2>"$err"
  local code=$?
  set -e
  if [[ $code -eq 2 ]] && grep -qi "usage:" "$err"; then
    ok "parity: synthetic form '$desc' exits 2 with usage on stderr"
  else
    bad "parity: synthetic form '$desc' failed to exit 2 with usage (exit=$code)"
  fi
}

assert_synthetic_exit2 "layout apply" layout apply "$spike_dir/json/layout-apply.json"
assert_synthetic_exit2 "pane create" pane create --label "bad" --cwd "/tmp"
assert_synthetic_exit2 "pane split --command" pane split --command sleep 300
assert_synthetic_exit2 "ping" ping
assert_synthetic_exit2 "api ping" api ping
assert_synthetic_exit2 "server start" server start
assert_synthetic_exit2 "server run" server run
assert_synthetic_exit2 "server restart" server restart
assert_synthetic_exit2 "--seed-spike flag" --seed-spike
assert_synthetic_exit2 "--simulate-restart flag" --simulate-restart

# --- 6. Real local Unix domain socket server and layout.apply ---
# Re-seed so w2 workspace exists
"$control_bin" seed-spike

# Start foreground server detached in background
"$herdr_bin" --session nogging server &
server_pid=$!

# Wait for server to be ready
socket_path=""
for _ in {1..30}; do
  "$herdr_bin" session list --json >"$out" 2>/dev/null || true
  socket_path=$(python3 -c "import json; [print(s['socket_path']) for s in json.load(open('$out'))['sessions'] if s['name'] == 'nogging']" 2>/dev/null || true)
  if [[ -n "$socket_path" && -S "$socket_path" ]]; then
    break
  fi
  sleep 0.1
done

if [[ -n "$socket_path" && -S "$socket_path" ]]; then
  ok "server: started and bound Unix socket at $socket_path"
else
  bad "server: failed to bind Unix socket"
fi

# Verify socket permissions are 0600
sock_mode=$(stat -c "%a" "$socket_path")
if [[ "$sock_mode" == "600" ]]; then
  ok "server: socket has mode 0600"
else
  bad "server: socket mode is $sock_mode, expected 600"
fi

# Cleanup server
"$herdr_bin" server stop >"$out" 2>"$err"
wait "$server_pid" 2>/dev/null || true

echo
if [[ $fail -ne 0 ]]; then
  echo "FAIL - scripts/herdr-stub.test.sh"
  exit 1
fi
echo "PASS - scripts/herdr-stub.test.sh"
exit 0
