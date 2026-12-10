#!/usr/bin/env bash
# Agent routing file: loader and validator (change configurable-agent-routing).
#
# The in-process unit test enumerates every malformed shape; the CLI variants
# (route check, doctor and validate NOTEs) were cut as a variant matrix by
# test-slimming. scripts/test runs only *.test.sh, so this wrapper runs the unit file.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$here/lib"
python3 agent_routing_test.py
echo "all agent routing checks passed"
