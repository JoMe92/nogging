#!/usr/bin/env bash
# TASK-SWK-005: the wake digest (feature frozen), including the privacy check that
# secrets never reach the digest.
# Runs the in-process unit file only (source-only; an installed consumer skips).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -f "$here/lib/session_wake_test.py" ]]; then
  python3 "$here/lib/session_wake_test.py"
else
  echo "ok   - session_wake_test.py skipped (installed consumer copy)"
fi
