#!/usr/bin/env bash
# Per-agent concurrent-session ceilings (TASK-HCP-003, design §3).
#
# Covered:
#   - the small checks in scripts/lib/session_capacity_test.py: schema, role
#     scope, counting, unknown liveness and the ledger lifecycle;
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ -f "$here/lib/session_capacity_test.py" ]]; then
  python3 "$here/lib/session_capacity_test.py"
else
  echo "ok   - session_capacity_test.py skipped (installed consumer copy)"
fi
