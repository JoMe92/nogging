#!/usr/bin/env bash
# TASK-NCW-017: revision validation, anchored comments, stale suggestion conflicts and restore.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$here/lib/test-env.sh"
node --test "$(dirname "$here")/console/test/planner-artifacts.test.js"
