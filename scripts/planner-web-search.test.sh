#!/usr/bin/env bash
# TASK-NCW-015: opt-in public search stays query-scoped, bounded and public-only. All provider and
# page responses are local stubs; no real external call or provider key is needed.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$here/lib/test-env.sh"
PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/planner_web_search_test.py" 2>&1 | tail -1
node --test "$(dirname "$here")/console/test/planner-web-search.test.js" "$(dirname "$here")/console/test/planner-sources.test.js"
