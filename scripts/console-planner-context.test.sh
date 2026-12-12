#!/usr/bin/env bash
# Planning attachments (console-product-workspace TASK-NCW-010). Small: the chooser's source
# reader, scripts/lib/planner_source_test.py, against a temporary Git repository.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$here/lib/test-env.sh"

PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/planner_source_test.py"
echo "ok   - planner source reader"
