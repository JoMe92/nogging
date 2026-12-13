#!/usr/bin/env bash
# TASK-NCW-014: bounded project snapshot search stays local, excludes private paths, and retains
# the old excerpt when a later commit offers a different source. Node tests cover the source API
# and owner review controls. Both runs use local fixtures only.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$here/lib/test-env.sh"
PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/planner_project_search_test.py" 2>&1 | tail -1
echo "ok   - planner project snapshot search"
node --test "$(dirname "$here")/console/test/planner-sources.test.js"
