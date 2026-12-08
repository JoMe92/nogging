#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/console_api_test.py"
out="$(./scripts/nogg api version)"
python3 -c 'import json,sys; d=json.loads(sys.argv[1]); assert d["api_version"] == 1; assert 1 in d["data"]["supported"]; assert d["data"]["console_state_dir"].endswith("/.nogging/state/console")' "$out"
set +e
output="$(./scripts/nogg api frobnicate 2>&1)"
code=$?
set -e
[[ "$code" -eq 2 ]]
[[ -z "$output" ]]
echo "ok   - console API CLI contract"
