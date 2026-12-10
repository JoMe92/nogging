#!/usr/bin/env bash
set -euo pipefail

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
workflow="$root/.github/workflows/nogging-validate.yml"
fail() { printf 'FAIL: %s\n' "$1" >&2; exit 1; }

grep -A1 '^permissions:' "$workflow" | grep -Fq 'contents: read' \
  || fail "workflow lacks read-only default permissions"

bad_uses=$(grep -REh '^[[:space:]]*- uses:' "$root/.github/workflows" \
  | grep -Ev '@[0-9a-f]{40}([[:space:]]*#.*)?$' || true)
if [[ -n "$bad_uses" ]]; then
  printf '%s\n' "$bad_uses" >&2
  fail "third-party action is not pinned to a full commit SHA"
fi

for gate in 'Credential pattern scan' 'Markdown relative-link validation' \
  'Clean package-content validation' 'Dependency vulnerability scan'; do
  grep -Fq "$gate" "$workflow" || fail "workflow omits $gate"
done

# Job shape of the workflow. Protects the CI requirements: one run per
# pull-request push and none again for the develop merge, one required job, advisory dependency findings, the
# mechanical acceptance subset, and the oldest runtimes on main.
python3 - "$workflow" <<'PY' || fail "workflow shape is wrong"
import re, sys
text = open(sys.argv[1], encoding="utf-8").read()

def need(ok, message):
    if not ok:
        raise SystemExit(f"workflow: {message}")

head, jobs_text = text.split("\njobs:\n", 1)
need("\non:\n  pull_request:\n  push:\n    branches: [main]\n" in head,
     "triggers are not pull_request plus push to main (a develop push repeats its pull request)")
need("\nconcurrency:\n  group: ${{ github.workflow }}-${{ github.ref }}\n"
     "  cancel-in-progress: true\n" in head, "superseded runs are not cancelled")
need("matrix" not in text, "a version matrix is back")

parts = re.split(r"(?m)^  ([\w-]+):\n", jobs_text)
jobs = dict(zip(parts[1::2], parts[2::2]))
need(set(jobs) == {"checks", "invariants", "compatibility-oldest"}, f"jobs are {sorted(jobs)}")

def steps(job):
    return re.split(r"(?m)^      - ", jobs[job])[1:]

def step(job, needle):
    found = [s for s in steps(job) if needle in s]
    need(len(found) == 1, f"{job} needs exactly one step with {needle!r}")
    return found[0]

advisory = "continue-on-error: true"
need(not re.search(r"(?m)^    (if|continue-on-error):", jobs["checks"]),
     "the required job is conditional or advisory")
for needle in ("fetch-depth: 0", "node-version: 22", "run: npm ci",
               "run: node bin/cli.js --help", "run: npx openspec validate --all",
               "run: scripts/test\n", "run: scripts/acceptance.sh --mechanical",
               "ci-security-gates.sh secrets", "ci-security-gates.sh links",
               "ci-security-gates.sh package"):
    need(advisory not in step("checks", needle), f"{needle!r} must fail the build")
need(advisory in step("checks", "ci-security-gates.sh dependencies"),
     "the dependency scan is not advisory")
need(advisory in step("invariants", "actions/dependency-review-action@"),
     "the dependency review is not advisory")
need("\n    if: github.event_name == 'pull_request'\n" in "\n" + jobs["invariants"],
     "invariants must run on pull requests only")
for needle in ("scripts/check-branch-name", "scripts/hooks/commit-msg",
               'scripts/check-test-integrity "origin/${GITHUB_BASE_REF}" --enforce'):
    need(advisory not in step("invariants", needle), f"{needle!r} must fail the build")
need("if: github.event_name == 'push' && github.ref == 'refs/heads/main'\n"
     in jobs["compatibility-oldest"], "the oldest pair must run on pushes to main only")
need("\n    runs-on: ubuntu-24.04\n" in "\n" + jobs["compatibility-oldest"],
     "the oldest pair needs an image that still has Python 3.9 (not ubuntu-latest)")
for needle in ("node-version: 18", "python-version: '3.9'", "run: npm ci",
               "scripts/cli.test.sh", "scripts/nogg.test.sh"):
    step("compatibility-oldest", needle)
for job, minutes in (("checks", 15), ("invariants", 5), ("compatibility-oldest", 15)):
    need(f"    timeout-minutes: {minutes}\n" in jobs[job], f"{job} lacks its timeout")
PY

grep -Fq 'package-ecosystem: npm' "$root/.github/dependabot.yml" \
  || fail "npm dependency updates are not configured"
grep -Fq 'package-ecosystem: github-actions' "$root/.github/dependabot.yml" \
  || fail "GitHub Actions updates are not configured"

printf 'workflow security policy: ok\n'
