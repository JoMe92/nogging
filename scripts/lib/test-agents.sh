#!/usr/bin/env bash
# Source-only helper: put inert agent executables (claude, codex, agy, pi) in a
# stub directory so `session launch` fixtures pass the agent-binary preflight
# without ever running a real agent. An existing stub of the same name is kept.
#
#   stub_agent_binaries <dir>

stub_agent_binaries() {
  local dir=$1 name
  mkdir -p "$dir"
  for name in claude codex agy pi; do
    [[ -e "$dir/$name" ]] && continue
    if [[ $name == pi ]]; then
      # A Pi launch first checks that `pi --help` lists --session-id (Pi 1.4.0).
      printf '#!/usr/bin/env bash\n[[ "${1:-}" == --help ]] && echo "  --session-id <id>"\nexit 0\n' >"$dir/$name"
    else
      printf '#!/usr/bin/env bash\nexit 0\n' >"$dir/$name"
    fi
    chmod +x "$dir/$name"
  done
}

# Append a shared stub directory to PATH so a fixture that never stubs the agent
# itself still passes the launch preflight on a host without the real binaries
# (GitHub runners). Appended, never prepended: a real or fixture-supplied agent
# earlier on PATH keeps winning. The directory is fixed per user and idempotent.
use_agent_stubs() {
  local dir="${TMPDIR:-/tmp}/nogg-agent-stubs-$(id -u)"
  # A shared pi stub from before the Pi 1.4.0 check is replaced, not kept.
  if [[ -f "$dir/pi" ]] && ! grep -q -- '--session-id' "$dir/pi"; then rm -f "$dir/pi"; fi
  stub_agent_binaries "$dir"
  case ":$PATH:" in *":$dir:"*) ;; *) export PATH="$PATH:$dir" ;; esac
}
