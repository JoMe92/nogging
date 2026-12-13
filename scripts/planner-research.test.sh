#!/usr/bin/env bash
# Provider-independent research budget and source-review fixtures for TASK-NCW-016.
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
PYTHONPATH="$root/scripts/lib${PYTHONPATH:+:$PYTHONPATH}" python3 "$root/scripts/lib/planner_research_test.py"
