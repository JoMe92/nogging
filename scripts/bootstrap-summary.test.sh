#!/usr/bin/env bash
# Bootstrap checks kept by test-slimming TASK-TSL-008: the plan probes install
# nothing, and no credential-shaped output reaches stdout.
set -euo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/lib/test-env.sh"

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
bootstrap="$root/scripts/bootstrap"
fail() { printf 'FAIL: %s\n' "$1" >&2; exit 1; }

# --- 2. plan_* probes for present, missing, out-of-range with no installs ----
test_scratch=$(mktemp -d)
stub_dir="$test_scratch/stubs"
mkdir -p "$stub_dir"
install_log="$test_scratch/install_calls.log"
: > "$install_log"

# Install command stubs that log if called (must remain uncalled during probes)
cat > "$stub_dir/nvm" <<STUB
#!/bin/sh
echo "nvm \$*" >> "$install_log"
exit 0
STUB
cat > "$stub_dir/npm" <<STUB
#!/bin/sh
echo "npm \$*" >> "$install_log"
exit 0
STUB
cat > "$stub_dir/curl" <<STUB
#!/bin/sh
echo "curl \$*" >> "$install_log"
exit 0
STUB
cat > "$stub_dir/apt-get" <<STUB
#!/bin/sh
echo "apt-get \$*" >> "$install_log"
exit 0
STUB
cat > "$stub_dir/sudo" <<STUB
#!/bin/sh
echo "sudo \$*" >> "$install_log"
exit 0
STUB
chmod +x "$stub_dir"/*

clean_sys_bin="$test_scratch/clean_sys_bin"
mkdir -p "$clean_sys_bin"
for cmd in bash sh sed grep head tail cat tr wc rm mkdir chmod cp date; do
  p=$(command -v "$cmd" 2>/dev/null || true)
  [ -n "$p" ] && ln -sf "$p" "$clean_sys_bin/$cmd"
done

run_plan_fn() {
  # run_plan_fn <custom_bin_dir> <func> [args...]
  local custom_bin="$1"
  shift
  PATH="$custom_bin:$stub_dir:$clean_sys_bin" \
    NOGGING_BOOTSTRAP_NO_MAIN=1 bash -c '. "$1" && shift && "$@"' _ "$bootstrap" "$@"
}

empty_bin="$test_scratch/empty_bin"
mkdir -p "$empty_bin"

# Probe: node
node_present_bin="$test_scratch/node_present"
mkdir -p "$node_present_bin"
cat > "$node_present_bin/node" <<'STUB'
#!/bin/sh
if [ "$1" = "-p" ]; then echo 22; exit 0; fi
echo "v22.14.0"
STUB
chmod +x "$node_present_bin/node"

out=$(run_plan_fn "$node_present_bin" plan_node)
echo "$out" | grep -E 'node\s+present\s+v22\.14\.0' >/dev/null \
  || fail "plan_node did not report present for Node 22 (got: $out)"

node_old_bin="$test_scratch/node_old"
mkdir -p "$node_old_bin"
cat > "$node_old_bin/node" <<'STUB'
#!/bin/sh
if [ "$1" = "-p" ]; then echo 16; exit 0; fi
echo "v16.0.0"
STUB
chmod +x "$node_old_bin/node"

out=$(run_plan_fn "$node_old_bin" plan_node)
echo "$out" | grep -E 'node\s+upgrade\s+v16\.0\.0\s+→\s+22' >/dev/null \
  || fail "plan_node did not report upgrade for Node 16 (got: $out)"

# Any major at or above the floor of 22 is present; an older one upgrades to 22.
for ver in 24.1.0 26.0.0 20.19.0; do
  major=${ver%%.*}
  node_dir="$test_scratch/node_$major"
  mkdir -p "$node_dir"
  printf '#!/bin/sh\nif [ "$1" = "-p" ]; then echo %s; exit 0; fi\necho "v%s"\n' "$major" "$ver" > "$node_dir/node"
  chmod +x "$node_dir/node"
  out=$(run_plan_fn "$node_dir" plan_node)
  if [ "$major" -ge 22 ]; then
    echo "$out" | grep -E "node\s+present\s+v${ver//./\\.}" >/dev/null \
      || fail "plan_node did not report present for Node $ver (got: $out)"
  else
    echo "$out" | grep -E "node\s+upgrade\s+v${ver//./\\.}\s+→\s+22" >/dev/null \
      || fail "plan_node did not report upgrade for Node $ver (got: $out)"
  fi
done

out=$(run_plan_fn "$empty_bin" plan_node)
echo "$out" | grep -E 'node\s+install\s+22' >/dev/null \
  || fail "plan_node did not report install for missing Node (got: $out)"

# Probe: npm_global (claude)
claude_present_bin="$test_scratch/claude_present"
mkdir -p "$claude_present_bin"
cat > "$claude_present_bin/claude" <<'STUB'
#!/bin/sh
echo "2.1.260"
STUB
chmod +x "$claude_present_bin/claude"

out=$(run_plan_fn "$claude_present_bin" plan_npm_global "@anthropic-ai/claude-code" "2.1.260" claude)
echo "$out" | grep -E 'claude\s+present\s+2\.1\.260' >/dev/null \
  || fail "plan_npm_global did not report present for claude (got: $out)"

claude_old_bin="$test_scratch/claude_old"
mkdir -p "$claude_old_bin"
cat > "$claude_old_bin/claude" <<'STUB'
#!/bin/sh
echo "2.0.0"
STUB
chmod +x "$claude_old_bin/claude"

out=$(run_plan_fn "$claude_old_bin" plan_npm_global "@anthropic-ai/claude-code" "2.1.260" claude)
echo "$out" | grep -E 'claude\s+upgrade\s+2\.0\.0\s+→\s+2\.1\.260' >/dev/null \
  || fail "plan_npm_global did not report upgrade for claude (got: $out)"

out=$(run_plan_fn "$empty_bin" plan_npm_global "@anthropic-ai/claude-code" "2.1.260" claude)
echo "$out" | grep -E 'claude\s+install\s+2\.1\.260' >/dev/null \
  || fail "plan_npm_global did not report install for missing claude (got: $out)"

# Probe: dolt
dolt_present_bin="$test_scratch/dolt_present"
mkdir -p "$dolt_present_bin"
cat > "$dolt_present_bin/dolt" <<'STUB'
#!/bin/sh
echo "dolt version 2.3.1"
STUB
chmod +x "$dolt_present_bin/dolt"

out=$(run_plan_fn "$dolt_present_bin" plan_dolt)
echo "$out" | grep -E 'dolt\s+present\s+2\.3\.1' >/dev/null \
  || fail "plan_dolt did not report present for dolt 2.3.1 (got: $out)"

dolt_old_bin="$test_scratch/dolt_old"
mkdir -p "$dolt_old_bin"
cat > "$dolt_old_bin/dolt" <<'STUB'
#!/bin/sh
echo "dolt version 1.0.0"
STUB
chmod +x "$dolt_old_bin/dolt"

out=$(run_plan_fn "$dolt_old_bin" plan_dolt)
echo "$out" | grep -E 'dolt\s+upgrade\s+1\.0\.0\s+→\s+2\.3\.1' >/dev/null \
  || fail "plan_dolt did not report upgrade for dolt 1.0.0 (got: $out)"

out=$(run_plan_fn "$empty_bin" plan_dolt)
echo "$out" | grep -E 'dolt\s+install\s+2\.3\.1' >/dev/null \
  || fail "plan_dolt did not report install for missing dolt (got: $out)"

# Probe: bd
bd_present_bin="$test_scratch/bd_present"
mkdir -p "$bd_present_bin"
cat > "$bd_present_bin/bd" <<'STUB'
#!/bin/sh
echo "bd version 1.2.2"
STUB
chmod +x "$bd_present_bin/bd"

out=$(run_plan_fn "$bd_present_bin" plan_bd)
echo "$out" | grep -E 'bd\s+present\s+1\.2\.2' >/dev/null \
  || fail "plan_bd did not report present for bd 1.2.2 (got: $out)"

bd_old_bin="$test_scratch/bd_old"
mkdir -p "$bd_old_bin"
cat > "$bd_old_bin/bd" <<'STUB'
#!/bin/sh
echo "bd version 0.9.0"
STUB
chmod +x "$bd_old_bin/bd"

out=$(run_plan_fn "$bd_old_bin" plan_bd)
echo "$out" | grep -E 'bd\s+upgrade\s+0\.9\.0\s+→\s+1\.2\.2' >/dev/null \
  || fail "plan_bd did not report upgrade for bd 0.9.0 (got: $out)"

out=$(run_plan_fn "$empty_bin" plan_bd)
echo "$out" | grep -E 'bd\s+install\s+1\.2\.2' >/dev/null \
  || fail "plan_bd did not report install for missing bd (got: $out)"

# Probe: system packages (git, tmux, gh)
git_present_bin="$test_scratch/git_present"
mkdir -p "$git_present_bin"
cat > "$git_present_bin/git" <<'STUB'
#!/bin/sh
echo "git version 2.39.5"
STUB
chmod +x "$git_present_bin/git"

out=$(run_plan_fn "$git_present_bin" plan_system_package git)
echo "$out" | grep -E 'git\s+present\s+2\.39\.5' >/dev/null \
  || fail "plan_system_package did not report present for git (got: $out)"

out=$(run_plan_fn "$empty_bin" plan_system_package git)
echo "$out" | grep -E 'git\s+install' >/dev/null \
  || fail "plan_system_package did not report install for missing git (got: $out)"

# Verify no install commands were invoked during any probe
[ ! -s "$install_log" ] || fail "install command was invoked during plan probes: $(cat "$install_log")"
printf 'plan_* probes for present/missing/out-of-range tools: ok\n'

# --- 6. No credential-shaped stub output reaches stdout ----------------------
leak_scratch="$test_scratch/leak_test"
mkdir -p "$leak_scratch/bin"
cat > "$leak_scratch/bin/gh" <<'STUB'
#!/bin/sh
echo "ghp_LEAKED_TOKEN_SECRET_9876543210"
exit 0
STUB
cat > "$leak_scratch/bin/codex" <<'STUB'
#!/bin/sh
echo "Logged in with token sk-proj-LEAKED_OPENAI_KEY_ABCDEF123456"
exit 0
STUB
chmod +x "$leak_scratch/bin"/*

fake_creds_home="$leak_scratch/home"
mkdir -p "$fake_creds_home/.claude"
echo '{"token": "bearer_secret_leaked_claude_token_555"}' > "$fake_creds_home/.claude/.credentials.json"

combined_out=$(PATH="$leak_scratch/bin:/bin:/usr/bin" HOME="$fake_creds_home" \
  NOGGING_BOOTSTRAP_NO_MAIN=1 bash -c \
  '. "$1" && build_closing_summary /target/repo 0 0 0 0 "" 0' _ "$bootstrap" 2>&1)

if echo "$combined_out" | grep -E '(ghp_|sk-proj-|bearer_secret)'; then
  fail "credential-shaped stub output leaked to stdout/stderr: $combined_out"
fi
printf 'no credential-shaped stub output reaches stdout: ok\n'

rm -rf "$test_scratch"
trap - EXIT
printf 'all bootstrap-summary checks passed: ok\n'
