#!/usr/bin/env bash
# TASK-NCW-014: bounded project snapshot search stays local, excludes private paths, and retains
# the old excerpt when a later commit offers a different source. Node tests cover the source API
# and owner review controls; scripts/test runs the Python cases, lib/planner_project_search_test.py.
# Both use local fixtures only.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$here/lib/test-env.sh"
node --test "$(dirname "$here")/console/test/planner-sources.test.js"
