#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
guide="$root/docs/security-model.md"

fail() { printf 'not ok - %s\n' "$1" >&2; exit 1; }

test -f "$guide" || fail "security guide exists"

for topic in \
  'What Nogging installs and runs' \
  'Trust boundaries and authority levels' \
  'Vendor-specific limits' \
  'Network, filesystem, and credentials' \
  'Safe enablement' \
  'Disable and remove safely'
do
  grep -Fq "$topic" "$guide" || fail "security guide covers $topic"
done

for runtime in 'Claude Code' 'Codex' 'Pi'; do
  grep -Fq "$runtime" "$guide" || fail "security guide covers $runtime"
done

grep -Fq '[security and threat model](docs/security-model.md)' "$root/README.md" \
  || fail "README links security guide"
grep -Fq '[security and threat model](docs/security-model.md)' "$root/SECURITY.md" \
  || fail "SECURITY links security guide"

readme_link="$(grep -n -m1 '\[security and threat model\](docs/security-model.md)' "$root/README.md" | cut -d: -f1)"
readme_enable="$(grep -n -m1 'session launch .*--full-access' "$root/README.md" | cut -d: -f1 || true)"
if [[ -n "$readme_enable" && "$readme_link" -ge "$readme_enable" ]]; then
  fail "README routes to security guide before full-access command"
fi

security_link="$(grep -n -m1 '\[security and threat model\](docs/security-model.md)' "$root/SECURITY.md" | cut -d: -f1)"
security_enable="$(grep -n -m1 'session launch .*--full-access' "$root/SECURITY.md" | cut -d: -f1 || true)"
if [[ -n "$security_enable" && "$security_link" -ge "$security_enable" ]]; then
  fail "SECURITY routes to guide before full-access command"
fi

printf 'ok   - public security guide and entry-point routing\n'
# Permission rule sets (harness-refresh TASK-HRF-001): document wording as contract.
grep -Fq '## Permission rule sets' "$guide" || fail "security guide has the Permission rule sets section"
for row in 'Claude `restricted`' 'Claude `trusted`' 'Claude `orchestrator`' 'Codex `restricted`' 'Codex `trusted`' 'Pi `restricted`' 'Antigravity `restricted`'; do
  grep -Fq "| $row" "$guide" || fail "Permission rule sets has a row for $row"
done
grep -Fq 'makes the deny list the only command restriction in that repository' "$guide" \
  || fail "the Bash(*) merge consequence is documented"
grep -Fq 'allow merges into this session too' "$guide" || fail "the restricted row names the merge"
prompt="$root/.nogging/launch-prompts/no-autonomous-claim.md"
grep -Fq 'committed, not pushed' "$prompt" && grep -Fq 'never pushes' "$prompt" \
  || fail "the restricted prompt states the hand-off"
for file in AGENTS.md templates/agents-block.md templates/agents-block-lean.md; do
  grep -Fq 'committed, not pushed' "$root/$file" || fail "$file states the restricted ending"
done
grep -Fq 'do not deny `gh` or `git push`' "$guide" || fail "the security guide says which restricted runtimes do not deny gh and push"
grep -Fq 'under Claude, no GitHub CLI' "$prompt" || fail "the restricted prompt scopes the GitHub CLI denial to Claude"
printf 'ok   - permission rule sets documented, restricted hand-off stated\n'
# Missing isolation is reported, not enforced (pi-primary-runtime TASK-PPR-001): the three pages
# say that Claude Code and Pi have no OS isolation by decision, what limits them instead, and the
# way to OS isolation. Their wording is the contract.
grep -Fq '### OS isolation is reported, never enforced' "$guide" || fail "the security guide has the isolation section"
grep -Fq 'Claude Code and Pi have **no OS isolation by decision**' "$guide" || fail "the security guide says Claude and Pi have no OS isolation"
for page in docs/security-model.md docs/agent-capabilities.md docs/pi-primary.md; do
  text="$(tr '\n' ' ' <"$root/$page" | tr -s ' ')"
  [[ "$text" == *"OS isolation under every profile"* || "$text" == *"no OS isolation by decision"* ]] \
    || fail "$page says there is no OS isolation under every profile"
  [[ "$text" == *"Codex's \`restricted\` level"* && "$text" == *"VM or container of their own"* ]] \
    || fail "$page names Codex's restricted level or an operator VM or container as the way to OS isolation"
  [[ "$text" == *"refuses a launch"* || "$text" == *"refuse a launch"* ]] \
    || fail "$page says no launch is refused for missing isolation"
  [[ "$text" == *guard* ]] || fail "$page says what limits Pi instead"
done
printf 'ok   - missing isolation is reported, never enforced, on the three pages\n'
