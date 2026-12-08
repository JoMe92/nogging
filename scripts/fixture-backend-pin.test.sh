#!/usr/bin/env bash
# Fixtures that copy the host .nogging/config.json must pin their session
# backend instead of inheriting the host's (design Decisions 5-7,
# install-mode-test-pin / TASK-IMT-002).
#
#   (a) scripts/lib/test-fixture-config.sh copy_host_config unit checks;
#   (b) a static guard: a scripts/*.test.sh that reads the host config without
#       copy_host_config fails unless it carries a
#       `# fixture-backend-pin: allow - <reason>` comment.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/test-env.sh
source "$here/lib/test-env.sh"
# shellcheck source=scripts/lib/test-fixture-config.sh
source "$here/lib/test-fixture-config.sh"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }

# --- (a) helper unit checks --------------------------------------------------
src="$work/host.json"
cat >"$src" <<'JSON'
{"name": "Host", "session_backend": "herdr", "personas": {"lead": {"name": "L"}},
 "tier_overrides": {"standard": {"claude": "m"}}, "unknown_key": [1, 2, {"a": null}]}
JSON
copy_host_config "$src" "$work/nested/dir/pinned.json"
python3 - "$src" "$work/nested/dir/pinned.json" <<'PY' && ok "helper pins tmux, creates dir, keeps every other key" || bad "helper default pin"
import json, sys
host, out = (json.load(open(p)) for p in sys.argv[1:3])
assert out.pop("session_backend") == "tmux"
host.pop("session_backend")
assert out == host, (out, host)
PY
copy_host_config "$src" "$work/explicit.json" herdr
[[ "$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["session_backend"])' "$work/explicit.json")" == herdr ]] \
  && ok "helper honours an explicit backend" || bad "helper explicit backend"
printf '{"name": "NoBackend"}\n' >"$work/nokey.json"
copy_host_config "$work/nokey.json" "$work/nokey-out.json"
[[ "$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["session_backend"])' "$work/nokey-out.json")" == tmux ]] \
  && ok "helper adds tmux when the host sets no backend" || bad "helper without host key"
bash "$here/lib/test-fixture-config.sh" "$src" "$work/cli.json" \
  && [[ "$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["session_backend"])' "$work/cli.json")" == tmux ]] \
  && ok "helper CLI entry pins tmux" || bad "helper CLI entry"

# --- (b) static guard --------------------------------------------------------
guard_out="$(python3 - "$here" <<'PY'
import pathlib, re, sys
here = pathlib.Path(sys.argv[1])
host = re.compile(
    r"""(\$\{?(?:repo_root|source_root)\}?|\$\{?here\}?/\.\.)/\.nogging/config\.json"""
    r"""|\b(?:source|scripts\.parent|src)\s*/\s*['"]\.nogging/config\.json['"]""")
for path in sorted(here.glob("*.test.sh")):
    if path.name == "fixture-backend-pin.test.sh":
        continue
    text = path.read_text()
    if not host.search(text):
        continue
    if "copy_host_config" in text or "test-fixture-config.sh" in text:
        continue
    if re.search(r"^#\s*fixture-backend-pin: allow - \S", text, re.M):
        continue
    print(path.name)
PY
)"
if [[ -z "$guard_out" ]]; then
  ok "every suite that reads the host config uses copy_host_config or is allowlisted"
else
  while IFS= read -r name; do bad "$name copies the host .nogging/config.json without copy_host_config"; done <<<"$guard_out"
fi

exit "$fail"
