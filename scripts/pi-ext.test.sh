#!/usr/bin/env bash
# `nogg pi-ext` (TASK-PXG-005, feature frozen): install and remove run `pi` with the
# main checkout's path and no -l, a path-like name is refused, and `list` never
# prints auth.json.
#
# pi is a PATH-injected stub that records its argv; PI_CODING_AGENT_DIR is a
# scratch directory, so the operator's real Pi settings are never touched.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

mkdir -p "$work/bin" "$work/pi-home"
cat >"$work/bin/pi" <<'STUB'
#!/usr/bin/env python3
import json, os, sys
with open(os.environ["PI_ARGV"], "a") as f:
    f.write(json.dumps(sys.argv[1:]) + "\n")
STUB
chmod +x "$work/bin/pi"
export PATH="$work/bin:$PATH" PI_ARGV="$work/pi-argv" PI_CODING_AGENT_DIR="$work/pi-home"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }

# make_root <dir> <pi_extensions JSON | ABSENT>
make_root() {
  local r="$1" value="$2" name
  mkdir -p "$r/.nogging/state" "$r/scripts" "$r/openspec"
  cp "$repo_root/scripts/nogg" "$repo_root/scripts/nogg_usage.py" "$repo_root/scripts/nogg_usage_zai.py" "$r/scripts/"
  cp -r "$repo_root/scripts/lib" "$r/scripts/lib"
  for name in glm-usage other-ext; do
    mkdir -p "$r/.pi/nogging/extensions/$name"
    : >"$r/.pi/nogging/extensions/$name/index.ts"
  done
  copy_host_config "$repo_root/.nogging/config.json" "$r/.nogging/config.json"
  python3 - "$r/.nogging/config.json" "$value" <<'PY'
import json, sys
path, value = sys.argv[1], sys.argv[2]
cfg = json.load(open(path))
cfg.pop("pi_extensions", None)
if value != "ABSENT":
    cfg["pi_extensions"] = json.loads(value)
json.dump(cfg, open(path, "w"), indent=2)
PY
  git init -q -b main "$r"
  printf '.nogging/state/\n' >"$r/.gitignore"
  git -C "$r" add -A >/dev/null && git -C "$r" commit -q -m init
}

main="$work/main"; make_root "$main" '["glm-usage"]'
main=$(cd "$main" && pwd -P)
ext="$main/.pi/nogging/extensions/glm-usage/index.ts"
settings="$PI_CODING_AGENT_DIR/settings.json"
pi_calls() { [ -f "$PI_ARGV" ] && cat "$PI_ARGV" || true; }
reset_pi() { rm -f "$PI_ARGV" "$settings" "$PI_CODING_AGENT_DIR/auth.json"; }
nogg() { (cd "$1" && shift && NOGGING_ROOT="$PWD" ./scripts/nogg "$@"); }

# --- install ----------------------------------------------------------------
reset_pi
if nogg "$main" pi-ext install glm-usage >"$work/out" 2>&1 \
   && [ "$(pi_calls)" = "[\"install\", \"$ext\"]" ]; then
  ok "install runs pi install with the main checkout index.ts and no -l"
else bad "install argv"; cat "$work/out"; pi_calls; fi

reset_pi
if nogg "$main" pi-ext remove glm-usage >"$work/out" 2>&1 \
   && [ "$(pi_calls)" = "[\"remove\", \"$ext\"]" ]; then
  ok "remove runs pi remove with the same path"
else bad "remove argv"; cat "$work/out"; pi_calls; fi

# --- refusals ---------------------------------------------------------------
reset_pi
if ! nogg "$main" pi-ext install '../escape' >"$work/out" 2>&1 && [ -z "$(pi_calls)" ]; then
  ok "a path-like name is refused as unknown"
else bad "path-like name"; cat "$work/out"; fi

# --- list -------------------------------------------------------------------
reset_pi
printf 'SECRET-KEY-VALUE' >"$PI_CODING_AGENT_DIR/auth.json"
python3 - "$settings" "$ext" <<'PY'
import json, os, sys
settings, ext = sys.argv[1:]
# Pi writes local package paths relative to the settings directory.
rel = os.path.relpath(ext, os.path.dirname(settings))
json.dump({"packages": [rel, "npm:other"]}, open(settings, "w"))
PY
before=$(sha256sum "$settings" "$PI_CODING_AGENT_DIR/auth.json")
nogg "$main" pi-ext list >"$work/out" 2>&1 || { bad "list exits non-zero"; cat "$work/out"; }
if grep -E '^glm-usage\b.*enabled.*installed' "$work/out" | grep -vq 'not installed' \
   && grep -E '^other-ext\b' "$work/out" | grep -q 'not enabled' \
   && grep -E '^other-ext\b' "$work/out" | grep -q 'not installed'; then
  ok "list shows enabled and installed state, resolving Pi's relative path"
else bad "list output"; cat "$work/out"; fi
grep -q 'SECRET-KEY-VALUE' "$work/out" && bad "list printed auth.json" || ok "list never prints auth.json"
[ "$before" = "$(sha256sum "$settings" "$PI_CODING_AGENT_DIR/auth.json")" ] && [ -z "$(pi_calls)" ] \
  && ok "list is read-only and runs no pi" || bad "list changed state"

[ "$fail" -eq 0 ] && echo "all pi-ext checks passed"
exit "$fail"
