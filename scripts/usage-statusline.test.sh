#!/usr/bin/env bash
# Regression checks for the Claude statusline cache (TASK-GSU-005), cut to the
# keep list by test-slimming TASK-TSL-008: the cache directory and file modes
# with no secret in the cache, and one install then uninstall round trip.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
nogg="$here/nogg"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
out=$(mktemp)
trap 'rm -f "$out"; rm -rf "$work"' EXIT

mkdir -p "$work/bin"
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
if [[ "${1:-}" == "show" ]]; then
  printf '[{"id":"%s","title":"stub","labels":[]}]\n' "${2:-}"
  exit 0
fi
if [[ "${1:-}" == "dep" && "${2:-}" == "list" ]]; then echo '[]'; exit 0; fi
echo "stub bd: refusing $*" >&2; exit 1
STUB
cat >"$work/bin/tmux" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
cat >"$work/bin/dolt" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
chmod +x "$work/bin/bd" "$work/bin/tmux" "$work/bin/dolt"
export PATH="$work/bin:$PATH"

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; cat "$out"; fail=1; }

# Python unit checks for statusline wrapper generation, composition, freshness notes, and retry guidance
python3 - "$here" <<'PY' && ok "Python unit tests: wrapper generation, composition, freshness notes, and retry guidance" || { echo "FAIL - python unit checks"; fail=1; }
import datetime as dt
import json
import os
from pathlib import Path
import sys
import tempfile

sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import nogg_usage as u

# 1. Orchestrator retry guidance
# Denied gate with both windows limiting
gate_denied = {
    'decision': 'denied',
    'retry_after': '2026-10-17T12:00:00Z',
    'windows': [
        {'bucket': 'short', 'fits': False, 'resets_at': '2026-10-11T17:00:00Z'},
        {'bucket': 'weekly', 'fits': False, 'resets_at': '2026-10-17T12:00:00Z'}
    ]
}
guidance = u.orchestrator_retry_guidance(gate_denied)
assert guidance['model_switching_allowed'] is False, guidance
assert guidance['retry_after'] == '2026-10-17T12:00:00Z'
assert 'short' in guidance['limiting_windows'] and 'weekly' in guidance['limiting_windows']
assert 'without model switching' in u.describe_denial(gate_denied)

# Admitted gate has no guidance
assert u.orchestrator_retry_guidance({'decision': 'admitted'}) is None

# 2. Freshness notes
with tempfile.TemporaryDirectory() as td:
    tpath = Path(td)
    cache_path = tpath / 'claude.json'
    codex_dir = tpath / 'codex/sessions'
    codex_dir.mkdir(parents=True)
    os.environ['XDG_CACHE_HOME'] = str(tpath / 'cache')
    os.environ['CODEX_HOME'] = str(tpath / 'codex')

    # Missing sources
    notes = u.quota_freshness_notes({'stale_seconds': 600})
    assert any('install-statusline' in n for n in notes), notes
    assert any('missing usage source' in n for n in notes), notes

    # Fresh Claude cache
    now = dt.datetime.now(dt.timezone.utc)
    target_cache = tpath / 'cache/nogging/usage/claude.json'
    target_cache.parent.mkdir(parents=True)
    reset = int(now.timestamp()) + 3600
    target_cache.write_text(json.dumps({
        'schema_version': 1,
        'observed_at': now.isoformat().replace('+00:00', 'Z'),
        'rate_limits': {
            'five_hour': {'used_percentage': 20, 'resets_at': reset},
            'seven_day': {'used_percentage': 40, 'resets_at': reset + 86400}
        }
    }))
    notes = u.quota_freshness_notes({'stale_seconds': 600}, now=now)
    assert any('claude' in n and 'fresh' in n for n in notes), notes

    # Stale Claude cache
    stale_time = now + dt.timedelta(seconds=601)
    notes = u.quota_freshness_notes({'stale_seconds': 600}, now=stale_time)
    assert any('claude' in n and 'stale' in n for n in notes), notes
PY

# Setup test repository and environment
setup_test_env() {
  local num="$1"
  local base="$work/env$num"
  mkdir -p "$base/repo/.nogging/state" "$base/repo/scripts/hooks" "$base/repo/openspec" "$base/repo/.agents"
  cp "$repo_root/scripts/nogg" "$repo_root/scripts/nogg_usage.py" "$base/repo/scripts/"
  cp -r "$repo_root/scripts/lib" "$base/repo/scripts/"
  cp -r "$repo_root/.nogging/launch-profiles" "$repo_root/.nogging/launch-prompts" "$base/repo/.nogging/"
  cp "$repo_root/templates/model-selection.json" "$base/repo/.nogging/model-selection.json"
  git init -q -b develop "$base/repo"
  git -C "$base/repo" -c user.name=Test -c user.email=test@example.org commit -q --allow-empty -m init
  cat >"$base/repo/.nogging/config.json" <<'JSON'
{
  "beads_command": "bd",
  "planning_lock_ttl_seconds": 60,
  "usage_gate": {
    "enabled": true,
    "cap_percent": 92,
    "estimate_percent": 5,
    "stale_seconds": 600,
    "on_unknown": "warn"
  }
}
JSON
  echo "$base"
}

# --- Test 1: Fresh install with no prior settings.json ---
env1=$(setup_test_env 1)
export HOME="$env1/home"
export XDG_CACHE_HOME="$env1/cache"
export XDG_DATA_HOME="$env1/data"
export CLAUDE_CONFIG_DIR="$env1/claude_config"
mkdir -p "$HOME" "$XDG_CACHE_HOME" "$XDG_DATA_HOME" "$CLAUDE_CONFIG_DIR"

"$env1/repo/scripts/nogg" usage install-statusline >"$out" 2>&1 || { bad "install-statusline failed on clean setup"; }
grep -qF "installed statusline capture at" "$out" && ok "fresh install creates statusline wrapper" || bad "fresh install output"

# Check settings.json created and correct
wrapper_path="$XDG_DATA_HOME/nogging/claude-statusline"
[[ -x "$wrapper_path" ]] && ok "wrapper script is executable" || bad "wrapper script not executable"

python3 - "$CLAUDE_CONFIG_DIR/settings.json" "$wrapper_path" <<'PY' && ok "settings.json points to wrapper" || bad "settings.json statusLine"
import json, sys
data = json.load(open(sys.argv[1]))
assert data['statusLine']['type'] == 'command'
assert data['statusLine']['command'] == sys.argv[2]
PY

# Execute wrapper with mock Claude statusline payload on stdin
now_epoch=$(date +%s)
reset_5h=$((now_epoch + 3600))
reset_7d=$((now_epoch + 86400))
mock_payload=$(cat <<JSON
{
  "model": "claude-3-5-sonnet-20241022",
  "rate_limits": {
    "five_hour": {
      "used_percentage": 25.5,
      "resets_at": $reset_5h
    },
    "seven_day": {
      "used_percentage": 50.0,
      "resets_at": $reset_7d
    }
  },
  "secret_transcript": "SHOULD_NOT_LEAK"
}
JSON
)

echo "$mock_payload" | "$wrapper_path"

cache_file="$XDG_CACHE_HOME/nogging/usage/claude.json"
[[ -f "$cache_file" ]] && ok "cache file created by wrapper" || bad "cache file not created"

# Verify permissions: cache dir 0700, cache file 0600
dir_mode=$(stat -c "%a" "$(dirname "$cache_file")")
file_mode=$(stat -c "%a" "$cache_file")
[[ "$dir_mode" == "700" ]] && ok "cache directory permissions are 0700" || bad "cache dir mode $dir_mode != 700"
[[ "$file_mode" == "600" ]] && ok "cache file permissions are 0600" || bad "cache file mode $file_mode != 600"

# Verify cache schema and content
python3 - "$cache_file" <<'PY' && ok "cache content has schema v1 and no secret leakage" || bad "cache content"
import json, sys
data = json.load(open(sys.argv[1]))
assert data['schema_version'] == 1
assert 'observed_at' in data and data['observed_at'].endswith('Z')
assert data['rate_limits']['five_hour']['used_percentage'] == 25.5
assert data['rate_limits']['seven_day']['used_percentage'] == 50.0
assert 'secret_transcript' not in data
assert 'SHOULD_NOT_LEAK' not in json.dumps(data)
PY

# Verify nogg usage --agent claude --json reads the cache and reports known status
"$env1/repo/scripts/nogg" usage --agent claude --json >"$out" 2>&1
python3 - "$out" <<'PY' && ok "nogg usage reports known status from statusline cache" || bad "nogg usage reading cache"
import json, sys
data = json.load(open(sys.argv[1]))
assert data['status'] == 'known'
assert data['windows'][0]['used_percent'] == 25.5
assert data['windows'][1]['used_percent'] == 50.0
assert data['gate']['fits'] is True
PY

# --- Test 7: uninstall-statusline round trips ---
# canon FILE JSON writes JSON in the installer's formatting (indent 2, sorted keys)
canon() { python3 -c 'import json,sys; sys.stdout.write(json.dumps(json.loads(sys.argv[1]), indent=2, sort_keys=True)+"\n")' "$2" >"$1"; }
# edit_settings FILE KEY VALUE sets an unrelated top-level key, keeping everything else
edit_settings() { python3 - "$1" "$2" "$3" <<'PY'
import json, sys
d = json.load(open(sys.argv[1])); d[sys.argv[2]] = sys.argv[3]
open(sys.argv[1], 'w').write(json.dumps(d, indent=2, sort_keys=True) + "\n")
PY
}
roundtrip() {  # roundtrip NAME INITIAL_JSON_OR_EMPTY
  local name="$1" initial="$2" e
  e=$(setup_test_env "rt-$name")
  export HOME="$e/home" XDG_CACHE_HOME="$e/cache" XDG_DATA_HOME="$e/data" CLAUDE_CONFIG_DIR="$e/claude_config"
  mkdir -p "$HOME" "$XDG_CACHE_HOME" "$CLAUDE_CONFIG_DIR"
  local settings="$CLAUDE_CONFIG_DIR/settings.json" nogg_bin="$e/repo/scripts/nogg"
  canon "$settings" "$initial"
  cp "$settings" "$work/rt-$name.orig"
  "$nogg_bin" usage install-statusline >"$out" 2>&1 || { bad "$name: install"; return; }
  edit_settings "$settings" theme "edited-after-install"
  cp "$work/rt-$name.orig" "$work/rt-$name.expected"
  edit_settings "$work/rt-$name.expected" theme "edited-after-install"
  "$nogg_bin" usage uninstall-statusline >"$out" 2>&1 || { bad "$name: uninstall"; return; }
  cmp -s "$work/rt-$name.expected" "$settings" \
    && [[ -f "$settings.nogging-install.bak" && -f "$settings.nogging-uninstall.bak" ]] \
    && [[ ! -e "$XDG_DATA_HOME/nogging/claude-statusline" && ! -e "$XDG_DATA_HOME/nogging/claude-statusline.restore.json" ]] \
    && [[ "$(stat -c %a "$settings.nogging-uninstall.bak")" == "600" ]] \
    && ok "$name: install then uninstall restores settings byte for byte, keeps unrelated edit, removes wrapper and record" \
    || { diff "$work/rt-$name.expected" "$settings" >"$out" 2>&1; bad "$name: round trip"; }
  "$nogg_bin" usage uninstall-statusline --json >"$out" 2>&1
  python3 - "$out" <<'PY' && ok "$name: second uninstall is not_installed" || bad "$name: second uninstall"
import json, sys
d = json.load(open(sys.argv[1]))
assert d['status'] == 'not_installed' and d['restored'] is None, d
PY
}
roundtrip object '{"model": "opus", "statusLine": {"type": "command", "command": "echo obj-line", "padding": 3}, "theme": "dark"}'

if [[ $fail -ne 0 ]]; then
  echo "Nogging: statusline regression tests failed" >&2
  exit 1
fi
echo "Nogging: statusline regression tests passed"
