#!/usr/bin/env bash
# TASK-PLR-001: host grants and the fake Pi extension host stay local and use no provider key.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
export HOME="$work/home"
mkdir -m 700 -p "$HOME" "$work/repository"
export NOGGING_ROOT="$work/repository"
PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/pi_planner_research_test.py"
node --experimental-strip-types --test "$here/../.pi/nogging/extensions/web-fetch/index.test.ts"

# A supervised trusted planner starts the host broker beside Pi and strips the
# provider credential from Pi's environment. The fake Pi sees only a socket.
mkdir -p "$work/snapshot" "$work/bin"
touch "$work/snapshot/nogging-guard.ts"
mkdir -p "$work/repository/.pi/nogging/extensions"
cp -R "$here/../.pi/nogging/extensions/web-fetch" "$work/repository/.pi/nogging/extensions/"
cat >"$work/bin/pi" <<'PI'
#!/usr/bin/env bash
set -euo pipefail
[[ -z "${NOGG_PLANNER_BRAVE_API_KEY:-}" && -S "${NOGG_PI_RESEARCH_SOCKET:-}" ]]
echo "fake Pi received socket; provider key absent"
PI
chmod +x "$work/bin/pi"
launch_out="$work/launch.out"
if PATH="$work/bin:$PATH" NOGG_SESSION_NAME=sf-plan-fixture NOGG_SESSION_ROLE=planning \
    NOGG_PLANNER_BRAVE_API_KEY=synthetic-provider-secret \
    "$here/session-launch" --agent pi --cwd "$work/repository" --authority trusted \
      --pi-snapshot "$work/snapshot" --pi-extension web-fetch --session-id 123e4567-e89b-12d3-a456-426614174000 \
      >"$launch_out" 2>&1; then
  grep -qF "fake Pi received socket; provider key absent" "$launch_out"
else
  cat "$launch_out"
  exit 1
fi
if rg -q 'provider key absent' "$launch_out" && ! rg -q 'synthetic-provider-secret' "$launch_out"; then
  :
else
  echo "FAIL - launch output contained unexpected search bridge data" >&2
  exit 1
fi
