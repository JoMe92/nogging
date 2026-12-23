#!/usr/bin/env bash
# A trusted Pi planning launch starts no search broker (t3-remove-console TASK-T3R-007,
# Decision 4): medium, with a stub `pi`. The launcher passes the web-fetch extension, exports no
# search socket or key-file setting, leaves no broker runtime directory behind, and never reads,
# copies or changes the user's own search key file, which may still exist.
# Offline: no real pi, bd, Console, model or network.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }

mkdir -p "$work/bin" "$work/tmp" "$work/home/.config/nogging" "$work/co/.pi/nogging/extensions/web-fetch" "$work/co/.pi/extensions"
cat >"$work/bin/pi" <<'STUB'
#!/usr/bin/env python3
import json, os, sys
json.dump({"argv": sys.argv[1:], "env": sorted(os.environ)},
          open(os.environ["PI_RECORD"], "w"))
STUB
chmod +x "$work/bin/pi"
touch "$work/co/.pi/nogging/extensions/web-fetch/index.ts" "$work/co/.pi/extensions/nogging-guard.ts"
key="$work/home/.config/nogging/pi-search.key"
printf 'user-owned-search-key-value\n' >"$key"
chmod 600 "$key"
before=$(stat -c '%a %s %Y' "$key")

record="$work/record.json"
rm -f "$record"
if HOME="$work/home" XDG_CONFIG_HOME="$work/home/.config" TMPDIR="$work/tmp" PI_RECORD="$record" \
    NOGG_SESSION_ROLE=planning NOGG_SESSION_NAME=sf-plan-x PATH="$work/bin:$PATH" \
    "$root/scripts/session-launch" --agent pi --cwd "$work/co" --bead SPEC-a --authority trusted \
    --pi-snapshot "$work/co/.pi/extensions" --pi-extension web-fetch >"$work/out" 2>"$work/err"; then
  ok "a trusted Pi planning launch with the web-fetch extension starts"
else
  bad "the launch failed: $(cat "$work/err")"
fi

check() { python3 - "$record" "$1" <<'PY'
import json, sys
r = json.load(open(sys.argv[1]))
argv, env = r["argv"], r["env"]
sys.exit(0 if eval(sys.argv[2]) else 1)
PY
}
if check "'$work/co/.pi/nogging/extensions/web-fetch/index.ts' in argv and argv.count('--extension') >= 2"; then
  ok "the web-fetch extension is passed to Pi"
else
  bad "web-fetch not passed: $(cat "$record" 2>/dev/null)"
fi
if check "not [n for n in env if n in ('NOGG_PI_RESEARCH_SOCKET', 'NOGG_PI_SEARCH_KEY_FILE', 'NOGG_PLANNER_BRAVE_API_KEY')]"; then
  ok "Pi gets no search socket and no key-file setting"
else
  bad "a search variable reached Pi: $(cat "$record")"
fi
if [[ -z $(find "$work/tmp" -mindepth 1 -maxdepth 1 -name 'nogg-pi-search.*') ]]; then
  ok "no broker runtime directory is created"
else
  bad "a nogg-pi-search runtime directory was left in TMPDIR"
fi
if ! grep -qi -E 'search|broker' "$work/err"; then
  ok "the launcher says nothing about a search broker or key"
else
  bad "the launcher mentions search: $(cat "$work/err")"
fi
if [[ $(stat -c '%a %s %Y' "$key") == "$before" && $(cat "$key") == user-owned-search-key-value ]]; then
  ok "the user's search key file is untouched"
else
  bad "the user's search key file changed"
fi
if ! grep -q 'pi_planner_research' "$root/scripts/session-launch"; then
  ok "scripts/session-launch no longer names the broker"
else
  bad "scripts/session-launch still names the broker"
fi

[[ $fail -eq 0 ]] && echo "all pi-planner-launch checks passed"
exit "$fail"
