#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
node --test "$root/console/test/session.test.js" "$root/console/test/session-intervention.test.js"
python3 "$root/scripts/lib/console_intervention_test.py"
