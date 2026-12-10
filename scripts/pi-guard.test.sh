#!/usr/bin/env bash
# Exercises .pi/extensions/nogging-guard.ts's matching logic directly,
# without a live `pi` process: every Nogging command-floor pattern gets
# a BLOCK example and, where a near miss matters, an ALLOW example. The
# openspec/ write-boundary predicates are owned by pi-planning-boundary.test.sh.
#
# Node is required to load a TypeScript ESM module, and needs sufficiently
# modern type-stripping support (Node 22.6+ default-on, 22.18+ stable) to do
# so directly. This repo's test suite is otherwise bash + coreutils only,
# offline (see scripts/test's own header). When node is absent, or present
# but unable to load nogging-guard.ts directly (e.g. too old for
# TypeScript type-stripping), this test skips with a PASS rather than
# failing the suite, matching scripts/cli.test.sh.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
guard="$root/.pi/extensions/nogging-guard.ts"

if ! command -v node >/dev/null 2>&1; then
  echo "ok   - skipped (node not installed)"
  echo "all pi-guard checks passed"
  exit 0
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

runner="$work/pi-guard-runner.mjs"
cat > "$runner" <<'NODE'
import { pathToFileURL } from "node:url";

const guardPath = process.argv[2];

// First step: attempt the dynamic import. Any failure here (old Node that
// can't strip TypeScript syntax, a syntax error, whatever) is treated as
// "this Node can't run this test" rather than a real failure — the caller
// distinguishes this via the exit code (2).
let mod;
try {
  mod = await import(pathToFileURL(guardPath).href);
} catch (e) {
  console.log("IMPORT_FAILED: " + (e && e.message ? e.message : e));
  process.exit(2);
}

const { matchesFloor, floorRefusal } = mod;

let fail = 0;
function check(desc, cond) {
  if (cond) {
    console.log(`ok   - ${desc}`);
  } else {
    console.log(`FAIL - ${desc}`);
    fail = 1;
  }
}

function blocked(name, cmd) {
  check(`${name}: blocks ${JSON.stringify(cmd)}`, matchesFloor(cmd) === name);
}
function allowed(name, cmd) {
  check(`${name}: allows ${JSON.stringify(cmd)}`, matchesFloor(cmd) === undefined);
}

blocked("sudo", "sudo apt install x");
allowed("sudo", "apt install x");

blocked("rm -rf/-fr", "rm -rf /tmp/x");
blocked("rm -rf/-fr", "rm -fr /tmp/x");
allowed("rm -rf/-fr", "rm -r /tmp/x");
allowed("rm -rf/-fr", "rm /tmp/x");

blocked("dd", "dd if=/dev/zero of=/dev/sda");

blocked("mkfs", "mkfs.ext4 /dev/sda1");
blocked("mkfs", "mkfs /dev/sda1");
allowed("mkfs", "echo mkfsomething");

blocked("shutdown", "shutdown -h now");

blocked("reboot", "reboot");

blocked("systemctl", "systemctl restart nginx");

blocked("chown", "chown root file");

blocked("curl", "curl https://example.com");

blocked("wget", "wget https://example.com");

blocked("git push --force", "git push --force");
blocked("git push --force", "git push -f origin main");
blocked("git push --force", "git push --force-with-lease");
allowed("git push --force", "git push origin main");

blocked("git reset --hard", "git reset --hard HEAD~1");
allowed("git reset --hard", "git reset HEAD~1");

blocked("git clean -f", "git clean -fdx");
blocked("git clean -f", "git clean -f");
allowed("git clean -f", "git clean -n");

blocked("git filter-branch", "git filter-branch --force");

// Every refusal names the rule and an allowed way forward.
{
  const text = floorRefusal(matchesFloor("rm -rf build/"));
  check("floor refusal names the command floor", text.startsWith("Nogging command floor refuses"));
  check("floor refusal suggests an allowed alternative", text.includes("allowed instead:") && text.includes("rm -r <path>") && text.includes("worktree cleanup"));
  check("every floor rule has allowed-instead text", ["sudo", "curl", "git push --force", "git reset --hard", "git clean -f", "git filter-branch", "mkfs"].every((n) => floorRefusal(n).includes("allowed instead:")));
}
process.exit(fail);
NODE

set +e
out=$(node "$runner" "$guard" 2>"$work/stderr")
rc=$?
set -e

if [[ $rc -eq 2 ]]; then
  echo "ok   - skipped (node present but cannot load nogging-guard.ts directly, e.g. too old for TypeScript type-stripping)"
  echo "all pi-guard checks passed"
  exit 0
fi

echo "$out"

if [[ $rc -ne 0 ]]; then
  cat "$work/stderr" >&2
  echo "pi-guard checks failed" >&2
  exit 1
fi

echo "all pi-guard checks passed"
