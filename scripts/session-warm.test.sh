#!/usr/bin/env bash
# TASK-SWK-010: quiet hours, keep-warm and compaction (feature frozen).
# Runs the in-process unit file only (source-only; an installed consumer skips).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -f "$here/lib/session_warm_test.py" ]]; then
  python3 "$here/lib/session_warm_test.py"
else
  echo "ok   - session_warm_test.py skipped (installed consumer copy)"
fi
