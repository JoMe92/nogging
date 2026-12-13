#!/usr/bin/env bash
# TASK-NCW-013: Codex client contract and stub stream/resume integration tests.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$here/lib/test-env.sh"
PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/planner_codex_test.py"
