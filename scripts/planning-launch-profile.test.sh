#!/usr/bin/env bash
# TASK-HPS-004: planning launches name their authority.
#
# Refuses Codex or Antigravity planning launches without --profile or --full-access
# before any side effect. The launch notes and output helpers are not covered here.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-agents.sh"; use_agent_stubs

source "$(dirname "${BASH_SOURCE[0]}")/lib/test-env.sh"
unset TMUX TMUX_TMPDIR
for var in "${!HERDR_@}"; do
  unset -v "$var"
done

repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
work=$(mktemp -d -t nogg-planning-launch-profile.XXXXXX)
trap 'rm -rf "$work"' EXIT

main="$work/main"
mkdir -p "$main"
origin="$work/origin.git"
git init -q --bare "$origin"

git -C "$main" init -q
git -C "$main" config user.name "Nogging Fixture"
git -C "$main" config user.email "fixture@example.invalid"
git -C "$main" branch -M develop

mkdir -p "$main/.nogging" "$main/scripts" "$main/.codex/rules" "$main/.pi/extensions" "$main/.agents"
cp -r "$repo_root/.nogging/launch-profiles" "$main/.nogging/"
cp -r "$repo_root/.nogging/launch-prompts" "$main/.nogging/"
copy_host_config "$repo_root/.nogging/config.json" "$main/.nogging/config.json"
python3 -c "import json, pathlib; p = pathlib.Path('$main/.nogging/config.json'); d = json.loads(p.read_text()); d.pop('session_launch_profile', None); d.pop('session_launch_prompt', None); p.write_text(json.dumps(d))"
cp -r "$repo_root/.codex/rules" "$main/.codex/"
cp -r "$repo_root/.pi/extensions" "$main/.pi/"
cp -r "$repo_root/.agents/hooks.json" "$main/.agents/" 2>/dev/null || true
mkdir -p "$main/scripts/hooks"
cp "$repo_root/scripts/hooks/agy-guard" "$main/scripts/hooks/" 2>/dev/null || true
cp -r "$repo_root/scripts/lib" "$main/scripts/"
cp "$repo_root/scripts/nogg" "$main/scripts/"
cp "$repo_root/scripts/nogg_usage.py" "$main/scripts/"
cp "$repo_root/scripts/session-launch" "$main/scripts/"
cp "$repo_root/scripts/session-log-writer" "$main/scripts/"
cp "$repo_root/scripts/openspec-sandbox" "$main/scripts/"

cat << 'EOF' > "$main/.gitignore"
.nogging/state/
.nogging/locks/
EOF

git -C "$main" add .
git -C "$main" commit -qm "fixture repo init"
git -C "$main" remote add origin "$origin"
git -C "$main" push -qu origin develop
git -C "$main" branch -u origin/develop develop

# Stub tmux first on PATH: records argv and exits 1.
# Refused planning launches must NEVER invoke tmux.
stub_dir="$work/bin"
mkdir -p "$stub_dir"
tmux_calls="$work/tmux_calls.log"
cat << 'EOF' > "$stub_dir/tmux"
#!/usr/bin/env bash
echo "$@" >> "$TMUX_STUB_CALLS"
exit 1
EOF
chmod 755 "$stub_dir/tmux"

export PATH="$stub_dir:$PATH"
export TMUX_STUB_CALLS="$tmux_calls"
export NOGGING_ROOT="$main"

# ---------------------------------------------------------------------------
# Part 1: CLI refusals without --profile or --full-access
# ---------------------------------------------------------------------------
for agent in codex antigravity agy; do
  pid="plan-auth-$agent"
  out="$work/launch-$agent.out"
  set +e
  "$main/scripts/nogg" session launch --role planning --planning-id "$pid" --description "scope-test" --agent "$agent" >"$out" 2>&1
  rc=$?
  set -e

  if [[ $rc -eq 0 ]]; then
    echo "FAIL - $agent planning launch without profile succeeded unexpectedly" >&2
    cat "$out" >&2
    exit 1
  fi

  # Error message must name both flags
  if ! grep -q "\-\-profile trusted" "$out" || ! grep -q "\-\-profile restricted" "$out"; then
    echo "FAIL - $agent refusal message did not name both explicit profiles" >&2
    cat "$out" >&2
    exit 1
  fi

  expected_agent="$agent"
  if [[ "$agent" == "agy" ]]; then
    expected_agent="antigravity"
  fi
  if ! grep -q "planning with $expected_agent needs an explicit authority" "$out"; then
    echo "FAIL - $agent refusal message did not match expected phrasing" >&2
    cat "$out" >&2
    exit 1
  fi

  # No planning worktree directory created
  for wt in "$work"/main-plan-"$pid"-scope-test*; do
    if [[ -d "$wt" ]]; then
      echo "FAIL - planning worktree directory $wt was created for refused $agent launch" >&2
      exit 1
    fi
  done

  # No worktree record created
  if find "$main/.nogging/state/worktrees" -name "*$pid*" 2>/dev/null | grep -q .; then
    echo "FAIL - planning worktree record created for refused $agent launch" >&2
    exit 1
  fi

  # No session record or session log created
  if find "$main/.nogging/state/sessions" -name "*.json" 2>/dev/null | grep -v '\.settings\.json$' | grep -q .; then
    echo "FAIL - session record created for refused $agent launch" >&2
    exit 1
  fi
  if find "$main/.nogging/state/sessions" -name "*.log" 2>/dev/null | grep -q .; then
    echo "FAIL - session log created for refused $agent launch" >&2
    exit 1
  fi

  # tmux was never called
  if [[ -s "$tmux_calls" ]]; then
    echo "FAIL - tmux stub was invoked during refused $agent launch:" >&2
    cat "$tmux_calls" >&2
    exit 1
  fi
done

echo "ok - CLI planning launch refusals for codex, antigravity and agy without side effects"

echo "all planning launch authority tests passed"
